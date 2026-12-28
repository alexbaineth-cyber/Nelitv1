import type { Express, Request, Response } from 'express';
import {
  executeDirectBrainCommand,
  processNeliBrainInput,
} from './engine.ts';
import { neliBrainMemory } from './memory.ts';
import { getCatalogBreakdown, getRegistryCounts, listRegisteredCommands } from './registry.ts';
import { getPublicScreenCatalog, normalizePlatform } from './screenMap.ts';
import type { BrainClientContextInput } from './types.ts';

const PUBLIC_SITE_URL = (
  process.env.NELITV_PUBLIC_URL || 'https://nelitv.ai.studio'
).replace(/\/+$/, '');

// Lightweight sliding-window rate limiter per IP for /api/brain/*
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 60;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(req: Request, res: Response): boolean {
  const ip =
    String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
    req.socket?.remoteAddress ||
    'unknown';
  const now = Date.now();
  let bucket = rateBuckets.get(ip);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
    rateBuckets.set(ip, bucket);
  }
  bucket.count += 1;
  if (bucket.count > RATE_LIMIT_MAX_REQUESTS) {
    res.status(429).json({
      success: false,
      error: 'Too many requests to Neli Brain. Please wait a moment.',
    });
    return false;
  }
  return true;
}

function readClientContext(req: Request): BrainClientContextInput {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
  const ctxObj =
    body.context && typeof body.context === 'object'
      ? (body.context as Record<string, any>)
      : {};

  const headerSession = req.get('x-brain-session') || '';
  const querySession = typeof req.query.sessionId === 'string' ? req.query.sessionId : '';
  const sessionId =
    typeof ctxObj.sessionId === 'string'
      ? ctxObj.sessionId
      : typeof body.sessionId === 'string'
      ? body.sessionId
      : headerSession || querySession || 'default';

  const userId =
    typeof ctxObj.userId === 'string'
      ? ctxObj.userId
      : typeof body.userId === 'string'
      ? body.userId
      : undefined;

  const prefRaw = String(ctxObj.preferredLanguage || body.locale || 'auto').toLowerCase();
  const preferredLanguage: 'sw' | 'en' | 'auto' =
    prefRaw === 'sw' ? 'sw' : prefRaw === 'en' ? 'en' : 'auto';

  const rawPlatform = ctxObj.platform || body.platform;
  const uiSnapshot =
    ctxObj.uiSnapshot && typeof ctxObj.uiSnapshot === 'object'
      ? ctxObj.uiSnapshot
      : body.uiSnapshot && typeof body.uiSnapshot === 'object'
      ? body.uiSnapshot
      : undefined;

  return {
    sessionId,
    userId,
    currentScreen: typeof ctxObj.currentScreen === 'string' ? ctxObj.currentScreen : undefined,
    platform: rawPlatform ? normalizePlatform(String(rawPlatform)) : undefined,
    uiSnapshot,
    currentChannelId:
      typeof ctxObj.currentChannelId === 'string' || ctxObj.currentChannelId === null
        ? ctxObj.currentChannelId
        : undefined,
    playbackState:
      ctxObj.playbackState && typeof ctxObj.playbackState === 'object'
        ? ctxObj.playbackState
        : undefined,
    continueWatching: Array.isArray(ctxObj.continueWatching)
      ? ctxObj.continueWatching
      : undefined,
    preferredLanguage,
    ageVerified: Boolean(ctxObj.ageVerified ?? body.ageVerified),
  };
}

export function registerNeliBrainRoutes(
  app: Express,
  verifyPortalAdmin: (req: Request) => boolean
): void {
  // GET /api/brain/status — public non-secret health & engine descriptor
  app.get('/api/brain/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const counts = getRegistryCounts();
    return res.json({
      success: true,
      baseUrl: PUBLIC_SITE_URL,
      engine: 'neli-brain-local-v1',
      mode: 'local-rule-based',
      externalAiEnabled: false,
      supportedLanguages: ['sw', 'en', 'mixed'],
      pipeline: [
        'USER_INPUT',
        'LANGUAGE_DETECTION',
        'NORMALIZATION',
        'INTENT_RECOGNITION',
        'ENTITY_EXTRACTION',
        'CONTEXT_CHECK',
        'COMMAND_GENERATION',
        'VALIDATION',
        'EXECUTION',
        'RESPONSE',
      ],
      commands: counts,
      catalog: getCatalogBreakdown(),
    });
  });

  // GET /api/brain/tools — registered Command Registry catalog (no handlers exposed)
  app.get('/api/brain/tools', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const tools = listRegisteredCommands();
    return res.json({
      success: true,
      engine: 'neli-brain-local-v1',
      externalAiEnabled: false,
      counts: getRegistryCounts(),
      tools,
    });
  });

  // GET /api/brain/screens — NeliPlay screen taxonomy & integration contract for Mobile/TV/PC/Web apps
  app.get('/api/brain/screens', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      success: true,
      engine: 'neli-brain-local-v1',
      externalAiEnabled: false,
      ...getPublicScreenCatalog(),
    });
  });

  // POST /api/brain/chat — natural language input through full 10-stage pipeline
  app.post('/api/brain/chat', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!checkRateLimit(req, res)) return;

    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    const message =
      typeof b.message === 'string'
        ? b.message
        : typeof b.input === 'string'
        ? b.input
        : typeof b.text === 'string'
        ? b.text
        : typeof b.transcript === 'string'
        ? b.transcript
        : '';

    if (!message.trim()) {
      return res.status(400).json({
        success: false,
        error: 'A non-empty "message" string is required.',
      });
    }
    if (message.length > 500) {
      return res.status(400).json({
        success: false,
        error: 'Message exceeds maximum length of 500 characters.',
      });
    }

    try {
      const result = await processNeliBrainInput(message, readClientContext(req));
      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: String(err?.message || 'Neli Brain processing failed.'),
      });
    }
  });

  // POST /api/brain/command — direct validated registered command execution
  app.post('/api/brain/command', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!checkRateLimit(req, res)) return;

    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    const commandName =
      typeof b.command === 'string'
        ? b.command
        : typeof b.name === 'string'
        ? b.name
        : '';
    if (!commandName.trim()) {
      return res.status(400).json({
        success: false,
        error: 'A valid registered "command" name is required.',
      });
    }

    const params =
      b.params && typeof b.params === 'object' && !Array.isArray(b.params)
        ? (b.params as Record<string, unknown>)
        : {};

    try {
      const result = await executeDirectBrainCommand(
        commandName,
        params,
        readClientContext(req)
      );
      return res.status(result.success ? 200 : 400).json(result);
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: String(err?.message || 'Command execution failed.'),
      });
    }
  });

  // GET /api/brain/memory — caller-isolated context memory (all=1 requires portal admin auth)
  app.get('/api/brain/memory', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.query.all === '1') {
      if (!verifyPortalAdmin(req)) {
        return res.status(401).json({
          success: false,
          error: 'Admin portal authentication required to inspect all sessions.',
        });
      }
      return res.json({
        success: true,
        scope: 'admin_all',
        summary: neliBrainMemory.getAdminSummary(),
      });
    }

    const ctxInput = readClientContext(req);
    const sessionKey = neliBrainMemory.resolveSessionId(ctxInput);
    const mem = neliBrainMemory.peek(sessionKey);
    return res.json({
      success: true,
      sessionId: sessionKey,
      exists: Boolean(mem),
      memory: mem
        ? {
            turnCount: mem.turnCount,
            preferredLanguage: mem.preferredLanguage,
            currentScreen: mem.currentScreen,
            platform: mem.platform,
            detectedScreen: mem.detectedScreen,
            uiSnapshot: mem.uiSnapshot,
            currentChannelId: mem.currentChannelId,
            lastIntent: mem.lastIntent,
            lastCommand: mem.lastCommand,
            lastSearchQuery: mem.lastSearchQuery,
            lastSearchGenre: mem.lastSearchGenre,
            lastSearchContentType: mem.lastSearchContentType,
            lastSearchResults: mem.lastSearchResults,
            selectedContent: mem.selectedContent,
            pendingSlot: mem.pendingSlot ? mem.pendingSlot.slotName : null,
            playbackState: mem.playbackState,
            continueWatchingCount: mem.continueWatching.length,
            updatedAt: new Date(mem.updatedAt).toISOString(),
            expiresAt: new Date(mem.expiresAt).toISOString(),
          }
        : null,
    });
  });

  // POST /api/brain/memory/reset — caller-isolated reset (all=true requires portal admin auth)
  app.post('/api/brain/memory/reset', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    if (b.all === true) {
      if (!verifyPortalAdmin(req)) {
        return res.status(401).json({
          success: false,
          error: 'Admin portal authentication required to clear all sessions.',
        });
      }
      const cleared = neliBrainMemory.resetAll();
      return res.json({ success: true, clearedSessions: cleared });
    }
    const ctxInput = readClientContext(req);
    const sessionKey = neliBrainMemory.resolveSessionId(ctxInput);
    const removed = neliBrainMemory.reset(sessionKey);
    return res.json({ success: true, sessionId: sessionKey, reset: removed });
  });

  // GET /api/brain/history — STRICTLY ADMIN ONLY (portal token required)
  app.get('/api/brain/history', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!verifyPortalAdmin(req)) {
      return res.status(401).json({
        success: false,
        error: 'Admin portal authentication required for Brain Lab execution history.',
      });
    }
    const limitRaw = typeof req.query.limit === 'string' ? parseInt(req.query.limit, 10) : 50;
    const history = neliBrainMemory.getHistory(limitRaw);
    return res.json({
      success: true,
      count: history.length,
      history,
    });
  });
}
