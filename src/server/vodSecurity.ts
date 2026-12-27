import dns from 'node:dns/promises';
import net from 'node:net';

const BLOCKED_HOST_SUFFIXES = ['.local', '.internal', '.localhost', '.home.arpa'];

function isPrivateOrReservedIPv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0) return true; // 192.0.0.0/24 / TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('::ffff:')) {
    const mappedV4 = normalized.slice('::ffff:'.length);
    if (net.isIPv4(mappedV4)) {
      return isPrivateOrReservedIPv4(mappedV4);
    }
  }
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
  if (
    normalized.startsWith('fe8') ||
    normalized.startsWith('fe9') ||
    normalized.startsWith('fea') ||
    normalized.startsWith('feb')
  ) {
    return true; // link-local fe80::/10
  }
  if (normalized.startsWith('ff')) return true; // multicast
  return false;
}

export function isBlockedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateOrReservedIPv4(ip);
  if (version === 6) return isPrivateOrReservedIPv6(ip);
  return true;
}

/**
 * Validates that a target URL for /api/stream-proxy uses http/https only and
 * does not resolve to localhost, .local, .internal, loopback, private, or link-local IPs.
 */
export async function assertSafeProxyUrl(rawUrl: string): Promise<URL> {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new Error('Missing URL parameter');
  }
  if (rawUrl.length > 2048) {
    throw new Error('URL exceeds maximum allowed length');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL syntax');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are permitted');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Credentialed URLs are not allowed');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) {
    throw new Error('Missing target hostname');
  }

  if (
    hostname === 'localhost' ||
    hostname === '0.0.0.0' ||
    hostname === 'metadata.google.internal' ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) {
    throw new Error('Target host is not permitted');
  }

  // Literal IP check
  if (net.isIP(hostname) !== 0) {
    if (isBlockedIp(hostname)) {
      throw new Error('Target IP address is not permitted');
    }
    return parsed;
  }

  // DNS resolution check (reject private/loopback/link-local targets)
  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error('Unable to resolve target host');
  }

  if (!addresses || addresses.length === 0) {
    throw new Error('Target host resolved to no addresses');
  }

  for (const record of addresses) {
    if (isBlockedIp(record.address)) {
      throw new Error('Target host resolved to a restricted network address');
    }
  }

  return parsed;
}

function resolveRelativeUrl(uri: string, baseUrl: string): string {
  try {
    return new URL(uri, baseUrl).toString();
  } catch {
    return uri;
  }
}

function wrapProxyUrl(absoluteUrl: string): string {
  return `/api/stream-proxy?url=${encodeURIComponent(absoluteUrl)}`;
}

/**
 * Rewrites relative and absolute segment, key, map, media, and variant playlist URIs
 * inside an HLS .m3u8 manifest so every subsequent request stays routed through /api/stream-proxy.
 */
export function rewriteHlsManifest(manifestText: string, baseUrl: string): string {
  const lines = manifestText.split(/\r?\n/);
  const rewritten = lines.map((rawLine) => {
    const line = rawLine.trim();
    if (!line) return rawLine;

    // Rewrite URI="..." attributes inside tags (#EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA, etc.)
    if (line.startsWith('#')) {
      if (line.includes('URI="')) {
        return rawLine.replace(/URI="([^"]+)"/g, (_match, uriVal: string) => {
          if (!uriVal || uriVal.startsWith('data:')) return `URI="${uriVal}"`;
          const resolved = resolveRelativeUrl(uriVal, baseUrl);
          if (!resolved.startsWith('http://') && !resolved.startsWith('https://')) {
            return `URI="${uriVal}"`;
          }
          return `URI="${wrapProxyUrl(resolved)}"`;
        });
      }
      return rawLine;
    }

    // Rewrite media segment or nested variant playlist lines
    const resolved = resolveRelativeUrl(line, baseUrl);
    if (resolved.startsWith('http://') || resolved.startsWith('https://')) {
      return wrapProxyUrl(resolved);
    }
    return rawLine;
  });

  return rewritten.join('\n');
}
