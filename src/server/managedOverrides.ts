import fs from 'fs';
import path from 'path';
import { Channel } from '../data/channels.ts';

export interface ChannelLinkOverride {
  channelId: string;
  streamUrl?: string;
  streamFormat?: 'dash' | 'hls' | 'mp4';
  clearKeys?: Record<string, string>;
  preferProxy?: boolean;
  isActive?: boolean;
  updatedAt: string;
}

export interface ManagedOverridesState {
  version: number;
  updatedAt: string;
  globalCdnHost: string;
  globalToken: string;
  channelOverrides: Record<string, ChannelLinkOverride>;
}

const DATA_DIR = fs.existsSync('/tmp') && (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME)
  ? path.join('/tmp', 'nelitv-data')
  : path.join(process.cwd(), 'data');

const OVERRIDES_FILE = path.join(DATA_DIR, 'neli_managed_overrides.json');

// Core Azam bouquet + managed channels requested for app.nelitv.com remote link/token resolution
export const MANAGED_AZAM_CHANNEL_IDS = new Set<string>([
  'R17JUvbCEzu2eTbjnE74', // Azam Sports 1 HD
  'f74ba826-f031-4e64-9ec1-f7ffa4e6ec0f', // Azam Sports 2 HD
  '1c976127-e8a4-4bd6-8e73-5da0edce369b', // Azam Sports 3 HD
  '244bcd50-b3bf-4d5e-8419-08cc7bad1a7c', // Azam Sports 4 HD
  'azam-sports-5-hd', // Azam Sports 5 HD
  'c405ae74-c4c5-4842-9f26-130ce380b307', // Azam One
  '008ffe6e-a30f-4ed1-9ddb-4033dde18576', // Azam Two
  'f56ca8c1-3d3f-4dd2-8d9d-b0b54b559f6e', // Sinema Zetu
  'd7b415f7-d024-4c7f-a570-653367e8dc5c', // UTV
  '4f36f2d1-ff7f-467b-b4f2-6f303263f28b', // KIX Movies
  '80e54146-1d9b-4c91-8f71-de0ea4866833', // Wasafi TV
  'bba104f4-f5ac-41c9-aa36-7af71aaa1993', // Crown TV
  'mbc-2', // MBC 2
  '101e9c3f-de90-47fb-a69c-342be8a0bb80', // ZBC
  'b502217f-a9d0-4aef-99e6-8a784adedc65' // ZBC 2
]);

const DEFAULT_STATE: ManagedOverridesState = {
  version: 1,
  updatedAt: '2026-12-07T00:00:00.000Z',
  globalCdnHost: '',
  globalToken: '',
  channelOverrides: {}
};

function loadOverridesFromDisk(): ManagedOverridesState {
  try {
    if (fs.existsSync(OVERRIDES_FILE)) {
      const raw = JSON.parse(fs.readFileSync(OVERRIDES_FILE, 'utf-8'));
      if (raw && typeof raw === 'object') {
        return {
          version: Number(raw.version) || 1,
          updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : DEFAULT_STATE.updatedAt,
          globalCdnHost: typeof raw.globalCdnHost === 'string' ? raw.globalCdnHost.trim().replace(/\/+$/, '') : '',
          globalToken: typeof raw.globalToken === 'string' ? raw.globalToken.trim().replace(/^(?:tok_)+/, '') : '',
          channelOverrides:
            raw.channelOverrides && typeof raw.channelOverrides === 'object' ? raw.channelOverrides : {}
        };
      }
    }
  } catch {}
  return { ...DEFAULT_STATE, channelOverrides: {} };
}

let overridesState: ManagedOverridesState = loadOverridesFromDisk();

function saveOverridesToDisk() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(OVERRIDES_FILE, JSON.stringify(overridesState, null, 2), 'utf-8');
  } catch (err: any) {
    console.warn('[ManagedOverrides] Could not persist to disk:', err?.message || err);
  }
}

export function getManagedOverridesState(): ManagedOverridesState {
  return overridesState;
}

export function updateGlobalManagedOverride(input: {
  globalCdnHost?: string;
  globalToken?: string;
}): ManagedOverridesState {
  const cleanHost = (input.globalCdnHost ?? overridesState.globalCdnHost).trim().replace(/\/+$/, '');
  const cleanToken = (input.globalToken ?? overridesState.globalToken).trim().replace(/^(?:tok_)+/, '');
  overridesState = {
    ...overridesState,
    version: overridesState.version + 1,
    updatedAt: new Date().toISOString(),
    globalCdnHost: cleanHost,
    globalToken: cleanToken
  };
  saveOverridesToDisk();
  return overridesState;
}

export function upsertChannelManagedOverride(input: {
  channelId: string;
  streamUrl?: string;
  streamFormat?: 'dash' | 'hls' | 'mp4';
  clearKeys?: Record<string, string> | null;
  preferProxy?: boolean | null;
  isActive?: boolean;
  clear?: boolean;
}): ManagedOverridesState {
  const id = String(input.channelId || '').trim();
  if (!id) return overridesState;

  const nextOverrides = { ...overridesState.channelOverrides };
  if (input.clear) {
    delete nextOverrides[id];
  } else {
    const prev = nextOverrides[id] || { channelId: id, updatedAt: new Date().toISOString() };
    const cleanUrl = typeof input.streamUrl === 'string' ? input.streamUrl.trim() : prev.streamUrl;
    const cleanClearKeys =
      input.clearKeys === null
        ? undefined
        : input.clearKeys && Object.keys(input.clearKeys).length > 0
        ? input.clearKeys
        : prev.clearKeys;

    const record: ChannelLinkOverride = {
      channelId: id,
      ...(cleanUrl ? { streamUrl: cleanUrl } : {}),
      ...(input.streamFormat ? { streamFormat: input.streamFormat } : prev.streamFormat ? { streamFormat: prev.streamFormat } : {}),
      ...(cleanClearKeys ? { clearKeys: cleanClearKeys } : {}),
      ...(typeof input.preferProxy === 'boolean'
        ? { preferProxy: input.preferProxy }
        : input.preferProxy === null
        ? {}
        : typeof prev.preferProxy === 'boolean'
        ? { preferProxy: prev.preferProxy }
        : {}),
      ...(typeof input.isActive === 'boolean'
        ? { isActive: input.isActive }
        : typeof prev.isActive === 'boolean'
        ? { isActive: prev.isActive }
        : {}),
      updatedAt: new Date().toISOString()
    };

    if (!record.streamUrl && !record.clearKeys && typeof record.preferProxy !== 'boolean' && !record.streamFormat && typeof record.isActive !== 'boolean') {
      delete nextOverrides[id];
    } else {
      nextOverrides[id] = record;
    }
  }

  overridesState = {
    ...overridesState,
    version: overridesState.version + 1,
    updatedAt: new Date().toISOString(),
    channelOverrides: nextOverrides
  };
  saveOverridesToDisk();
  return overridesState;
}

export function isManagedAzamChannel(ch: Channel): boolean {
  return MANAGED_AZAM_CHANNEL_IDS.has(ch.id);
}

export function getChannelMatchAliases(ch: Channel): string[] {
  const baseName = ch.name.toLowerCase().trim();
  const compact = baseName.replace(/[^a-z0-9]/g, '');
  const aliases = new Set<string>([baseName, compact]);

  const mapById: Record<string, string[]> = {
    R17JUvbCEzu2eTbjnE74: [
      'azam sports 1', 'azam sport 1', 'azam sports 1 hd', 'azam sport 1 hd', 'azamsport1', 'azamsports1hd', 'as1',
      'afrozstream:4fdaba8d_QXphbVNwb3J0czFIRA', '4fdaba8d_QXphbVNwb3J0czFIRA'
    ],
    'f74ba826-f031-4e64-9ec1-f7ffa4e6ec0f': [
      'azam sports 2', 'azam sport 2', 'azam sports 2 hd', 'azam sport 2 hd', 'azamsport2', 'as2',
      'afrozstream:edf317aa_QXphbVNwb3J0Mg', 'edf317aa_QXphbVNwb3J0Mg'
    ],
    '1c976127-e8a4-4bd6-8e73-5da0edce369b': [
      'azam sports 3', 'azam sport 3', 'azam sports 3 hd', 'azam sport 3 hd', 'azamsport3', 'as3',
      'afrozstream:4da51e2e_QXphbVNwb3J0Mw', '4da51e2e_QXphbVNwb3J0Mw'
    ],
    '244bcd50-b3bf-4d5e-8419-08cc7bad1a7c': [
      'azam sports 4', 'azam sport 4', 'azam sports 4 hd', 'azam sport 4 hd', 'azamsport4', 'as4',
      'afrozstream:9baf1f9f_QXphbVNwb3J0NA', '9baf1f9f_QXphbVNwb3J0NA'
    ],
    'azam-sports-5-hd': [
      'azam sports 5', 'azam sport 5', 'azam sports 5 hd', 'azam sport 5 hd', 'azamsport5', 'as5',
      'afrozstream:b1858d4f_QXphbVNwb3J0NQ', 'b1858d4f_QXphbVNwb3J0NQ'
    ],
    'c405ae74-c4c5-4842-9f26-130ce380b307': [
      'azam one', 'azam 1', 'azamone', 'azam tv 1',
      'afrozstream:b31ecbbf_QXphbU9uZQ', 'b31ecbbf_QXphbU9uZQ'
    ],
    '008ffe6e-a30f-4ed1-9ddb-4033dde18576': [
      'azam two', 'azam 2', 'azamtwo', 'azam tv 2',
      'afrozstream:50220c4e_QXphbVR3bw', '50220c4e_QXphbVR3bw'
    ],
    'f56ca8c1-3d3f-4dd2-8d9d-b0b54b559f6e': [
      'sinema zetu', 'sinemazetu', 'sinema',
      'afrozstream:639f3109_U2luZW1hWmV0dQ', '639f3109_U2luZW1hWmV0dQ'
    ],
    'd7b415f7-d024-4c7f-a570-653367e8dc5c': [
      'utv', 'azam utv',
      'afrozstream:90a44de9_VVRW', '90a44de9_VVRW'
    ],
    '4f36f2d1-ff7f-467b-b4f2-6f303263f28b': [
      'kix', 'kix movies', 'kixmovies', 'kix hd',
      'afrozstream:4f71a650_S0lYTW92aWVz', '4f71a650_S0lYTW92aWVz'
    ],
    '80e54146-1d9b-4c91-8f71-de0ea4866833': [
      'wasafi', 'wasafi tv', 'wasafitv', 'wsafi',
      'afrozstream:0f8c82f2_V2FzYWZpVFY', '0f8c82f2_V2FzYWZpVFY'
    ],
    'bba104f4-f5ac-41c9-aa36-7af71aaa1993': [
      'crown', 'crown tv', 'crowntv',
      'afrozstream:938df4d9_Q3Jvd25UVg', '938df4d9_Q3Jvd25UVg'
    ],
    'mbc-2': [
      'mbc2', 'mbc 2', 'mbc two',
      'afrozstream:b440645f_TUJDMg', 'b440645f_TUJDMg'
    ],
    '101e9c3f-de90-47fb-a69c-342be8a0bb80': [
      'zbc', 'zbc 1', 'zbc tv', 'zbctv',
      'afrozstream:746e8324_WkJDVFY', '746e8324_WkJDVFY',
      'afrozstream:f1924fb8_WkJD', 'f1924fb8_WkJD'
    ],
    'b502217f-a9d0-4aef-99e6-8a784adedc65': [
      'zbc 2', 'zbc2',
      'afrozstream:9a7cac9e_WkJDMg', '9a7cac9e_WkJDMg'
    ]
  };

  for (const item of mapById[ch.id] || []) {
    aliases.add(item);
  }
  return Array.from(aliases).filter(Boolean);
}

export function isCustomOverrideHostAllowed(hostname: string): boolean {
  const lower = String(hostname || '').toLowerCase().trim();
  if (!lower) return false;
  if (overridesState.globalCdnHost) {
    try {
      const gh = new URL(overridesState.globalCdnHost).hostname.toLowerCase();
      if (lower === gh || lower.endsWith('.' + gh)) return true;
    } catch {}
  }
  for (const ov of Object.values(overridesState.channelOverrides)) {
    if (!ov.streamUrl) continue;
    try {
      const uh = new URL(ov.streamUrl).hostname.toLowerCase();
      if (lower === uh || lower.endsWith('.' + uh)) return true;
    } catch {}
  }
  return false;
}
