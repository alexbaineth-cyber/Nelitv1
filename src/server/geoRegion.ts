import type { Express, Request, Response } from 'express';

export interface GeoRegionInfo {
  country: string;
  isTanzania: boolean;
  requiresPayment: boolean;
  source: string;
}

const GEO_HEADERS = [
  'x-vercel-ip-country',
  'cf-ipcountry',
  'cloudfront-viewer-country',
  'x-country-code',
  'x-geo-country',
  'x-appengine-country',
  'fastly-client-country',
];

const IP_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_IP_CACHE_ENTRIES = 5000;
const ipCountryCache = new Map<string, { country: string; expiresAt: number }>();

function isValidIsoCountry(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const code = raw.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return false;
  if (code === 'XX' || code === 'T1' || code === 'ZZ') return false;
  return true;
}

function isPrivateOrLocalIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '').trim();
  if (!clean || clean === '::1' || clean === 'localhost') return true;
  if (clean.startsWith('127.') || clean.startsWith('10.') || clean.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(clean)) return true;
  if (clean.startsWith('169.254.') || clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80:')) return true;
  return false;
}

function extractClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  const raw = Array.isArray(xff) ? xff[0] : xff;
  if (typeof raw === 'string' && raw.trim()) {
    const first = raw.split(',')[0].trim();
    if (first) return first.replace(/^::ffff:/i, '');
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim().replace(/^::ffff:/i, '');
  }
  return String(req.socket?.remoteAddress || req.ip || '').replace(/^::ffff:/i, '').trim();
}

function pruneIpCache(): void {
  if (ipCountryCache.size <= MAX_IP_CACHE_ENTRIES) return;
  const now = Date.now();
  for (const [k, v] of ipCountryCache.entries()) {
    if (v.expiresAt <= now) ipCountryCache.delete(k);
  }
  while (ipCountryCache.size > MAX_IP_CACHE_ENTRIES) {
    const oldest = ipCountryCache.keys().next().value;
    if (!oldest) break;
    ipCountryCache.delete(oldest);
  }
}

async function lookupCountryByIp(ip: string): Promise<string | null> {
  const cached = ipCountryCache.get(ip);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.country;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2200);
  try {
    const resp = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}?fields=success,country_code`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (resp.ok) {
      const data = await resp.json();
      if (data?.success && isValidIsoCountry(data.country_code)) {
        const code = data.country_code.trim().toUpperCase();
        pruneIpCache();
        ipCountryCache.set(ip, { country: code, expiresAt: Date.now() + IP_CACHE_TTL_MS });
        return code;
      }
    }
  } catch {
    // Try secondary geo provider
  } finally {
    clearTimeout(timer);
  }

  const fallbackController = new AbortController();
  const fallbackTimer = setTimeout(() => fallbackController.abort(), 2000);
  try {
    const resp = await fetch(`https://ipapi.co/${encodeURIComponent(ip)}/country/`, {
      signal: fallbackController.signal,
      headers: { Accept: 'text/plain' },
    });
    if (resp.ok) {
      const text = (await resp.text()).trim().toUpperCase();
      if (isValidIsoCountry(text)) {
        pruneIpCache();
        ipCountryCache.set(ip, { country: text, expiresAt: Date.now() + IP_CACHE_TTL_MS });
        return text;
      }
    }
  } catch {
    // Ignore transient geo lookup failures
  } finally {
    clearTimeout(fallbackTimer);
  }

  return null;
}

export async function resolveRegionForRequest(req: Request): Promise<GeoRegionInfo> {
  for (const headerName of GEO_HEADERS) {
    const val = req.headers[headerName];
    const first = Array.isArray(val) ? val[0] : val;
    if (isValidIsoCountry(first)) {
      const country = first.trim().toUpperCase();
      const isTanzania = country === 'TZ';
      return {
        country,
        isTanzania,
        requiresPayment: isTanzania,
        source: `header:${headerName}`,
      };
    }
  }

  const ip = extractClientIp(req);
  if (ip && !isPrivateOrLocalIp(ip)) {
    const lookedUp = await lookupCountryByIp(ip);
    if (lookedUp) {
      const isTanzania = lookedUp === 'TZ';
      return {
        country: lookedUp,
        isTanzania,
        requiresPayment: isTanzania,
        source: 'ip_lookup',
      };
    }
  }

  // Fail-safe default: keep Tanzania payment gate active if country cannot be determined
  return {
    country: 'UNKNOWN',
    isTanzania: false,
    requiresPayment: true,
    source: 'default_safe',
  };
}

export function registerGeoRegionRoutes(app: Express): void {
  app.get('/api/geo/region', async (req: Request, res: Response) => {
    try {
      const region = await resolveRegionForRequest(req);
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('Vary', 'x-vercel-ip-country, cf-ipcountry, x-country-code');
      return res.json({
        success: true,
        ...region,
      });
    } catch {
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      return res.json({
        success: true,
        country: 'UNKNOWN',
        isTanzania: false,
        requiresPayment: true,
        source: 'error_fallback',
      });
    }
  });
}
