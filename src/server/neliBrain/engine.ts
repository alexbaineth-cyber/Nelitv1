import { neliBrainMemory } from './memory.ts';
import { analyzeInput } from './nlp.ts';
import {
  getCommandDefinition,
  validateCommandParams,
} from './registry.ts';
import type {
  BrainClientContextInput,
  BrainCommand,
  BrainContext,
  BrainExecutionResult,
  BrainPipelineResult,
  IntelligenceProvider,
} from './types.ts';

// Pluggable provider hook (kept strictly local — no external AI registered!)
const customProviders: IntelligenceProvider[] = [];

export function registerIntelligenceProvider(provider: IntelligenceProvider): void {
  if (provider.isExternal) {
    throw new Error('External AI providers are disabled in local Neli Brain mode.');
  }
  customProviders.push(provider);
}

function makeHistoryId(): string {
  return `nb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function buildContextSnapshot(ctx: BrainContext): BrainPipelineResult['contextSnapshot'] {
  return {
    sessionId: ctx.sessionId,
    turnCount: ctx.turnCount,
    currentScreen: ctx.currentScreen,
    platform: ctx.platform,
    detectedScreenId: ctx.detectedScreen?.screenId || null,
    activeModal: ctx.detectedScreen?.activeModal || null,
    lastIntent: ctx.lastIntent,
    lastCommand: ctx.lastCommand,
    lastSearchQuery: ctx.lastSearchQuery,
    lastResultsCount: ctx.lastSearchResults.length,
    selectedContentTitle: ctx.selectedContent?.title || null,
    pendingSlot: ctx.pendingSlot?.slotName || null,
    preferredLanguage: ctx.preferredLanguage,
  };
}

function buildContextCheckFields(ctx: BrainContext) {
  return {
    currentScreen: ctx.currentScreen,
    platform: ctx.platform,
    detectedScreenId: ctx.detectedScreen?.screenId || ctx.currentScreen,
    detectionSource: ctx.detectedScreen?.source || 'fallback',
    activeModal: ctx.detectedScreen?.activeModal || null,
    lastIntent: ctx.lastIntent,
    lastResultsCount: ctx.lastSearchResults.length,
  };
}

/**
 * Runs the full 10-stage local Neli Brain pipeline:
 * USER INPUT -> LANGUAGE DETECTION -> NORMALIZATION -> INTENT RECOGNITION
 * -> ENTITY EXTRACTION -> CONTEXT CHECK -> COMMAND GENERATION
 * -> VALIDATION -> EXECUTION -> RESPONSE
 */
export async function processNeliBrainInput(
  rawInput: string,
  clientContext?: BrainClientContextInput
): Promise<BrainPipelineResult> {
  const startedAt = Date.now();
  const input = String(rawInput || '').trim().slice(0, 500);
  const sessionKey = neliBrainMemory.resolveSessionId(clientContext);
  const ctx = neliBrainMemory.getOrCreate(sessionKey, clientContext);

  const localeHint = clientContext?.preferredLanguage || 'auto';
  const prevPendingSlot = ctx.pendingSlot;
  const ageVerified = Boolean(clientContext?.ageVerified);

  // 1-5: Language detection, normalization, intent recognition, entity extraction
  let analysis = analyzeInput(input, ctx, localeHint);
  let activeProviderId = 'local-rules-v1';

  // Optional pluggable local provider override (never external)
  for (const provider of customProviders) {
    const candidate = await provider.analyze(input, ctx);
    if (candidate) {
      analysis = candidate;
      activeProviderId = provider.id;
      break;
    }
  }

  // 6: Context check
  const contextNotes: string[] = [];
  let pendingSlotResolved = false;
  let usedContext = false;

  if (analysis.entities._resolvedPendingSlot) {
    pendingSlotResolved = true;
    usedContext = true;
    contextNotes.push(`Resolved pending slot "${prevPendingSlot?.slotName}" for ${prevPendingSlot?.intent}.`);
    delete analysis.entities._resolvedPendingSlot;
    ctx.pendingSlot = null;
  }
  if (analysis.intent === 'PLAY_CONTENT' && typeof analysis.entities.ordinal === 'number') {
    usedContext = true;
    contextNotes.push(`Selected result #${analysis.entities.ordinal} from ${ctx.lastSearchResults.length} stored search results.`);
  }
  if (analysis.intent === 'REPEAT_RESPONSE' && ctx.lastResponse) {
    usedContext = true;
    contextNotes.push(`Repeating last response from command ${ctx.lastResponse.commandName || 'NONE'}.`);
  }
  if (analysis.intent === 'CANCEL_COMMAND' && prevPendingSlot) {
    usedContext = true;
    contextNotes.push(`Cleared pending slot "${prevPendingSlot.slotName}".`);
  }
  if (analysis.intent === 'CONTINUE_WATCHING' && ctx.continueWatching.length > 0) {
    usedContext = true;
    contextNotes.push(`Found ${ctx.continueWatching.length} continue-watching item(s) in session context.`);
  }
  if (analysis.intent === 'GET_PLAYBACK_STATUS' && ctx.playbackState) {
    usedContext = true;
    contextNotes.push(`Read active playback state (${ctx.playbackState.active ? 'active' : 'idle'}).`);
  }

  // Handle clarification / ambiguous input (no command executed yet)
  if (analysis.ambiguous) {
    if (analysis.pendingSlotToSet) {
      ctx.pendingSlot = analysis.pendingSlotToSet;
    }
    ctx.turnCount += 1;
    ctx.lastIntent = analysis.intent;

    const qSw = analysis.clarificationSw || 'Tafadhali fafanua ombi lako.';
    const qEn = analysis.clarificationEn || 'Please clarify your request.';
    const reply = analysis.responseLanguage === 'sw' ? qSw : qEn;
    ctx.lastResponse = { replySw: qSw, replyEn: qEn, commandName: null };

    const durationMs = Date.now() - startedAt;
    neliBrainMemory.recordHistory({
      id: makeHistoryId(),
      timestamp: new Date().toISOString(),
      sessionId: sessionKey,
      input,
      language: analysis.detectedLanguage,
      intent: analysis.intent,
      commandName: null,
      params: analysis.entities,
      validated: false,
      executed: false,
      success: true,
      supportStatus: 'clarification',
      durationMs,
      screenId: ctx.detectedScreen?.screenId,
      platform: ctx.platform,
    });

    return {
      success: true,
      engine: 'neli-brain-local-v1',
      externalAiEnabled: false,
      provider: activeProviderId,
      sessionId: sessionKey,
      timestamp: new Date().toISOString(),
      durationMs,
      input,
      detectedScreen: ctx.detectedScreen,
      availableActions: ctx.detectedScreen?.availableActions || [],
      stages: {
        languageDetection: analysis.detectedLanguage,
        normalization: analysis.strippedInput || analysis.normalizedInput,
        intentRecognition: {
          intent: analysis.intent,
          confidence: analysis.confidence,
          fuzzyMatched: analysis.fuzzyMatched,
          fuzzyNotes: analysis.fuzzyNotes,
        },
        entityExtraction: analysis.entities,
        contextCheck: {
          usedContext,
          notes: contextNotes,
          ...buildContextCheckFields(ctx),
          pendingSlotResolved,
        },
        generatedCommand: null,
        validation: null,
        execution: {
          executed: false,
          success: true,
          supportStatus: 'clarification',
          commandName: null,
        },
      },
      understood: {
        language: analysis.detectedLanguage,
        responseLanguage: analysis.responseLanguage,
        intent: analysis.intent,
        confidence: analysis.confidence,
        params: analysis.entities,
        fuzzyMatched: analysis.fuzzyMatched,
        needsClarification: true,
      },
      command: null,
      validatedCommand: null,
      executionResult: null,
      reply,
      replySw: qSw,
      replyEn: qEn,
      speechText: reply,
      clarification: {
        needed: true,
        questionSw: qSw,
        questionEn: qEn,
      },
      clientAction: { type: 'NONE' },
      results: [],
      contextSnapshot: buildContextSnapshot(ctx),
    };
  }

  // 7: Command Generation
  const def = getCommandDefinition(analysis.intent);
  const generatedCommand: BrainCommand | null = def
    ? {
        commandId: def.id,
        name: def.name,
        intent: def.intent,
        category: def.category,
        params: { ...analysis.entities },
      }
    : null;

  if (!def || !generatedCommand) {
    const msgSw = 'Samahani, amri hii bado haijasajiliwa kwenye Neli Brain.';
    const msgEn = 'Sorry, this command is not registered in Neli Brain yet.';
    const reply = analysis.responseLanguage === 'sw' ? msgSw : msgEn;
    ctx.turnCount += 1;
    const durationMs = Date.now() - startedAt;

    return {
      success: false,
      engine: 'neli-brain-local-v1',
      externalAiEnabled: false,
      provider: activeProviderId,
      sessionId: sessionKey,
      timestamp: new Date().toISOString(),
      durationMs,
      input,
      detectedScreen: ctx.detectedScreen,
      availableActions: ctx.detectedScreen?.availableActions || [],
      stages: {
        languageDetection: analysis.detectedLanguage,
        normalization: analysis.strippedInput || analysis.normalizedInput,
        intentRecognition: {
          intent: analysis.intent,
          confidence: analysis.confidence,
          fuzzyMatched: analysis.fuzzyMatched,
          fuzzyNotes: analysis.fuzzyNotes,
        },
        entityExtraction: analysis.entities,
        contextCheck: {
          usedContext,
          notes: contextNotes,
          ...buildContextCheckFields(ctx),
          pendingSlotResolved,
        },
        generatedCommand: null,
        validation: { valid: false, errors: ['Command not found in registry.'], sanitizedParams: {} },
        execution: {
          executed: false,
          success: false,
          supportStatus: 'unsupported',
          commandName: null,
          error: 'Command not registered.',
        },
      },
      understood: {
        language: analysis.detectedLanguage,
        responseLanguage: analysis.responseLanguage,
        intent: analysis.intent,
        confidence: analysis.confidence,
        params: analysis.entities,
        fuzzyMatched: analysis.fuzzyMatched,
        needsClarification: false,
      },
      command: null,
      validatedCommand: null,
      executionResult: null,
      reply,
      replySw: msgSw,
      replyEn: msgEn,
      speechText: reply,
      clientAction: { type: 'NONE' },
      results: [],
      contextSnapshot: buildContextSnapshot(ctx),
    };
  }

  // 8: Strict Validation
  const validation = validateCommandParams(def, generatedCommand.params);
  if (!validation.valid) {
    const errText = validation.errors.join(' ');
    const msgSw = `Amri haikuweza kutekelezwa kwa sababu ya vigezo visivyo sahihi: ${errText}`;
    const msgEn = `Command validation failed: ${errText}`;
    const reply = analysis.responseLanguage === 'sw' ? msgSw : msgEn;
    ctx.turnCount += 1;
    const durationMs = Date.now() - startedAt;

    neliBrainMemory.recordHistory({
      id: makeHistoryId(),
      timestamp: new Date().toISOString(),
      sessionId: sessionKey,
      input,
      language: analysis.detectedLanguage,
      intent: analysis.intent,
      commandName: def.name,
      params: generatedCommand.params,
      validated: false,
      executed: false,
      success: false,
      supportStatus: def.supportStatus,
      durationMs,
      error: errText,
      screenId: ctx.detectedScreen?.screenId,
      platform: ctx.platform,
    });

    return {
      success: false,
      engine: 'neli-brain-local-v1',
      externalAiEnabled: false,
      provider: activeProviderId,
      sessionId: sessionKey,
      timestamp: new Date().toISOString(),
      durationMs,
      input,
      detectedScreen: ctx.detectedScreen,
      availableActions: ctx.detectedScreen?.availableActions || [],
      stages: {
        languageDetection: analysis.detectedLanguage,
        normalization: analysis.strippedInput || analysis.normalizedInput,
        intentRecognition: {
          intent: analysis.intent,
          confidence: analysis.confidence,
          fuzzyMatched: analysis.fuzzyMatched,
          fuzzyNotes: analysis.fuzzyNotes,
        },
        entityExtraction: analysis.entities,
        contextCheck: {
          usedContext,
          notes: contextNotes,
          ...buildContextCheckFields(ctx),
          pendingSlotResolved,
        },
        generatedCommand,
        validation,
        execution: {
          executed: false,
          success: false,
          supportStatus: def.supportStatus,
          commandName: def.name,
          error: errText,
        },
      },
      understood: {
        language: analysis.detectedLanguage,
        responseLanguage: analysis.responseLanguage,
        intent: analysis.intent,
        confidence: analysis.confidence,
        params: analysis.entities,
        fuzzyMatched: analysis.fuzzyMatched,
        needsClarification: false,
      },
      command: generatedCommand,
      validatedCommand: null,
      executionResult: null,
      reply,
      replySw: msgSw,
      replyEn: msgEn,
      speechText: reply,
      clientAction: { type: 'NONE' },
      results: [],
      contextSnapshot: buildContextSnapshot(ctx),
    };
  }

  const validatedCommand: BrainCommand = {
    ...generatedCommand,
    params: validation.sanitizedParams,
  };

  // Clear stale pending slot if executing a different command
  if (def.name !== 'CANCEL_COMMAND' && prevPendingSlot && !pendingSlotResolved) {
    ctx.pendingSlot = null;
  }

  // 9: Execution
  let executionResult: BrainExecutionResult;
  try {
    executionResult = await def.execute(validatedCommand.params, ctx, { ageVerified });
  } catch (err: any) {
    const errMsg = String(err?.message || 'Command execution error');
    executionResult = {
      executed: true,
      success: false,
      supportStatus: def.supportStatus,
      messageSw: 'Kumetokea hitilafu wakati wa kutekeleza amri hii.',
      messageEn: 'An error occurred while executing this command.',
      clientAction: { type: 'NONE' },
      error: errMsg,
    };
  }

  // 10: Update context & build final response
  ctx.turnCount += 1;
  ctx.lastIntent = def.intent;
  ctx.lastCommand = def.name;
  if (def.name !== 'REPEAT_RESPONSE') {
    ctx.lastResponse = {
      replySw: executionResult.messageSw,
      replyEn: executionResult.messageEn,
      commandName: def.name,
    };
  }

  const useSw =
    def.name === 'CHANGE_LANGUAGE'
      ? validatedCommand.params.language === 'sw'
      : analysis.responseLanguage === 'sw';
  const reply = useSw ? executionResult.messageSw : executionResult.messageEn;
  const durationMs = Date.now() - startedAt;

  neliBrainMemory.recordHistory({
    id: makeHistoryId(),
    timestamp: new Date().toISOString(),
    sessionId: sessionKey,
    input,
    language: analysis.detectedLanguage,
    intent: def.intent,
    commandName: def.name,
    params: validatedCommand.params,
    validated: true,
    executed: executionResult.executed,
    success: executionResult.success,
    supportStatus: def.name === 'CANCEL_COMMAND' ? 'cancelled' : executionResult.supportStatus,
    durationMs,
    error: executionResult.error,
    screenId: ctx.detectedScreen?.screenId,
    platform: ctx.platform,
  });

  return {
    success: executionResult.success,
    engine: 'neli-brain-local-v1',
    externalAiEnabled: false,
    provider: activeProviderId,
    sessionId: sessionKey,
    timestamp: new Date().toISOString(),
    durationMs,
    input,
    detectedScreen: ctx.detectedScreen,
    availableActions: ctx.detectedScreen?.availableActions || [],
    stages: {
      languageDetection: analysis.detectedLanguage,
      normalization: analysis.strippedInput || analysis.normalizedInput,
      intentRecognition: {
        intent: analysis.intent,
        confidence: analysis.confidence,
        fuzzyMatched: analysis.fuzzyMatched,
        fuzzyNotes: analysis.fuzzyNotes,
      },
      entityExtraction: analysis.entities,
      contextCheck: {
        usedContext,
        notes: contextNotes,
        ...buildContextCheckFields(ctx),
        pendingSlotResolved,
      },
      generatedCommand,
      validation,
      execution: {
        executed: executionResult.executed,
        success: executionResult.success,
        supportStatus: def.name === 'CANCEL_COMMAND' ? 'cancelled' : executionResult.supportStatus,
        commandName: def.name,
        error: executionResult.error,
      },
    },
    understood: {
      language: analysis.detectedLanguage,
      responseLanguage: useSw ? 'sw' : 'en',
      intent: def.intent,
      confidence: analysis.confidence,
      params: validatedCommand.params,
      fuzzyMatched: analysis.fuzzyMatched,
      needsClarification: false,
    },
    command: generatedCommand,
    validatedCommand,
    executionResult,
    reply,
    replySw: executionResult.messageSw,
    replyEn: executionResult.messageEn,
    speechText: executionResult.messageEn,
    clientAction: executionResult.clientAction,
    results: executionResult.data?.results || [],
    contextSnapshot: buildContextSnapshot(ctx),
  };
}

/**
 * Direct validated command execution endpoint (used by POST /api/brain/command).
 */
export async function executeDirectBrainCommand(
  commandName: string,
  params: Record<string, unknown>,
  clientContext?: BrainClientContextInput
): Promise<BrainPipelineResult> {
  const startedAt = Date.now();
  const normalizedName = String(commandName || '').trim().toUpperCase();
  const sessionKey = neliBrainMemory.resolveSessionId(clientContext);
  const ctx = neliBrainMemory.getOrCreate(sessionKey, clientContext);
  const def = getCommandDefinition(normalizedName);

  if (!def) {
    const durationMs = Date.now() - startedAt;
    return {
      success: false,
      engine: 'neli-brain-local-v1',
      externalAiEnabled: false,
      provider: 'direct-command',
      sessionId: sessionKey,
      timestamp: new Date().toISOString(),
      durationMs,
      input: normalizedName,
      detectedScreen: ctx.detectedScreen,
      availableActions: ctx.detectedScreen?.availableActions || [],
      stages: {
        languageDetection: 'en',
        normalization: normalizedName.toLowerCase(),
        intentRecognition: { intent: normalizedName || 'UNKNOWN', confidence: 0, fuzzyMatched: false, fuzzyNotes: [] },
        entityExtraction: params || {},
        contextCheck: {
          usedContext: false,
          notes: [],
          ...buildContextCheckFields(ctx),
          pendingSlotResolved: false,
        },
        generatedCommand: null,
        validation: { valid: false, errors: [`Unknown command "${normalizedName}".`], sanitizedParams: {} },
        execution: {
          executed: false,
          success: false,
          supportStatus: 'unsupported',
          commandName: null,
          error: `Unknown command "${normalizedName}".`,
        },
      },
      understood: {
        language: 'en',
        responseLanguage: 'en',
        intent: normalizedName || 'UNKNOWN',
        confidence: 0,
        params: params || {},
        fuzzyMatched: false,
        needsClarification: false,
      },
      command: null,
      validatedCommand: null,
      executionResult: null,
      reply: `Unknown command "${normalizedName}".`,
      replySw: `Amri "${normalizedName}" haijulikani.`,
      replyEn: `Unknown command "${normalizedName}".`,
      speechText: `Unknown command.`,
      clientAction: { type: 'NONE' },
      results: [],
      contextSnapshot: buildContextSnapshot(ctx),
    };
  }

  const generatedCommand: BrainCommand = {
    commandId: def.id,
    name: def.name,
    intent: def.intent,
    category: def.category,
    params: params && typeof params === 'object' ? params : {},
  };

  const validation = validateCommandParams(def, generatedCommand.params);
  if (!validation.valid) {
    const errText = validation.errors.join(' ');
    const durationMs = Date.now() - startedAt;
    neliBrainMemory.recordHistory({
      id: makeHistoryId(),
      timestamp: new Date().toISOString(),
      sessionId: sessionKey,
      input: `[COMMAND] ${def.name}`,
      language: 'en',
      intent: def.intent,
      commandName: def.name,
      params: generatedCommand.params,
      validated: false,
      executed: false,
      success: false,
      supportStatus: def.supportStatus,
      durationMs,
      error: errText,
      screenId: ctx.detectedScreen?.screenId,
      platform: ctx.platform,
    });
    return {
      success: false,
      engine: 'neli-brain-local-v1',
      externalAiEnabled: false,
      provider: 'direct-command',
      sessionId: sessionKey,
      timestamp: new Date().toISOString(),
      durationMs,
      input: `[COMMAND] ${def.name}`,
      detectedScreen: ctx.detectedScreen,
      availableActions: ctx.detectedScreen?.availableActions || [],
      stages: {
        languageDetection: 'en',
        normalization: def.name.toLowerCase(),
        intentRecognition: { intent: def.intent, confidence: 1, fuzzyMatched: false, fuzzyNotes: [] },
        entityExtraction: generatedCommand.params,
        contextCheck: {
          usedContext: false,
          notes: [],
          ...buildContextCheckFields(ctx),
          pendingSlotResolved: false,
        },
        generatedCommand,
        validation,
        execution: {
          executed: false,
          success: false,
          supportStatus: def.supportStatus,
          commandName: def.name,
          error: errText,
        },
      },
      understood: {
        language: 'en',
        responseLanguage: 'en',
        intent: def.intent,
        confidence: 1,
        params: generatedCommand.params,
        fuzzyMatched: false,
        needsClarification: false,
      },
      command: generatedCommand,
      validatedCommand: null,
      executionResult: null,
      reply: errText,
      replySw: `Hitilafu ya vigezo: ${errText}`,
      replyEn: errText,
      speechText: 'Command validation failed.',
      clientAction: { type: 'NONE' },
      results: [],
      contextSnapshot: buildContextSnapshot(ctx),
    };
  }

  const validatedCommand: BrainCommand = {
    ...generatedCommand,
    params: validation.sanitizedParams,
  };

  const executionResult = await def.execute(validatedCommand.params, ctx, {
    ageVerified: Boolean(clientContext?.ageVerified),
  });
  ctx.turnCount += 1;
  ctx.lastIntent = def.intent;
  ctx.lastCommand = def.name;
  ctx.lastResponse = {
    replySw: executionResult.messageSw,
    replyEn: executionResult.messageEn,
    commandName: def.name,
  };

  const durationMs = Date.now() - startedAt;
  neliBrainMemory.recordHistory({
    id: makeHistoryId(),
    timestamp: new Date().toISOString(),
    sessionId: sessionKey,
    input: `[COMMAND] ${def.name}`,
    language: 'en',
    intent: def.intent,
    commandName: def.name,
    params: validatedCommand.params,
    validated: true,
    executed: executionResult.executed,
    success: executionResult.success,
    supportStatus: executionResult.supportStatus,
    durationMs,
    error: executionResult.error,
    screenId: ctx.detectedScreen?.screenId,
    platform: ctx.platform,
  });

  const useSw = ctx.preferredLanguage === 'sw';
  return {
    success: executionResult.success,
    engine: 'neli-brain-local-v1',
    externalAiEnabled: false,
    provider: 'direct-command',
    sessionId: sessionKey,
    timestamp: new Date().toISOString(),
    durationMs,
    input: `[COMMAND] ${def.name}`,
    detectedScreen: ctx.detectedScreen,
    availableActions: ctx.detectedScreen?.availableActions || [],
    stages: {
      languageDetection: useSw ? 'sw' : 'en',
      normalization: def.name.toLowerCase(),
      intentRecognition: { intent: def.intent, confidence: 1, fuzzyMatched: false, fuzzyNotes: [] },
      entityExtraction: validatedCommand.params,
      contextCheck: {
        usedContext: false,
        notes: [],
        ...buildContextCheckFields(ctx),
        pendingSlotResolved: false,
      },
      generatedCommand,
      validation,
      execution: {
        executed: executionResult.executed,
        success: executionResult.success,
        supportStatus: executionResult.supportStatus,
        commandName: def.name,
        error: executionResult.error,
      },
    },
    understood: {
      language: useSw ? 'sw' : 'en',
      responseLanguage: useSw ? 'sw' : 'en',
      intent: def.intent,
      confidence: 1,
      params: validatedCommand.params,
      fuzzyMatched: false,
      needsClarification: false,
    },
    command: generatedCommand,
    validatedCommand,
    executionResult,
    reply: useSw ? executionResult.messageSw : executionResult.messageEn,
    replySw: executionResult.messageSw,
    replyEn: executionResult.messageEn,
    speechText: executionResult.messageEn,
    clientAction: executionResult.clientAction,
    results: executionResult.data?.results || [],
    contextSnapshot: buildContextSnapshot(ctx),
  };
}
