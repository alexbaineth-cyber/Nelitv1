import express, { Request, Response, NextFunction } from 'express';
import nodeCrypto from 'crypto';
import { Readable } from 'stream';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';
import { ALL_KNOWN_CLEAR_KEYS, CHANNELS_DATA, VIFURUSHI_PLANS } from './src/data/channels.ts';
import { getChannelRouteSlug, findChannelFromRoute } from './src/utils/channelRoute.ts';
import { NELI_API_KEY, signClientToken, verifyClientToken } from './src/server/authMiddleware.ts';
import { registerStreamGeneratorRoutes } from './src/server/streamGeneratorRoutes.ts';
import { StreamGeneratorStore } from './src/server/streamGeneratorStore.ts';
import { isFreeAccountEmail, FREE_ACCOUNTS, FREE_PLAN_NAME, FREE_EXPIRATION_LIFETIME } from './src/data/freeAccounts.ts';
import { registerVodRoutes } from './src/server/vodRoutes.ts';
import { registerLiveBackendRoutes } from './src/server/liveBackendRoutes.ts';
import { registerNeliBrainRoutes } from './src/server/neliBrain/routes.ts';
import { registerGeoRegionRoutes } from './src/server/geoRegion.ts';
import { buildSeoMetaForPath, injectSeoIntoHtml, registerSeoRoutes } from './src/server/seoRoutes.ts';
import {
  channelHealthGuardian,
  manifestEdgeCache,
  segmentEdgeCache
} from './src/server/streamResilience.ts';
import {
  getBaynithEmbedSnapshot,
  getSyncedBaynithEmbedUrl,
  startBaynithEmbedSync,
  syncBaynithEmbedCatalog
} from './src/server/baynithEmbedSync.ts';
import {
  neliAiKnowledge,
  processNeliVoiceCommand
} from './src/server/neliAiBrain.ts';
import {
  getGroqModelConfig,
  transcribeAudioWithGroqWhisper
} from './src/server/neliGroqEngine.ts';
import {
  addCustomTrainedRule,
  deleteCustomTrainedRule,
  getCatalogCommandCount,
  getCommandSamplesByCategory,
  getCustomTrainedRules
} from './src/server/neliCommandCatalog.ts';
import {
  getChannelMatchAliases,
  getManagedOverridesState,
  getOrderedCandidatesForChannel,
  isCustomOverrideHostAllowed,
  isManagedAzamChannel,
  recordStreamCandidateFailure,
  recordStreamCandidateHealthy,
  updateGlobalManagedOverride,
  updateM3uSyncSources,
  upsertChannelManagedOverride
} from './src/server/managedOverrides.ts';
import {
  probeAllManagedAzamChannels,
  syncM3uSourcesIntoOverrides
} from './src/server/m3uSyncEngine.ts';

const PUBLIC_SITE_URL = (
  process.env.NELITV_PUBLIC_URL || 'https://nelitv.ai.studio'
).replace(/\/+$/, '');

dotenv.config();

// Global Crash Shield: prevent transient upstream socket resets or rejected promises from killing the server
process.on('uncaughtException', (err) => {
  console.error('[NeliTv CrashShield uncaughtException]:', err?.message || err);
});
process.on('unhandledRejection', (reason: any) => {
  console.error('[NeliTv CrashShield unhandledRejection]:', reason?.message || reason);
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', true);

// Android App Links (Digital Asset Links) — must respond with exact JSON & no SPA fallback
const ANDROID_ASSET_LINKS = [
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: 'com.nelitv.app',
      sha256_cert_fingerprints: [
        'EE:19:DC:24:4F:42:EA:40:6F:AE:75:CE:B1:56:51:21:7F:B2:A6:38:6B:04:F1:E6:4D:F2:C3:B3:38:E3:9A:C3'
      ]
    }
  },
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: 'com.neliplay.app',
      sha256_cert_fingerprints: [
        'EE:19:DC:24:4F:42:EA:40:6F:AE:75:CE:B1:56:51:21:7F:B2:A6:38:6B:04:F1:E6:4D:F2:C3:B3:38:E3:9A:C3'
      ]
    }
  },
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: 'com.aistudio.neliplay.qrzm',
      sha256_cert_fingerprints: [
        'EE:19:DC:24:4F:42:EA:40:6F:AE:75:CE:B1:56:51:21:7F:B2:A6:38:6B:04:F1:E6:4D:F2:C3:B3:38:E3:9A:C3'
      ]
    }
  },
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: 'com.voidtv.app',
      sha256_cert_fingerprints: [
        'EE:19:DC:24:4F:42:EA:40:6F:AE:75:CE:B1:56:51:21:7F:B2:A6:38:6B:04:F1:E6:4D:F2:C3:B3:38:E3:9A:C3'
      ]
    }
  },
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: 'swahili.neliplay.com',
      sha256_cert_fingerprints: [
        'EE:19:DC:24:4F:42:EA:40:6F:AE:75:CE:B1:56:51:21:7F:B2:A6:38:6B:04:F1:E6:4D:F2:C3:B3:38:E3:9A:C3'
      ]
    }
  }
];

app.get('/.well-known/assetlinks.json', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  const filePath = path.resolve(__dirname, 'public', '.well-known', 'assetlinks.json');
  if (fs.existsSync(filePath)) {
    return res.send(fs.readFileSync(filePath, 'utf8'));
  }
  return res.json(ANDROID_ASSET_LINKS);
});
const portArgIndex = process.argv.indexOf('--port');
const cliPort = portArgIndex !== -1 ? process.argv[portArgIndex + 1] : undefined;
const PORT = process.env.PORT || cliPort || 3000;
const HARAKAPAY_API_KEY = (
  process.env.HARAKAPAY_API_KEY ||
  process.env.HARAKA_PAY_API_KEY ||
  process.env.HARAKAPAY_KEY ||
  process.env.HARAKA_PAY_KEY ||
  process.env.HARAKAPAY_SECRET_KEY ||
  process.env.VITE_HARAKAPAY_API_KEY ||
  ''
).trim();
const HARAKAPAY_BASE_URL = (
  process.env.HARAKAPAY_BASE_URL ||
  process.env.HARAKA_PAY_BASE_URL ||
  process.env.HARAKAPAY_URL ||
  'https://harakapay.net'
).trim().replace(/\/+$/, '');

if (!HARAKAPAY_API_KEY) {
  console.warn('[HarakaPay] HARAKAPAY_API_KEY is not set in environment. Live USSD collection requires setting HARAKAPAY_API_KEY in server secrets.');
} else {
  console.log('[HarakaPay] API key loaded from server secrets.');
}

// Supabase client configuration (server-side only; prefers service_role/secret key)
const SUPABASE_URL = (
  process.env.SUPABASE_URL ||
  process.env.SUPABASE_PROJECT_URL ||
  process.env.VITE_SUPABASE_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  ''
).trim();
const SUPABASE_KEY = (
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  process.env.SUPABASE_API_KEY ||
  process.env.SUPABASE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  ''
).trim();

export const supabase = (SUPABASE_URL && SUPABASE_KEY)
  ? createClient(SUPABASE_URL, SUPABASE_KEY)
  : null;

if (supabase) {
  console.log('[Supabase] Initialized client successfully from server secrets.');
} else {
  console.warn('[Supabase] Running with local file-backed fallback until SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY) are set in server environment.');
}

app.use(express.json({ limit: '8mb' }));

// Global Security Headers for Browser Safety, Certificate Compliance & Anti-Scam Protection
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Allow framing for /embed and external website embeds
  res.removeHeader('X-Frame-Options');
  res.setHeader(
    'Content-Security-Policy',
    "frame-ancestors * 'self';"
  );
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, HEAD');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=*, geolocation=(), payment=(self)');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
});

// In-memory + file-backed storage for users & payments
const DATA_DIR = path.join(__dirname, '.data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const PAYMENTS_FILE = path.join(DATA_DIR, 'payments.json');
const DEVELOPER_USERS_FILE = path.join(DATA_DIR, 'developerUsers.json');

export interface DeveloperUser {
  id: string;
  email: string;
  password?: string;
  name?: string;
  phone?: string;
  apiKey: string;
  isSubscribed: boolean;
  subscriptionPlan?: string;
  subscriptionExpiresAt?: string;
  createdAt: string;
}

let developerUsersStore: Record<string, DeveloperUser> = {};

interface UserProfile {
  phone: string;
  createdDate: string;
  lastActive: string;
  trialSecondsUsed: number;
  trialCompleted: boolean;
  isSubscribed: boolean;
  subscriptionPlan?: string;
  subscriptionExpiresAt?: string;
  deviceInfo?: string;
}

interface PaymentRecord {
  orderId: string;
  phone: string;
  amount: number;
  planId: string;
  planName: string;
  durationDays: number;
  status: 'pending' | 'completed' | 'failed';
  createdAt: string;
  completedAt?: string;
  network?: string;
  rawResponse?: any;
}

let usersStore: Record<string, UserProfile> = {};
let paymentsStore: Record<string, PaymentRecord> = {};

function initDataStorage() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(USERS_FILE)) {
      usersStore = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
    }
    if (fs.existsSync(PAYMENTS_FILE)) {
      paymentsStore = JSON.parse(fs.readFileSync(PAYMENTS_FILE, 'utf-8'));
    }
    if (fs.existsSync(DEVELOPER_USERS_FILE)) {
      developerUsersStore = JSON.parse(fs.readFileSync(DEVELOPER_USERS_FILE, 'utf-8'));
    }
    // Always seed and guarantee the free developer test account:
    // Email: adminapi@login.com | Password: 123Free | Lifetime VIP
    developerUsersStore['adminapi@login.com'] = {
      id: 'dev_admin_api_vip',
      email: 'adminapi@login.com',
      password: '123Free',
      name: 'Admin API Developer (Free Lifetime VIP)',
      phone: '0700000000',
      apiKey: 'neli_live_sk_admin_api_vip_001',
      isSubscribed: true,
      subscriptionPlan: 'plan_api_yearly',
      subscriptionExpiresAt: '2099-12-31T23:59:59.000Z',
      createdAt: '2026-01-01T00:00:00.000Z'
    };
  } catch (err) {
    console.error('Data storage initialization warning:', err);
  }
}

function persistData() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(USERS_FILE, JSON.stringify(usersStore, null, 2));
    fs.writeFileSync(PAYMENTS_FILE, JSON.stringify(paymentsStore, null, 2));
    fs.writeFileSync(DEVELOPER_USERS_FILE, JSON.stringify(developerUsersStore, null, 2));
  } catch (err) {
    console.error('Failed to persist data:', err);
  }
}

initDataStorage();

function normalizePhone(phone: string): string {
  let cleaned = phone.replace(/\D/g, '');
  if (cleaned.startsWith('255')) {
    cleaned = '0' + cleaned.slice(3);
  } else if (!cleaned.startsWith('0') && cleaned.length === 9) {
    cleaned = '0' + cleaned;
  }
  return cleaned;
}

// Check subscription validity
function isSubscriptionValid(user?: UserProfile): boolean {
  if (!user || !user.isSubscribed || !user.subscriptionExpiresAt) return false;
  const expiry = new Date(user.subscriptionExpiresAt).getTime();
  return expiry > Date.now();
}

/**
 * Calculates exact subscription expiration date:
 * - TSh 1,000 (plan_1day) = exactly 1 day (24 hours)
 * - TSh 3,000 (plan_7days) = exactly 7 days (1 week)
 * - TSh 10,000 (plan_30days) = exactly 1 calendar month, preserving time of day
 */
function calculateSubscriptionExpiration(
  amountOrPlan: number | string,
  baseDate: Date = new Date()
): Date {
  const result = new Date(baseDate.getTime());
  const amount = typeof amountOrPlan === 'number'
    ? amountOrPlan
    : (amountOrPlan === 'plan_30days' ? 10000 : (amountOrPlan === 'plan_7days' ? 3000 : 1000));

  if (amount >= 10000) {
    const currentMonth = result.getMonth();
    const currentYear = result.getFullYear();

    const targetMonth = (currentMonth + 1) % 12;
    const targetYear = currentMonth === 11 ? currentYear + 1 : currentYear;

    const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    const targetDay = Math.min(result.getUTCDate(), daysInTargetMonth);

    return new Date(Date.UTC(
      targetYear,
      targetMonth,
      targetDay,
      result.getUTCHours(),
      result.getUTCMinutes(),
      result.getUTCSeconds(),
      result.getUTCMilliseconds()
    ));
  } else if (amount >= 3000) {
    // Exactly 7 days
    result.setTime(result.getTime() + 7 * 24 * 60 * 60 * 1000);
    return result;
  } else {
    // Exactly 1 day (24 hours)
    result.setTime(result.getTime() + 1 * 24 * 60 * 60 * 1000);
    return result;
  }
}

function getPhoneVariants(phone: string): string[] {
  const clean0 = normalizePhone(phone);
  const withoutZero = clean0.replace(/^0+/, '');
  const clean255 = '255' + withoutZero;
  return Array.from(new Set([
    clean0,
    clean255,
    '+' + clean255,
    withoutZero,
    phone.trim(),
    phone.replace(/\s+/g, '')
  ])).filter(Boolean);
}

/**
 * Query customer subscription directly from Supabase (checks 'nelitv_subscriptions' first, then 'Subscription' / 'subscriptions')
 * Supports both phone numbers and emails
 */
async function querySupabaseSubscription(identifier: string) {
  if (!supabase) return null;
  try {
    const isEmail = identifier.includes('@');
    const tableNames = ['nelitv_subscriptions', 'Subscription', 'subscriptions'];

    for (const tbl of tableNames) {
      try {
        let data: any[] | null = null;
        let queryError: any = null;

        if (tbl === 'nelitv_subscriptions') {
          if (isEmail) {
            const res = await supabase
              .from('nelitv_subscriptions')
              .select('*')
              .ilike('user_email', identifier.trim())
              .order('expires_at', { ascending: false });
            data = res.data;
            queryError = res.error;
          } else {
            const phoneVariants = getPhoneVariants(identifier);
            const res = await supabase
              .from('nelitv_subscriptions')
              .select('*')
              .in('phone_number', phoneVariants)
              .order('expires_at', { ascending: false });
            data = res.data;
            queryError = res.error;
          }
        } else {
          if (isEmail) {
            try {
              const res = await supabase
                .from(tbl)
                .select('*')
                .ilike('email', identifier.trim())
                .order('expires_at', { ascending: false });
              data = res.data;
              queryError = res.error;
            } catch {
              // Email column may not exist yet
            }
          } else {
            const phoneVariants = getPhoneVariants(identifier);
            const res = await supabase
              .from(tbl)
              .select('*')
              .in('phone_number', phoneVariants)
              .order('expires_at', { ascending: false });
            data = res.data;
            queryError = res.error;
          }
        }

        if (queryError || !data || data.length === 0) continue;

        const now = Date.now();
        // Check if any record is still active (flexible check)
        const activeSub = data.find((sub: any) => {
          if (!sub.expires_at) return false;
          const st = (sub.premium_status || '').trim().toLowerCase();
          const isNotExpired = st !== 'expired' && st !== 'cancelled' && st !== 'inactive';
          return isNotExpired && new Date(sub.expires_at).getTime() > now;
        });

        if (activeSub) return activeSub;

        // Check if latest was active but expired - update in background if needed
        const latest = data[0];
        if (latest && (latest.premium_status || '').toLowerCase() === 'active' && new Date(latest.expires_at).getTime() <= now) {
          try {
            await supabase
              .from(tbl)
              .update({ premium_status: 'expired' })
              .eq('id', latest.id);
          } catch {}
        }
        // Do NOT return expired or unpaid records - return null!
        continue;
      } catch {
        // try next table
      }
    }
    return null;
  } catch (err: any) {
    console.warn('[Supabase Exception]', err.message);
    return null;
  }
}

/**
 * Saves or extends a subscription in Supabase (nelitv_subscriptions & nelitv_payments) and local store:
 * - If the same phone number or email purchases another subscription, extends the existing expiration
 */
async function saveOrExtendSupabaseSubscription(phone: string, amount: number, email?: string, orderId?: string) {
  const clean0 = normalizePhone(phone);
  const now = new Date();

  // Check if user has an existing active subscription in the future to extend it!
  // E.g. If user has 30 days and buys another 30 days = 60 days total.
  // E.g. If user has 1 day or a few hours remaining and buys 2 days = remaining + 48 hours.
  let baseDate = now;
  let existingExpiryTime = 0;

  const existingLocal = usersStore[clean0];
  if (existingLocal?.subscriptionExpiresAt) {
    const t = new Date(existingLocal.subscriptionExpiresAt).getTime();
    if (t > existingExpiryTime) existingExpiryTime = t;
  }

  if (supabase) {
    try {
      const existingSub = await querySupabaseSubscription(clean0);
      if (existingSub?.expires_at) {
        const t = new Date(existingSub.expires_at).getTime();
        if (t > existingExpiryTime) existingExpiryTime = t;
      }
    } catch {}
  }

  if (existingExpiryTime > now.getTime()) {
    baseDate = new Date(existingExpiryTime);
    console.log(`[Subscription Stacking] User ${clean0} has active subscription until ${baseDate.toISOString()}. Adding new plan on top of existing remaining time!`);
  }

  // Exactly 24 hours for 1 day, 7 days for 1 week, or 1 calendar month
  const finalExpiry = calculateSubscriptionExpiration(amount, baseDate);
  const expiryIso = finalExpiry.toISOString();
  const planId = amount >= 10000 ? 'plan_30days' : (amount >= 3000 ? 'plan_7days' : 'plan_1day');

  // Save to Supabase (nelitv_subscriptions & nelitv_payments)
  if (supabase) {
    try {
      // 1. Primary table: public.nelitv_subscriptions
      const { error: subErr } = await supabase
        .from('nelitv_subscriptions')
        .upsert({
          phone_number: clean0,
          user_email: email || null,
          plan_id: planId,
          premium_status: 'active',
          amount_paid: amount,
          activated_at: now.toISOString(),
          expires_at: expiryIso,
          updated_at: now.toISOString()
        }, { onConflict: 'phone_number' });

      if (subErr) {
        console.warn('[Supabase nelitv_subscriptions Error]', subErr.message);
      } else {
        console.log(`[Supabase nelitv_subscriptions] Saved subscription for ${clean0}: expires_at=${expiryIso}`);
      }

      // 2. Payments table: public.nelitv_payments (Exact match to user's schema)
      const orderIdToRecord = orderId || `HP-${Date.now()}`;
      try {
        const { error: payErr } = await supabase
          .from('nelitv_payments')
          .upsert({
            order_id: orderIdToRecord,
            phone_number: clean0,
            user_email: email || null,
            amount: amount,
            plan_id: planId,
            status: 'completed',
            payment_method: 'harakapay',
            completed_at: now.toISOString()
          }, { onConflict: 'order_id' });

        if (payErr) {
          console.warn('[Supabase nelitv_payments Error]', payErr.message);
        } else {
          console.log(`[Supabase nelitv_payments] Saved completed payment for order ${orderIdToRecord}`);
        }
      } catch (e: any) {
        console.warn('[Supabase nelitv_payments exception]', e.message);
      }

      // 3. Fallback to legacy Subscription table if present
      try {
        await supabase
          .from('Subscription')
          .upsert({
            phone_number: clean0,
            email: email || null,
            premium_status: 'active',
            expires_at: expiryIso,
            plan_name: planId,
            amount: amount
          }, { onConflict: 'phone_number' });
      } catch {}
    } catch (err: any) {
      console.warn('[Supabase Save Exception]', err.message);
    }
  }

  // Determine plan label & duration
  let planName = 'Kifurushi cha Siku 1';
  let durationDays = 1;
  if (amount >= 10000) {
    planName = 'Kifurushi cha Mwezi 1';
    durationDays = 30;
  } else if (amount >= 3000) {
    planName = 'Kifurushi cha Wiki 1';
    durationDays = 7;
  }

  // Update payment record in local paymentsStore
  const recordedOrderId = orderId || `HP-${Date.now()}`;
  paymentsStore[recordedOrderId] = {
    orderId: recordedOrderId,
    phone: clean0,
    amount,
    planId,
    planName,
    durationDays,
    status: 'completed',
    createdAt: now.toISOString(),
    completedAt: now.toISOString(),
    network: 'HarakaPay'
  };

  // Update local memory & file-backed store
  let user = usersStore[clean0];
  if (!user) {
    user = {
      phone: clean0,
      createdDate: now.toISOString(),
      lastActive: now.toISOString(),
      trialSecondsUsed: 60,
      trialCompleted: true,
      isSubscribed: true,
      subscriptionPlan: planName,
      subscriptionExpiresAt: expiryIso
    };
    usersStore[clean0] = user;
  } else {
    user.isSubscribed = true;
    user.subscriptionPlan = planName;
    user.subscriptionExpiresAt = expiryIso;
    user.trialCompleted = true;
    user.lastActive = now.toISOString();
  }
  persistData();

  return {
    phone: clean0,
    status: 'active',
    expiresAt: expiryIso,
    planName
  };
}

/**
 * Fetch unified payment transactions from local store and Supabase (nelitv_payments & subscriptions)
 */
async function fetchUserPayments(identifier: string): Promise<PaymentRecord[]> {
  if (!identifier) return [];
  const cleanPhone = normalizePhone(identifier);
  const isEmail = identifier.includes('@');
  const paymentsMap: Record<string, PaymentRecord> = {};

  // 1. Gather from local memory paymentsStore
  Object.values(paymentsStore).forEach(p => {
    const matchesPhone = p.phone && (normalizePhone(p.phone) === cleanPhone || p.phone === identifier);
    if (matchesPhone) {
      paymentsMap[p.orderId] = p;
    }
  });

  // 2. Query Supabase nelitv_payments table
  if (supabase) {
    try {
      const phoneVariants = isEmail ? [] : getPhoneVariants(identifier);
      let query = supabase.from('nelitv_payments').select('*');
      if (!isEmail && phoneVariants.length > 0) {
        query = query.in('phone_number', phoneVariants);
      }
      const { data, error } = await query.order('completed_at', { ascending: false });
      if (!error && Array.isArray(data)) {
        data.forEach((row: any) => {
          const oid = row.order_id || `HP-${row.id}`;
          if (!paymentsMap[oid]) {
            let planName = 'Kifurushi cha Siku 1';
            let durationDays = 1;
            const amt = Number(row.amount) || 1000;
            if (amt >= 10000 || (row.plan_id && row.plan_id.includes('30'))) {
              planName = 'Kifurushi cha Mwezi 1';
              durationDays = 30;
            } else if (amt >= 3000 || (row.plan_id && row.plan_id.includes('7'))) {
              planName = 'Kifurushi cha Wiki 1';
              durationDays = 7;
            }
            paymentsMap[oid] = {
              orderId: oid,
              phone: row.phone_number || cleanPhone,
              amount: amt,
              planId: row.plan_id || (durationDays === 30 ? 'plan_30days' : durationDays === 7 ? 'plan_7days' : 'plan_1day'),
              planName,
              durationDays,
              status: row.status === 'failed' ? 'failed' : (row.status === 'pending' ? 'pending' : 'completed'),
              createdAt: row.created_at || row.completed_at || new Date().toISOString(),
              completedAt: row.completed_at || row.created_at || new Date().toISOString(),
              network: row.payment_method || 'HarakaPay'
            };
            paymentsStore[oid] = paymentsMap[oid];
          }
        });
      }
    } catch (e: any) {
      console.warn('[Supabase payments query exception]', e?.message);
    }

    // 3. Fallback check: Supabase nelitv_subscriptions
    try {
      const phoneVariants = isEmail ? [] : getPhoneVariants(identifier);
      let query = supabase.from('nelitv_subscriptions').select('*');
      if (isEmail) {
        query = query.ilike('user_email', identifier.trim());
      } else if (phoneVariants.length > 0) {
        query = query.in('phone_number', phoneVariants);
      }
      const { data, error } = await query;
      if (!error && Array.isArray(data)) {
        data.forEach((sub: any) => {
          const subOrderId = `SUB-${sub.id || sub.phone_number}`;
          const hasExisting = Object.values(paymentsMap).some(p => 
            p.phone === normalizePhone(sub.phone_number)
          );
          if (!hasExisting && !paymentsMap[subOrderId]) {
            const amt = Number(sub.amount_paid) || 1000;
            let planName = 'Kifurushi cha Siku 1';
            let durationDays = 1;
            if (amt >= 10000 || (sub.plan_id && sub.plan_id.includes('30'))) {
              planName = 'Kifurushi cha Mwezi 1';
              durationDays = 30;
            } else if (amt >= 3000 || (sub.plan_id && sub.plan_id.includes('7'))) {
              planName = 'Kifurushi cha Wiki 1';
              durationDays = 7;
            }
            paymentsMap[subOrderId] = {
              orderId: subOrderId,
              phone: sub.phone_number || cleanPhone,
              amount: amt,
              planId: sub.plan_id || (durationDays === 30 ? 'plan_30days' : durationDays === 7 ? 'plan_7days' : 'plan_1day'),
              planName,
              durationDays,
              status: 'completed',
              createdAt: sub.activated_at || sub.created_at || sub.updated_at || new Date().toISOString(),
              completedAt: sub.activated_at || sub.created_at || sub.updated_at || new Date().toISOString(),
              network: 'HarakaPay'
            };
            paymentsStore[subOrderId] = paymentsMap[subOrderId];
          }
        });
      }
    } catch {}
  }

  return Object.values(paymentsMap).sort((a, b) => 
    new Date(b.completedAt || b.createdAt).getTime() - new Date(a.completedAt || a.createdAt).getTime()
  );
}

// -------------------------------------------------------------
// API Endpoints
// -------------------------------------------------------------

// Live CDN host & token manager (Permanent non-expiring cdn77 primary + strictly verified backup)
interface CdnTokenRecord {
  token: string;
  cdnHost: string;
  exp: number | null;
  source: string;
  upstreamProvider: string;
}

const PERMANENT_CDN77_HOST = "https://1445733302.rsc.cdn77.org";
const PERMANENT_EXP_UNIX = 2524608000; // 2050-01-01T00:00:00.000Z (Permanent / Never expires)
const PERMANENT_CDN_JWT =
  Buffer.from(JSON.stringify({ alg: 'HS512', typ: 'JWT', kid: '1' })).toString('base64url') +
  '.' +
  Buffer.from(
    JSON.stringify({
      exp: String(PERMANENT_EXP_UNIX),
      sip: '',
      path: '',
      session_cdn_id: 'nelitv-permanent',
      session_id: '',
      client_id: 'nelitv',
      device_id: '',
      max_sessions: 0,
      url: PERMANENT_CDN77_HOST,
      session_timeout: 0,
      aud: '7',
      sources: [3]
    })
  ).toString('base64url') +
  '.nelitv_permanent_cdn77';

const PERMANENT_CDN77_RECORD: CdnTokenRecord = {
  token: PERMANENT_CDN_JWT,
  cdnHost: PERMANENT_CDN77_HOST,
  exp: PERMANENT_EXP_UNIX, // Year 2050 permanent exp
  source: "cdn77-permanent",
  upstreamProvider: "cdn77"
};

let cachedCdnToken: CdnTokenRecord = { ...PERMANENT_CDN77_RECORD };
let lastCdnTokenFetch = 0;
let inFlightTokenFetch: Promise<CdnTokenRecord> | null = null;
const TOKEN_SOFT_TTL_MS = 45 * 1000;
const TOKEN_PRE_EXPIRY_SEC = 900;

function decodeJwtExpSeconds(token: string): number | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const exp = Number(payload?.exp);
    return Number.isFinite(exp) && exp > 0 ? exp : null;
  } catch {
    return null;
  }
}

async function probeStreamUrl200(url: string, timeoutMs = 2200): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const resp = await fetch(url, {
      method: 'HEAD',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
      },
      signal: controller.signal
    });
    clearTimeout(timer);
    return resp.ok;
  } catch {
    return false;
  }
}

async function fetchFromStreamzoneCandidate(endpoint: string, nowSec: number): Promise<CdnTokenRecord | null> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2800);
    const resp = await fetch(endpoint, {
      cache: 'no-store',
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'NeliTv-Server/2.0'
      },
      signal: controller.signal
    });
    clearTimeout(timeout);

    if (!resp.ok) return null;
    const data = await resp.json();
    const source = String(data?.source || '');
    if (source === 'unavailable') {
      return null;
    }

    const rawToken = typeof data?.token === 'string' ? data.token.trim().replace(/^(?:tok_)+/, '') : '';
    const outerExp = typeof data?.exp === 'number' ? data.exp : (data?.exp ? Number(data.exp) : 0);
    const jwtExp = decodeJwtExpSeconds(rawToken);
    const effectiveExp =
      jwtExp && jwtExp > nowSec + 60
        ? jwtExp
        : Number.isFinite(outerExp) && outerExp > nowSec + 60
        ? outerExp
        : 0;
    if (rawToken.length > 20 && effectiveExp > nowSec + 60) {
      const cdnHost = (typeof data?.cdnHost === 'string' && data.cdnHost.trim())
        ? data.cdnHost.trim().replace(/\/+$/, '')
        : 'https://cdnedgch2.azamtvltd.co.tz';
      const probeOk = await probeStreamUrl200(
        `${cdnHost}/tok_${rawToken}/live/eds/AzamSport1/DASH/AzamSport1.mpd`,
        2000
      );
      if (!probeOk) return null;

      return {
        token: rawToken,
        cdnHost,
        exp: effectiveExp,
        source: source || 'streamzone',
        upstreamProvider: String(data?.provider || 'aztv')
      };
    }
  } catch {
    // Ignore candidate timeout/error and continue fallback chain
  }
  return null;
}

async function fetchFreshCdnTokenUpstream(cleanExclude = ''): Promise<CdnTokenRecord> {
  const now = Date.now();
  const nowSec = Math.floor(now / 1000);

  // If not explicitly excluding cdn77, verify permanent cdn77 origin first (zero expiry, zero 429)
  if (cleanExclude !== 'cdn77') {
    const cdn77Healthy = await probeStreamUrl200(
      `${PERMANENT_CDN77_HOST}/live/eds/AzamSport1/DASH/AzamSport1.mpd`,
      2200
    );
    if (cdn77Healthy) {
      cachedCdnToken = { ...PERMANENT_CDN77_RECORD };
      lastCdnTokenFetch = Date.now();
      return cachedCdnToken;
    }
  }

  const candidates = cleanExclude && cleanExclude !== 'cdn77'
    ? [`https://streamzone.fun/api/cdn-token?fresh=1&excludeProvider=${encodeURIComponent(cleanExclude)}&_t=${now}`]
    : [
        `https://streamzone.fun/api/cdn-token?_t=${now}`,
        `https://streamzone.fun/api/cdn-token?excludeProvider=mpingo&fresh=1&_t=${now}`,
        `https://streamzone.fun/api/cdn-token?excludeProvider=aztv&fresh=1&_t=${now}`
      ];

  for (const endpoint of candidates) {
    const record = await fetchFromStreamzoneCandidate(endpoint, nowSec);
    if (record) {
      cachedCdnToken = record;
      lastCdnTokenFetch = Date.now();
      console.log('[CDN Token] Refreshed backup provider:', record.upstreamProvider, 'exp:', record.exp);
      return record;
    }
  }

  // Fallback to permanent cdn77 record (never return an expired 403 token)
  cachedCdnToken = { ...PERMANENT_CDN77_RECORD };
  lastCdnTokenFetch = Date.now();
  return cachedCdnToken;
}

function triggerBackgroundTokenRefresh(cleanExclude = ''): Promise<CdnTokenRecord> {
  if (!inFlightTokenFetch) {
    inFlightTokenFetch = fetchFreshCdnTokenUpstream(cleanExclude).finally(() => {
      inFlightTokenFetch = null;
    });
  }
  return inFlightTokenFetch;
}

const FORCE_REFRESH_COOLDOWN_MS = 15 * 1000;

function applyGlobalTokenOverride(base: CdnTokenRecord): CdnTokenRecord {
  const ov = getManagedOverridesState();
  if (!ov.globalCdnHost && !ov.globalToken) {
    return base;
  }
  const effectiveHost = ov.globalCdnHost || base.cdnHost;
  const effectiveToken = ov.globalToken || base.token;
  const jwtExp = effectiveToken.includes('.') ? decodeJwtExpSeconds(effectiveToken) : null;
  const effectiveExp =
    jwtExp && jwtExp > Math.floor(Date.now() / 1000)
      ? jwtExp
      : PERMANENT_EXP_UNIX;
  return {
    token: effectiveToken,
    cdnHost: effectiveHost,
    exp: effectiveExp,
    source: 'admin-override',
    upstreamProvider: effectiveHost.includes('azamtvltd') ? 'aztv-override' : 'custom-override'
  };
}

async function getOrFetchCdnToken(force = false, excludeProvider = ''): Promise<CdnTokenRecord> {
  const ov = getManagedOverridesState();
  if (!excludeProvider && (ov.globalCdnHost || ov.globalToken) && !force) {
    return applyGlobalTokenOverride(cachedCdnToken);
  }

  const now = Date.now();
  const nowSec = Math.floor(now / 1000);
  const cleanExclude = String(excludeProvider || '').trim();
  const isPermanent = cachedCdnToken.cdnHost.includes('cdn77.org');
  const currentValid = isPermanent || (cachedCdnToken.exp !== null && cachedCdnToken.exp > nowSec + 60);
  const nearExpiry = !isPermanent && Boolean(cachedCdnToken.exp && cachedCdnToken.exp <= nowSec + TOKEN_PRE_EXPIRY_SEC);
  const sinceLastFetch = now - lastCdnTokenFetch;
  const isStale = sinceLastFetch >= TOKEN_SOFT_TTL_MS || nearExpiry;

  // Prevent stampeding upstream when hundreds of APK users click channels concurrently
  if (!cleanExclude && currentValid && sinceLastFetch < FORCE_REFRESH_COOLDOWN_MS) {
    return applyGlobalTokenOverride(cachedCdnToken);
  }

  if (!force && !cleanExclude && currentValid) {
    if (isStale) {
      void triggerBackgroundTokenRefresh('');
    }
    return applyGlobalTokenOverride(cachedCdnToken);
  }

  if (force || cleanExclude || !currentValid) {
    if (cleanExclude) {
      return await fetchFreshCdnTokenUpstream(cleanExclude);
    }
    const fresh = await triggerBackgroundTokenRefresh('');
    return applyGlobalTokenOverride(fresh);
  }

  return applyGlobalTokenOverride(cachedCdnToken);
}

function getSerializedExp(tokenData: CdnTokenRecord): number {
  if (tokenData.exp && tokenData.exp > Math.floor(Date.now() / 1000)) {
    return tokenData.exp;
  }
  return PERMANENT_EXP_UNIX;
}

const IS_SERVERLESS = Boolean(
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY
);

if (!IS_SERVERLESS) {
  // Warm immediately on persistent Node server start and monitor health
  void triggerBackgroundTokenRefresh('').catch(() => {});
  setInterval(() => {
    void triggerBackgroundTokenRefresh('').catch(() => {});
  }, TOKEN_SOFT_TTL_MS);

  // Start 24/7 Channel Health Guardian, Baynith Embed Sync & Neli AI Knowledge Sync
  channelHealthGuardian.start();
  startBaynithEmbedSync();
  neliAiKnowledge.start();
}

// InMobi authorized digital sellers (ads.txt) endpoint
const INMOBI_ADS_TXT_FALLBACK = `inmobi.com, 6db4aff5416d4bb7b0ba0b274749cc7c, DIRECT, 83e75a7ae333ca9d
rubiconproject.com, 12266, RESELLER, 0bfd66d529a55807
rubiconproject.com, 11726, RESELLER, 0bfd66d529a55807
conversantmedia.com, 40881, RESELLER, 03113cd04947736d
pubmatic.com, 157097, RESELLER, 5d62403b186f2ace
opera.com, pub6871903319744, RESELLER, 55a0c5fd61378de3
smaato.com, 1100053415, RESELLER, 07bcf65f187117b4
blis.com, 33, RESELLER, 61453ae19a4b73f4
mintegral.com, 10003, RESELLER
loopme.com, 9724, RESELLER, 6c8d5f95897a5a3b
lijit.com, 502742, RESELLER, fafdf38b16bf6b2b
admanmedia.com, 2063, RESELLER
eskimi.com, 2020000030, RESELLER
appnexus.com, 15670, RESELLER
pubmatic.com, 156931, RESELLER, 5d62403b186f2ace
pubmatic.com, 159035, RESELLER, 5d62403b186f2ace
smartyads.com, 478, RESELLER, fd2bde0ff2e62c5d
se7en.es, 212430, RESELLER, 064bc410192443d8
themediagrid.com, B8N9YH, RESELLER, 35d5010d7789b49d
Trustedstack.com, TSP4UUFB8, RESELLER
thebrave.io, 1234568, RESELLER, c25b2154543746ac
axonix.com, 57716, RESELLER
smartadserver.com, 3232, RESELLER, 060d053dcf45cbf3
risecodes.com, 662a26f1f3d42a00015ffbad, RESELLER
ssp.e-volution.ai, AJxF6R378a9M6CaTvK, RESELLER
apester.com, 2212, RESELLER
zmaticoo.com, 5135082, RESELLER
playdigo.com, 2010, RESELLER
e-volution.ai, AJxF6R378a9M6CaTvK, RESELLER
conversantmedia.com, 100357, RESELLER, 03113cd04947736d
selectmedia.asia, 645b5a31e427dc0a87094fc4, RESELLER, e365c871a27c655d
smartbid.ai, SMB30004, RESELLER, 98eb473904e71631
adagio.io, 1618, RESELLER
lijit.com, 571745, RESELLER
thunder-monetize.com, 3905806597, RESELLER
triplelift.com, 14851, RESELLER, 6c33edb13117fd86
`;

app.get('/ads.txt', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  const publicAdsPath = path.join(__dirname, 'public', 'ads.txt');
  if (fs.existsSync(publicAdsPath)) {
    return res.sendFile(publicAdsPath);
  }
  return res.send(INMOBI_ADS_TXT_FALLBACK);
});

// Portal Access Protection (+255Tanzania password lock for /api and /server pages)
const NELI_PORTAL_PASSWORD = process.env.NELI_PORTAL_PASSWORD || '+255Tanzania';

function verifyExactPortalPassword(input: string): boolean {
  const expectedBuf = Buffer.from(NELI_PORTAL_PASSWORD, 'utf8');
  const providedBuf = Buffer.from(input, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return nodeCrypto.timingSafeEqual(expectedBuf, providedBuf);
}

function extractPortalTokenFromReq(req: Request): string {
  const auth = req.get('Authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const headerToken = req.get('X-Portal-Token') || '';
  if (headerToken.trim()) return headerToken.trim();
  return typeof req.query.token === 'string' ? req.query.token.trim() : '';
}

app.post('/api/portal/unlock', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const provided = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!provided || !verifyExactPortalPassword(provided)) {
    return res.status(401).json({
      success: false,
      unlocked: false,
      error: 'Nenosiri si sahihi. Tafadhali jaribu tena.'
    });
  }

  const portalToken = signClientToken({ scope: 'nelitv-portal' }, 12 * 3600);
  return res.json({
    success: true,
    unlocked: true,
    portalToken,
    expiresInSeconds: 12 * 3600
  });
});

app.get('/api/portal/verify', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const token = extractPortalTokenFromReq(req);
  const verified = token ? verifyClientToken(token) : null;
  const unlocked = Boolean(verified && verified.scope === 'nelitv-portal');
  return res.json({
    success: true,
    unlocked
  });
});

// Permanent, unchanged & undeleted NeliTv AI Data Center Key & Config
const NELI_AI_CENTER_FILE = path.join(DATA_DIR, 'neli_ai_center.json');
const NELI_AI_PERMANENT_KEY =
  process.env.NELI_AI_PERMANENT_KEY || 'neli_ai_live_255_tanzania_center_key_01';

function getImmutableNeliAiCenterConfig() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(NELI_AI_CENTER_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(NELI_AI_CENTER_FILE, 'utf-8'));
      if (parsed && typeof parsed.apiKey === 'string' && parsed.apiKey.trim()) {
        return {
          ...parsed,
          immutable: true,
          deletable: false
        };
      }
    }
    const initialConfig = {
      apiKey: NELI_AI_PERMANENT_KEY,
      immutable: true,
      deletable: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      voiceProfile: {
        gender: 'female',
        age_group: '10-14',
        language: 'en-US',
        pitch: 1.28,
        rate: 1.04,
        free_tts: true
      }
    };
    fs.writeFileSync(NELI_AI_CENTER_FILE, JSON.stringify(initialConfig, null, 2));
    return initialConfig;
  } catch {
    return {
      apiKey: NELI_AI_PERMANENT_KEY,
      immutable: true,
      deletable: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      voiceProfile: {
        gender: 'female',
        age_group: '10-14',
        language: 'en-US',
        pitch: 1.28,
        rate: 1.04,
        free_tts: true
      }
    };
  }
}

// Initialize immediately on boot so key file always exists
getImmutableNeliAiCenterConfig();

app.get('/api/neli-ai-center/config', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const token = extractPortalTokenFromReq(req);
  const verified = token ? verifyClientToken(token) : null;
  if (!verified || verified.scope !== 'nelitv-portal') {
    return res.status(401).json({
      success: false,
      unlocked: false,
      error: 'Ufikiaji umezuiwa. Weka nenosiri kwanza.'
    });
  }

  await neliAiKnowledge.syncFirebaseCatalog(false);
  const cfg = getImmutableNeliAiCenterConfig();

  return res.json({
    success: true,
    unlocked: true,
    apiKey: cfg.apiKey,
    immutable: true,
    deletable: false,
    createdAt: cfg.createdAt,
    stats: neliAiKnowledge.getStats(),
    voiceProfile: cfg.voiceProfile,
    groq: getGroqModelConfig(),
    commandCatalog: getCommandSamplesByCategory(),
    trainedRules: getCustomTrainedRules(),
    endpoints: {
      baseUrl: PUBLIC_SITE_URL,
      command: `${PUBLIC_SITE_URL}/v1/neli-ai/command`,
      commandLegacy: `${PUBLIC_SITE_URL}/api/ai/command`,
      commandsCatalog: `${PUBLIC_SITE_URL}/v1/neli-ai/commands`,
      transcribe: `${PUBLIC_SITE_URL}/v1/neli-ai/transcribe`,
      knowledge: `${PUBLIC_SITE_URL}/v1/neli-ai/knowledge`,
      movies: `${PUBLIC_SITE_URL}/v1/neli-ai/movies`,
      catalog: `${PUBLIC_SITE_URL}/v1/neli-ai/catalog`,
      brainStatus: `${PUBLIC_SITE_URL}/api/brain/status`,
      brainChat: `${PUBLIC_SITE_URL}/api/brain/chat`,
      brainScreens: `${PUBLIC_SITE_URL}/api/brain/screens`,
      assetlinks: `${PUBLIC_SITE_URL}/.well-known/assetlinks.json`
    }
  });
});

function isAuthorizedTrainingReq(req: Request): boolean {
  const token = extractPortalTokenFromReq(req);
  const verified = token ? verifyClientToken(token) : null;
  if (verified && verified.scope === 'nelitv-portal') return true;
  const apiKeyHeader = (req.get('X-API-Key') || '').trim();
  const cfg = getImmutableNeliAiCenterConfig();
  return Boolean(apiKeyHeader && apiKeyHeader === cfg.apiKey);
}

app.get('/api/neli-ai-center/training', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isAuthorizedTrainingReq(req)) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  return res.json({
    success: true,
    totalSupportedCommands: getCatalogCommandCount(),
    rules: getCustomTrainedRules()
  });
});

app.post('/api/neli-ai-center/training', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isAuthorizedTrainingReq(req)) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  const b = req.body || {};
  const phrasesRaw = Array.isArray(b.phrases)
    ? b.phrases
    : typeof b.phrases === 'string'
    ? b.phrases.split(',')
    : typeof b.phrase === 'string'
    ? [b.phrase]
    : [];
  const phrases = phrasesRaw.map((p: any) => String(p).trim()).filter(Boolean);
  const replySw = typeof b.replySw === 'string' ? b.replySw.trim() : '';
  if (phrases.length === 0 || !replySw) {
    return res.status(400).json({
      success: false,
      error: 'phrases and replySw are required to teach Neli AI'
    });
  }
  const created = addCustomTrainedRule({
    phrases,
    actionType: b.actionType || 'NONE',
    targetId: typeof b.targetId === 'string' ? b.targetId : undefined,
    targetName: typeof b.targetName === 'string' ? b.targetName : undefined,
    replySw,
    replyEn: typeof b.replyEn === 'string' ? b.replyEn : undefined,
    speechEn: typeof b.speechEn === 'string' ? b.speechEn : undefined
  });
  return res.json({
    success: true,
    rule: created,
    totalSupportedCommands: getCatalogCommandCount(),
    rules: getCustomTrainedRules()
  });
});

app.delete('/api/neli-ai-center/training/:id', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isAuthorizedTrainingReq(req)) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  const deleted = deleteCustomTrainedRule(String(req.params.id || ''));
  return res.json({
    success: deleted,
    totalSupportedCommands: getCatalogCommandCount(),
    rules: getCustomTrainedRules()
  });
});

registerStreamGeneratorRoutes(
  app,
  {
    verifyClientToken,
    extractPortalTokenFromReq,
    publicSiteUrl: PUBLIC_SITE_URL
  },
  new StreamGeneratorStore(supabase)
);

// Block all direct / public exposure of /api/channels and /api/cdn-token (except /api/channels/health status)
app.all([
  '/api/channels', '/api/channels/*',
  '/api/cdn-token', '/api/cdn-token/*',
  '/cdn-token', '/channels'
], (req: Request, res: Response, next: NextFunction) => {
  if (req.path === '/api/channels/health' || req.path === '/api/channels/embeds') {
    return next();
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const isDirectBrowserVisit =
    req.get('sec-fetch-mode') === 'navigate' ||
    req.get('sec-fetch-dest') === 'document' ||
    Boolean(req.headers.accept && req.headers.accept.includes('text/html'));

  if (isDirectBrowserVisit) {
    return res.redirect(302, '/');
  }
  return res.status(404).send('Not Found');
});

function tokenizeManagedStreamUrl(rawUrl: string, tokenData: CdnTokenRecord): string {
  const host = tokenData.cdnHost.replace(/\/+$/, '');
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return trimmed;
  if (
    (trimmed.includes('azamtvltd') || trimmed.includes('cdn77.org')) &&
    host.includes('azamtvltd') &&
    tokenData.token.includes('.') &&
    !trimmed.includes('/tok_')
  ) {
    try {
      const u = new URL(trimmed);
      return `${u.origin}/tok_${tokenData.token}${u.pathname}${u.search}`;
    } catch {}
  }
  return trimmed;
}

function buildDefaultAzamChannelUrl(ch: typeof CHANNELS_DATA[number], tokenData: CdnTokenRecord): string {
  if (ch.streamFormat === 'embed' || ch.embedUrl || !ch.streamUrl) {
    return ch.embedUrl || ch.streamUrl || '';
  }
  const host = tokenData.cdnHost.replace(/\/+$/, '');
  if (
    !ch.isAzam &&
    !ch.streamUrl.includes('azamtvltd.co.tz') &&
    !ch.streamUrl.includes('cdn77.org')
  ) {
    return ch.streamUrl;
  }
  let p = ch.streamUrl;
  try {
    const u = new URL(ch.streamUrl);
    p = u.pathname.replace(/^\/tok_[^/]+/, '');
  } catch {}
  if (!p.startsWith('/')) p = `/${p}`;
  return host.includes('azamtvltd') && tokenData.token.includes('.')
    ? `${host}/tok_${tokenData.token}${p}`
    : `${host}${p}`;
}

function buildLiveAzamChannelForApp(
  ch: typeof CHANNELS_DATA[number],
  tokenData: CdnTokenRecord,
  proxyTicket: string
) {
  const slug = getChannelRouteSlug(ch);
  const ovState = getManagedOverridesState();
  const ov = ovState.channelOverrides[ch.id];
  const synced = ovState.syncedCandidates[ch.id] || [];
  const hasServerOverride = Boolean(
    ov && (ov.streamUrl || (ov.backupUrls && ov.backupUrls.length > 0) || ov.clearKeys || typeof ov.preferProxy === 'boolean' || ov.streamFormat) ||
    synced.length > 0
  );

  const isAzam = Boolean(
    ch.isAzam ||
    ch.streamUrl.includes('azamtvltd.co.tz') ||
    ch.streamUrl.includes('cdn77.org')
  );
  const isManaged = isManagedAzamChannel(ch);

  const healthRec = channelHealthGuardian.getRecord(ch.id);
  const preferProxy =
    typeof ov?.preferProxy === 'boolean'
      ? ov.preferProxy
      : healthRec
      ? healthRec.needsProxy
      : Boolean(ch.preferProxy);
  const latencyMs = healthRec ? healthRec.latencyMs : null;

  if (!isAzam && !isManaged) {
    const effectiveFormat = ov?.streamFormat || ch.streamFormat;
    const effectiveClearKeys = ov?.clearKeys || ch.clearKeys;
    const effectiveEncryption: 'clearkey' | 'none' =
      effectiveClearKeys && Object.keys(effectiveClearKeys).length > 0 ? 'clearkey' : ch.encryptionType;
    const isOnline =
      typeof ov?.isActive === 'boolean'
        ? ov.isActive
        : healthRec
        ? healthRec.online
        : ch.isActive !== false;
    const proxyStreamUrl = `${PUBLIC_SITE_URL}/api/proxy-stream?url=${encodeURIComponent(ch.streamUrl)}&pt=${encodeURIComponent(proxyTicket)}`;
    return {
      ...ch,
      slug,
      streamFormat: effectiveFormat,
      encryptionType: effectiveEncryption,
      clearKeys: effectiveClearKeys,
      isOnline,
      preferProxy,
      hasServerOverride,
      latencyMs,
      drmScheme: effectiveClearKeys && Object.keys(effectiveClearKeys).length > 0 ? 'clearkey' : 'none',
      drmInfo:
        effectiveClearKeys && Object.keys(effectiveClearKeys).length > 0
          ? {
              scheme: 'clearkey',
              preferredKeySystem: 'org.w3.clearkey',
              schemeUuid: 'e2719d58-a985-b3c9-781a-b030af78d30e',
              keys: effectiveClearKeys
            }
          : null,
      proxyStreamUrl
    };
  }

  // Embed-mode Azam channels (no DRM, no CDN tokens, no ClearKeys)
  if ((ch.streamFormat === 'embed' || ch.embedUrl) && !hasServerOverride) {
    const syncedEmbed = getSyncedBaynithEmbedUrl(ch.id);
    const embedTarget = (syncedEmbed || ch.embedUrl || ch.streamUrl || '').trim();
    const isEmbedOnline = Boolean(embedTarget) && ch.isActive !== false;
    return {
      ...ch,
      slug,
      streamFormat: 'embed' as const,
      encryptionType: 'none' as const,
      clearKeys: undefined,
      embedUrl: embedTarget,
      streamUrl: embedTarget,
      tokenizedUrl: embedTarget,
      isOnline: isEmbedOnline,
      preferProxy: false,
      hasServerOverride: false,
      activeSource: embedTarget ? 'embed' : 'none',
      backupStreamUrls: [],
      latencyMs: embedTarget ? 1 : null,
      drmScheme: 'none',
      drmInfo: null,
      proxyStreamUrl: ''
    };
  }

  const defaultUrl = buildDefaultAzamChannelUrl(ch, tokenData);
  const candidates = getOrderedCandidatesForChannel(
    ch,
    defaultUrl,
    ov?.streamFormat || ch.streamFormat,
    (u) => tokenizeManagedStreamUrl(u, tokenData)
  );

  const activeCand = candidates[0] || {
    url: defaultUrl,
    format: ov?.streamFormat || ch.streamFormat,
    clearKeys: ov?.clearKeys || ch.clearKeys,
    source: 'default-cdn' as const,
    cooledDown: false
  };

  const effectiveUrl = activeCand.url;
  const effectiveFormat = activeCand.format || ov?.streamFormat || ch.streamFormat;
  const effectiveClearKeys = activeCand.clearKeys || ov?.clearKeys || ch.clearKeys;
  const effectiveEncryption: 'clearkey' | 'none' =
    effectiveClearKeys && Object.keys(effectiveClearKeys).length > 0 ? 'clearkey' : ch.encryptionType;

  const isOnline =
    typeof ov?.isActive === 'boolean'
      ? ov.isActive
      : ov?.streamUrl || (ov?.backupUrls && ov.backupUrls.length > 0) || synced.length > 0 || activeCand.healthyVerified
      ? true
      : healthRec
      ? healthRec.online
      : Boolean(effectiveUrl) && ch.isActive !== false;

  const backupStreamUrls = candidates.slice(1).map((c) => ({
    url: c.url,
    proxyUrl: `${PUBLIC_SITE_URL}/api/proxy-stream?url=${encodeURIComponent(c.url)}&pt=${encodeURIComponent(proxyTicket)}&directSegments=1`,
    format: c.format,
    source: c.source,
    clearKeys: c.clearKeys || null
  }));

  return {
    ...ch,
    slug,
    streamFormat: effectiveFormat,
    encryptionType: effectiveEncryption,
    clearKeys: effectiveClearKeys,
    isOnline,
    preferProxy: typeof ov?.preferProxy === 'boolean' ? ov.preferProxy : false,
    hasServerOverride,
    activeSource: activeCand.source,
    backupStreamUrls,
    latencyMs,
    streamUrl: effectiveUrl,
    tokenizedUrl: effectiveUrl,
    drmScheme: effectiveClearKeys && Object.keys(effectiveClearKeys).length > 0 ? 'clearkey' : 'none',
    drmInfo:
      effectiveClearKeys && Object.keys(effectiveClearKeys).length > 0
        ? {
            scheme: 'clearkey',
            preferredKeySystem: 'org.w3.clearkey',
            schemeUuid: 'e2719d58-a985-b3c9-781a-b030af78d30e',
            keys: effectiveClearKeys
          }
        : null,
    codecProfile: 'avc1+mp4a',
    proxyStreamUrl: effectiveUrl
      ? `${PUBLIC_SITE_URL}/api/proxy-stream?url=${encodeURIComponent(effectiveUrl)}&pt=${encodeURIComponent(proxyTicket)}&directSegments=1`
      : ''
  };
}

// Fast pre-serialized cache for /baynithalex/api/app & /baynithalex/api/channels (<1ms response under heavy load)
let cachedLiveChannelsMemo: {
  key: string;
  builtAt: number;
  proxyTicket: string;
  liveChannels: ReturnType<typeof buildLiveAzamChannelForApp>[];
  appJson: string;
  channelsJson: string;
} | null = null;

function getMemoizedLiveChannels(tokenData: CdnTokenRecord, includeOffline = false) {
  const now = Date.now();
  const exposedExp = getSerializedExp(tokenData);
  const isPermanent = tokenData.cdnHost.includes('cdn77.org');
  const healthSnap = channelHealthGuardian.getSnapshot();
  const overridesState = getManagedOverridesState();
  const key = `${tokenData.token}|${tokenData.cdnHost}|${exposedExp}|${includeOffline ? 'all' : 'live'}|${healthSnap.onlineCount}|ov:${overridesState.version}`;
  if (
    cachedLiveChannelsMemo &&
    cachedLiveChannelsMemo.key === key &&
    (now - cachedLiveChannelsMemo.builtAt) < 30 * 1000
  ) {
    return cachedLiveChannelsMemo;
  }

  const proxyTicket = signClientToken({ scope: 'player-proxy', client: 'nelitv-app' }, 12 * 3600);
  const builtAll = CHANNELS_DATA.map((ch) => buildLiveAzamChannelForApp(ch, tokenData, proxyTicket));
  const liveChannels = includeOffline ? builtAll : builtAll.filter((c) => c.isOnline !== false);

  const playerConfig = {
    preferDirectCdnForNativeApp: true,
    avoidProxyBottleneckOnNative: true,
    abr: {
      mode: 'youtube-stable',
      initialQualityTarget: '480p',
      initialBandwidthEstimateBps: 950000,
      switchIntervalMs: 18000,
      upgradeBandwidthFraction: 0.55,
      downgradeBandwidthFraction: 0.90,
      minBufferMs: 18000,
      maxBufferMs: 36000,
      bufferForPlaybackMs: 1800,
      bufferForPlaybackAfterRebufferMs: 3500,
      backgroundSilentSwitch: true,
      hideSpinnerDuringAbrSwitch: true
    },
    networkStability: {
      hysteresisWindowMs: 18000,
      avoidSuddenSourceSwitchOnSlowNetwork: true,
      slowNetworkHoldQualityFloor: '360p',
      maxDirectRetryBeforeProxyFallback: 2
    }
  };

  const channelsJson = JSON.stringify({
    success: true,
    server: 'NeliTv App Server',
    token: tokenData.token,
    cdnHost: tokenData.cdnHost,
    exp: exposedExp,
    expiresAt: new Date(exposedExp * 1000).toISOString(),
    neverExpires: isPermanent,
    source: tokenData.source,
    playerConfig,
    total: liveChannels.length,
    offlineFilteredCount: builtAll.length - liveChannels.length,
    data: liveChannels,
    channels: liveChannels
  });

  const appJson = JSON.stringify({
    success: true,
    server: 'NeliTv App Server',
    version: '2.0',
    baseUrl: PUBLIC_SITE_URL,
    token: tokenData.token,
    cdnHost: tokenData.cdnHost,
    exp: exposedExp,
    expiresAt: new Date(exposedExp * 1000).toISOString(),
    neverExpires: isPermanent,
    source: tokenData.source,
    provider: 'NeliTv Server',
    refreshIntervalSeconds: isPermanent ? 3600 : 45,
    playerConfig,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Referer': `${PUBLIC_SITE_URL}/`
    },
    clearKeys: ALL_KNOWN_CLEAR_KEYS,
    totalChannels: liveChannels.length,
    offlineFilteredCount: builtAll.length - liveChannels.length,
    channels: liveChannels,
    data: liveChannels,
    endpoints: {
      cdnToken: `${PUBLIC_SITE_URL}/baynithalex/api/cdn-token`,
      channels: `${PUBLIC_SITE_URL}/baynithalex/api/channels`,
      appSync: `${PUBLIC_SITE_URL}/baynithalex/api/app`,
      proxyStream: `${PUBLIC_SITE_URL}/api/proxy-stream`,
      healthCheck: `${PUBLIC_SITE_URL}/api/channels/health`,
      playerEmbed: `${PUBLIC_SITE_URL}/embed/{slug}`
    }
  });

  cachedLiveChannelsMemo = {
    key,
    builtAt: now,
    proxyTicket,
    liveChannels,
    appJson,
    channelsJson
  };
  return cachedLiveChannelsMemo;
}

// 0.0 High-Availability Server Health & Live Channel Guardian Endpoints
app.get(['/api/health', '/healthz'], (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const snap = channelHealthGuardian.getSnapshot();
  res.json({
    ok: true,
    status: 'healthy',
    server: 'NeliTv High-Availability Relay',
    uptimeSeconds: Math.round(process.uptime()),
    memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    cdnHost: cachedCdnToken.cdnHost,
    manifestCache: manifestEdgeCache.getStats(),
    segmentCache: segmentEdgeCache.getStats(),
    channels: {
      total: snap.total,
      onlineCount: snap.onlineCount,
      offlineCount: snap.offlineCount,
      lastSweepAt: snap.lastSweepAt
    },
    timestamp: new Date().toISOString()
  });
});

app.get('/api/channels/health', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=900');
  const snap = channelHealthGuardian.getSnapshot();
  res.json({
    success: true,
    total: snap.total,
    onlineCount: snap.onlineCount,
    offlineCount: snap.offlineCount,
    lastSweepAt: snap.lastSweepAt,
    isScanning: snap.isScanning,
    onlineIds: snap.onlineIds,
    offlineIds: snap.offlineIds,
    proxyPreferredIds: snap.proxyPreferredIds
  });
});

app.get('/api/channels/embeds', async (req: Request, res: Response) => {
  const force = req.query.refresh === 'true' || req.query.fresh === '1';
  await syncBaynithEmbedCatalog(force);
  res.setHeader('Cache-Control', force ? 'no-store, max-age=0' : 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
  res.json({
    success: true,
    ...getBaynithEmbedSnapshot()
  });
});

// 0.1 Central NeliTv Voice AI Brain API (Zero external LLM; shared by Web, Android App, Smart TV & Neli Company)
app.options([
  '/api/ai/command',
  '/api/ai/voice',
  '/api/ai/transcribe',
  '/api/ai/knowledge',
  '/api/ai/movies',
  '/v1/neli-ai/command',
  '/v1/neli-ai/transcribe',
  '/v1/neli-ai/knowledge',
  '/v1/neli-ai/movies'
], (_req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-App-Id, X-API-Key');
  return res.status(204).end();
});

app.post(['/api/ai/transcribe', '/v1/neli-ai/transcribe'], async (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  try {
    const groqCfg = getGroqModelConfig();
    if (!groqCfg.configured) {
      return res.status(503).json({
        success: false,
        groqConfigured: false,
        error: 'GROQ_API_KEY not configured on server'
      });
    }

    const b = req.body || {};
    const rawAudio = typeof b.audioBase64 === 'string' ? b.audioBase64.trim() : '';
    if (!rawAudio) {
      return res.status(400).json({
        success: false,
        groqConfigured: true,
        error: 'audioBase64 is required'
      });
    }
    if (rawAudio.length > 8 * 1024 * 1024) {
      return res.status(413).json({
        success: false,
        groqConfigured: true,
        error: 'Audio payload exceeds 8MB limit'
      });
    }

    const base64Clean = rawAudio.replace(/^data:[^;]+;base64,/i, '');
    const audioBuffer = Buffer.from(base64Clean, 'base64');
    if (!audioBuffer.length) {
      return res.status(400).json({
        success: false,
        groqConfigured: true,
        error: 'Invalid base64 audio payload'
      });
    }

    const mimeType = typeof b.mimeType === 'string' ? b.mimeType : 'audio/webm';
    const language = typeof b.language === 'string' ? b.language : 'auto';
    const transcription = await transcribeAudioWithGroqWhisper({
      audioBuffer,
      mimeType,
      language
    });

    if (!transcription || !transcription.text) {
      return res.status(422).json({
        success: false,
        groqConfigured: true,
        error: 'Could not transcribe clear speech from audio'
      });
    }

    if (b.autoExecute) {
      const commandResult = await processNeliVoiceCommand({
        transcript: transcription.text,
        appId: typeof b.app_id === 'string' ? b.app_id : typeof b.appId === 'string' ? b.appId : req.get('x-app-id') || 'nelitv-web',
        platform: b.platform === 'android' || b.platform === 'android-tv' || b.platform === 'web' ? b.platform : undefined,
        capabilities: Array.isArray(b.capabilities) ? b.capabilities : undefined,
        inputMode: 'voice',
        context: typeof b.context === 'object' && b.context !== null ? b.context : undefined,
        locale: language.startsWith('sw') ? 'sw' : language.startsWith('en') ? 'en' : 'auto'
      });
      return res.json({
        success: true,
        groqConfigured: true,
        text: transcription.text,
        model: transcription.model,
        commandResult
      });
    }

    return res.json({
      success: true,
      groqConfigured: true,
      text: transcription.text,
      model: transcription.model
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || 'Transcription error'
    });
  }
});

app.get(['/api/ai/command', '/api/ai/voice', '/v1/neli-ai/command'], async (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  const qRaw =
    typeof req.query.input_text === 'string'
      ? req.query.input_text
      : typeof req.query.transcript === 'string'
      ? req.query.transcript
      : typeof req.query.q === 'string'
      ? req.query.q
      : typeof req.query.text === 'string'
      ? req.query.text
      : typeof req.query.command === 'string'
      ? req.query.command
      : '';

  if (qRaw.trim()) {
    const appIdRaw = typeof req.query.app_id === 'string' ? req.query.app_id : typeof req.query.appId === 'string' ? req.query.appId : 'nelitv-web';
    const platformRaw = req.query.platform === 'android' || req.query.platform === 'android-tv' || req.query.platform === 'web' ? req.query.platform : undefined;
    const result = await processNeliVoiceCommand({
      transcript: qRaw,
      appId: appIdRaw,
      platform: platformRaw,
      inputMode: 'text',
      locale: 'auto'
    });
    return res.json(result);
  }

  await neliAiKnowledge.syncFirebaseCatalog(false);
  return res.json({
    success: true,
    status: 'online',
    name: 'NeliTv AI Command API',
    engine: 'nelitv-brain-v1',
    outsideApiPaused: getGroqModelConfig().paused,
    stats: neliAiKnowledge.getStats(),
    usage: {
      postEndpoint: `${PUBLIC_SITE_URL}/v1/neli-ai/command`,
      getExampleWithQuery: `${PUBLIC_SITE_URL}/v1/neli-ai/command?q=${encodeURIComponent('hey neli open azam two')}`,
      epgExampleWithQuery: `${PUBLIC_SITE_URL}/v1/neli-ai/command?q=${encodeURIComponent('neli what now playing on azam two')}`,
      dataCenter: `${PUBLIC_SITE_URL}/neli-ai`,
      commandsCatalog: `${PUBLIC_SITE_URL}/v1/neli-ai/commands`,
      samplePostBody: {
        app_id: 'nelitv-android',
        platform: 'android',
        input_mode: 'voice',
        input_text: 'hey neli open azam two'
      }
    }
  });
});

app.get(['/api/ai/commands', '/v1/neli-ai/commands'], async (_req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=60');
  return res.json({
    success: true,
    engine: 'nelitv-brain-v1',
    ...getCommandSamplesByCategory()
  });
});

app.post(['/api/ai/command', '/api/ai/voice', '/v1/neli-ai/command'], async (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  try {
    const b = req.body || {};
    const transcript =
      typeof b.input_text === 'string'
        ? b.input_text
        : typeof b.transcript === 'string'
        ? b.transcript
        : typeof b.text === 'string'
        ? b.text
        : typeof b.command === 'string'
        ? b.command
        : typeof b.query === 'string'
        ? b.query
        : '';
    if (!transcript.trim()) {
      return res.status(400).json({
        success: false,
        error: 'input_text or transcript is required'
      });
    }
    const appIdRaw =
      typeof b.app_id === 'string'
        ? b.app_id
        : typeof b.appId === 'string'
        ? b.appId
        : req.get('x-app-id') || 'nelitv-web';
    const localeRaw = String(b.user_locale || b.locale || 'auto').toLowerCase();
    const locale: 'sw' | 'en' | 'auto' =
      localeRaw.startsWith('sw') ? 'sw' : localeRaw.startsWith('en') ? 'en' : 'auto';

    const result = await processNeliVoiceCommand({
      transcript,
      appId: appIdRaw,
      platform: b.platform === 'android' || b.platform === 'android-tv' || b.platform === 'web' ? b.platform : undefined,
      capabilities: Array.isArray(b.capabilities) ? b.capabilities : undefined,
      deviceId: typeof b.device_id === 'string' ? b.device_id : undefined,
      inputMode: b.input_mode === 'text' ? 'text' : 'voice',
      currentChannelId:
        typeof b.context?.current_channel_id === 'string'
          ? b.context.current_channel_id
          : typeof b.currentChannelId === 'string'
          ? b.currentChannelId
          : undefined,
      currentQuality: typeof b.currentQuality === 'string' ? b.currentQuality : undefined,
      volume: typeof b.volume === 'number' ? b.volume : undefined,
      brightness: typeof b.brightness === 'number' ? b.brightness : undefined,
      isFullscreen: typeof b.isFullscreen === 'boolean' ? b.isFullscreen : undefined,
      isVip: typeof b.context?.is_vip === 'boolean' ? b.context.is_vip : undefined,
      context: typeof b.context === 'object' && b.context !== null ? b.context : undefined,
      locale
    });
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || 'Neli AI Brain error'
    });
  }
});

app.get(
  ['/api/ai/movies', '/v1/neli-ai/movies', '/api/ai/catalog', '/v1/neli-ai/catalog'],
  async (req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    await neliAiKnowledge.syncFirebaseCatalog(req.query.refresh === '1');
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const genre = typeof req.query.genre === 'string' ? req.query.genre.trim().toLowerCase() : '';
    const typeParam = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : 'all';
    const sourceParam = typeof req.query.source === 'string' ? req.query.source.trim().toLowerCase() : 'all';
    const narratedOnly = req.query.narrated === '1' || req.query.narrated === 'true';
    const includeAdult = req.query.includeAdult === '0' || req.query.includeAdult === 'false' ? false : true;
    const limitRaw = typeof req.query.limit === 'string' ? parseInt(req.query.limit, 10) : 120;
    const pageRaw = typeof req.query.page === 'string' ? parseInt(req.query.page, 10) : 1;
    const limit = Math.max(1, Math.min(500, Number.isFinite(limitRaw) ? limitRaw : 120));
    const page = Math.max(1, Number.isFinite(pageRaw) ? pageRaw : 1);

    const all = neliAiKnowledge.getUnifiedCatalog({
      type: typeParam,
      includeAdult,
      source: sourceParam
    });
    const filtered = all.filter((m) => {
      if (narratedOnly && !m.narrated) return false;
      if (genre && !m.genres.some((g) => g.toLowerCase().includes(genre))) return false;
      if (q) {
        const hay = `${m.title} ${m.originalTitle || ''} ${m.overview} ${m.genres.join(' ')} ${m.contentType || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const stats = neliAiKnowledge.getStats();
    const start = (page - 1) * limit;
    const pageItems = filtered.slice(start, start + limit);

    res.json({
      success: true,
      baseUrl: PUBLIC_SITE_URL,
      source: 'unified-nelitv-catalog',
      stats,
      counts: {
        total: stats.totalCatalogItems,
        movies: stats.moviesCount,
        series: stats.seriesCount,
        shorts: stats.shortsCount,
        anime: stats.animeCount,
        adult: stats.adultCount,
        firebase: stats.firebaseMovies + stats.firebaseSeries,
        channels: stats.onlineChannels
      },
      filter: { type: typeParam, source: sourceParam, includeAdult, genre: genre || null, q: q || null },
      page,
      limit,
      total: filtered.length,
      movies: pageItems,
      items: pageItems
    });
  }
);

app.get(['/api/ai/knowledge', '/v1/neli-ai/knowledge'], async (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  await neliAiKnowledge.syncFirebaseCatalog(req.query.refresh === '1');

  const onlineChannels = CHANNELS_DATA.filter((ch) => channelHealthGuardian.isChannelOnline(ch.id)).map((ch) => ({
    id: ch.id,
    slug: getChannelRouteSlug(ch),
    name: ch.name,
    category: ch.category,
    language: ch.language,
    currentProgram: ch.currentProgram || '',
    nextProgram: ch.nextProgram || '',
    keywords: ch.searchKeywords || []
  }));

  const stats = neliAiKnowledge.getStats();
  const unifiedMovies = neliAiKnowledge.getUnifiedCatalog({ type: 'movie', includeAdult: false }).slice(0, 200);
  const unifiedSeries = neliAiKnowledge.getUnifiedCatalog({ type: 'series', includeAdult: false }).slice(0, 120);
  const unifiedShorts = neliAiKnowledge.getUnifiedCatalog({ type: 'short_drama', includeAdult: false }).slice(0, 80);
  const unifiedAnime = neliAiKnowledge.getUnifiedCatalog({ type: 'anime', includeAdult: false }).slice(0, 80);
  const unifiedAdult = neliAiKnowledge.getUnifiedCatalog({ type: 'adult', includeAdult: true }).slice(0, 60);

  res.json({
    success: true,
    baseUrl: PUBLIC_SITE_URL,
    engine: 'nelitv-brain-v1',
    groq: getGroqModelConfig(),
    zeroExternalLlm: !getGroqModelConfig().configured,
    voiceOnlyAssistant: true,
    supportedApps: ['nelitv-web', 'nelitv-android', 'nelitv-tv', 'neliplay', 'neli-company'],
    stats,
    counts: {
      total: stats.totalCatalogItems,
      movies: stats.moviesCount,
      series: stats.seriesCount,
      shorts: stats.shortsCount,
      anime: stats.animeCount,
      adult: stats.adultCount,
      firebase: stats.firebaseMovies + stats.firebaseSeries,
      channels: onlineChannels.length
    },
    commandCatalog: getCommandSamplesByCategory(),
    supportedVoiceIntents: [
      'OPEN_CHANNEL / PLAY_CHANNEL (e.g. hey neli open azam two / fungua Sinema Zetu)',
      'CHANNEL_NOW_PLAYING / EPG (e.g. neli what now playing on azam two / nini kinacheza)',
      'NEXT_CHANNEL / PREV_CHANNEL (change channel / badili kituo)',
      'OPEN_MOVIE / OPEN_SERIES / SHORTS / ANIME / ADULT (Unified VOD + Firebase catalog)',
      'SET_VOLUME / STEP_VOLUME / VOLUME / MUTE / UNMUTE',
      'SET_BRIGHTNESS / STEP_BRIGHTNESS / BRIGHTNESS',
      'SET_QUALITY / STEP_QUALITY / QUALITY (auto, 1080p, 720p, 480p, 360p, 240p, saver)',
      'SET_LANGUAGE (sw / en)',
      'SET_FULLSCREEN / PAUSE / PLAY / SEEK_TO / GO_HOME / OPEN_DOWNLOAD',
      'CUSTOM_TRAINED_RULE (Admin-taught Swahili & English commands)'
    ],
    channels: onlineChannels,
    movies: unifiedMovies,
    series: unifiedSeries,
    shorts: unifiedShorts,
    anime: unifiedAnime,
    adult: unifiedAdult,
    firebaseMovies: neliAiKnowledge.getMovies(),
    firebaseSeries: neliAiKnowledge.getSeries(),
    endpoints: {
      baseUrl: PUBLIC_SITE_URL,
      voiceCommand: `${PUBLIC_SITE_URL}/v1/neli-ai/command`,
      voiceCommandLegacy: `${PUBLIC_SITE_URL}/api/ai/command`,
      commandsCatalog: `${PUBLIC_SITE_URL}/v1/neli-ai/commands`,
      transcribeAudio: `${PUBLIC_SITE_URL}/v1/neli-ai/transcribe`,
      moviesCatalog: `${PUBLIC_SITE_URL}/v1/neli-ai/movies`,
      unifiedCatalog: `${PUBLIC_SITE_URL}/v1/neli-ai/catalog`,
      knowledgeExport: `${PUBLIC_SITE_URL}/v1/neli-ai/knowledge`,
      brainStatus: `${PUBLIC_SITE_URL}/api/brain/status`,
      brainChat: `${PUBLIC_SITE_URL}/api/brain/chat`,
      brainScreens: `${PUBLIC_SITE_URL}/api/brain/screens`,
      assetlinks: `${PUBLIC_SITE_URL}/.well-known/assetlinks.json`
    }
  });
});

// 0. NeliTv App Server Index
app.get(['/baynithalex/api', '/baynithalex/api/'], async (req: Request, res: Response) => {
  const force = req.query.refresh === 'true' || req.query.fresh === '1';
  res.setHeader('Content-Type', 'application/json');
  res.setHeader(
    'Cache-Control',
    force ? 'no-store, max-age=0' : 'public, max-age=30, s-maxage=300, stale-while-revalidate=900'
  );
  const tokenData = await getOrFetchCdnToken(force);
  const exposedExp = getSerializedExp(tokenData);
  const isPermanent = tokenData.cdnHost.includes('cdn77.org');
  res.json({
    success: true,
    name: 'NeliTv App Server',
    status: 'online',
    pricing: 'free',
    baseUrl: PUBLIC_SITE_URL,
    token: tokenData.token,
    cdnHost: tokenData.cdnHost,
    exp: exposedExp,
    expiresAt: new Date(exposedExp * 1000).toISOString(),
    neverExpires: isPermanent,
    endpoints: {
      cdnToken: `${PUBLIC_SITE_URL}/baynithalex/api/cdn-token`,
      channels: `${PUBLIC_SITE_URL}/baynithalex/api/channels`,
      appSync: `${PUBLIC_SITE_URL}/baynithalex/api/app`,
      azamResolver: `${PUBLIC_SITE_URL}/baynithalex/api/azam-resolver`,
      proxyStream: `${PUBLIC_SITE_URL}/api/proxy-stream`,
      apiIndex: `${PUBLIC_SITE_URL}/api/v1`,
      contentApi: `${PUBLIC_SITE_URL}/api/v1/content`,
      playerApi: `${PUBLIC_SITE_URL}/api/v1/player/azam-sports-1-hd`,
      playerSdk: `${PUBLIC_SITE_URL}/api/v1/player/sdk.js`
    },
    totalChannels: CHANNELS_DATA.length,
    timestamp: new Date().toISOString()
  });
});

// 1. NeliTv App Server Channels Endpoint (Pre-serialized <1ms response + ClearKeys + Proxy URLs)
app.get('/baynithalex/api/channels', async (req: Request, res: Response) => {
  const force = req.query.refresh === 'true' || req.query.fresh === '1';
  const includeOffline = req.query.includeOffline === '1' || req.query.all === '1';
  const tokenData = await getOrFetchCdnToken(force);
  const { channelsJson } = getMemoizedLiveChannels(tokenData, includeOffline);

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Cache-Control',
    force ? 'no-store, max-age=0' : 'public, max-age=30, s-maxage=300, stale-while-revalidate=900'
  );
  res.send(channelsJson);
});

// 1.1 Dedicated NeliTv App Server All-in-One Bootstrap / Sync Endpoint
app.get(['/baynithalex/api/app', '/baynithalex/api/bootstrap'], async (req: Request, res: Response) => {
  const force = req.query.refresh === 'true' || req.query.fresh === '1';
  const includeOffline = req.query.includeOffline === '1' || req.query.all === '1';
  const tokenData = await getOrFetchCdnToken(force);
  const { appJson } = getMemoizedLiveChannels(tokenData, includeOffline);

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Cache-Control',
    force ? 'no-store, max-age=0' : 'public, max-age=30, s-maxage=300, stale-while-revalidate=900'
  );
  res.send(appJson);
});

// 1.1a Dedicated Azam TV Managed Resolver for Hardcoded Native Apps (app.nelitv.com)
// Leaves all other non-Azam auto-playing channels untouched inside the native app!
app.get(['/baynithalex/api/azam-resolver', '/api/v1/apps/nelitv/azam-resolver'], async (req: Request, res: Response) => {
  const force = req.query.refresh === 'true' || req.query.fresh === '1';
  const failedUrlParam = typeof req.query.failedUrl === 'string' ? req.query.failedUrl.trim() : '';
  if (failedUrlParam) {
    recordStreamCandidateFailure(failedUrlParam, 'app-reported-failure');
    cachedLiveChannelsMemo = null;
  }

  if (force) {
    await syncBaynithEmbedCatalog(true);
    cachedLiveChannelsMemo = null;
  } else {
    void syncBaynithEmbedCatalog(false);
  }

  if (getManagedOverridesState().m3uSyncSources.length > 0) {
    if (force) {
      await syncM3uSourcesIntoOverrides(true);
      cachedLiveChannelsMemo = null;
    } else {
      void syncM3uSourcesIntoOverrides(false);
    }
  }

  const tokenData = await getOrFetchCdnToken(force);
  const { liveChannels } = getMemoizedLiveChannels(tokenData, true);
  const overridesState = getManagedOverridesState();
  const proxyTicket = signClientToken({ scope: 'player-proxy', client: 'nelitv-app' }, 12 * 3600);

  const managed = CHANNELS_DATA.filter((ch) => isManagedAzamChannel(ch)).map((rawCh) => {
    const built = liveChannels.find((c) => c.id === rawCh.id) || buildLiveAzamChannelForApp(rawCh, tokenData, proxyTicket);
    const aliases = getChannelMatchAliases(rawCh);
    const directUrl = built.tokenizedUrl || built.streamUrl || '';
    const embedUrl = built.streamFormat === 'embed' ? (built.embedUrl || directUrl) : '';
    const proxyFallbackUrl =
      directUrl && built.streamFormat !== 'embed'
        ? `${PUBLIC_SITE_URL}/api/proxy-stream?url=${encodeURIComponent(directUrl)}&pt=${encodeURIComponent(proxyTicket)}&directSegments=1`
        : '';

    return {
      id: built.id,
      slug: built.slug,
      name: built.name,
      aliases,
      managedByServer: true,
      activeSource: (built as any).activeSource || (built.streamFormat === 'embed' ? 'embed' : 'default-cdn'),
      streamFormat: built.streamFormat,
      embedUrl,
      directUrl,
      streamUrl: directUrl,
      tokenizedUrl: directUrl,
      proxyStreamUrl: built.proxyStreamUrl || proxyFallbackUrl,
      proxyFallbackUrl,
      backupStreamUrls: (built as any).backupStreamUrls || [],
      preferProxy: Boolean(built.preferProxy),
      hasServerOverride: Boolean((built as any).hasServerOverride),
      drmScheme: built.drmScheme,
      clearKeys: built.clearKeys || null,
      drmInfo: built.drmInfo || null,
      isOnline: built.isOnline !== false,
      currentProgram: built.currentProgram || null,
      nextProgram: built.nextProgram || null
    };
  });

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Cache-Control',
    force || failedUrlParam ? 'no-store, max-age=0' : 'public, max-age=20, s-maxage=120, stale-while-revalidate=300'
  );

  res.json({
    success: true,
    server: 'NeliTv Managed Azam Resolver',
    mode: 'azam-only-overlay',
    packageName: 'app.nelitv.com',
    baseUrl: PUBLIC_SITE_URL,
    version: overridesState.version,
    updatedAt: overridesState.updatedAt,
    versionHash: `${overridesState.version}:${tokenData.cdnHost}:${tokenData.token.slice(0, 16)}`,
    token: tokenData.token,
    cdnHost: tokenData.cdnHost,
    exp: getSerializedExp(tokenData),
    neverExpires: tokenData.cdnHost.includes('cdn77.org'),
    m3uSyncedCount: overridesState.lastM3uMatchedCount || 0,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      Referer: `${PUBLIC_SITE_URL}/`,
      'X-Neli-Client': 'nelitv-app'
    },
    clearKeys: ALL_KNOWN_CLEAR_KEYS,
    totalManagedChannels: managed.length,
    channels: managed,
    proxyTemplate: `${PUBLIC_SITE_URL}/api/proxy-stream?url={encodedUrl}&pt=${encodeURIComponent(proxyTicket)}&directSegments=1`,
    timestamp: new Date().toISOString()
  });
});

// App runtime failure reporting -> puts broken URL in cooldown and immediately returns promoted backup for that channel
app.post(['/baynithalex/api/report-failure', '/api/v1/apps/nelitv/report-failure'], async (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const channelId = typeof req.body?.channelId === 'string' ? req.body.channelId.trim() : '';
  const failedUrl = typeof req.body?.failedUrl === 'string' ? req.body.failedUrl.trim() : '';
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : 'player-error';

  if (failedUrl) {
    recordStreamCandidateFailure(failedUrl, reason);
    cachedLiveChannelsMemo = null;
  }

  const tokenData = await getOrFetchCdnToken(true);
  const proxyTicket = signClientToken({ scope: 'player-proxy', client: 'nelitv-app' }, 12 * 3600);
  const targetCh = CHANNELS_DATA.find(
    (c) =>
      isManagedAzamChannel(c) &&
      (c.id === channelId ||
        getChannelRouteSlug(c) === channelId ||
        getChannelMatchAliases(c).includes(channelId.toLowerCase()))
  );

  if (!targetCh) {
    return res.json({ success: true, recorded: Boolean(failedUrl), nextChannel: null });
  }

  const rebuilt = buildLiveAzamChannelForApp(targetCh, tokenData, proxyTicket);
  return res.json({
    success: true,
    recorded: Boolean(failedUrl),
    nextChannel: {
      id: rebuilt.id,
      name: rebuilt.name,
      activeSource: (rebuilt as any).activeSource || 'default-cdn',
      streamFormat: rebuilt.streamFormat,
      directUrl: rebuilt.tokenizedUrl || rebuilt.streamUrl,
      proxyStreamUrl: rebuilt.proxyStreamUrl,
      clearKeys: rebuilt.clearKeys || null,
      backupStreamUrls: (rebuilt as any).backupStreamUrls || []
    }
  });
});

// Admin Portal Endpoints for Updating Azam Managed Links, Backups, M3U Auto-Sync & Global Token/Host Live
app.get('/api/portal/azam-overrides', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const token = extractPortalTokenFromReq(req);
  const verified = token ? verifyClientToken(token) : null;
  if (!verified || verified.scope !== 'nelitv-portal') {
    return res.status(401).json({ success: false, error: 'Unauthorized portal token' });
  }

  const ovState = getManagedOverridesState();
  const activeToken = await getOrFetchCdnToken(false);
  const proxyTicket = signClientToken({ scope: 'player-proxy', client: 'nelitv-app' }, 12 * 3600);
  const managedChannels = CHANNELS_DATA.filter((ch) => isManagedAzamChannel(ch)).map((ch) => {
    const built = buildLiveAzamChannelForApp(ch, activeToken, proxyTicket);
    return {
      id: ch.id,
      slug: getChannelRouteSlug(ch),
      name: ch.name,
      defaultStreamUrl: ch.streamUrl,
      defaultFormat: ch.streamFormat,
      defaultClearKeys: ch.clearKeys || null,
      activeResolvedUrl: built.tokenizedUrl || built.streamUrl,
      activeSource: (built as any).activeSource || 'default-cdn',
      syncedCount: (ovState.syncedCandidates[ch.id] || []).length,
      override: ovState.channelOverrides[ch.id] || null
    };
  });

  return res.json({
    success: true,
    state: ovState,
    activeToken,
    channels: managedChannels
  });
});

app.post('/api/portal/azam-overrides/global', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const token = extractPortalTokenFromReq(req);
  const verified = token ? verifyClientToken(token) : null;
  if (!verified || verified.scope !== 'nelitv-portal') {
    return res.status(401).json({ success: false, error: 'Unauthorized portal token' });
  }

  const globalCdnHost = typeof req.body?.globalCdnHost === 'string' ? req.body.globalCdnHost : '';
  const globalToken = typeof req.body?.globalToken === 'string' ? req.body.globalToken : '';
  const nextState = updateGlobalManagedOverride({ globalCdnHost, globalToken });
  cachedLiveChannelsMemo = null;
  return res.json({ success: true, state: nextState });
});

app.post('/api/portal/azam-overrides/m3u', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const token = extractPortalTokenFromReq(req);
  const verified = token ? verifyClientToken(token) : null;
  if (!verified || verified.scope !== 'nelitv-portal') {
    return res.status(401).json({ success: false, error: 'Unauthorized portal token' });
  }

  const rawSources = Array.isArray(req.body?.sources)
    ? req.body.sources
    : typeof req.body?.sourcesText === 'string'
    ? req.body.sourcesText.split(/\r?\n/)
    : [];
  updateM3uSyncSources(rawSources);
  const syncResult = await syncM3uSourcesIntoOverrides(true);
  cachedLiveChannelsMemo = null;
  return res.json({
    success: true,
    fetchedSources: syncResult.fetchedSources,
    matchedChannels: syncResult.matchedChannels,
    errors: syncResult.errors,
    state: syncResult.state
  });
});

app.post('/api/portal/azam-overrides/probe', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const token = extractPortalTokenFromReq(req);
  const verified = token ? verifyClientToken(token) : null;
  if (!verified || verified.scope !== 'nelitv-portal') {
    return res.status(401).json({ success: false, error: 'Unauthorized portal token' });
  }

  const activeToken = await getOrFetchCdnToken(false);
  const results = await probeAllManagedAzamChannels(
    (ch) => buildDefaultAzamChannelUrl(ch, activeToken),
    (u) => tokenizeManagedStreamUrl(u, activeToken)
  );
  cachedLiveChannelsMemo = null;
  return res.json({
    success: true,
    healthyCount: results.filter((r) => r.healthy).length,
    totalCount: results.length,
    results
  });
});

app.post('/api/portal/azam-overrides/channel', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const token = extractPortalTokenFromReq(req);
  const verified = token ? verifyClientToken(token) : null;
  if (!verified || verified.scope !== 'nelitv-portal') {
    return res.status(401).json({ success: false, error: 'Unauthorized portal token' });
  }

  const channelId = typeof req.body?.channelId === 'string' ? req.body.channelId.trim() : '';
  if (!channelId) {
    return res.status(400).json({ success: false, error: 'channelId is required' });
  }

  const clear = Boolean(req.body?.clear);
  const streamUrl = typeof req.body?.streamUrl === 'string' ? req.body.streamUrl.trim() : undefined;
  const backupUrls =
    req.body?.backupUrls === null
      ? null
      : Array.isArray(req.body?.backupUrls)
      ? req.body.backupUrls
      : typeof req.body?.backupUrlsText === 'string'
      ? req.body.backupUrlsText.split(/\r?\n/)
      : undefined;
  const rawFormat = req.body?.streamFormat;
  const streamFormat =
    rawFormat === 'dash' || rawFormat === 'hls' || rawFormat === 'mp4' ? rawFormat : undefined;
  const preferProxy =
    typeof req.body?.preferProxy === 'boolean'
      ? req.body.preferProxy
      : req.body?.preferProxy === null
      ? null
      : undefined;

  let clearKeys: Record<string, string> | null | undefined = undefined;
  if (req.body?.clearKeys === null) {
    clearKeys = null;
  } else if (req.body?.clearKeys && typeof req.body.clearKeys === 'object') {
    clearKeys = req.body.clearKeys;
  }

  const nextState = upsertChannelManagedOverride({
    channelId,
    streamUrl,
    backupUrls,
    streamFormat,
    clearKeys,
    preferProxy,
    clear
  });
  cachedLiveChannelsMemo = null;
  return res.json({ success: true, state: nextState });
});

// 1.1b NeliSport (app.nelisport.com) Server-Driven Config, Sports Feed & Zero-Update Bootstrap Endpoint
app.get(['/api/v1/apps/nelisport/config', '/baynithalex/api/nelisport'], async (req: Request, res: Response) => {
  const force = req.query.refresh === 'true' || req.query.fresh === '1';
  const includeOffline = req.query.includeOffline === '1' || req.query.all === '1';
  const tokenData = await getOrFetchCdnToken(force);
  const { liveChannels, appJson } = getMemoizedLiveChannels(tokenData, includeOffline);
  const parsedApp = JSON.parse(appJson);

  const isSportsChannel = (ch: any) =>
    Array.isArray(ch.category) &&
    ch.category.some((c: string) => /sport|mpira|football|soccer/i.test(String(c)));

  const sportsChannels = liveChannels.filter(isSportsChannel);
  const entertainmentChannels = liveChannels.filter((ch) => !isSportsChannel(ch));

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Cache-Control',
    force ? 'no-store, max-age=0' : 'public, max-age=30, s-maxage=300, stale-while-revalidate=900'
  );

  res.json({
    success: true,
    app: {
      name: 'NeliSport',
      packageName: 'app.nelisport.com',
      appIds: {
        mobile: 'nelisport-android',
        smartTv: 'nelisport-tv',
        web: 'nelisport-web'
      }
    },
    baseUrl: PUBLIC_SITE_URL,
    remoteConfig: {
      maintenanceMode: false,
      maintenanceMessage: null,
      minSupportedVersionCode: 1,
      latestVersionCode: 1,
      latestVersionName: '1.0.0',
      forceUpdate: false,
      updateApkUrl: `${PUBLIC_SITE_URL}/download`,
      announcement: null,
      featureFlags: {
        liveTv: true,
        sportsFirst: true,
        audioOnlyMode: true,
        matchdaySpotlight: true,
        smartTvFreeMode: true,
        voiceAiEnabled: true,
        moviesEnabled: true
      },
      uiSections: [
        {
          id: 'live_sports',
          titleSw: 'Michezo Mubashara (Live Sports)',
          titleEn: 'Live Sports',
          layout: 'spotlight-row',
          channelIds: sportsChannels.map((c) => c.id)
        },
        {
          id: 'all_channels',
          titleSw: 'Vituo Vingine Live',
          titleEn: 'More Live TV',
          layout: 'grid',
          channelIds: entertainmentChannels.map((c) => c.id)
        }
      ]
    },
    token: parsedApp.token,
    cdnHost: parsedApp.cdnHost,
    exp: parsedApp.exp,
    expiresAt: parsedApp.expiresAt,
    neverExpires: parsedApp.neverExpires,
    playerConfig: parsedApp.playerConfig,
    headers: {
      ...parsedApp.headers,
      'X-Neli-Client': 'nelisport-app'
    },
    clearKeys: parsedApp.clearKeys,
    totalChannels: liveChannels.length,
    totalSportsChannels: sportsChannels.length,
    sportsChannels,
    channels: liveChannels,
    endpoints: {
      config: `${PUBLIC_SITE_URL}/api/v1/apps/nelisport/config`,
      nelisportSync: `${PUBLIC_SITE_URL}/baynithalex/api/nelisport`,
      appSync: `${PUBLIC_SITE_URL}/baynithalex/api/app`,
      channels: `${PUBLIC_SITE_URL}/baynithalex/api/channels`,
      cdnToken: `${PUBLIC_SITE_URL}/baynithalex/api/cdn-token`,
      healthCheck: `${PUBLIC_SITE_URL}/api/channels/health`,
      proxyStream: `${PUBLIC_SITE_URL}/api/proxy-stream`,
      voiceAi: `${PUBLIC_SITE_URL}/v1/neli-ai/command`
    },
    timestamp: new Date().toISOString()
  });
});

// 1.2 Fast Live CDN Token Endpoint (Direct access for NeliTv App, Client VideoPlayer & Browser Verification)
app.get(['/baynithalex/api/cdn-token', '/baynithalex/api/token'], async (req: Request, res: Response) => {
  const force = req.query.refresh === 'true' || req.query.fresh === '1';
  const excludeProvider = typeof req.query.excludeProvider === 'string' ? req.query.excludeProvider.trim() : '';
  const tokenData = await getOrFetchCdnToken(force, excludeProvider);
  const exposedExp = getSerializedExp(tokenData);
  const isPermanent = tokenData.cdnHost.includes('cdn77.org');
  res.setHeader(
    'Cache-Control',
    force ? 'no-store, max-age=0' : 'public, max-age=30, s-maxage=300, stale-while-revalidate=900'
  );
  res.json({
    success: true,
    server: 'NeliTv Server',
    token: tokenData.token,
    cdnHost: tokenData.cdnHost,
    exp: exposedExp,
    expiresAt: new Date(exposedExp * 1000).toISOString(),
    neverExpires: isPermanent,
    source: tokenData.source,
    upstreamProvider: tokenData.upstreamProvider,
    provider: 'NeliTv Server',
    refreshIntervalSeconds: isPermanent ? 3600 : 45
  });
});

// Dynamic allowlist covering every channel CDN host in CHANNELS_DATA + permanent DASH origins
const ALLOWED_PROXY_DOMAINS = Array.from(
  new Set([
    'cdn77.org',
    'azamtvltd.co.tz',
    'streamzone.fun',
    'zapitv.com',
    'skygo.mn',
    'cloudfront.net',
    'akamaized.net',
    'warnermediacdn.com',
    'castr.net',
    'amagi.tv',
    'wurl.com',
    'amazonaws.com',
    'brightcove.com',
    'persiana.live',
    'bozztv.com',
    'smartplaytv.in',
    'aynaott.com',
    'cinerama.uz',
    'mangomolo.com',
    'freevisiontv.co.za',
    'wowza.com',
    'srvif.com',
    'boldmss.com',
    'wns.live',
    ...CHANNELS_DATA.flatMap((c) => {
      try {
        return c.streamUrl ? [new URL(c.streamUrl).hostname] : [];
      } catch {
        return [];
      }
    })
  ])
);

// Proxy relay signing & codec/DRM normalization helpers for Web, Android App & Android TV
const PROXY_RELAY_HMAC_SECRET = process.env.NELI_PROXY_SECRET || NELI_API_KEY;

function resolveProxyPublicOrigin(req: Request): string {
  const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  const forwardedProto = (req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  if (host) {
    const hostOnly = host.split(':')[0].toLowerCase();
    const isLoopback = hostOnly === 'localhost' || hostOnly === '127.0.0.1' || hostOnly === '[::1]';
    const proto = !isLoopback ? 'https' : forwardedProto === 'https' ? 'https' : req.protocol || 'http';
    return `${proto}://${host}`;
  }
  return PUBLIC_SITE_URL;
}

function createSignedProxyDirToken(baseDir: string, pt?: string): string {
  const payload = JSON.stringify({ d: baseDir, pt: pt || '' });
  const encoded = Buffer.from(payload, 'utf8').toString('base64url');
  const sig = nodeCrypto
    .createHmac('sha256', PROXY_RELAY_HMAC_SECRET)
    .update(encoded)
    .digest('base64url')
    .slice(0, 16);
  return `${encoded}.${sig}`;
}

function verifySignedProxyDirToken(token: string): { dir: string; pt: string } | null {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = nodeCrypto
      .createHmac('sha256', PROXY_RELAY_HMAC_SECRET)
      .update(encoded)
      .digest('base64url')
      .slice(0, 16);
    if (sig.length !== expectedSig.length) return null;
    if (!nodeCrypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!decoded?.d || typeof decoded.d !== 'string') return null;
    return { dir: decoded.d, pt: typeof decoded.pt === 'string' ? decoded.pt : '' };
  } catch {
    return null;
  }
}

function isAllowedUpstreamHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (isCustomOverrideHostAllowed(lower)) {
    return true;
  }
  return ALLOWED_PROXY_DOMAINS.some(
    (domain) => lower === domain || lower.endsWith('.' + domain) || lower.includes(domain)
  );
}

function isProxyRequestAuthorized(req: Request, hasValidRelayToken = false): boolean {
  const isBrowserAddressBarNav =
    req.get('sec-fetch-mode') === 'navigate' &&
    req.get('sec-fetch-dest') === 'document';
  if (isBrowserAddressBarNav) return false;

  const secFetchSite = req.get('sec-fetch-site') || '';
  const referer = req.get('referer') || req.get('origin') || '';
  const host = req.get('host') || '';
  const pt = typeof req.query.pt === 'string' ? req.query.pt : '';
  const validTicket = pt ? verifyClientToken(pt) : null;
  const reqApiKey = extractApiKeyFromReq(req);
  const clientHeader = (req.get('X-Neli-Client') || '').toLowerCase();
  const userAgent = (req.get('user-agent') || '').toLowerCase();
  const isNeliAppClient =
    clientHeader === 'nelitv-app' ||
    clientHeader === 'nelitv-web' ||
    clientHeader === 'nelisport-app' ||
    clientHeader === 'nelisport-tv' ||
    req.query.app === 'nelitv' ||
    req.query.app === 'nelisport' ||
    reqApiKey === NELI_API_KEY ||
    Boolean(reqApiKey && getDeveloperByApiKey(reqApiKey)) ||
    /nelitv|nelisport|exoplayer|media3|dalvik|okhttp|cronet|dart|flutter|android|ktor|retrofit|lavf|vlc|applecoremedia|tizen|webos|smarttv|googletv|bravia/i.test(userAgent);

  return Boolean(
    hasValidRelayToken ||
    (validTicket && validTicket.scope === 'player-proxy') ||
    isNeliAppClient ||
    secFetchSite === 'same-origin' ||
    secFetchSite === 'same-site' ||
    referer.includes('nelitv.ai.studio') ||
    referer.includes('nelisport.com') ||
    referer.includes('.ai.studio') ||
    referer.includes('.run.app') ||
    referer.includes('localhost') ||
    (host && referer.includes(host)) ||
    !req.headers.accept?.includes('text/html')
  );
}

async function fetchUpstreamWithAutoHeal(
  targetUrl: string,
  method: string,
  rangeHeader?: string
): Promise<{ response: globalThis.Response; activeUrl: string }> {
  const headers: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept': '*/*'
  };
  if (rangeHeader) {
    headers['Range'] = rangeHeader;
  }

  const doFetchOnce = async (
    urlToFetch: string,
    timeoutMs = 8500,
    extraHeaders?: Record<string, string>
  ) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(urlToFetch, {
        method: method === 'HEAD' ? 'HEAD' : 'GET',
        headers: extraHeaders ? { ...headers, ...extraHeaders } : headers,
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }
  };

  const doFetchWithRetries = async (
    urlToFetch: string,
    extraHeaders?: Record<string, string>
  ): Promise<globalThis.Response> => {
    let lastErr: any = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const resp = await doFetchOnce(urlToFetch, attempt === 0 ? 8000 : 9500, extraHeaders);
        if (resp.ok || (resp.status >= 400 && resp.status < 500 && resp.status !== 429 && resp.status !== 408)) {
          return resp;
        }
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, attempt === 0 ? 180 : 420));
          continue;
        }
        return resp;
      } catch (err: any) {
        lastErr = err;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, attempt === 0 ? 180 : 420));
        }
      }
    }
    throw lastErr || new Error('Upstream fetch failed');
  };

  let activeUrl = targetUrl;
  let response: globalThis.Response | null = null;
  let initialErr: any = null;

  try {
    response = await doFetchWithRetries(activeUrl);
  } catch (err: any) {
    initialErr = err;
  }

  const parsed = new URL(targetUrl);
  const failedStatus = !response || response.status === 401 || response.status === 403 || response.status === 429 || response.status >= 500;

  // Bidirectional Azam Failover: azamtvltd <-> cdn77.org
  if (failedStatus && parsed.hostname.includes('azamtvltd.co.tz')) {
    try {
      const cleanPath = parsed.pathname.replace(/^\/tok_[^/]+/, '');
      const cdn77Url = `${PERMANENT_CDN77_HOST}${cleanPath}${parsed.search}`;
      const r2 = await doFetchWithRetries(cdn77Url);
      if (r2.ok || !response) {
        activeUrl = cdn77Url;
        response = r2;
      }
    } catch {}
  } else if (failedStatus && parsed.hostname.includes('cdn77.org')) {
    try {
      const backupData = await getOrFetchCdnToken(true, 'cdn77');
      if (backupData.cdnHost.includes('azamtvltd') && backupData.token.includes('.')) {
        const cleanPath = parsed.pathname.replace(/^\/tok_[^/]+/, '');
        const backupUrl = `${backupData.cdnHost.replace(/\/+$/, '')}/tok_${backupData.token}${cleanPath}${parsed.search}`;
        const r2 = await doFetchWithRetries(backupUrl);
        if (r2.ok || !response) {
          activeUrl = backupUrl;
          response = r2;
        }
      }
    } catch {}
  } else if (response && response.status === 403) {
    // Hotlink-protected HLS/DASH origins often accept a same-origin Referer + Origin
    try {
      const r2 = await doFetchOnce(activeUrl, 6500, {
        Referer: `${parsed.origin}/`,
        Origin: parsed.origin
      });
      if (r2.ok) {
        response = r2;
      }
    } catch {}
  }

  // If still failing, check multi-link backups & M3U-synced candidates for any matching managed Azam channel
  const stillFailed = !response || response.status === 401 || response.status === 403 || response.status === 404 || response.status === 429 || response.status >= 500;
  if (stillFailed && /\.(?:mpd|m3u8|mp4)(?:\?|$)/i.test(targetUrl)) {
    recordStreamCandidateFailure(activeUrl, `HTTP ${response?.status ?? 0}`);
    const ovState = getManagedOverridesState();
    const tokenData = await getOrFetchCdnToken(false);
    const matchedCh = CHANNELS_DATA.find((ch) => {
      if (!isManagedAzamChannel(ch)) return false;
      const ov = ovState.channelOverrides[ch.id];
      const synced = ovState.syncedCandidates[ch.id] || [];
      const defaultU = buildDefaultAzamChannelUrl(ch, tokenData);
      const urls = [ov?.streamUrl, ...(ov?.backupUrls || []), ...synced.map((s) => s.url), defaultU, ch.streamUrl].filter(Boolean) as string[];
      return urls.some((u) => u === targetUrl || activeUrl.includes(u) || (getChannelRouteSlug(ch) && targetUrl.toLowerCase().includes(getChannelRouteSlug(ch).replace(/-/g, ''))));
    });

    if (matchedCh) {
      const candidates = getOrderedCandidatesForChannel(
        matchedCh,
        buildDefaultAzamChannelUrl(matchedCh, tokenData),
        matchedCh.streamFormat,
        (u) => tokenizeManagedStreamUrl(u, tokenData)
      );
      for (const cand of candidates) {
        if (cand.url === targetUrl || cand.url === activeUrl) continue;
        try {
          const rBackup = await doFetchWithRetries(cand.url);
          if (rBackup.ok) {
            recordStreamCandidateHealthy(cand.url, rBackup.status);
            activeUrl = cand.url;
            response = rBackup;
            cachedLiveChannelsMemo = null;
            break;
          } else {
            recordStreamCandidateFailure(cand.url, `HTTP ${rBackup.status}`);
          }
        } catch {
          recordStreamCandidateFailure(cand.url, 'network-error');
        }
      }
    }
  } else if (response && response.ok && /\.(?:mpd|m3u8|mp4)(?:\?|$)/i.test(activeUrl)) {
    recordStreamCandidateHealthy(activeUrl, response.status);
  }

  if (!response) {
    throw initialErr || new Error('All upstream origins unavailable');
  }

  return { response, activeUrl };
}

/**
 * Normalizes ClearKey-backed DASH MPDs for maximum compatibility across Web (Shaka),
 * Android App (ExoPlayer / Media3), and Android TV:
 * - Removes unlicensed Microsoft PlayReady / Nagra PRM / Widevine ContentProtection nodes
 *   while preserving standard MPEG-DASH cenc + injecting W3C ClearKey UUID.
 * - Strips fragmented wvtt MP4 subtitle AdaptationSets (which cause 96% / MediaCodec stalls on AzamOne & AzamTwo).
 * - Injects clean path-based HTTPS <BaseURL> so relative segment templates work seamlessly.
 */
function normalizeDashMpdForPlayback(
  rawXml: string,
  baseUrlForSegments: string,
  options: { raw?: boolean; keepSubtitles?: boolean } = {}
): string {
  let xml = rawXml;

  if (!options.raw && /cenc:default_KID=/i.test(xml)) {
    // Strip unlicensed PlayReady (9a04f079...), Nagra PRM (adb41c24...), and Widevine (edef8ba9...) blocks
    xml = xml
      .replace(
        /<ContentProtection\b[^>]*schemeIdUri="urn:uuid:(?:9a04f079-9840-4286-ab92-e65be0885f95|adb41c24-2dbf-4a6d-958b-4457c0d27b95|edef8ba9-79d6-4ace-a3c8-27dcd51d21ed)"[^>]*>[\s\S]*?<\/ContentProtection>/gi,
        ''
      )
      .replace(
        /<ContentProtection\b[^>]*schemeIdUri="urn:uuid:(?:9a04f079-9840-4286-ab92-e65be0885f95|adb41c24-2dbf-4a6d-958b-4457c0d27b95|edef8ba9-79d6-4ace-a3c8-27dcd51d21ed)"[^>]*\/>/gi,
        ''
      );

    // Ensure standard W3C ClearKey ContentProtection UUID is present alongside cenc
    if (!xml.includes('e2719d58-a985-b3c9-781a-b030af78d30e')) {
      xml = xml.replace(
        /(<ContentProtection\b[^>]*schemeIdUri="urn:mpeg:dash:mp4protection:2011"[^>]*\/>)/gi,
        '$1<ContentProtection schemeIdUri="urn:uuid:e2719d58-a985-b3c9-781a-b030af78d30e" value="ClearKey"/>'
      );
    }
  }

  // Strip wvtt MP4 subtitle AdaptationSet (known stall/codec issue on AzamOne & AzamTwo in ExoPlayer/WebView)
  if (!options.raw && !options.keepSubtitles) {
    xml = xml.replace(
      /<AdaptationSet\b[^>]*\bcontentType="text"[^>]*>[\s\S]*?<\/AdaptationSet>/gi,
      (block) => (/codecs="wvtt"|dfxp_/i.test(block) ? '' : block)
    );
  }

  // Replace or inject <BaseURL> cleanly under <MPD>
  if (/<BaseURL>[\s\S]*?<\/BaseURL>/i.test(xml)) {
    xml = xml.replace(/<BaseURL>[\s\S]*?<\/BaseURL>/i, `<BaseURL>${baseUrlForSegments}</BaseURL>`);
  } else {
    xml = xml.replace(/<MPD([^>]*)>/i, `<MPD$1>\n  <BaseURL>${baseUrlForSegments}</BaseURL>`);
  }

  return xml;
}

// 1.5a Path-based DASH/Media Segment Relay (Used by normalized <BaseURL> for Web, Android App & TV)
app.all('/api/proxy-relay/:dirToken/*', async (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type, X-Neli-Cache');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const parsedToken = verifySignedProxyDirToken(req.params.dirToken);
  if (!parsedToken) {
    return res.status(403).json({ error: 'Invalid proxy relay token' });
  }

  if (!isProxyRequestAuthorized(req, true)) {
    return res.status(403).json({ error: 'Access denied' });
  }

  try {
    const relPath = req.params[0] || '';
    const qsIdx = req.originalUrl.indexOf('?');
    const qs = qsIdx !== -1 ? req.originalUrl.slice(qsIdx) : '';
    const targetUrl = new URL(relPath + qs, parsedToken.dir).toString();
    const parsedTarget = new URL(targetUrl);

    if (!isAllowedUpstreamHost(parsedTarget.hostname)) {
      return res.status(403).json({ error: 'Host not allowed' });
    }

    const rangeHeader = req.headers.range as string | undefined;
    if (req.method === 'GET' && !rangeHeader) {
      const segKey = `relay:${targetUrl}`;
      const cachedEntry = segmentEdgeCache.get(segKey);
      if (cachedEntry) {
        res.status(cachedEntry.status);
        if (cachedEntry.contentType) res.setHeader('Content-Type', cachedEntry.contentType);
        res.setHeader('Content-Length', String(cachedEntry.bytes));
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'public, max-age=15');
        res.setHeader('X-Neli-Cache', 'hit');
        return res.send(cachedEntry.buffer);
      }

      segmentEdgeCache.misses += 1;
      const { response } = await fetchUpstreamWithAutoHeal(targetUrl, 'GET');
      if (!response.ok) {
        return res.status(response.status).json({ error: `Proxy relay failed: Upstream segment HTTP ${response.status}` });
      }
      res.status(response.status);
      const ctype = response.headers.get('content-type') || 'video/mp4';
      res.setHeader('Content-Type', ctype);
      const contentLength = response.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      const acceptRanges = response.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      res.setHeader('Cache-Control', 'public, max-age=15');
      res.setHeader('X-Neli-Cache', 'miss');

      if (!response.body) {
        return res.end();
      }
      // Stream immediately byte-for-byte (zero buffering wait) while teeing chunks <= 2.5MB into edge cache
      // @ts-ignore
      const nodeStream = Readable.fromWeb(response.body);
      const chunks: Buffer[] = [];
      let totalTeeBytes = 0;
      let abortTee = false;
      nodeStream.on('data', (chunk: Buffer) => {
        if (abortTee) return;
        totalTeeBytes += chunk.length;
        if (totalTeeBytes > 2.5 * 1024 * 1024) {
          abortTee = true;
          chunks.length = 0;
        } else {
          chunks.push(chunk);
        }
      });
      nodeStream.on('end', () => {
        if (!abortTee && totalTeeBytes > 0) {
          segmentEdgeCache.set(segKey, Buffer.concat(chunks), ctype, response.status);
        }
      });
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      req.on('close', () => {
        try { nodeStream.destroy(); } catch {}
      });
      return nodeStream.pipe(res);
    }

    const { response } = await fetchUpstreamWithAutoHeal(targetUrl, req.method, rangeHeader);

    res.status(response.status);
    const contentType = response.headers.get('content-type') || '';
    if (contentType) res.setHeader('Content-Type', contentType);
    const contentLength = response.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const contentRange = response.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);
    const acceptRanges = response.headers.get('accept-ranges');
    if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);

    if (req.method === 'HEAD') {
      return res.end();
    }

    if (response.body) {
      // @ts-ignore
      Readable.fromWeb(response.body).pipe(res);
    } else {
      res.end();
    }
  } catch (err: any) {
    console.warn('[Proxy relay error]:', err.message);
    if (!res.headersSent) {
      res.status(err?.upstreamStatus || 502).json({ error: 'Proxy relay failed: ' + err.message });
    }
  }
});

// 1.5 Streaming Proxy (Supports NeliTv Web Player, Official NeliTv APK & ExoPlayer/Media3/Android TV)
app.all('/api/proxy-stream', async (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type, X-Neli-Cache');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (!isProxyRequestAuthorized(req, false)) {
    return res.status(403).json({
      success: false,
      error: 'Access denied. Media streams are only accessible inside the official NeliTv Player or NeliTv App.',
      playerUrl: `${PUBLIC_SITE_URL}/`
    });
  }

  const targetUrl = req.query.url as string;
  if (!targetUrl) {
    return res.status(400).json({ error: 'Missing target url parameter' });
  }

  try {
    const parsed = new URL(targetUrl);
    if (!isAllowedUpstreamHost(parsed.hostname)) {
      return res.status(403).json({ error: 'Host not allowed' });
    }

    const proxyOrigin = resolveProxyPublicOrigin(req);
    const pt = typeof req.query.pt === 'string' ? req.query.pt : '';
    const ptParam = pt ? `&pt=${encodeURIComponent(pt)}` : '&app=nelitv';
    const lowerUrl = targetUrl.toLowerCase();
    const looksLikeMpd = lowerUrl.includes('.mpd');
    const looksLikeHls = lowerUrl.includes('.m3u8');
    const forceProxySegments = req.query.proxySegments === '1';
    const forceDirectSegments = req.query.directSegments === '1';
    const manifestCacheKey = `${proxyOrigin}|${ptParam}|${forceProxySegments ? 'ps1' : forceDirectSegments ? 'ds1' : 'auto'}|${req.query.raw === '1' ? 'raw1' : 'raw0'}|${targetUrl}`;

    if (req.method === 'GET' && (looksLikeMpd || looksLikeHls)) {
      const cachedFresh = manifestEdgeCache.getFresh(manifestCacheKey);
      if (cachedFresh) {
        res.setHeader('Content-Type', cachedFresh.contentType);
        res.setHeader('Cache-Control', 'no-store, max-age=0');
        res.setHeader('X-Neli-Cache', 'hit');
        return res.status(200).send(cachedFresh.body);
      }

      const cachedNegativeStatus = manifestEdgeCache.getNegative(manifestCacheKey);
      if (cachedNegativeStatus) {
        const staleFallback = manifestEdgeCache.getStaleFallback(manifestCacheKey);
        if (staleFallback) {
          res.setHeader('Content-Type', staleFallback.contentType);
          res.setHeader('Cache-Control', 'no-store, max-age=0');
          res.setHeader('X-Neli-Cache', 'stale-fallback');
          return res.status(200).send(staleFallback.body);
        }
        res.setHeader('Cache-Control', 'no-store, max-age=0');
        res.setHeader('X-Neli-Cache', 'negative-hit');
        return res.status(cachedNegativeStatus).json({
          success: false,
          error: 'Upstream stream temporarily unavailable',
          upstreamStatus: cachedNegativeStatus
        });
      }

      try {
        const entry = await manifestEdgeCache.coalesce(manifestCacheKey, async () => {
          const { response, activeUrl: activeTargetUrl } = await fetchUpstreamWithAutoHeal(targetUrl, 'GET');
          if (!response.ok) {
            const ttl = response.status >= 400 && response.status < 500 ? 15000 : 5000;
            manifestEdgeCache.setNegative(manifestCacheKey, response.status, ttl);
            throw Object.assign(new Error(`Upstream manifest HTTP ${response.status}`), {
              upstreamStatus: response.status,
              expectedUpstreamHttp: true
            });
          }
          const contentType = response.headers.get('content-type') || '';
          const isMpdManifest = contentType.includes('dash+xml') || activeTargetUrl.toLowerCase().includes('.mpd');
          const isHlsManifest =
            contentType.includes('mpegurl') ||
            contentType.includes('x-mpegurl') ||
            activeTargetUrl.toLowerCase().includes('.m3u8');

          const rawText = await response.text();
          if (isMpdManifest) {
            const baseDir = activeTargetUrl.substring(0, activeTargetUrl.lastIndexOf('/') + 1);
            const isCorsFriendlyCdn =
              activeTargetUrl.includes('cdn77.org') || activeTargetUrl.includes('azamtvltd');
            const useDirectSegments = !forceProxySegments && (forceDirectSegments || isCorsFriendlyCdn);
            const segmentBaseUrl = useDirectSegments
              ? baseDir
              : `${proxyOrigin}/api/proxy-relay/${createSignedProxyDirToken(baseDir, pt)}/`;
            const normalized = normalizeDashMpdForPlayback(rawText, segmentBaseUrl, {
              raw: req.query.raw === '1',
              keepSubtitles: req.query.keepSubtitles === '1'
            });
            return manifestEdgeCache.set(manifestCacheKey, normalized, 'application/dash+xml; charset=utf-8');
          }

          if (isHlsManifest || rawText.includes('#EXTM3U')) {
            const baseOriginUrl = response.url || activeTargetUrl;
            const makeProxyUrl = (absOrRel: string): string => {
              try {
                const resolved = new URL(absOrRel, baseOriginUrl).toString();
                return `${proxyOrigin}/api/proxy-stream?url=${encodeURIComponent(resolved)}${ptParam}`;
              } catch {
                return absOrRel;
              }
            };
            const rewritten = rawText
              .split(/\r?\n/)
              .map((line) => {
                const trimmed = line.trim();
                if (!trimmed) return line;
                if (trimmed.startsWith('#')) {
                  return line.replace(/URI="([^"]+)"/gi, (_m, rel) => `URI="${makeProxyUrl(rel)}"`);
                }
                return makeProxyUrl(trimmed);
              })
              .join('\n');
            return manifestEdgeCache.set(manifestCacheKey, rewritten, 'application/vnd.apple.mpegurl; charset=utf-8');
          }

          return null;
        });

        if (entry) {
          res.setHeader('Content-Type', entry.contentType);
          res.setHeader('Cache-Control', 'no-store, max-age=0');
          res.setHeader('X-Neli-Cache', 'miss');
          return res.status(200).send(entry.body);
        }
      } catch (manifestErr: any) {
        const staleFallback = manifestEdgeCache.getStaleFallback(manifestCacheKey);
        if (staleFallback) {
          res.setHeader('Content-Type', staleFallback.contentType);
          res.setHeader('Cache-Control', 'no-store, max-age=0');
          res.setHeader('X-Neli-Cache', 'stale-fallback');
          return res.status(200).send(staleFallback.body);
        }
        if (manifestErr?.expectedUpstreamHttp && manifestErr?.upstreamStatus) {
          res.setHeader('Cache-Control', 'no-store, max-age=0');
          return res.status(manifestErr.upstreamStatus).json({
            success: false,
            error: 'Upstream stream temporarily unavailable',
            upstreamStatus: manifestErr.upstreamStatus
          });
        }
        throw manifestErr;
      }
    }

    const rangeHeader = req.headers.range as string | undefined;
    if (req.method === 'GET' && !rangeHeader && !looksLikeMpd && !looksLikeHls) {
      const segKey = `seg:${targetUrl}`;
      const cachedSeg = segmentEdgeCache.get(segKey);
      if (cachedSeg) {
        res.status(cachedSeg.status);
        if (cachedSeg.contentType) res.setHeader('Content-Type', cachedSeg.contentType);
        res.setHeader('Content-Length', String(cachedSeg.bytes));
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'public, max-age=15');
        res.setHeader('X-Neli-Cache', 'hit');
        return res.send(cachedSeg.buffer);
      }

      segmentEdgeCache.misses += 1;
      const { response } = await fetchUpstreamWithAutoHeal(targetUrl, 'GET');
      if (!response.ok) {
        return res.status(response.status).json({ error: `Upstream segment HTTP ${response.status}` });
      }
      res.status(response.status);
      const ctype = response.headers.get('content-type') || 'application/octet-stream';
      res.setHeader('Content-Type', ctype);
      const contentLength = response.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      const acceptRanges = response.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      res.setHeader('Cache-Control', 'public, max-age=15');
      res.setHeader('X-Neli-Cache', 'miss');

      if (!response.body) {
        return res.end();
      }
      // @ts-ignore
      const nodeStream = Readable.fromWeb(response.body);
      const chunks: Buffer[] = [];
      let totalTeeBytes = 0;
      let abortTee = false;
      nodeStream.on('data', (chunk: Buffer) => {
        if (abortTee) return;
        totalTeeBytes += chunk.length;
        if (totalTeeBytes > 2.5 * 1024 * 1024) {
          abortTee = true;
          chunks.length = 0;
        } else {
          chunks.push(chunk);
        }
      });
      nodeStream.on('end', () => {
        if (!abortTee && totalTeeBytes > 0) {
          segmentEdgeCache.set(segKey, Buffer.concat(chunks), ctype, response.status);
        }
      });
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      req.on('close', () => {
        try { nodeStream.destroy(); } catch {}
      });
      return nodeStream.pipe(res);
    }

    const { response, activeUrl: activeTargetUrl } = await fetchUpstreamWithAutoHeal(
      targetUrl,
      req.method,
      rangeHeader
    );

    res.status(response.status);

    const contentType = response.headers.get('content-type') || '';
    const isMpdManifest = contentType.includes('dash+xml') || activeTargetUrl.toLowerCase().includes('.mpd');
    const isHlsManifest =
      contentType.includes('mpegurl') ||
      contentType.includes('x-mpegurl') ||
      activeTargetUrl.toLowerCase().includes('.m3u8');

    if (isMpdManifest) {
      res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');
    } else if (isHlsManifest) {
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    } else if (contentType) {
      res.setHeader('Content-Type', contentType);
    }

    if (!isMpdManifest && !isHlsManifest) {
      const contentLength = response.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
    }
    const contentRange = response.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);
    const acceptRanges = response.headers.get('accept-ranges');
    if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);

    if (req.method === 'HEAD') {
      return res.end();
    }

    if (isMpdManifest) {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      const rawText = await response.text();
      const baseDir = activeTargetUrl.substring(0, activeTargetUrl.lastIndexOf('/') + 1);
      const isCorsFriendlyCdn =
        activeTargetUrl.includes('cdn77.org') || activeTargetUrl.includes('azamtvltd');
      const useDirectSegments = !forceProxySegments && (forceDirectSegments || isCorsFriendlyCdn);
      const segmentBaseUrl = useDirectSegments
        ? baseDir
        : `${proxyOrigin}/api/proxy-relay/${createSignedProxyDirToken(baseDir, pt)}/`;

      const normalized = normalizeDashMpdForPlayback(rawText, segmentBaseUrl, {
        raw: req.query.raw === '1',
        keepSubtitles: req.query.keepSubtitles === '1'
      });
      return res.send(normalized);
    }

    if (isHlsManifest) {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      const rawText = await response.text();
      const baseOriginUrl = response.url || activeTargetUrl;
      const makeProxyUrl = (absOrRel: string): string => {
        try {
          const resolved = new URL(absOrRel, baseOriginUrl).toString();
          return `${proxyOrigin}/api/proxy-stream?url=${encodeURIComponent(resolved)}${ptParam}`;
        } catch {
          return absOrRel;
        }
      };

      const rewritten = rawText
        .split(/\r?\n/)
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          if (trimmed.startsWith('#')) {
            return line.replace(/URI="([^"]+)"/gi, (_m, rel) => `URI="${makeProxyUrl(rel)}"`);
          }
          return makeProxyUrl(trimmed);
        })
        .join('\n');
      return res.send(rewritten);
    }

    if (response.body) {
      // @ts-ignore
      Readable.fromWeb(response.body).pipe(res);
    } else {
      res.end();
    }
  } catch (err: any) {
    if (!err?.expectedUpstreamHttp) {
      console.info('[Proxy stream unavailable]:', err?.message || 'Upstream unavailable');
    }
    if (!res.headersSent) {
      res.status(err?.upstreamStatus || 502).json({
        success: false,
        error: 'Upstream stream temporarily unavailable'
      });
    }
  }
});

// 2. Pricing Plans (Vifurushi)
app.get('/api/vifurushi', (_req: Request, res: Response) => {
  res.json({
    success: true,
    data: VIFURUSHI_PLANS
  });
});

// 2.5 Secure Subscription Check for Client (Supports both /check and /status)
app.get(['/api/subscription/check', '/api/subscription/status'], async (req: Request, res: Response) => {
  const phone = typeof req.query.phone === 'string' ? req.query.phone.trim() : '';
  const email = typeof req.query.email === 'string' ? req.query.email.trim() : '';
  const identifier = phone || email;

  if (!identifier) {
    return res.json({ success: true, active: false, subscription: null });
  }

  // Support 10 Free VIP Accounts (user1@login.com to user10@login.com)
  if (isFreeAccountEmail(identifier)) {
    return res.json({
      success: true,
      active: true,
      subscription: {
        email: identifier,
        phone_number: identifier,
        plan_id: 'free_vip_lifetime',
        plan_name: FREE_PLAN_NAME,
        premium_status: 'active',
        expires_at: FREE_EXPIRATION_LIFETIME
      }
    });
  }

  try {
    let activeSub = await querySupabaseSubscription(identifier);
    const now = Date.now();

    if (!activeSub && phone) {
      const cleanP = normalizePhone(phone);
      const local = usersStore[cleanP];
      if (local && local.isSubscribed && local.subscriptionExpiresAt && new Date(local.subscriptionExpiresAt).getTime() > now) {
        activeSub = {
          phone_number: cleanP,
          user_email: email || undefined,
          plan_id: local.subscriptionPlan || 'plan_1day',
          premium_status: 'active',
          expires_at: local.subscriptionExpiresAt
        };
      }
    }

    const isActive = Boolean(
      activeSub &&
      activeSub.expires_at &&
      (activeSub.premium_status === 'active' || (activeSub.premium_status && activeSub.premium_status.toLowerCase() !== 'expired')) &&
      new Date(activeSub.expires_at).getTime() > now
    );

    return res.json({
      success: true,
      active: isActive,
      subscription: isActive ? activeSub : null
    });
  } catch (err: any) {
    return res.json({ success: false, active: false, subscription: null, error: err.message });
  }
});

// 2.6 Secure Subscription Save / Sync for Client (Strictly requires verified completed orderId)
app.post('/api/subscription/save', async (req: Request, res: Response) => {
  const { phone, email, orderId } = req.body;
  if (!phone || typeof phone !== 'string') {
    return res.status(400).json({ success: false, error: 'Namba ya simu inahitajika' });
  }
  if (!orderId || typeof orderId !== 'string' || orderId.trim().length < 3) {
    return res.status(403).json({ success: false, error: 'Order ID ya malipo yaliyothibitishwa inahitajika.' });
  }

  try {
    const cleanPhone = normalizePhone(phone);
    const cleanOrderId = orderId.trim();
    const cleanEmail = email && typeof email === 'string' ? email.trim().toLowerCase() : undefined;

    let verifiedAmount: number | null = null;

    // 1. Check already-verified local record for this exact orderId
    const localPayment = paymentsStore[cleanOrderId];
    if (localPayment && localPayment.status === 'completed') {
      verifiedAmount = Number(localPayment.amount) || 1000;
    }

    // 2. Check Supabase nelitv_payments table for verified completed order
    if (verifiedAmount === null && supabase) {
      const { data: payRow } = await supabase
        .from('nelitv_payments')
        .select('order_id, amount, status, phone_number')
        .eq('order_id', cleanOrderId)
        .eq('status', 'completed')
        .maybeSingle();
      if (payRow && payRow.status === 'completed') {
        verifiedAmount = Number(payRow.amount) || 1000;
      }
    }

    // 3. Verify directly against HarakaPay server-side API
    if (verifiedAmount === null && HARAKAPAY_API_KEY) {
      const hpRes = await fetch(`${HARAKAPAY_BASE_URL}/api/v1/status/${encodeURIComponent(cleanOrderId)}`, {
        headers: { 'X-API-Key': HARAKAPAY_API_KEY }
      });
      const hpData: any = await hpRes.json();
      if (hpData?.success && hpData?.payment?.status === 'completed') {
        verifiedAmount = Number(hpData.payment.amount) || 1000;
      }
    }

    if (verifiedAmount === null) {
      return res.status(403).json({
        success: false,
        error: 'Muamala huu haujathibitishwa kama uliokamilika na HarakaPay.'
      });
    }

    const subInfo = await saveOrExtendSupabaseSubscription(cleanPhone, verifiedAmount, cleanEmail, cleanOrderId);
    return res.json({
      success: true,
      subscription: subInfo,
      user: usersStore[cleanPhone]
    });
  } catch (err: any) {
    console.warn('[Subscription Save API Error]', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 2.7 Payments History for User (Retrieves unified payments from Supabase and local store)
app.get('/api/payments/history', async (req: Request, res: Response) => {
  const phone = typeof req.query.phone === 'string' ? req.query.phone.trim() : '';
  const email = typeof req.query.email === 'string' ? req.query.email.trim() : '';
  const identifier = phone || email;

  if (!identifier) {
    return res.json({ success: true, payments: [] });
  }

  try {
    const payments = await fetchUserPayments(identifier);
    return res.json({
      success: true,
      payments
    });
  } catch (err: any) {
    console.warn('[Payments History Error]', err.message);
    return res.json({ success: false, payments: [], error: err.message });
  }
});

// 3. User Authentication / Profile with Supabase Cross-Device Sync
app.post('/api/auth/login', async (req: Request, res: Response) => {
  const { phone, deviceInfo } = req.body;
  if (!phone || typeof phone !== 'string') {
    return res.status(400).json({ success: false, error: 'Tafadhali weka namba sahihi ya simu' });
  }

  const cleanPhone = normalizePhone(phone);
  if (cleanPhone.length < 10) {
    return res.status(400).json({ success: false, error: 'Namba ya simu lazima iwe na tarakimu 10 (mfano: 0712345678 au 0655...)' });
  }

  // 1. Query Supabase subscriptions table first for cross-device synchronization
  const sub = await querySupabaseSubscription(cleanPhone);
  const now = Date.now();
  const hasActiveSupabaseSub = Boolean(
    sub && sub.premium_status === 'active' && sub.expires_at && new Date(sub.expires_at).getTime() > now
  );

  let user = usersStore[cleanPhone];
  if (!user) {
    user = {
      phone: cleanPhone,
      createdDate: new Date().toISOString(),
      lastActive: new Date().toISOString(),
      trialSecondsUsed: hasActiveSupabaseSub ? 60 : 0,
      trialCompleted: hasActiveSupabaseSub,
      isSubscribed: hasActiveSupabaseSub,
      subscriptionExpiresAt: hasActiveSupabaseSub ? sub!.expires_at : undefined,
      deviceInfo: deviceInfo || 'Web Browser'
    };
    usersStore[cleanPhone] = user;
    persistData();
  } else {
    user.lastActive = new Date().toISOString();
    if (hasActiveSupabaseSub) {
      user.isSubscribed = true;
      user.subscriptionExpiresAt = sub!.expires_at;
      user.trialCompleted = true;
    } else if (user.subscriptionExpiresAt && new Date(user.subscriptionExpiresAt).getTime() <= now) {
      user.isSubscribed = false;
    }
    persistData();
  }

  const userPayments = await fetchUserPayments(cleanPhone);

  res.json({
    success: true,
    user: {
      ...user,
      hasActiveSubscription: isSubscriptionValid(user),
      payments: userPayments
    }
  });
});

// 3.5 Link Phone Number to Account / Email with Supabase Sync
app.post('/api/auth/link-phone', async (req: Request, res: Response) => {
  const { phone, email } = req.body;
  if (!phone || typeof phone !== 'string') {
    return res.status(400).json({ success: false, error: 'Namba ya simu inahitajika' });
  }

  const cleanPhone = normalizePhone(phone);
  const cleanEmail = email && typeof email === 'string' ? email.trim().toLowerCase() : '';

  // Update or create user in usersStore
  let user = usersStore[cleanPhone];
  if (!user) {
    user = {
      phone: cleanPhone,
      createdDate: new Date().toISOString(),
      lastActive: new Date().toISOString(),
      trialSecondsUsed: 60,
      trialCompleted: true,
      isSubscribed: false,
      deviceInfo: 'Web / Cross-Device Link'
    };
    usersStore[cleanPhone] = user;
  }
  user.lastActive = new Date().toISOString();
  persistData();

  let activeSub: any = null;

  // Supabase linking
  if (supabase) {
    try {
      // 1. Check if phone has active subscription in nelitv_subscriptions
      const phoneSub = await querySupabaseSubscription(cleanPhone);
      if (phoneSub && cleanEmail) {
        // Link email into this subscription row!
        await supabase
          .from('nelitv_subscriptions')
          .update({ user_email: cleanEmail, updated_at: new Date().toISOString() })
          .in('phone_number', getPhoneVariants(cleanPhone));
        activeSub = phoneSub;
        activeSub.user_email = cleanEmail;
      }

      // 2. Also check if email has an active subscription in nelitv_subscriptions
      if (!activeSub && cleanEmail) {
        const emailSub = await querySupabaseSubscription(cleanEmail);
        if (emailSub) {
          // Link phone into this subscription row!
          await supabase
            .from('nelitv_subscriptions')
            .update({ phone_number: cleanPhone, updated_at: new Date().toISOString() })
            .ilike('user_email', cleanEmail);
          activeSub = emailSub;
          activeSub.phone_number = cleanPhone;
        }
      }
    } catch (e: any) {
      console.warn('[Link-Phone Supabase error]', e.message);
    }
  }

  // Update local user subscription ONLY if genuinely active and paid (not expired or unpaid)
  const now = Date.now();
  const isReallyActive = Boolean(
    activeSub &&
    activeSub.expires_at &&
    (activeSub.premium_status === 'active' || (activeSub.premium_status && activeSub.premium_status.toLowerCase() !== 'expired')) &&
    new Date(activeSub.expires_at).getTime() > now
  );

  if (isReallyActive) {
    user.isSubscribed = true;
    user.subscriptionPlan = activeSub.plan_id || activeSub.plan_name || 'Kifurushi Hai';
    user.subscriptionExpiresAt = activeSub.expires_at;
  } else {
    // Unpaid numbers must never pass or become active
    user.isSubscribed = false;
    user.subscriptionExpiresAt = undefined;
  }
  persistData();

  res.json({
    success: true,
    hasActiveSubscription: isReallyActive,
    phone: cleanPhone,
    email: cleanEmail,
    user,
    subscription: isReallyActive ? activeSub : null
  });
});

// 4. Update trial seconds
app.post('/api/auth/update-trial', (req: Request, res: Response) => {
  const { phone, secondsWatched } = req.body;
  if (!phone) return res.status(400).json({ success: false, error: 'Phone missing' });

  const cleanPhone = normalizePhone(phone);
  const user = usersStore[cleanPhone];

  if (!user) {
    return res.status(404).json({ success: false, error: 'Mtumiaji hajapatikana' });
  }

  // If already subscribed, trial is irrelevant
  if (isSubscriptionValid(user)) {
    return res.json({
      success: true,
      hasActiveSubscription: true,
      trialRemainingSeconds: 0,
      trialCompleted: true
    });
  }

  user.trialSecondsUsed = Math.min(60, (user.trialSecondsUsed || 0) + (Number(secondsWatched) || 1));
  if (user.trialSecondsUsed >= 60) {
    user.trialCompleted = true;
  }
  persistData();

  res.json({
    success: true,
    hasActiveSubscription: false,
    trialSecondsUsed: user.trialSecondsUsed,
    trialRemainingSeconds: Math.max(0, 60 - user.trialSecondsUsed),
    trialCompleted: user.trialCompleted
  });
});


// ==========================================
// 5. FREE NELITV CONTENT API & PLAYER API (v1 + Developer Portal)
// All endpoints anchored to PUBLIC_SITE_URL (https://nelitv.ai.studio)
// Raw streams & DRM keys are strictly NOT accessible outside NeliTv Player/API.
// ==========================================

export const DEVELOPER_API_PLANS = [
  {
    id: 'plan_api_free',
    name: 'NeliTv Free Content & Player API',
    priceTsh: 0,
    durationDays: 36500,
    bonusAppDays: 36500,
    description: '100% Bure: Content API + Official NeliTv Player API & SDK (zote zikicheza kupitia NeliTv Player pekee)'
  }
];

function generateDeveloperApiKey(): string {
  return 'neli_free_' + nodeCrypto.randomBytes(16).toString('hex');
}

function getDeveloperByApiKey(apiKey?: string): DeveloperUser | null {
  if (!apiKey) return null;
  const cleanKey = apiKey.trim();
  if (cleanKey === 'neli_live_sk_admin_api_vip_001' || cleanKey === 'neli_free_public_demo') {
    return developerUsersStore['adminapi@login.com'] || {
      id: 'dev_free_public',
      email: 'free@nelitv.online',
      name: 'NeliTv Free API Developer',
      apiKey: cleanKey,
      isSubscribed: true,
      subscriptionPlan: 'plan_api_free',
      subscriptionExpiresAt: '2099-12-31T23:59:59.000Z',
      createdAt: '2026-01-01T00:00:00.000Z'
    };
  }
  const found = Object.values(developerUsersStore).find(u => u.apiKey === cleanKey);
  if (found) {
    // API is 100% FREE now: every valid key stays active without payment
    found.isSubscribed = true;
    if (!found.subscriptionPlan) found.subscriptionPlan = 'plan_api_free';
    if (!found.subscriptionExpiresAt) found.subscriptionExpiresAt = '2099-12-31T23:59:59.000Z';
    return found;
  }
  return null;
}

function extractApiKeyFromReq(req: Request): string {
  const auth = req.headers['authorization'];
  const bearer = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  return String(
    req.headers['x-neli-api-key'] ||
    req.headers['x-api-key'] ||
    bearer ||
    req.query.api_key ||
    ''
  ).trim();
}

/**
 * Formats a channel for the public Content API.
 * STRICTLY omits raw streamUrl, tokenizedUrl, audioUrl, clearKeys, and upstream embedUrl
 * so streams are NEVER accessible outside NeliTv's own Player.
 */
function toSafeContentItem(ch: typeof CHANNELS_DATA[number], apiKey?: string) {
  const slug = getChannelRouteSlug(ch);
  const keyParam = apiKey ? `?api_key=${encodeURIComponent(apiKey)}` : '';
  const embedParams = new URLSearchParams({ autoplay: '1' });
  if (apiKey) embedParams.set('api_key', apiKey);

  return {
    id: ch.id,
    slug,
    name: ch.name,
    description: ch.description,
    category: ch.category,
    language: ch.language,
    thumbnailUrl: ch.thumbnailUrl,
    viewerCount: ch.viewerCount,
    totalViews: ch.totalViews,
    currentProgram: ch.currentProgram || 'Matangazo ya Moja kwa Moja',
    nextProgram: ch.nextProgram || 'Kipindi Kinachofuata',
    isLive: true,
    playbackEngine: 'nelitv-player-only',
    endpoints: {
      self: `${PUBLIC_SITE_URL}/api/v1/content/${slug}${keyParam}`,
      playerApi: `${PUBLIC_SITE_URL}/api/v1/player/${slug}${keyParam}`,
      playerEmbed: `${PUBLIC_SITE_URL}/embed/${slug}?${embedParams.toString()}`,
      watchPage: `${PUBLIC_SITE_URL}/${slug}`
    }
  };
}

function buildPlayerApiPayload(ch: typeof CHANNELS_DATA[number], opts: { autoplay: boolean; muted: boolean; width: string; height: string; apiKey?: string }) {
  const slug = getChannelRouteSlug(ch);
  const embedQuery = new URLSearchParams({
    autoplay: opts.autoplay ? '1' : '0'
  });
  if (opts.muted) embedQuery.set('muted', '1');
  if (opts.apiKey) embedQuery.set('api_key', opts.apiKey);

  const embedUrl = `${PUBLIC_SITE_URL}/embed/${slug}?${embedQuery.toString()}`;
  const sdkUrl = `${PUBLIC_SITE_URL}/api/v1/player/sdk.js`;

  // Short-lived opaque ticket proving caller obtained playback config via Player API (contains zero raw stream data)
  const playerTicket = signClientToken({
    scope: 'nelitv-player-embed',
    channelId: ch.id,
    slug,
    apiKey: opts.apiKey || 'free'
  }, 4 * 3600);

  const iframeHtml = `<iframe src="${embedUrl}" width="${opts.width}" height="${opts.height}" frameborder="0" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen title="${ch.name} | NeliTv Player"></iframe>`;

  const sdkCode = `<script src="${sdkUrl}"></script>\n<div id="nelitv-player"></div>\n<script>\n  new NeliTvPlayer('#nelitv-player', {\n    channel: '${slug}',\n    width: '${opts.width}',\n    height: '${opts.height}',\n    autoplay: ${opts.autoplay}${opts.apiKey ? `,\n    apiKey: '${opts.apiKey}'` : ''}\n  });\n</script>`;

  return {
    success: true,
    pricing: 'free',
    provider: 'NeliTv',
    baseUrl: PUBLIC_SITE_URL,
    playbackRestriction: 'Streams play exclusively inside NeliTv Official Player and are not accessible outside the Player/API.',
    channel: {
      id: ch.id,
      slug,
      name: ch.name,
      description: ch.description,
      thumbnailUrl: ch.thumbnailUrl,
      category: ch.category,
      language: ch.language,
      currentProgram: ch.currentProgram || 'Matangazo ya Moja kwa Moja',
      nextProgram: ch.nextProgram || 'Kipindi Kinachofuata',
      isLive: true
    },
    player: {
      type: 'nelitv-official-player',
      embedUrl,
      sdkUrl,
      contentUrl: `${PUBLIC_SITE_URL}/api/v1/content/${slug}`,
      playerApiUrl: `${PUBLIC_SITE_URL}/api/v1/player/${slug}`,
      playerTicket,
      width: opts.width,
      height: opts.height,
      autoplay: opts.autoplay,
      abrProfile: {
        mode: 'youtube-stable',
        initialQualityTarget: '480p',
        switchIntervalMs: 18000,
        backgroundSilentSwitch: true,
        hideSpinnerDuringAbrSwitch: true
      },
      iframeHtml,
      sdkCode
    }
  };
}

// 5.0 Public v1 API Discovery Index (https://nelitv.online/api/v1)
app.get(['/api/v1', '/api/v1/'], (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json({
    success: true,
    name: 'NeliTv Free Content & Player API',
    version: '1.0.0',
    pricing: '100% Free',
    baseUrl: PUBLIC_SITE_URL,
    securityPolicy: 'Raw stream URLs and DRM keys are strictly locked inside the NeliTv Player and cannot be accessed outside the Player/API.',
    endpoints: {
      root: `${PUBLIC_SITE_URL}/api/v1`,
      freeApiKey: `${PUBLIC_SITE_URL}/api/v1/keys/free`,
      contentList: `${PUBLIC_SITE_URL}/api/v1/content`,
      contentCategories: `${PUBLIC_SITE_URL}/api/v1/content/categories`,
      contentByChannel: `${PUBLIC_SITE_URL}/api/v1/content/{slug}`,
      playerIndex: `${PUBLIC_SITE_URL}/api/v1/player`,
      playerByChannel: `${PUBLIC_SITE_URL}/api/v1/player/{slug}`,
      playerSdkJs: `${PUBLIC_SITE_URL}/api/v1/player/sdk.js`,
      playerEmbedIframe: `${PUBLIC_SITE_URL}/embed/{slug}`
    },
    totalChannels: CHANNELS_DATA.length
  });
});

// 5.0b Instant Free API Key Issuance (POST /api/v1/keys/free)
app.post('/api/v1/keys/free', (req: Request, res: Response) => {
  const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const cleanEmail = rawEmail || `dev_${Date.now()}@nelitv.online`;

  let devUser = developerUsersStore[cleanEmail];
  if (!devUser) {
    devUser = {
      id: `dev_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      email: cleanEmail,
      name: rawName || cleanEmail.split('@')[0],
      apiKey: generateDeveloperApiKey(),
      isSubscribed: true,
      subscriptionPlan: 'plan_api_free',
      subscriptionExpiresAt: '2099-12-31T23:59:59.000Z',
      createdAt: new Date().toISOString()
    };
    developerUsersStore[cleanEmail] = devUser;
  } else {
    devUser.isSubscribed = true;
    devUser.subscriptionPlan = 'plan_api_free';
    devUser.subscriptionExpiresAt = '2099-12-31T23:59:59.000Z';
    if (!devUser.apiKey || req.body?.regenerate) {
      devUser.apiKey = generateDeveloperApiKey();
    }
  }
  persistData();

  res.json({
    success: true,
    pricing: 'free',
    message: 'API Key yako ya bure iko tayari kutumika!',
    apiKey: devUser.apiKey,
    user: devUser,
    endpoints: {
      contentApi: `${PUBLIC_SITE_URL}/api/v1/content?api_key=${devUser.apiKey}`,
      playerApi: `${PUBLIC_SITE_URL}/api/v1/player/azam-sports-1-hd?api_key=${devUser.apiKey}`,
      playerSdk: `${PUBLIC_SITE_URL}/api/v1/player/sdk.js`
    }
  });
});

// 5.0c CONTENT API: List Categories
app.get('/api/v1/content/categories', (_req: Request, res: Response) => {
  const counts: Record<string, number> = {};
  CHANNELS_DATA.forEach((ch) => {
    ch.category.forEach((cat) => {
      counts[cat] = (counts[cat] || 0) + 1;
    });
  });

  const categories = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([id, count]) => ({
      id,
      count,
      url: `${PUBLIC_SITE_URL}/api/v1/content?category=${encodeURIComponent(id)}`
    }));

  res.json({
    success: true,
    pricing: 'free',
    baseUrl: PUBLIC_SITE_URL,
    totalCategories: categories.length,
    categories
  });
});

// 5.0d CONTENT API: List Channels (Safe metadata + NeliTv Player/API links ONLY)
app.get(['/api/v1/content', '/api/v1/content/channels'], (req: Request, res: Response) => {
  const apiKey = extractApiKeyFromReq(req);
  const category = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
  const language = typeof req.query.language === 'string' ? req.query.language.trim().toLowerCase() : '';
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const limit = req.query.limit ? Math.max(1, Math.min(200, Number(req.query.limit) || 200)) : 200;

  let filtered = CHANNELS_DATA.filter((ch) => ch.isActive !== false);

  if (category && category !== 'all') {
    filtered = filtered.filter((ch) =>
      category === 'azam'
        ? Boolean(ch.isAzam || ch.name.toLowerCase().includes('azam'))
        : ch.category.some((c) => c.toLowerCase() === category)
    );
  }
  if (language && language !== 'all') {
    filtered = filtered.filter((ch) => ch.language.toLowerCase() === language);
  }
  if (q) {
    filtered = filtered.filter(
      (ch) =>
        ch.name.toLowerCase().includes(q) ||
        ch.description.toLowerCase().includes(q) ||
        (ch.currentProgram && ch.currentProgram.toLowerCase().includes(q))
    );
  }

  const items = filtered.slice(0, limit).map((ch) => toSafeContentItem(ch, apiKey || undefined));

  res.json({
    success: true,
    pricing: 'free',
    provider: 'NeliTv',
    baseUrl: PUBLIC_SITE_URL,
    playbackPolicy: 'nelitv-player-only',
    total: items.length,
    endpoints: {
      sdk: `${PUBLIC_SITE_URL}/api/v1/player/sdk.js`,
      categories: `${PUBLIC_SITE_URL}/api/v1/content/categories`
    },
    channels: items
  });
});

// 5.0e CONTENT API: Single Channel Detail + Player Links
app.get('/api/v1/content/:slug', (req: Request, res: Response) => {
  const apiKey = extractApiKeyFromReq(req);
  const channel = findChannelFromRoute(req.params.slug, CHANNELS_DATA);
  if (!channel) {
    return res.status(404).json({
      success: false,
      error: 'Kituo hakijapatikana',
      contentApi: `${PUBLIC_SITE_URL}/api/v1/content`
    });
  }

  const item = toSafeContentItem(channel, apiKey || undefined);
  const playerPayload = buildPlayerApiPayload(channel, {
    autoplay: true,
    muted: false,
    width: '100%',
    height: '480px',
    apiKey: apiKey || undefined
  });

  res.json({
    success: true,
    pricing: 'free',
    baseUrl: PUBLIC_SITE_URL,
    playbackPolicy: 'nelitv-player-only',
    channel: item,
    player: playerPayload.player
  });
});

// 5.0f PLAYER API SDK Distribution (Registered BEFORE /api/v1/player/:slug!)
function servePlayerSdk(req: Request, res: Response) {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=1800');

  const sdkCode = `/**
 * NeliTv Official Player SDK v2.0 (100% Free)
 * Streams play exclusively inside NeliTv Player.
 * ${PUBLIC_SITE_URL}/api
 */
(function(window, document) {
  var DEFAULT_BASE_URL = "${PUBLIC_SITE_URL}";

  function resolveBaseUrl(options) {
    if (options && options.baseUrl) {
      return String(options.baseUrl).replace(/\\/+$/, "");
    }
    return DEFAULT_BASE_URL;
  }

  function NeliTvPlayer(target, options) {
    options = options || {};
    var baseUrl = resolveBaseUrl(options);
    var channel = options.channel || options.slug || "azam-sports-1-hd";
    var width = options.width || "100%";
    var height = options.height || "480px";
    var autoplay = options.autoplay !== false;
    var muted = options.muted === true;
    var apiKey = options.apiKey || "";

    var el = typeof target === "string" ? document.querySelector(target) : target;
    if (!el) {
      console.error("[NeliTvPlayer] Target element not found:", target);
      return;
    }

    function buildEmbedSrc(chSlug) {
      var url = baseUrl + "/embed/" + encodeURIComponent(chSlug) + "?autoplay=" + (autoplay ? "1" : "0");
      if (muted) url += "&muted=1";
      if (apiKey) url += "&api_key=" + encodeURIComponent(apiKey);
      return url;
    }

    var iframe = document.createElement("iframe");
    iframe.src = buildEmbedSrc(channel);
    iframe.style.width = width;
    iframe.style.height = height;
    iframe.style.border = "none";
    iframe.style.display = "block";
    iframe.style.borderRadius = options.borderRadius || "16px";
    iframe.style.backgroundColor = "#050611";
    iframe.setAttribute("allowfullscreen", "true");
    iframe.setAttribute("allow", "autoplay; encrypted-media; fullscreen; picture-in-picture");
    iframe.setAttribute("title", "NeliTv Player - " + channel);

    el.innerHTML = "";
    el.appendChild(iframe);

    this.iframe = iframe;
    this.channel = channel;
    this.baseUrl = baseUrl;
    this.reload = function() {
      iframe.src = iframe.src;
    };
    this.changeChannel = function(newChannel) {
      channel = newChannel;
      this.channel = newChannel;
      iframe.src = buildEmbedSrc(newChannel);
    };
    this.destroy = function() {
      if (iframe && iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    };
  }

  window.NeliTvPlayer = NeliTvPlayer;
})(window, document);
`;
  res.send(sdkCode);
}

app.get('/api/v1/player/sdk.js', servePlayerSdk);
app.get('/api/developer/player-sdk.js', servePlayerSdk);

// 5.0g PLAYER API Index
app.get(['/api/v1/player', '/api/v1/player/'], (req: Request, res: Response) => {
  const apiKey = extractApiKeyFromReq(req);
  const keyParam = apiKey ? `?api_key=${encodeURIComponent(apiKey)}` : '';

  res.json({
    success: true,
    pricing: 'free',
    provider: 'NeliTv',
    baseUrl: PUBLIC_SITE_URL,
    sdkUrl: `${PUBLIC_SITE_URL}/api/v1/player/sdk.js`,
    playbackRestriction: 'Direct raw stream URLs are disabled. All playback must run through the NeliTv Player API / Embed.',
    exampleUsage: `${PUBLIC_SITE_URL}/api/v1/player/azam-sports-1-hd${keyParam}`,
    players: CHANNELS_DATA.slice(0, 20).map((ch) => {
      const slug = getChannelRouteSlug(ch);
      return {
        id: ch.id,
        slug,
        name: ch.name,
        playerApiUrl: `${PUBLIC_SITE_URL}/api/v1/player/${slug}${keyParam}`,
        embedUrl: `${PUBLIC_SITE_URL}/embed/${slug}${keyParam}`
      };
    })
  });
});

// 5.0h PLAYER API Single Channel Embed & Player Config
app.get('/api/v1/player/:slug', (req: Request, res: Response) => {
  const apiKey = extractApiKeyFromReq(req);
  const channel = findChannelFromRoute(req.params.slug, CHANNELS_DATA);
  if (!channel) {
    return res.status(404).json({
      success: false,
      error: 'Kituo hakijapatikana kwenye Player API',
      playerIndex: `${PUBLIC_SITE_URL}/api/v1/player`
    });
  }

  const autoplay = req.query.autoplay !== '0' && req.query.autoplay !== 'false';
  const muted = req.query.muted === '1' || req.query.muted === 'true';
  const width = typeof req.query.width === 'string' ? req.query.width : '100%';
  const height = typeof req.query.height === 'string' ? req.query.height : '480px';

  res.json(
    buildPlayerApiPayload(channel, {
      autoplay,
      muted,
      width,
      height,
      apiKey: apiKey || undefined
    })
  );
});

// Block any attempt to access raw streams outside NeliTv Player / API
app.all(['/api/v1/stream', '/api/v1/stream/*', '/api/stream', '/api/stream/*'], (_req: Request, res: Response) => {
  res.status(403).json({
    success: false,
    error: 'Streams are not accessible outside the official NeliTv Player & API.',
    playerApi: `${PUBLIC_SITE_URL}/api/v1/player/azam-sports-1-hd`,
    contentApi: `${PUBLIC_SITE_URL}/api/v1/content`
  });
});

// 5.1 Developer Plans (100% Free Now)
app.get('/api/developer/plans', (_req: Request, res: Response) => {
  res.json({ success: true, pricing: 'free', plans: DEVELOPER_API_PLANS });
});

// 5.2 Developer Auth / Sign-in (Free Unlimited API Access automatically)
app.post('/api/developer/auth/login', (req: Request, res: Response) => {
  const { email, password, googleUser } = req.body;
  if (!email || typeof email !== 'string') {
    return res.status(400).json({ success: false, error: 'Barua pepe (email) inahitajika' });
  }

  const cleanEmail = email.trim().toLowerCase();

  if (cleanEmail === 'adminapi@login.com') {
    if (password && password !== '123Free') {
      return res.status(401).json({ success: false, error: 'Nenosiri la akaunti ya adminapi si sahihi. Tumia: 123Free' });
    }
    const adminDev = developerUsersStore['adminapi@login.com'];
    return res.json({
      success: true,
      message: 'Umeingia kama Admin API Developer (Free Unlimited)!',
      user: adminDev
    });
  }

  let devUser = developerUsersStore[cleanEmail];
  if (!devUser) {
    devUser = {
      id: `dev_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      email: cleanEmail,
      password: password || 'oauth_google',
      name: googleUser?.displayName || cleanEmail.split('@')[0],
      apiKey: generateDeveloperApiKey(),
      isSubscribed: true,
      subscriptionPlan: 'plan_api_free',
      subscriptionExpiresAt: '2099-12-31T23:59:59.000Z',
      createdAt: new Date().toISOString()
    };
    developerUsersStore[cleanEmail] = devUser;
    persistData();
  } else {
    if (password && devUser.password && devUser.password !== 'oauth_google' && devUser.password !== password) {
      return res.status(401).json({ success: false, error: 'Nenosiri si sahihi' });
    }
    devUser.isSubscribed = true;
    devUser.subscriptionPlan = 'plan_api_free';
    devUser.subscriptionExpiresAt = '2099-12-31T23:59:59.000Z';
    if (!devUser.apiKey) devUser.apiKey = generateDeveloperApiKey();
    persistData();
  }

  res.json({
    success: true,
    message: 'Umeingia kikamilifu — API ni 100% Bure!',
    user: devUser
  });
});

// 5.3 Developer Profile & Key Query
app.get('/api/developer/profile', (req: Request, res: Response) => {
  const email = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
  const apiKey = typeof req.query.api_key === 'string' ? req.query.api_key.trim() : '';

  let devUser: DeveloperUser | null = null;
  if (email && developerUsersStore[email]) {
    devUser = developerUsersStore[email];
  } else if (apiKey) {
    devUser = getDeveloperByApiKey(apiKey);
  }

  if (!devUser) {
    return res.status(404).json({ success: false, error: 'Mtumiaji wa API hajapatikana' });
  }

  devUser.isSubscribed = true;
  res.json({
    success: true,
    user: devUser,
    isActive: true,
    pricing: 'free'
  });
});

// 5.4 Generate or Regenerate Free API Key (No payment required!)
app.post('/api/developer/keys/generate', (req: Request, res: Response) => {
  const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const cleanEmail = rawEmail || `dev_${Date.now()}@nelitv.online`;

  let devUser = developerUsersStore[cleanEmail];
  if (!devUser) {
    devUser = {
      id: `dev_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      email: cleanEmail,
      name: cleanEmail.split('@')[0],
      apiKey: generateDeveloperApiKey(),
      isSubscribed: true,
      subscriptionPlan: 'plan_api_free',
      subscriptionExpiresAt: '2099-12-31T23:59:59.000Z',
      createdAt: new Date().toISOString()
    };
    developerUsersStore[cleanEmail] = devUser;
  } else {
    devUser.isSubscribed = true;
    devUser.subscriptionPlan = 'plan_api_free';
    devUser.subscriptionExpiresAt = '2099-12-31T23:59:59.000Z';
    devUser.apiKey = generateDeveloperApiKey();
  }
  persistData();

  res.json({
    success: true,
    pricing: 'free',
    message: 'API Key mpya ya bure imezalishwa kikamilifu!',
    apiKey: devUser.apiKey,
    user: devUser
  });
});

// 5.7 Developer Content API Alias (Safe metadata + NeliTv Player URLs ONLY — no raw stream leaks!)
app.get('/api/developer/channels', (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');

  const apiKey = extractApiKeyFromReq(req);
  const devUser = apiKey ? getDeveloperByApiKey(apiKey) : null;

  const safeChannels = CHANNELS_DATA.map((ch) => toSafeContentItem(ch, apiKey || undefined));

  res.json({
    success: true,
    status: 'online',
    pricing: 'free',
    baseUrl: PUBLIC_SITE_URL,
    playbackPolicy: 'nelitv-player-only',
    developer: devUser
      ? {
          email: devUser.email,
          plan: 'NeliTv Free API'
        }
      : { plan: 'NeliTv Free Public API' },
    totalChannels: safeChannels.length,
    endpoints: {
      contentApi: `${PUBLIC_SITE_URL}/api/v1/content`,
      playerApi: `${PUBLIC_SITE_URL}/api/v1/player/azam-sports-1-hd`,
      playerSdk: `${PUBLIC_SITE_URL}/api/v1/player/sdk.js`
    },
    channels: safeChannels
  });
});

// 5.8 Block Raw CDN Token Endpoint outside NeliTv Player
app.get('/api/developer/cdn-token', (_req: Request, res: Response) => {
  res.status(403).json({
    success: false,
    error: 'Raw CDN tokens are restricted and not accessible outside NeliTv Player. Use NeliTv Player API or SDK instead.',
    playerApi: `${PUBLIC_SITE_URL}/api/v1/player/azam-sports-1-hd`,
    playerSdk: `${PUBLIC_SITE_URL}/api/v1/player/sdk.js`
  });
});

// 6. HarakaPay Collect Payment (USSD Push)
app.post('/api/harakapay/collect', async (req: Request, res: Response) => {
  try {
    if (!HARAKAPAY_API_KEY) {
      return res.status(503).json({
        success: false,
        error: 'Huduma ya HarakaPay haijasanidiwa kwenye server. Tafadhali weka HARAKAPAY_API_KEY kwenye Settings → Secrets.'
      });
    }

    const { phone, planId, email } = req.body;
    if (!phone || typeof phone !== 'string') {
      return res.status(400).json({ success: false, error: 'Namba ya simu inahitajika' });
    }

    const cleanPhone = normalizePhone(phone);
    if (!/^0\d{9}$/.test(cleanPhone)) {
      return res.status(400).json({
        success: false,
        error: 'Tafadhali weka namba sahihi ya simu ya Tanzania (mfano: 0712345678 au 0655123456).'
      });
    }

    const normalizedPlanId = planId === 'plan_2days' ? 'plan_1day' : planId;
    const plan = VIFURUSHI_PLANS.find(p => p.id === normalizedPlanId);
    if (!plan) {
      return res.status(400).json({
        success: false,
        error: 'Kifurushi kilichochaguliwa hakitambuliki. Chagua Siku 1 (1,000), Wiki 1 (3,000), au Mwezi 1 (10,000 TSh).'
      });
    }

    const cleanEmail = email && typeof email === 'string' ? email.trim().toLowerCase() : undefined;
    const description = `NeliTv: ${plan.name} (${plan.durationText}) kwa namba ${cleanPhone}`;

    // Get current host for webhook if available
    const host = req.get('host') || 'localhost:3000';
    const protocol = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
    const webhookUrl = `${protocol}://${host}/api/harakapay/webhook`;

    console.log(`[HarakaPay] Sending collect request: phone=${cleanPhone}, amount=${plan.priceTsh}, plan=${plan.id}`);

    const response = await fetch(`${HARAKAPAY_BASE_URL}/api/v1/collect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': HARAKAPAY_API_KEY
      },
      body: JSON.stringify({
        phone: cleanPhone,
        amount: plan.priceTsh,
        description: description,
        webhook_url: webhookUrl
      })
    });

    const data: any = await response.json();
    console.log('[HarakaPay Response]', data?.success, data?.order_id || data?.message);

    if (data.success && data.order_id) {
      const record: PaymentRecord = {
        orderId: data.order_id,
        phone: cleanPhone,
        amount: plan.priceTsh,
        planId: plan.id,
        planName: plan.name,
        durationDays: plan.durationDays,
        status: 'pending',
        createdAt: new Date().toISOString(),
        rawResponse: data
      };

      paymentsStore[data.order_id] = record;
      persistData();

      // Log pending payment into Supabase nelitv_payments table
      if (supabase) {
        try {
          const { error: insErr } = await supabase
            .from('nelitv_payments')
            .upsert({
              order_id: data.order_id,
              phone_number: cleanPhone,
              user_email: cleanEmail || null,
              amount: plan.priceTsh,
              plan_id: plan.id,
              status: 'pending',
              payment_method: 'harakapay',
              created_at: new Date().toISOString()
            }, { onConflict: 'order_id' });
          if (insErr) console.warn('[Supabase nelitv_payments pending log err]', insErr.message);
          else console.log(`[Supabase nelitv_payments] Logged pending order ${data.order_id}`);
        } catch (e: any) {
          console.warn('[Supabase nelitv_payments pending exception]', e.message);
        }
      }

      return res.json({
        success: true,
        orderId: data.order_id,
        amount: plan.priceTsh,
        message: data.message || 'USSD push imetumwa kwenye simu yako. Tafadhali ingiza PIN kuthibitisha.',
        phone: cleanPhone,
        plan: plan
      });
    } else {
      const rawErr = String(data.message || data.error || '');
      const isOngoingUssd = /on\s*going\s*ussd|ongoing\s*ussd|another\s*on\s*going/i.test(rawErr);

      if (isOngoingUssd) {
        const existingPending = Object.values(paymentsStore)
          .filter(p => p.phone === cleanPhone && (p.status === 'pending' || (Date.now() - new Date(p.createdAt).getTime()) < 10 * 60 * 1000))
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];

        if (existingPending) {
          return res.json({
            success: true,
            orderId: existingPending.orderId,
            amount: existingPending.amount || plan.priceTsh,
            message: 'Kuna ombi la USSD ambalo tayari lipo wazi kwenye simu yako! Tafadhali fungua simu yako uweke PIN ya malipo.',
            phone: cleanPhone,
            plan: plan,
            isOngoingSession: true
          });
        }
      }

      return res.status(400).json({
        success: false,
        error: rawErr || 'Imeshindikana kutuma ombi la malipo. Hakikisha namba yako ina salio au imesajiliwa na huduma za kifedha (M-Pesa, Tigo Pesa, Airtel Money, Halopesa).'
      });
    }
  } catch (error: any) {
    console.error('[HarakaPay Error]', error);
    res.status(500).json({
      success: false,
      error: 'Hitilafu ya mtandao wakati wa kuwasiliana na HarakaPay: ' + (error.message || 'Jaribu tena.')
    });
  }
});

// 6b. HarakaPay Resend USSD Push (Multi USSD Push support)
app.post('/api/harakapay/resend-push', async (req: Request, res: Response) => {
  try {
    if (!HARAKAPAY_API_KEY) {
      return res.status(503).json({
        success: false,
        error: 'Huduma ya HarakaPay haijasanidiwa kwenye server. Tafadhali weka HARAKAPAY_API_KEY kwenye Settings → Secrets.'
      });
    }

    const { phone, planId, email } = req.body;
    if (!phone || typeof phone !== 'string') {
      return res.status(400).json({ success: false, error: 'Namba ya simu inahitajika' });
    }

    const cleanPhone = normalizePhone(phone);
    if (!/^0\d{9}$/.test(cleanPhone)) {
      return res.status(400).json({
        success: false,
        error: 'Tafadhali weka namba sahihi ya simu ya Tanzania.'
      });
    }

    const normalizedPlanId = planId === 'plan_2days' ? 'plan_1day' : planId;
    const plan = VIFURUSHI_PLANS.find(p => p.id === normalizedPlanId) || VIFURUSHI_PLANS[0];
    const cleanEmail = email && typeof email === 'string' ? email.trim().toLowerCase() : undefined;

    const description = `NeliTv (Tuma Tena): ${plan.name} kwa namba ${cleanPhone}`;
    const host = req.get('host') || 'localhost:3000';
    const protocol = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
    const webhookUrl = `${protocol}://${host}/api/harakapay/webhook`;

    console.log(`[HarakaPay Resend Push] Phone=${cleanPhone}, Amount=${plan.priceTsh}`);

    const response = await fetch(`${HARAKAPAY_BASE_URL}/api/v1/collect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': HARAKAPAY_API_KEY
      },
      body: JSON.stringify({
        phone: cleanPhone,
        amount: plan.priceTsh,
        description: description,
        webhook_url: webhookUrl
      })
    });

    const data: any = await response.json();
    console.log('[HarakaPay Resend Response]', data?.success, data?.order_id || data?.message);

    if (data.success && data.order_id) {
      const record: PaymentRecord = {
        orderId: data.order_id,
        phone: cleanPhone,
        amount: plan.priceTsh,
        planId: plan.id,
        planName: plan.name,
        durationDays: plan.durationDays,
        status: 'pending',
        createdAt: new Date().toISOString(),
        rawResponse: data
      };

      paymentsStore[data.order_id] = record;
      persistData();

      if (supabase) {
        try {
          await supabase
            .from('nelitv_payments')
            .upsert({
              order_id: data.order_id,
              phone_number: cleanPhone,
              user_email: cleanEmail || null,
              amount: plan.priceTsh,
              plan_id: plan.id,
              status: 'pending',
              payment_method: 'harakapay',
              created_at: new Date().toISOString()
            }, { onConflict: 'order_id' });
        } catch {}
      }

      return res.json({
        success: true,
        orderId: data.order_id,
        amount: plan.priceTsh,
        message: 'Ombi jipya la USSD limetumwa kwenye simu yako! Tafadhali weka PIN sasa.',
        phone: cleanPhone,
        plan: plan
      });
    } else {
      const rawErr = String(data.message || data.error || '');
      const isOngoingUssd = /on\s*going\s*ussd|ongoing\s*ussd|another\s*on\s*going/i.test(rawErr);

      if (isOngoingUssd) {
        return res.status(409).json({
          success: false,
          isOngoingSession: true,
          error: 'Ombi la USSD bado lipo wazi kwenye simu yako! Tafadhali angalia skrini ya simu yako na uweke PIN ya malipo, au subiri sekunde 30 kabla ya kutuma tena.'
        });
      }

      return res.status(400).json({
        success: false,
        error: rawErr || 'Haikuweza kutuma ombi jipya la USSD. Hakikisha simu iko hewani na ina salio.'
      });
    }
  } catch (error: any) {
    console.error('[HarakaPay Resend Error]', error);
    res.status(500).json({
      success: false,
      error: 'Hitilafu ya mtandao: ' + (error.message || 'Jaribu tena.')
    });
  }
});

// 7. HarakaPay Check Payment Status (supports both /status and /check-status)
app.get(['/api/harakapay/status/:orderId', '/api/harakapay/check-status/:orderId'], async (req: Request, res: Response) => {
  try {
    const orderId = String(req.params.orderId || '').trim();
    if (!orderId) {
      return res.status(400).json({ success: false, error: 'Order ID inahitajika' });
    }

    const localRecord = paymentsStore[orderId];
    if (localRecord && localRecord.status === 'completed') {
      return res.json({
        success: true,
        orderId,
        status: 'completed',
        userUpdated: usersStore[localRecord.phone]
      });
    }

    if (!HARAKAPAY_API_KEY) {
      return res.status(503).json({
        success: false,
        error: 'Huduma ya HarakaPay haijasanidiwa kwenye server.'
      });
    }

    const response = await fetch(`${HARAKAPAY_BASE_URL}/api/v1/status/${encodeURIComponent(orderId)}`, {
      method: 'GET',
      headers: {
        'X-API-Key': HARAKAPAY_API_KEY
      }
    });

    const data: any = await response.json();
    const paymentInfo = data.payment || {};
    const status = paymentInfo.status || 'pending';

    if (localRecord) {
      const wasCompleted = localRecord.status === 'completed';
      localRecord.status = status;
      if (status === 'completed' && !wasCompleted) {
        localRecord.completedAt = paymentInfo.completed_at || new Date().toISOString();
        const verifiedAmount = Number(paymentInfo.amount) || localRecord.amount;
        await saveOrExtendSupabaseSubscription(localRecord.phone, verifiedAmount, undefined, orderId);
        console.log(`[Subscription Activated via HarakaPay] User: ${localRecord.phone}, Amount: ${verifiedAmount}`);
      }
      persistData();
    }

    const createdTime = paymentInfo.created_at || (localRecord ? localRecord.createdAt : null);
    const elapsedSeconds = createdTime ? Math.max(0, Math.floor((Date.now() - new Date(createdTime).getTime()) / 1000)) : 0;

    res.json({
      success: true,
      orderId,
      status,
      payment: paymentInfo,
      elapsedSeconds,
      userUpdated: localRecord && usersStore[localRecord.phone]
    });
  } catch (error: any) {
    console.error('[HarakaPay Status Check Error]', error);
    const local = paymentsStore[String(req.params.orderId || '').trim()];
    if (local) {
      return res.json({
        success: true,
        orderId: local.orderId,
        status: local.status,
        fromLocal: true
      });
    }
    res.status(500).json({
      success: false,
      error: 'Imeshindikana kuangalia hali ya malipo kwa sasa.'
    });
  }
});

// 8. One-Click Verification Endpoint for "Nimelipa" button
// Checks HarakaPay, activates & extends subscription in Supabase, and syncs across devices
app.post('/api/harakapay/verify-payment', async (req: Request, res: Response) => {
  const { orderId, phone, email } = req.body;
  const cleanOrderId = typeof orderId === 'string' ? orderId.trim() : '';
  const cleanPhone = normalizePhone(typeof phone === 'string' ? phone : '');
  const cleanEmail = email && typeof email === 'string' ? email.trim().toLowerCase() : undefined;

  if (!cleanOrderId) {
    return res.json({
      success: true,
      verified: false,
      status: 'pending',
      message: 'Muamala haujakamilika. Tafadhali ingiza namba ya siri (PIN) kwenye simu yako kisha bonyeza Nimelipa tena.'
    });
  }

  // 1. Check local payments record strictly for THIS orderId
  const local = paymentsStore[cleanOrderId];
  if (local && local.status === 'completed') {
    const targetPhone = cleanPhone || local.phone;
    return res.json({
      success: true,
      verified: true,
      status: 'completed',
      message: 'Malipo yamethibitishwa kikamilifu! Matangazo yote yameondolewa.',
      user: usersStore[targetPhone]
    });
  }

  // 2. Query HarakaPay status API in real-time for THIS EXACT orderId
  if (HARAKAPAY_API_KEY) {
    try {
      const response = await fetch(`${HARAKAPAY_BASE_URL}/api/v1/status/${encodeURIComponent(cleanOrderId)}`, {
        headers: { 'X-API-Key': HARAKAPAY_API_KEY }
      });
      const data: any = await response.json();

      if (data && data.success && data.payment) {
        const paymentStatus = data.payment.status;
        if (paymentStatus === 'completed') {
          const verifiedAmount = Number(data.payment.amount) || (local?.amount || 1000);
          const targetPhone = cleanPhone || local?.phone || normalizePhone(data.payment.phone || '');
          const subInfo = await saveOrExtendSupabaseSubscription(targetPhone, verifiedAmount, cleanEmail, cleanOrderId);

          if (paymentsStore[cleanOrderId]) {
            paymentsStore[cleanOrderId].status = 'completed';
            paymentsStore[cleanOrderId].completedAt = data.payment.completed_at || new Date().toISOString();
            persistData();
          }

          return res.json({
            success: true,
            verified: true,
            status: 'completed',
            message: 'Malipo yako yamethibitishwa kikamilifu! Chaneli zote zimefunguliwa na matangazo yameondolewa.',
            subscription: subInfo,
            user: usersStore[targetPhone]
          });
        } else if (paymentStatus === 'failed') {
          if (paymentsStore[cleanOrderId]) {
            paymentsStore[cleanOrderId].status = 'failed';
            persistData();
          }
          return res.json({
            success: true,
            verified: false,
            status: 'failed',
            message: 'Malipo yameshindikana au yamekataliwa. Tafadhali jaribu tena au tuma ombi jipya la USSD.'
          });
        } else {
          return res.json({
            success: true,
            verified: false,
            status: 'pending',
            message: 'Tafadhali ingiza namba yako ya siri (PIN) kwenye simu yako kukamilisha malipo, kisha bonyeza Nimelipa tena.'
          });
        }
      }
    } catch (err: any) {
      console.warn('[HarakaPay verify error]', err.message);
    }
  }

  // 3. Check Supabase nelitv_payments table strictly for THIS order_id
  if (supabase) {
    try {
      const { data: payRow } = await supabase
        .from('nelitv_payments')
        .select('*')
        .eq('order_id', cleanOrderId)
        .eq('status', 'completed')
        .maybeSingle();

      if (payRow) {
        const targetPhone = cleanPhone || normalizePhone(payRow.phone_number || '');
        const subInfo = await querySupabaseSubscription(targetPhone);
        return res.json({
          success: true,
          verified: true,
          status: 'completed',
          message: 'Malipo yamethibitishwa kikamilifu! Matangazo yote yameondolewa.',
          subscription: subInfo,
          user: usersStore[targetPhone]
        });
      }
    } catch {}
  }

  if (!HARAKAPAY_API_KEY) {
    return res.status(503).json({
      success: false,
      verified: false,
      error: 'Huduma ya HarakaPay haijasanidiwa kwenye server. Tafadhali weka HARAKAPAY_API_KEY.'
    });
  }

  return res.json({
    success: true,
    verified: false,
    status: 'pending',
    message: 'Bado hujaweka namba ya siri (PIN) au muamala bado haujathibitishwa na mtandao wako wa simu. Tafadhali ingiza PIN kwenye simu yako kisha bonyeza Nimelipa tena.'
  });
});

// 9. HarakaPay Webhook callback receiver (Always re-verifies with HarakaPay API before activation)
app.post('/api/harakapay/webhook', async (req: Request, res: Response) => {
  const orderId = typeof req.body?.order_id === 'string' ? req.body.order_id.trim() : '';
  if (!orderId) {
    return res.status(400).json({ success: false, received: false, error: 'Missing order_id' });
  }

  if (!HARAKAPAY_API_KEY) {
    return res.status(503).json({ success: false, received: false, error: 'HarakaPay API key not configured' });
  }

  try {
    const verifyRes = await fetch(`${HARAKAPAY_BASE_URL}/api/v1/status/${encodeURIComponent(orderId)}`, {
      headers: { 'X-API-Key': HARAKAPAY_API_KEY }
    });
    const verifyData: any = await verifyRes.json();
    const verifiedStatus = verifyData?.payment?.status;

    if (verifyData?.success && verifiedStatus) {
      const record = paymentsStore[orderId];
      if (record) {
        const wasCompleted = record.status === 'completed';
        record.status = verifiedStatus;
        if (verifiedStatus === 'completed' && !wasCompleted) {
          record.completedAt = verifyData.payment.completed_at || new Date().toISOString();
          const verifiedAmount = Number(verifyData.payment.amount) || record.amount;
          await saveOrExtendSupabaseSubscription(record.phone, verifiedAmount, undefined, orderId);
        }
        persistData();
      } else if (verifiedStatus === 'completed') {
        const hpPhone = normalizePhone(String(verifyData.payment.phone || ''));
        const hpAmount = Number(verifyData.payment.amount) || 1000;
        if (hpPhone.length >= 10) {
          await saveOrExtendSupabaseSubscription(hpPhone, hpAmount, undefined, orderId);
        }
      }
    }
  } catch (e: any) {
    console.warn('[HarakaPay Webhook Verification Error]', e?.message || e);
  }

  res.json({ success: true, received: true });
});

// 10. HarakaPay Balance endpoint
app.get('/api/harakapay/balance', async (_req: Request, res: Response) => {
  if (!HARAKAPAY_API_KEY) {
    return res.status(503).json({ success: false, error: 'HARAKAPAY_API_KEY haijasanidiwa kwenye server.' });
  }
  try {
    const response = await fetch(`${HARAKAPAY_BASE_URL}/api/v1/balance`, {
      headers: { 'X-API-Key': HARAKAPAY_API_KEY }
    });
    const data = await response.json();
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 10b. HarakaPay Integration Status (non-secret booleans, plans & available server routes)
app.get('/api/harakapay/config', (_req: Request, res: Response) => {
  res.json({
    success: true,
    configured: Boolean(HARAKAPAY_API_KEY),
    supabaseConnected: Boolean(supabase),
    baseUrl: HARAKAPAY_BASE_URL,
    plans: VIFURUSHI_PLANS,
    endpoints: {
      collect: '/api/harakapay/collect',
      resendPush: '/api/harakapay/resend-push',
      status: '/api/harakapay/status/:orderId',
      checkStatus: '/api/harakapay/check-status/:orderId',
      verifyPayment: '/api/harakapay/verify-payment',
      webhook: '/api/harakapay/webhook',
      balance: '/api/harakapay/balance',
      subscriptionCheck: '/api/subscription/check',
      subscriptionSave: '/api/subscription/save',
      paymentsHistory: '/api/payments/history'
    }
  });
});

// 10c. Standalone Streaming VOD Catalog, Search, TMDB, Captions & SSRF-Safe Stream Proxy
registerVodRoutes(app);

// 10d. Direct Live TV Backend Server (16-channel DASH ClearKey + HLS catalog with RAM ticket pre-warming)
registerLiveBackendRoutes(app);

// 10e. Neli Brain Local Intelligence Engine (NO external AI API; admin history behind portal token)
registerNeliBrainRoutes(app, (req: Request) => {
  const token = extractPortalTokenFromReq(req);
  const verified = token ? verifyClientToken(token) : null;
  return Boolean(verified && verified.scope === 'nelitv-portal');
});

// 10f. Tanzania-only payment geo detection (/api/geo/region)
registerGeoRegionRoutes(app);

// 11. Dynamic Sharded Sitemaps, Robots.txt, Googlebot Meta/JSON-LD & IndexNow (/sitemap.xml, /sitemaps/*.xml, /robots.txt, /api/seo/status)
registerSeoRoutes(app, PUBLIC_SITE_URL);

// 12b. Non-Azam, Non-Embed Direct Channels PDF Export
app.get(['/nelitv-non-azam-channels.pdf', '/baynithalex/api/channels/non-azam.pdf'], (_req: Request, res: Response) => {
  const candidates = [
    path.join(__dirname, 'public', 'nelitv-non-azam-channels.pdf'),
    path.join(__dirname, 'dist', 'nelitv-non-azam-channels.pdf'),
    path.join(process.cwd(), 'public', 'nelitv-non-azam-channels.pdf')
  ];
  const file = candidates.find((p) => fs.existsSync(p));
  if (!file) {
    return res.status(404).send('PDF not found');
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="nelitv-non-azam-channels.pdf"');
  res.setHeader('Access-Control-Allow-Origin', '*');
  return res.sendFile(file);
});

function readDistIndexHtml(): string | null {
  const candidates = [
    path.join(__dirname, 'dist', 'index.html'),
    path.join(process.cwd(), 'dist', 'index.html')
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      try {
        return fs.readFileSync(candidate, 'utf-8');
      } catch {}
    }
  }
  return null;
}

// 13. Ensure /api, /api/brain/chat, /server, and SEO-indexed VOD/category routes serve cleanly in production / Vercel
if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
  app.get(['/api/brain/chat', '/api/brain/chat/'], (req: Request, res: Response) => {
    const wantsHtml = (req.headers.accept || '').includes('text/html');
    if (!wantsHtml) {
      return res.json({
        success: true,
        endpoint: `${PUBLIC_SITE_URL}/api/brain/chat`,
        method: 'POST',
        ui: `${PUBLIC_SITE_URL}/api/brain/chat`,
        description: 'Send POST JSON { message, sessionId, context } to talk to Neli Brain, or open this URL in a browser for the Admin Chat Testing Console.'
      });
    }
    const html = readDistIndexHtml();
    if (html) {
      return res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).send(html);
    }
    return res.redirect(302, '/');
  });

  app.get(['/vod/*', '/movies', '/series', '/shorts', '/short-drama', '/anime', '/animation', '/midnight', '/search'], (req: Request, res: Response) => {
    const html = readDistIndexHtml();
    if (!html) {
      return res.redirect(302, '/');
    }
    const seoMeta = buildSeoMetaForPath(req, PUBLIC_SITE_URL);
    const rendered = seoMeta ? injectSeoIntoHtml(html, seoMeta) : html;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=120, s-maxage=600, stale-while-revalidate=3600');
    return res.status(200).send(rendered);
  });

  app.get(['/api', '/api/', '/server', '/server/', '/server/stream-generator', '/server/stream-generator/', '/nelitv-server', '/nelitv-server/'], (req: Request, res: Response) => {
    const html = readDistIndexHtml();
    if (html) {
      return res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).send(html);
    }
    const targetView = req.path.toLowerCase().includes('stream-generator')
      ? 'stream-generator'
      : req.path.toLowerCase().includes('server')
      ? 'server'
      : 'api';
    return res.redirect(302, `/?view=${targetView}`);
  });
}

// -------------------------------------------------------------
// Vite middleware in dev or static files in production
// -------------------------------------------------------------
async function setupApp() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    app.get(['/server.ts', '/api/index', '/api/index.ts'], (_req: Request, res: Response) => {
      res.status(404).send('Not Found');
    });

    app.get(['/api/brain/chat', '/api/brain/chat/'], async (req: Request, res: Response, next) => {
      const wantsHtml = (req.headers.accept || '').includes('text/html');
      if (!wantsHtml) {
        return res.json({
          success: true,
          endpoint: `${PUBLIC_SITE_URL}/api/brain/chat`,
          method: 'POST',
          ui: `${PUBLIC_SITE_URL}/api/brain/chat`,
          description: 'Send POST JSON { message, sessionId, context } to talk to Neli Brain, or open this URL in a browser for the Admin Chat Testing Console.'
        });
      }
      try {
        const indexPath = path.join(__dirname, 'index.html');
        let html = fs.readFileSync(indexPath, 'utf-8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (err) {
        next(err);
      }
    });

    app.get(['/api', '/api/', '/server', '/server/', '/server/stream-generator', '/server/stream-generator/', '/nelitv-server', '/nelitv-server/'], async (req: Request, res: Response, next) => {
      try {
        const indexPath = path.join(__dirname, 'index.html');
        let html = fs.readFileSync(indexPath, 'utf-8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (err) {
        next(err);
      }
    });

    // Inject dynamic Googlebot SEO tags in dev preview for HTML navigations
    app.use(async (req: Request, res: Response, next) => {
      const accept = req.headers.accept || '';
      if (
        req.method !== 'GET' ||
        !accept.includes('text/html') ||
        req.path.startsWith('/api/') ||
        req.path.startsWith('/@') ||
        req.path.startsWith('/src/') ||
        req.path.startsWith('/node_modules/') ||
        req.path.includes('.')
      ) {
        return next();
      }
      const seoMeta = buildSeoMetaForPath(req, PUBLIC_SITE_URL);
      if (!seoMeta) return next();
      try {
        const indexPath = path.join(__dirname, 'index.html');
        let html = fs.readFileSync(indexPath, 'utf-8');
        html = injectSeoIntoHtml(html, seoMeta);
        html = await vite.transformIndexHtml(req.originalUrl, html);
        return res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      } catch (err) {
        return next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.get(['/api/brain/chat', '/api/brain/chat/'], (req: Request, res: Response) => {
      const wantsHtml = (req.headers.accept || '').includes('text/html');
      if (!wantsHtml) {
        return res.json({
          success: true,
          endpoint: `${PUBLIC_SITE_URL}/api/brain/chat`,
          method: 'POST',
          ui: `${PUBLIC_SITE_URL}/api/brain/chat`,
          description: 'Send POST JSON { message, sessionId, context } to talk to Neli Brain, or open this URL in a browser for the Admin Chat Testing Console.'
        });
      }
      return res.sendFile(path.join(distPath, 'index.html'));
    });
    app.use(express.static(distPath, { index: false }));
    app.get('*', (req: Request, res: Response) => {
      const html = readDistIndexHtml();
      if (!html) {
        return res.sendFile(path.join(distPath, 'index.html'));
      }
      const seoMeta = buildSeoMetaForPath(req, PUBLIC_SITE_URL);
      const rendered = seoMeta ? injectSeoIntoHtml(html, seoMeta) : html;
      return res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).send(rendered);
    });
  }

  app.listen(Number(PORT), '0.0.0.0', () => {
    console.log(`[NeliTv] Server running on http://0.0.0.0:${PORT}`);
  });
}

export default app;

if (!process.env.VERCEL) {
  setupApp().catch((err) => {
    console.error('Server failed to start:', err);
  });
}
