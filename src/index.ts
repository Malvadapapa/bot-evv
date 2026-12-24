import fs from 'fs';
import { Boom } from '@hapi/boom';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WASocket
} from '@whiskeysockets/baileys';
import qrcode from 'qrcode-terminal';
import pino from 'pino';

import { env } from './config/env.js';
import { character } from './config/character.js';
import { CURRENT_VERSION, buildUpdateBroadcastMessage } from './config/changelog.js';
import {
  Database,
  MessageRepository,
  MentionRepository,
  SummaryRepository,
  BirthdayRepository,
  StatisticsRepository,
  JobExecutionRepository,
  NewsRepository,
  HoroscopeRepository,
  GuardrailsRepository,
  ReminderRepository,
  MemoryRepository,
  AITelemetryRepository,
  CustomProviderRepository,
  toPublicCustomProvider
} from './database/index.js';
import { MetaAIProvider } from './ai/providers/meta-ai.provider.js';
import { ExternalLLMProvider } from './ai/providers/external-llm.provider.js';
import { GeminiProvider } from './ai/providers/gemini.provider.js';
import { LocalEmbeddingProvider } from './ai/providers/local-embedding.provider.js';
import {
  AIService,
  SummaryService,
  MentionService,
  ContextMarkerService,
  BirthdayService,
  StatisticsService,
  InactivityService,
  NewsService,
  CommandService,
  SchedulerService,
  WeatherService,
  HoroscopeService,
  GuardrailsService,
  ReminderService,
  HolidayService,
  MemoryRagService,
  MemoryConsolidatorService,
  InteractionRouterService,
  ModelCatalogService,
  PromptConfigService,
  TtsService,
  DEFAULT_VOICE_CONFIG,
  isPromptKey,
  type VoiceFxId,
  type VoiceEngine,
  type SchedulerTargetAdapter
} from './services/index.js';
import { EventHandler } from './bot/event-handler.js';
import { ReconnectController } from './bot/reconnect-controller.js';
import { StatusServer, type ConnectionState, type RuntimeBotConfig } from './server/status-server.js';
import { readSanitizedPm2Logs } from './server/diagnostics.js';
import { getTodayCordoba } from './utils/date.js';

let currentSocket: WASocket | null = null;
let isShuttingDown = false;
const getSocket = () => currentSocket;

// Estado compartido de conexión para el Panel Web (/ /status /qr)
const botStartedAt = Date.now();
let connectionState: ConnectionState = 'CONNECTING';
let connectedAt: number | null = null;
let lastMessageAt: number | null = null;
let lastDisconnectCode: number | null = null;
let currentQr: string | null = null;
let currentPairingCode: string | null = null;
let pendingPairingPhone: string | null = null;
let pairingResolvers: Array<(res: { ok: boolean; code?: string; error?: string }) => void> = [];
let activeBotNumber: string | null = null;
let loggedOutAutoResetDone = false;

function formatPairingCode(raw: string): string {
  const clean = (raw || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (clean.length === 8) return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  return clean || raw;
}

function resolvePairingWaiters(res: { ok: boolean; code?: string; error?: string }): void {
  const waiters = pairingResolvers;
  pairingResolvers = [];
  for (const resolve of waiters) {
    try {
      resolve(res);
    } catch {}
  }
}

function getAuthDir(): string {
  return fs.existsSync('./auth_info_baileys') ? './auth_info_baileys' : './auth_info_poc';
}

function clearAuthDir(authDir: string): void {
  try {
    fs.rmSync(authDir, { recursive: true, force: true });
    fs.mkdirSync(authDir, { recursive: true });
    console.log(`🧹 [Auth] Credenciales revocadas eliminadas en ${authDir}. Generando nuevo QR...`);
  } catch (err: any) {
    console.error(`❌ [Auth] No se pudo limpiar ${authDir}:`, err?.message || err);
  }
}

// 1. Inicialización de Base de Datos SQLite (Nativa Node v24)
console.log(`📦 [Database] Conectando base de datos SQLite en: ${env.DB_PATH}`);
const db = Database.getInstance(env.DB_PATH);

// 2. Instanciación de Repositorios
const messageRepo = new MessageRepository(db);
const mentionRepo = new MentionRepository(db);
const summaryRepo = new SummaryRepository(db);
const birthdayRepo = new BirthdayRepository(db);
const statsRepo = new StatisticsRepository(db);
const jobExecutionRepo = new JobExecutionRepository(db);
const newsRepo = new NewsRepository(db);
const horoscopeRepo = new HoroscopeRepository(db);
const guardrailsRepo = new GuardrailsRepository(db);
const reminderRepo = new ReminderRepository(db);
const memoryRepo = new MemoryRepository(db);
const aiTelemetryRepo = new AITelemetryRepository(db);

// 3. Configuración de Proveedores de IA (Groq -> Gemini Gratis -> Custom Gratis -> Gemini Pago -> Embeddings locales $0)
const externalProvider = env.AI_API_KEY
  ? new ExternalLLMProvider(
      env.AI_PROVIDER,
      env.AI_API_KEY,
      env.AI_MODEL,
      env.CONTEXT_WINDOW_MESSAGES,
      undefined,
      `External LLM (${env.AI_PROVIDER.toUpperCase()} · ${env.AI_ACCOUNT_LABEL})`
    )
  : undefined;
const geminiFreeProvider = env.GEMINI_FREE_API_KEY
  ? new GeminiProvider(
      env.GEMINI_FREE_API_KEY,
      env.GEMINI_FREE_MODEL,
      env.GEMINI_FREE_FAST_MODEL,
      env.GEMINI_EMBEDDING_MODEL,
      env.CONTEXT_WINDOW_MESSAGES,
      `Gemini Gratis (${env.GEMINI_FREE_ACCOUNT_LABEL})`
    )
  : undefined;
const geminiProvider = env.GEMINI_API_KEY
  ? new GeminiProvider(
      env.GEMINI_API_KEY,
      env.GEMINI_MODEL,
      env.GEMINI_FAST_MODEL,
      env.GEMINI_EMBEDDING_MODEL,
      env.CONTEXT_WINDOW_MESSAGES,
      `Gemini Pago (${env.GEMINI_ACCOUNT_LABEL})`
    )
  : undefined;
const localEmbeddingProvider = new LocalEmbeddingProvider(256);
const metaAiProvider = new MetaAIProvider(env.META_AI_BRIDGE_URL, env.META_AI_TIMEOUT_MS);

// 4. Instanciación de Capa de Servicios
const aiService = new AIService({
  externalProvider,
  geminiFreeProvider,
  geminiProvider,
  localEmbeddingProvider,
  telemetryRepo: aiTelemetryRepo,
  metaProvider: metaAiProvider,
  fastModel: env.AI_FAST_MODEL,
  geminiFastModel: env.GEMINI_FAST_MODEL,
  embeddingProvider: env.EMBEDDING_PROVIDER,
  groqAccountLabel: env.AI_ACCOUNT_LABEL,
  geminiAccountLabel: env.GEMINI_ACCOUNT_LABEL,
  geminiFreeAccountLabel: env.GEMINI_FREE_ACCOUNT_LABEL,
  groqDailyMaxCalls: env.GROQ_DAILY_MAX_CALLS,
  geminiFreeDailyMaxCalls: env.GEMINI_FREE_DAILY_MAX_CALLS,
  geminiTtsModel: env.GEMINI_TTS_MODEL,
  geminiTtsDailyMaxCalls: env.GEMINI_TTS_DAILY_MAX_CALLS,
  geminiFallbackEnabled: env.GEMINI_FALLBACK_ENABLED,
  geminiDailyMaxCalls: env.GEMINI_DAILY_MAX_CALLS,
  geminiEmbedDailyMaxCalls: env.GEMINI_EMBED_DAILY_MAX_CALLS,
  memoryDailyMaxCalls: env.MEMORY_DAILY_MAX_CALLS,
  metaUtilityTasksEnabled: env.META_AI_UTILITY_TASKS,
  metaFallbackChatEnabled: env.META_AI_FALLBACK_CHAT
});

const summaryService = new SummaryService(summaryRepo, messageRepo, aiService, {
  maxMessagesPerChunk: env.CHUNK_MAX_MESSAGES,
  maxCharsPerChunk: env.CHUNK_MAX_CHARS
});
const mentionService = new MentionService(mentionRepo);
const contextMarkerService = new ContextMarkerService(mentionRepo, messageRepo);
const birthdayService = new BirthdayService(birthdayRepo, jobExecutionRepo, aiService, messageRepo);
const statisticsService = new StatisticsService(statsRepo);
const newsService = new NewsService(newsRepo, aiService);
const weatherService = new WeatherService();
const horoscopeService = new HoroscopeService(horoscopeRepo, env.TIMEZONE, env.SIGASTRA_API_KEY);

const inactivityService = new InactivityService(messageRepo, statsRepo, aiService, {
  enabled: env.INACTIVITY_ENABLED,
  thresholdMs: env.INACTIVITY_THRESHOLD_HOURS * 3600000,
  cooldownMs: env.INACTIVITY_COOLDOWN_HOURS * 3600000,
  mentionTopActive: true,
  timezone: env.TIMEZONE,
  inactiveDaysThreshold: env.INACTIVE_MEMBER_ALERT_DAYS,
  maxGhostAlertsPerDay: env.MAX_GHOST_ALERTS_PER_DAY,
  ghostAlertCooldownMs: env.GHOST_ALERT_COOLDOWN_HOURS * 3600000
});

const guardrailsService = new GuardrailsService(guardrailsRepo, {
  botInstanceId: 'bot-principal',
  initialAdminSuffixes: env.ADMIN_PHONE_SUFFIX
    ? env.ADMIN_PHONE_SUFFIX.split(',').map((s) => s.trim()).filter(Boolean)
    : [],
  targetGroupJid: env.TARGET_GROUP_JID
});

const promptConfigService = new PromptConfigService(guardrailsService);
aiService.setPromptConfigService(promptConfigService);
const customProviderRepo = new CustomProviderRepository(db);
if (env.OPENROUTER_API_KEY.trim()) {
  const orKey = env.OPENROUTER_API_KEY.trim();
  const existingOr = customProviderRepo.getById('openrouter_free');
  if (!existingOr) {
    customProviderRepo.upsert({
      id: 'openrouter_free',
      name: `OpenRouter Gratis (${env.OPENROUTER_ACCOUNT_LABEL})`,
      kind: 'openai_compatible',
      capability: 'chat',
      baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: orKey,
      model: env.OPENROUTER_MODEL,
      fastModel: env.OPENROUTER_MODEL,
      dailyMaxCalls: env.OPENROUTER_DAILY_MAX_CALLS,
      priority: 10,
      isPaid: false,
      enabled: true,
      color: '#06b6d4'
    });
  } else if (existingOr.apiKey !== orKey) {
    customProviderRepo.upsert({
      ...existingOr,
      apiKey: orKey
    });
  }
}
aiService.setCustomProviders(customProviderRepo.listAll());
const holidayService = new HolidayService(jobExecutionRepo, aiService, env.TIMEZONE, promptConfigService);

// Cargar configuración persistida desde el panel web (SQLite system_config), con fallback a .env
function loadRuntimeConfig(): RuntimeBotConfig {
  const getBool = (k: string, fallback: boolean) => {
    const val = guardrailsService.getConfig(k, '');
    if (!val) return fallback;
    return val === 'true';
  };
  const getNum = (k: string, fallback: number) => {
    const val = guardrailsService.getConfig(k, '');
    const n = parseInt(val, 10);
    return Number.isFinite(n) ? n : fallback;
  };
  return {
    aiModel: guardrailsService.getConfig('cfg_ai_model', env.AI_MODEL),
    aiFastModel: guardrailsService.getConfig('cfg_ai_fast_model', env.AI_FAST_MODEL),
    groqDailyMaxCalls: getNum('cfg_groq_daily_max_calls', env.GROQ_DAILY_MAX_CALLS),
    geminiFreeModel: guardrailsService.getConfig('cfg_gemini_free_model', env.GEMINI_FREE_MODEL),
    geminiFreeFastModel: guardrailsService.getConfig('cfg_gemini_free_fast_model', env.GEMINI_FREE_FAST_MODEL),
    geminiFreeDailyMaxCalls: getNum('cfg_gemini_free_daily_max_calls', env.GEMINI_FREE_DAILY_MAX_CALLS),
    geminiTtsModel: guardrailsService.getConfig('cfg_gemini_tts_model', env.GEMINI_TTS_MODEL),
    geminiTtsDailyMaxCalls: getNum('cfg_gemini_tts_daily_max_calls', env.GEMINI_TTS_DAILY_MAX_CALLS),
    geminiModel: guardrailsService.getConfig('cfg_gemini_model', env.GEMINI_MODEL),
    geminiFastModel: guardrailsService.getConfig('cfg_gemini_fast_model', env.GEMINI_FAST_MODEL),
    geminiEmbeddingModel: guardrailsService.getConfig('cfg_gemini_embedding_model', env.GEMINI_EMBEDDING_MODEL),
    embeddingProvider: ((): 'local' | 'fts_only' | 'gemini' => {
      const v = guardrailsService.getConfig('cfg_embedding_provider', env.EMBEDDING_PROVIDER);
      return v === 'fts_only' || v === 'gemini' ? v : 'local';
    })(),
    geminiFallbackEnabled: getBool('cfg_gemini_fallback_enabled', env.GEMINI_FALLBACK_ENABLED),
    geminiDailyMaxCalls: getNum('cfg_gemini_daily_max_calls', env.GEMINI_DAILY_MAX_CALLS),
    geminiEmbedDailyMaxCalls: getNum('cfg_gemini_embed_daily_max_calls', env.GEMINI_EMBED_DAILY_MAX_CALLS),
    memoryDailyMaxCalls: getNum('cfg_memory_daily_max_calls', env.MEMORY_DAILY_MAX_CALLS),
    metaUtilityTasksEnabled: getBool('cfg_meta_utility_tasks', env.META_AI_UTILITY_TASKS),
    metaFallbackChatEnabled: getBool('cfg_meta_fallback_chat', env.META_AI_FALLBACK_CHAT),
    morningNewsEnabled: getBool('cfg_morning_news_enabled', env.MORNING_NEWS_ENABLED),
    inactivityEnabled: getBool('cfg_inactivity_enabled', env.INACTIVITY_ENABLED),
    spontaneousCooldownMinutes: getNum('cfg_spontaneous_cooldown_min', env.SPONTANEOUS_GROUP_COOLDOWN_MINUTES),
    spontaneousDailyCap: getNum('cfg_spontaneous_daily_cap', env.SPONTANEOUS_DAILY_CAP),
    quietHoursStart: getNum('cfg_quiet_hours_start', env.QUIET_HOURS_START),
    quietHoursEnd: getNum('cfg_quiet_hours_end', env.QUIET_HOURS_END),
    idleProcessingEnabled: getBool('cfg_idle_processing_enabled', env.IDLE_PROCESSING_ENABLED),
    summaryIdleMinutes: getNum('cfg_summary_idle_minutes', env.SUMMARY_IDLE_MINUTES),
    chunkMaxMessages: getNum('cfg_chunk_max_messages', env.CHUNK_MAX_MESSAGES),
    chunkMaxChars: getNum('cfg_chunk_max_chars', env.CHUNK_MAX_CHARS),
    voiceEnabled: getBool('cfg_voice_enabled', DEFAULT_VOICE_CONFIG.voiceEnabled),
    voiceEngine: ((): VoiceEngine => {
      const v = guardrailsService.getConfig('cfg_voice_engine', DEFAULT_VOICE_CONFIG.voiceEngine);
      return v === 'gemini' || v === 'edge' ? v : 'auto';
    })(),
    voiceId: guardrailsService.getConfig('cfg_voice_id', DEFAULT_VOICE_CONFIG.voiceId),
    geminiTtsVoice: guardrailsService.getConfig('cfg_gemini_tts_voice', env.GEMINI_TTS_VOICE),
    geminiTtsStyle: guardrailsService.getConfig('cfg_gemini_tts_style', DEFAULT_VOICE_CONFIG.geminiTtsStyle),
    voiceFx: ((): VoiceFxId => {
      const v = guardrailsService.getConfig('cfg_voice_fx', DEFAULT_VOICE_CONFIG.voiceFx);
      return v === 'robot' || v === 'chipmunk' || v === 'giant' || v === 'radio' || v === 'alien'
        ? v
        : 'natural';
    })(),
    voiceRate: ((): number => {
      const raw = guardrailsService.getConfig('cfg_voice_rate', String(DEFAULT_VOICE_CONFIG.voiceRate));
      const n = parseFloat(raw);
      return Number.isFinite(n) ? Math.max(0.8, Math.min(1.35, n)) : DEFAULT_VOICE_CONFIG.voiceRate;
    })(),
    voicePitchHz: getNum('cfg_voice_pitch_hz', DEFAULT_VOICE_CONFIG.voicePitchHz),
    voiceReplyToAudio: getBool('cfg_voice_reply_to_audio', DEFAULT_VOICE_CONFIG.voiceReplyToAudio),
    voiceTranscribeIncoming: getBool('cfg_voice_transcribe_incoming', DEFAULT_VOICE_CONFIG.voiceTranscribeIncoming),
    voiceAllowExplicitRequest: getBool('cfg_voice_allow_explicit', DEFAULT_VOICE_CONFIG.voiceAllowExplicitRequest),
    voiceRandomChancePct: getNum('cfg_voice_random_chance_pct', DEFAULT_VOICE_CONFIG.voiceRandomChancePct),
    voiceMaxChars: getNum('cfg_voice_max_chars', DEFAULT_VOICE_CONFIG.voiceMaxChars),
    voiceAllowPaidApi: getBool('cfg_voice_allow_paid_api', DEFAULT_VOICE_CONFIG.voiceAllowPaidApi),
    voiceAdminBypassQuota: getBool('cfg_voice_admin_bypass_quota', DEFAULT_VOICE_CONFIG.voiceAdminBypassQuota)
  };
}

let runtimeConfig = loadRuntimeConfig();

const ttsService = new TtsService(
  {
    voiceEnabled: runtimeConfig.voiceEnabled,
    voiceEngine: runtimeConfig.voiceEngine,
    voiceId: runtimeConfig.voiceId,
    geminiTtsVoice: runtimeConfig.geminiTtsVoice,
    geminiTtsModel: runtimeConfig.geminiTtsModel,
    geminiTtsStyle: runtimeConfig.geminiTtsStyle,
    voiceFx: runtimeConfig.voiceFx,
    voiceRate: runtimeConfig.voiceRate,
    voicePitchHz: runtimeConfig.voicePitchHz,
    voiceReplyToAudio: runtimeConfig.voiceReplyToAudio,
    voiceTranscribeIncoming: runtimeConfig.voiceTranscribeIncoming,
    voiceAllowExplicitRequest: runtimeConfig.voiceAllowExplicitRequest,
    voiceRandomChancePct: runtimeConfig.voiceRandomChancePct,
    voiceMaxChars: runtimeConfig.voiceMaxChars,
    voiceAllowPaidApi: runtimeConfig.voiceAllowPaidApi,
    voiceAdminBypassQuota: runtimeConfig.voiceAdminBypassQuota
  },
  (text, opts) => aiService.synthesizeEmotionalSpeech(text, opts)
);

// Aplicar overrides guardados en SQLite al iniciar
aiService.updateRuntimeConfig({
  aiModel: runtimeConfig.aiModel,
  aiFastModel: runtimeConfig.aiFastModel,
  groqDailyMaxCalls: runtimeConfig.groqDailyMaxCalls,
  geminiFreeModel: runtimeConfig.geminiFreeModel,
  geminiFreeFastModel: runtimeConfig.geminiFreeFastModel,
  geminiFreeDailyMaxCalls: runtimeConfig.geminiFreeDailyMaxCalls,
  geminiTtsModel: runtimeConfig.geminiTtsModel,
  geminiTtsDailyMaxCalls: runtimeConfig.geminiTtsDailyMaxCalls,
  geminiModel: runtimeConfig.geminiModel,
  geminiFastModel: runtimeConfig.geminiFastModel,
  geminiEmbeddingModel: runtimeConfig.geminiEmbeddingModel,
  embeddingProvider: runtimeConfig.embeddingProvider,
  geminiFallbackEnabled: runtimeConfig.geminiFallbackEnabled,
  geminiDailyMaxCalls: runtimeConfig.geminiDailyMaxCalls,
  geminiEmbedDailyMaxCalls: runtimeConfig.geminiEmbedDailyMaxCalls,
  memoryDailyMaxCalls: runtimeConfig.memoryDailyMaxCalls,
  metaUtilityTasksEnabled: runtimeConfig.metaUtilityTasksEnabled,
  metaFallbackChatEnabled: runtimeConfig.metaFallbackChatEnabled
});
inactivityService.setEnabled(runtimeConfig.inactivityEnabled);

const modelCatalogService = new ModelCatalogService({
  groqApiKey: env.AI_API_KEY,
  geminiApiKey: env.GEMINI_API_KEY
});

const reminderService = new ReminderService(
  reminderRepo,
  env.TIMEZONE,
  guardrailsService,
  messageRepo,
  env.BOT_LID ? [env.BOT_LID] : [],
  birthdayRepo
);

const memoryRagService = new MemoryRagService(memoryRepo, aiService, guardrailsService, {
  cooldownHours: env.MEMORY_COOLDOWN_HOURS
});

const memoryConsolidator = new MemoryConsolidatorService(
  memoryRepo,
  messageRepo,
  aiService,
  guardrailsService,
  birthdayRepo,
  {
    batchSize: runtimeConfig.chunkMaxMessages,
    batchDelayMs: env.MEMORY_BATCH_DELAY_MS,
    maxCharsPerBatch: runtimeConfig.chunkMaxChars
  },
  promptConfigService
);

const interactionRouter = new InteractionRouterService(
  aiService,
  guardrailsService,
  memoryRagService,
  {
    timezone: env.TIMEZONE,
    quietHoursStart: runtimeConfig.quietHoursStart,
    quietHoursEnd: runtimeConfig.quietHoursEnd,
    globalCooldownMs: runtimeConfig.spontaneousCooldownMinutes * 60000,
    dailyCap: runtimeConfig.spontaneousDailyCap
  },
  promptConfigService
);

// 5. Adapter y Scheduler (00:00 reset, 03:30-05:00 memoria, 08:00 saludo, 12:00 cumples, 20:00 fiestas, inactividad)
const schedulerAdapter: SchedulerTargetAdapter = {
  sendMessage: async (groupJid: string, text: string, options?: { mentions?: string[] }) => {
    if (env.DRY_RUN) {
      console.log(`🧪 [DRY_RUN Scheduler] Para ${groupJid}:\n"${text.slice(0, 100)}..."`);
      return;
    }
    if (currentSocket) {
      await currentSocket.sendMessage(groupJid, {
        text,
        mentions: options?.mentions
      });
    }
  },
  getTargetGroupJids: () => {
    const authorized = guardrailsService.getAllAuthorizedGroups();
    const jids = authorized.map((g) => g.groupJid);
    if (env.TARGET_GROUP_JID && !jids.includes(env.TARGET_GROUP_JID)) {
      jids.push(env.TARGET_GROUP_JID);
    }
    return jids;
  },
  getTargetGroupJid: () => env.TARGET_GROUP_JID,
  getGroupParticipants: async (groupJid: string) => {
    if (!currentSocket || !groupJid.endsWith('@g.us')) return [];
    try {
      const meta = await currentSocket.groupMetadata(groupJid);
      return meta.participants ? meta.participants.map((p) => p.id) : [];
    } catch {
      return [];
    }
  },
  getBotCleanJid: () => {
    const rawId = currentSocket?.user?.id;
    return rawId ? rawId.split(':')[0] + '@s.whatsapp.net' : '';
  },
  deauthorizeGroup: (groupJid: string) => {
    guardrailsService.deauthorizeGroup(groupJid);
  },
  isGroupPaused: (groupJid: string) => guardrailsService.isGroupPaused(groupJid)
};

const scheduler = new SchedulerService(
  summaryService,
  birthdayService,
  inactivityService,
  newsService,
  weatherService,
  aiService,
  jobExecutionRepo,
  schedulerAdapter,
  env.TIMEZONE,
  reminderService,
  holidayService,
  memoryConsolidator,
  guardrailsService,
  {
    morningNewsEnabled: runtimeConfig.morningNewsEnabled,
    inactivityEnabled: runtimeConfig.inactivityEnabled,
    idleProcessingEnabled: runtimeConfig.idleProcessingEnabled,
    summaryIdleMinutes: runtimeConfig.summaryIdleMinutes,
    ragIdleCooldownMs: env.RAG_IDLE_COOLDOWN_MINUTES * 60_000
  }
);

const commandService = new CommandService(
  summaryService,
  mentionService,
  contextMarkerService,
  birthdayService,
  statisticsService,
  scheduler,
  newsService,
  horoscopeService,
  aiService,
  env.ADMIN_PHONE_SUFFIX,
  guardrailsService,
  reminderService,
  memoryRepo,
  memoryConsolidator
);

// 6. Router de Eventos y Mensajes (Debounce + Router Semántico + RAG)
const eventHandler = new EventHandler({
  getSocket,
  messageRepo,
  mentionService,
  statsRepo,
  commandService,
  aiService,
  guardrailsService,
  birthdayRepo,
  reminderService,
  memoryRagService,
  interactionRouter,
  ttsService,
  groqApiKey: env.AI_API_KEY,
  botLid: env.BOT_LID || undefined,
  targetGroupJid: env.TARGET_GROUP_JID,
  contextWindowMessages: env.CONTEXT_WINDOW_MESSAGES,
  burstDebounceMs: env.BURST_DEBOUNCE_MS,
  userCooldownMs: env.COOLDOWN_USER_MS,
  groupCooldownMs: env.COOLDOWN_GROUP_MS,
  dryRun: env.DRY_RUN,
  onHumanMessage: (ts) => {
    lastMessageAt = ts;
  }
});

// 7. Controlador de reconexión con backoff exponencial (2s -> 5s -> 15s -> 30s -> 60s)
const reconnectController = new ReconnectController();

function teardownCurrentSocket(): void {
  if (!currentSocket) return;
  const oldSock = currentSocket;
  currentSocket = null;
  try {
    oldSock.ev.removeAllListeners('creds.update');
    oldSock.ev.removeAllListeners('connection.update');
    oldSock.ev.removeAllListeners('group-participants.update');
    oldSock.ev.removeAllListeners('messages.upsert');
    oldSock.end(undefined);
  } catch {}
}

function forceReconnect(): void {
  if (isShuttingDown) return;
  const authDir = getAuthDir();
  const wasLoggedOut = connectionState === 'LOGGED_OUT';
  console.log(
    wasLoggedOut
      ? '🔄 [Reconnect] Sesión cerrada previamente: limpiando credenciales y generando nuevo QR...'
      : '🔄 [Reconnect] Reconexión manual solicitada desde el panel web.'
  );
  loggedOutAutoResetDone = false;
  reconnectController.reset();
  scheduler.stop();
  connectionState = 'CONNECTING';
  currentQr = null;
  currentPairingCode = null;
  pendingPairingPhone = null;
  resolvePairingWaiters({ ok: false, error: 'Reconexión manual iniciada' });
  teardownCurrentSocket();
  if (wasLoggedOut) {
    clearAuthDir(authDir);
  }
  startBot().catch((err) => {
    console.error('❌ Error en reconexión manual:', err?.message || err);
  });
}

async function requestPhonePairing(
  rawPhone: string
): Promise<{ ok: boolean; code?: string; error?: string }> {
  const cleanPhone = (rawPhone || '').replace(/\D/g, '');
  if (cleanPhone.length < 8 || cleanPhone.length > 16) {
    return {
      ok: false,
      error: 'Número inválido. Usá formato internacional solo con dígitos (ej: 5493511234567).'
    };
  }
  if (connectionState === 'CONNECTED') {
    return { ok: false, error: 'WhatsApp ya está conectado.' };
  }

  console.log(`🔑 [Auth] Solicitando código de vinculación telefónica para ${cleanPhone}...`);
  reconnectController.reset();
  scheduler.stop();
  loggedOutAutoResetDone = false;
  currentQr = null;
  currentPairingCode = null;
  pendingPairingPhone = cleanPhone;
  connectionState = 'CONNECTING';
  teardownCurrentSocket();
  clearAuthDir(getAuthDir());

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolvePairingWaiters({
        ok: false,
        error: 'Tiempo agotado esperando el código de WhatsApp. Probá de nuevo en unos segundos.'
      });
    }, 15_000);

    pairingResolvers.push((res) => {
      clearTimeout(timer);
      resolve(res);
    });

    startBot().catch((err) => {
      resolvePairingWaiters({ ok: false, error: err?.message || 'Error iniciando vinculación' });
    });
  });
}

// 8. Panel Web Landing (/ /status /qr) protegido por DASHBOARD_TOKEN
const statusServer = new StatusServer({
  host: env.STATUS_SERVER_HOST,
  port: env.STATUS_SERVER_PORT,
  dashboardToken: env.DASHBOARD_TOKEN,
  getStatus: () => {
    const recState = reconnectController.getState();
    return {
      state: connectionState,
      startedAt: botStartedAt,
      connectedAt,
      lastMessageAt,
      lastDisconnectCode,
      currentQr,
      pairingCode: currentPairingCode,
      reconnectAttempt: recState.attempt,
      nextRetryAt: recState.nextRetryAt,
      botNumber: activeBotNumber,
      activeProviders: aiService.getActiveProviderLabels(),
      authorizedGroupsCount: guardrailsService.getAllAuthorizedGroups().length
    };
  },
  onReconnect: () => {
    forceReconnect();
  },
  onRequestPairingCode: (phone) => requestPhonePairing(phone),
  getConfig: () => ({ ...runtimeConfig }),
  updateConfig: (patch) => {
    runtimeConfig = { ...runtimeConfig, ...patch };

    // Persistir en SQLite system_config
    guardrailsService.setConfig('cfg_ai_model', runtimeConfig.aiModel);
    guardrailsService.setConfig('cfg_ai_fast_model', runtimeConfig.aiFastModel);
    guardrailsService.setConfig('cfg_groq_daily_max_calls', String(runtimeConfig.groqDailyMaxCalls));
    guardrailsService.setConfig('cfg_gemini_free_model', runtimeConfig.geminiFreeModel || env.GEMINI_FREE_MODEL);
    guardrailsService.setConfig('cfg_gemini_free_fast_model', runtimeConfig.geminiFreeFastModel || env.GEMINI_FREE_FAST_MODEL);
    guardrailsService.setConfig('cfg_gemini_free_daily_max_calls', String(runtimeConfig.geminiFreeDailyMaxCalls ?? env.GEMINI_FREE_DAILY_MAX_CALLS));
    guardrailsService.setConfig('cfg_gemini_tts_model', runtimeConfig.geminiTtsModel || env.GEMINI_TTS_MODEL);
    guardrailsService.setConfig('cfg_gemini_tts_daily_max_calls', String(runtimeConfig.geminiTtsDailyMaxCalls ?? env.GEMINI_TTS_DAILY_MAX_CALLS));
    guardrailsService.setConfig('cfg_gemini_model', runtimeConfig.geminiModel);
    guardrailsService.setConfig('cfg_gemini_fast_model', runtimeConfig.geminiFastModel);
    guardrailsService.setConfig('cfg_gemini_embedding_model', runtimeConfig.geminiEmbeddingModel);
    guardrailsService.setConfig('cfg_embedding_provider', runtimeConfig.embeddingProvider);
    guardrailsService.setConfig('cfg_gemini_fallback_enabled', String(runtimeConfig.geminiFallbackEnabled));
    guardrailsService.setConfig('cfg_gemini_daily_max_calls', String(runtimeConfig.geminiDailyMaxCalls));
    guardrailsService.setConfig('cfg_gemini_embed_daily_max_calls', String(runtimeConfig.geminiEmbedDailyMaxCalls));
    guardrailsService.setConfig('cfg_memory_daily_max_calls', String(runtimeConfig.memoryDailyMaxCalls ?? env.MEMORY_DAILY_MAX_CALLS));
    guardrailsService.setConfig('cfg_meta_utility_tasks', String(runtimeConfig.metaUtilityTasksEnabled));
    guardrailsService.setConfig('cfg_meta_fallback_chat', String(runtimeConfig.metaFallbackChatEnabled));
    guardrailsService.setConfig('cfg_morning_news_enabled', String(runtimeConfig.morningNewsEnabled));
    guardrailsService.setConfig('cfg_inactivity_enabled', String(runtimeConfig.inactivityEnabled));
    guardrailsService.setConfig('cfg_spontaneous_cooldown_min', String(runtimeConfig.spontaneousCooldownMinutes));
    guardrailsService.setConfig('cfg_spontaneous_daily_cap', String(runtimeConfig.spontaneousDailyCap));
    guardrailsService.setConfig('cfg_quiet_hours_start', String(runtimeConfig.quietHoursStart));
    guardrailsService.setConfig('cfg_quiet_hours_end', String(runtimeConfig.quietHoursEnd));
    guardrailsService.setConfig('cfg_idle_processing_enabled', String(runtimeConfig.idleProcessingEnabled));
    guardrailsService.setConfig('cfg_summary_idle_minutes', String(runtimeConfig.summaryIdleMinutes));
    guardrailsService.setConfig('cfg_chunk_max_messages', String(runtimeConfig.chunkMaxMessages));
    guardrailsService.setConfig('cfg_chunk_max_chars', String(runtimeConfig.chunkMaxChars));
    guardrailsService.setConfig('cfg_voice_enabled', String(runtimeConfig.voiceEnabled));
    guardrailsService.setConfig('cfg_voice_engine', runtimeConfig.voiceEngine || 'auto');
    guardrailsService.setConfig('cfg_voice_id', runtimeConfig.voiceId);
    guardrailsService.setConfig('cfg_gemini_tts_voice', runtimeConfig.geminiTtsVoice || env.GEMINI_TTS_VOICE);
    guardrailsService.setConfig('cfg_gemini_tts_style', runtimeConfig.geminiTtsStyle || '');
    guardrailsService.setConfig('cfg_voice_fx', runtimeConfig.voiceFx);
    guardrailsService.setConfig('cfg_voice_rate', String(runtimeConfig.voiceRate));
    guardrailsService.setConfig('cfg_voice_pitch_hz', String(runtimeConfig.voicePitchHz));
    guardrailsService.setConfig('cfg_voice_reply_to_audio', String(runtimeConfig.voiceReplyToAudio));
    guardrailsService.setConfig('cfg_voice_transcribe_incoming', String(runtimeConfig.voiceTranscribeIncoming));
    guardrailsService.setConfig('cfg_voice_allow_explicit', String(runtimeConfig.voiceAllowExplicitRequest));
    guardrailsService.setConfig('cfg_voice_random_chance_pct', String(runtimeConfig.voiceRandomChancePct));
    guardrailsService.setConfig('cfg_voice_max_chars', String(runtimeConfig.voiceMaxChars));
    guardrailsService.setConfig('cfg_voice_allow_paid_api', String(runtimeConfig.voiceAllowPaidApi));
    guardrailsService.setConfig('cfg_voice_admin_bypass_quota', String(runtimeConfig.voiceAdminBypassQuota));

    ttsService.updateConfig({
      voiceEnabled: runtimeConfig.voiceEnabled,
      voiceEngine: runtimeConfig.voiceEngine,
      voiceId: runtimeConfig.voiceId,
      geminiTtsVoice: runtimeConfig.geminiTtsVoice,
      geminiTtsModel: runtimeConfig.geminiTtsModel,
      geminiTtsStyle: runtimeConfig.geminiTtsStyle,
      voiceFx: runtimeConfig.voiceFx,
      voiceRate: runtimeConfig.voiceRate,
      voicePitchHz: runtimeConfig.voicePitchHz,
      voiceReplyToAudio: runtimeConfig.voiceReplyToAudio,
      voiceTranscribeIncoming: runtimeConfig.voiceTranscribeIncoming,
      voiceAllowExplicitRequest: runtimeConfig.voiceAllowExplicitRequest,
      voiceRandomChancePct: runtimeConfig.voiceRandomChancePct,
      voiceMaxChars: runtimeConfig.voiceMaxChars,
      voiceAllowPaidApi: runtimeConfig.voiceAllowPaidApi,
      voiceAdminBypassQuota: runtimeConfig.voiceAdminBypassQuota
    });

    // Hot-reload en servicios activos
    aiService.updateRuntimeConfig({
      aiModel: runtimeConfig.aiModel,
      aiFastModel: runtimeConfig.aiFastModel,
      groqDailyMaxCalls: runtimeConfig.groqDailyMaxCalls,
      geminiFreeModel: runtimeConfig.geminiFreeModel,
      geminiFreeFastModel: runtimeConfig.geminiFreeFastModel,
      geminiFreeDailyMaxCalls: runtimeConfig.geminiFreeDailyMaxCalls,
      geminiTtsModel: runtimeConfig.geminiTtsModel,
      geminiTtsDailyMaxCalls: runtimeConfig.geminiTtsDailyMaxCalls,
      geminiModel: runtimeConfig.geminiModel,
      geminiFastModel: runtimeConfig.geminiFastModel,
      geminiEmbeddingModel: runtimeConfig.geminiEmbeddingModel,
      embeddingProvider: runtimeConfig.embeddingProvider,
      geminiFallbackEnabled: runtimeConfig.geminiFallbackEnabled,
      geminiDailyMaxCalls: runtimeConfig.geminiDailyMaxCalls,
      geminiEmbedDailyMaxCalls: runtimeConfig.geminiEmbedDailyMaxCalls,
      memoryDailyMaxCalls: runtimeConfig.memoryDailyMaxCalls,
      metaUtilityTasksEnabled: runtimeConfig.metaUtilityTasksEnabled,
      metaFallbackChatEnabled: runtimeConfig.metaFallbackChatEnabled
    });

    if (patch.embeddingProvider) {
      const targetGroup = env.TARGET_GROUP_JID || guardrailsService.getAllAuthorizedGroups()[0]?.groupJid || '';
      if (targetGroup) {
        memoryConsolidator.syncEmbeddings(targetGroup, 'local', 0).catch((err: any) => {
          console.warn('⚠️ [Embeddings] No se pudo completar backfill local en segundo plano:', err?.message || err);
        });
      }
    }
    inactivityService.setEnabled(runtimeConfig.inactivityEnabled);
    scheduler.updateOptions({
      morningNewsEnabled: runtimeConfig.morningNewsEnabled,
      inactivityEnabled: runtimeConfig.inactivityEnabled,
      idleProcessingEnabled: runtimeConfig.idleProcessingEnabled,
      summaryIdleMinutes: runtimeConfig.summaryIdleMinutes
    });
    summaryService.updateOptions({
      maxMessagesPerChunk: runtimeConfig.chunkMaxMessages,
      maxCharsPerChunk: runtimeConfig.chunkMaxChars
    });
    memoryConsolidator.updateOptions({
      batchSize: runtimeConfig.chunkMaxMessages,
      maxCharsPerBatch: runtimeConfig.chunkMaxChars
    });
    interactionRouter.updateOptions({
      globalCooldownMs: runtimeConfig.spontaneousCooldownMinutes * 60000,
      dailyCap: runtimeConfig.spontaneousDailyCap,
      quietHoursStart: runtimeConfig.quietHoursStart,
      quietHoursEnd: runtimeConfig.quietHoursEnd
    });

    console.log(
      `⚙️ [StatusServer] Configuración actualizada en caliente: Groq=${runtimeConfig.aiModel}/${runtimeConfig.aiFastModel}, Gemini=${runtimeConfig.geminiModel}/${runtimeConfig.geminiFastModel}`
    );
    return { ...runtimeConfig };
  },
  listModels: async (refresh?: boolean) =>
    modelCatalogService.listModels({
      refresh,
      current: {
        aiModel: runtimeConfig.aiModel,
        aiFastModel: runtimeConfig.aiFastModel,
        geminiModel: runtimeConfig.geminiModel,
        geminiFastModel: runtimeConfig.geminiFastModel,
        geminiEmbeddingModel: runtimeConfig.geminiEmbeddingModel
      }
    }),
  testModels: async () => aiService.testConfiguredModels(),
  getAiMetrics: ({ range, onlyIssues }) => {
    const now = Date.now();
    let sinceTs = 0;
    if (range === 'today') {
      const dateStr = new Intl.DateTimeFormat('en-CA', {
        timeZone: env.TIMEZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(new Date(now));
      sinceTs = new Date(`${dateStr}T00:00:00-03:00`).getTime();
    } else if (range === '7d') {
      sinceTs = now - 7 * 24 * 3600 * 1000;
    } else if (range === '30d') {
      sinceTs = now - 30 * 24 * 3600 * 1000;
    }
    const todayCalls = aiService.getTodayProviderCalls();
    return {
      range,
      summary: aiTelemetryRepo.getSummary(sinceTs),
      timeSeries: aiTelemetryRepo.getTimeSeries(sinceTs, range, now),
      lastActiveProvider: aiTelemetryRepo.getLastActiveProvider(),
      events: aiTelemetryRepo.getRecentEvents(40, onlyIssues, sinceTs),
      groqTodayCalls: todayCalls.groqToday,
      groqDailyMaxCalls: runtimeConfig.groqDailyMaxCalls,
      geminiFreeTodayCalls: todayCalls.geminiFreeToday,
      geminiFreeDailyMaxCalls: runtimeConfig.geminiFreeDailyMaxCalls ?? env.GEMINI_FREE_DAILY_MAX_CALLS,
      geminiTtsTodayCalls: todayCalls.geminiTtsToday,
      geminiTtsDailyMaxCalls: runtimeConfig.geminiTtsDailyMaxCalls ?? env.GEMINI_TTS_DAILY_MAX_CALLS,
      hasGeminiFree: aiService.hasGeminiFreeProvider,
      accountLabels: aiService.getAccountLabels(),
      geminiTodayCalls: todayCalls.geminiChatToday,
      geminiDailyMaxCalls: runtimeConfig.geminiDailyMaxCalls,
      geminiEmbedTodayCalls: todayCalls.geminiEmbedToday,
      geminiEmbedDailyMaxCalls: runtimeConfig.geminiEmbedDailyMaxCalls,
      geminiFallbackEnabled: runtimeConfig.geminiFallbackEnabled,
      metaUtilityTasksEnabled: runtimeConfig.metaUtilityTasksEnabled,
      metaFallbackChatEnabled: runtimeConfig.metaFallbackChatEnabled,
      embeddingProvider: runtimeConfig.embeddingProvider,
      customProviders: customProviderRepo.listPublic().map((p) => ({
        ...p,
        todayCalls: aiService.getTodayCallsForProvider(p.id)
      }))
    };
  },
  listCustomProviders: () => customProviderRepo.listPublic(),
  upsertCustomProvider: (input) => {
    const saved = customProviderRepo.upsert(input);
    aiService.setCustomProviders(customProviderRepo.listAll());
    return toPublicCustomProvider(saved);
  },
  deleteCustomProvider: (id) => {
    const ok = customProviderRepo.delete(id);
    if (ok) aiService.setCustomProviders(customProviderRepo.listAll());
    return ok;
  },
  testCustomProvider: async (id) => {
    const rec = customProviderRepo.getById(id);
    if (!rec) {
      return { name: id, ok: false, latencyMs: 0, error: 'Proveedor no encontrado.' };
    }
    return aiService.testCustomProvider(rec);
  },
  previewTts: async (input) => {
    const { oggBuffer, engineUsed } = await ttsService.synthesizeWhatsAppVoiceNote(input.text, {
      voiceEngine: input.voiceEngine,
      voiceId: input.voiceId,
      geminiTtsVoice: input.geminiTtsVoice,
      geminiTtsModel: input.geminiTtsModel,
      geminiTtsStyle: input.geminiTtsStyle,
      voiceFx: input.voiceFx,
      voiceRate: input.voiceRate,
      voicePitchHz: input.voicePitchHz,
      ignoreCircuit: input.ignoreCircuit
    });
    return { oggBuffer, engineUsed };
  },
  getUserInteractions: () => guardrailsService.getUserInteractionsOverview(),
  setUserSocialLimit: (input) =>
    guardrailsService.setUserSocialLimit(input.userJid, input.hourlyLimit, input.userName, input.notes),
  deleteUserSocialLimit: (userJid) => guardrailsService.deleteUserSocialLimit(userJid),
  resetUserSocialBattery: (userJid) => guardrailsService.resetUserSocialBattery(userJid),
  setDefaultSocialLimit: (limit) => guardrailsService.setDefaultSocialBatteryLimit(limit),
  listPrompts: () => promptConfigService.listAll(),
  savePrompt: (key, value) => (isPromptKey(key) ? promptConfigService.set(key, value) : null),
  resetPrompts: (key) => (key && isPromptKey(key) ? promptConfigService.reset(key) : promptConfigService.reset()),
  listParticipants: () => messageRepo.getKnownParticipants(env.TARGET_GROUP_JID || undefined),
  listBirthdays: () =>
    birthdayRepo.getAll().map((b) => ({
      userJid: b.userJid,
      userName: b.userName || messageRepo.getUserNameByJid(b.userJid) || null,
      day: b.day,
      month: b.month,
      gender: b.gender || null
    })),
  upsertBirthday: (input) => {
    const raw = input.userJid.trim();
    const normalizedJid = raw.includes('@') ? raw : `${raw.replace(/\D/g, '')}@s.whatsapp.net`;
    birthdayRepo.save(normalizedJid, input.day, input.month, input.gender ?? null, input.userName ?? null);
    return { ok: true };
  },
  deleteBirthday: (userJid) => birthdayRepo.delete(userJid),
  listAliases: () => guardrailsService.getAllAliases(),
  addAliases: (phoneOrJid, aliases) => guardrailsService.addAliases(phoneOrJid, aliases, 'dashboard'),
  deleteAlias: (phoneOrJid, alias) => guardrailsService.removeAlias(phoneOrJid, alias),
  listMemories: () => {
    const targetGroup = env.TARGET_GROUP_JID || guardrailsService.getAllAuthorizedGroups()[0]?.groupJid || '';
    if (!targetGroup) return [];
    return memoryRepo.getByGroup(targetGroup).map((m) => ({
      id: m.id,
      subjectName: m.subjectName,
      kind: m.kind,
      content: m.content,
      tags: m.tags,
      importance: m.importance,
      lastReferencedAt: m.lastReferencedAt,
      hasLocalEmbedding: Boolean(m.localEmbeddingJson),
      hasGeminiEmbedding: Boolean(m.embeddingJson)
    }));
  },
  addMemory: async (input) => {
    const targetGroup = env.TARGET_GROUP_JID || guardrailsService.getAllAuthorizedGroups()[0]?.groupJid || '';
    if (!targetGroup) return 'no_group';
    return memoryConsolidator.upsertMemoryCandidate({
      groupJid: targetGroup,
      subjectName: input.subjectName,
      kind: input.kind,
      content: input.content,
      tags: input.tags || '',
      importance: input.importance ?? 3
    });
  },
  deleteMemory: (id) => memoryRepo.delete(id),
  listGroups: () => guardrailsService.getAllAuthorizedGroups(),
  setGroupPaused: async (groupJid, paused) => {
    const ok = guardrailsService.setGroupPaused(groupJid, paused);
    if (ok && paused) {
      eventHandler.cancelPendingBurst(groupJid);
    }
    if (ok && !paused && connectionState === 'CONNECTED') {
      void announceChangelogIfNeeded([groupJid]).catch(() => {});
    }
    return { ok, isPaused: paused, groups: guardrailsService.getAllAuthorizedGroups() };
  },
  getEmbeddingStats: () => {
    const targetGroup = env.TARGET_GROUP_JID || guardrailsService.getAllAuthorizedGroups()[0]?.groupJid || '';
    if (!targetGroup) return { total: 0, withLocal: 0, withGemini: 0 };
    return memoryRepo.getEmbeddingStats(targetGroup);
  },
  syncEmbeddings: async (target) => {
    const targetGroup = env.TARGET_GROUP_JID || guardrailsService.getAllAuthorizedGroups()[0]?.groupJid || '';
    if (!targetGroup) return { updated: 0, total: 0, remainingMissing: 0 };
    return memoryConsolidator.syncEmbeddings(targetGroup, target, 150);
  },
  getDiagnostics: () => {
    const now = Date.now();
    const recState = reconnectController.getState();
    const botJid = schedulerAdapter.getBotCleanJid();
    const targetGroups = scheduler.getTargetGroups();
    const authorizedMap = new Map(
      guardrailsService.getAllAuthorizedGroups().map((g) => [g.groupJid, g])
    );
    const todayCalls = aiService.getTodayProviderCalls();
    const timestampCordoba = new Intl.DateTimeFormat('es-AR', {
      timeZone: env.TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).format(new Date(now));

    return {
      version: CURRENT_VERSION.version,
      system: {
        platform: process.platform,
        nodeVersion: process.version,
        uptimeMs: Math.max(0, now - botStartedAt),
        timestampCordoba
      },
      connection: {
        state: connectionState,
        connectedAt,
        lastMessageAt,
        lastDisconnectCode,
        reconnectAttempt: recState.attempt,
        nextRetryAt: recState.nextRetryAt,
        botNumber: activeBotNumber,
        authorizedGroupsCount: guardrailsService.getAllAuthorizedGroups().length
      },
      ai: {
        groqCircuitOpen: aiService.isGroqCircuitOpen,
        groqPausedUntil: aiService.groqPausedUntilMs || null,
        todayCalls: {
          ...todayCalls,
          memoryExtractToday: aiService.getTodayTaskCalls('memory_extract')
        },
        memoryDailyMaxCalls: runtimeConfig.memoryDailyMaxCalls ?? env.MEMORY_DAILY_MAX_CALLS,
        models: aiService.getRuntimeModels(),
        activeProviders: aiService.getActiveProviderLabels()
      },
      groups: targetGroups.map((jid) => {
        const meta = authorizedMap.get(jid);
        return {
          groupJid: jid,
          groupName: meta?.groupName || (jid === env.TARGET_GROUP_JID ? 'TARGET_GROUP_JID' : jid),
          isPaused: guardrailsService.isGroupPaused(jid),
          rag: memoryConsolidator.getGroupCursorInfo(jid, botJid),
          summary: summaryService.getPendingSummaryStats(jid, new Date(now), botJid)
        };
      }),
      recentJobs: jobExecutionRepo.getRecentExecutions(20),
      recentAiIssues: aiTelemetryRepo.getRecentEvents(25, true)
    };
  },
  getLogs: ({ type, lines }) => {
    const extraSecrets = [
      env.AI_API_KEY,
      env.GEMINI_FREE_API_KEY,
      env.GEMINI_API_KEY,
      env.OPENROUTER_API_KEY,
      env.DASHBOARD_TOKEN,
      env.SIGASTRA_API_KEY,
      ...customProviderRepo.listAll().map((p) => p.apiKey)
    ].filter(Boolean);
    return readSanitizedPm2Logs({ type, lines, extraSecrets });
  },
  advanceMemoryCursor: (groupJid) => {
    const now = Date.now();
    const groups = groupJid ? [groupJid] : scheduler.getTargetGroups();
    const updatedGroups = groups.map((jid) => ({
      groupJid: jid,
      cursorTimestamp: memoryConsolidator.advanceCursorToNow(jid, now)
    }));
    return { ok: true, updatedGroups };
  }
});

console.log('\n======================================================');
console.log(`🤖 INICIANDO "${character.displayName.toUpperCase()}" v${CURRENT_VERSION.version}`);
console.log('======================================================');
console.log(`🎯 TARGET_GROUP_JID:     ${env.TARGET_GROUP_JID || '(Escuchando grupos autorizados)'}`);
console.log(`⏰ TIMEZONE:             ${env.TIMEZONE}`);
console.log(`🌐 Proveedor primario:   ${env.AI_PROVIDER.toUpperCase()} [${env.AI_ACCOUNT_LABEL}] / ${env.AI_MODEL} (${env.AI_API_KEY ? '✅ OK' : '❌ Sin Key'})`);
console.log(`🎁 Gemini Gratis/Voz:    [${env.GEMINI_FREE_ACCOUNT_LABEL}] ${env.GEMINI_FREE_MODEL} + TTS ${env.GEMINI_TTS_MODEL} (${env.GEMINI_FREE_API_KEY ? '✅ OK' : '⚠️ Sin Key'})`);
console.log(`🔀 OpenRouter Gratis:    [${env.OPENROUTER_ACCOUNT_LABEL}] ${env.OPENROUTER_MODEL} (${env.OPENROUTER_API_KEY ? '✅ OK' : '⚠️ Sin Key'})`);
console.log(`✨ Fallback Gemini Pago: [${env.GEMINI_ACCOUNT_LABEL}] ${env.GEMINI_MODEL} / ${env.GEMINI_FAST_MODEL} (${env.GEMINI_API_KEY ? '✅ OK' : '⚠️ Sin Key (FTS5 only)'})`);
console.log(`🧠 Meta AI Bridge:       utilidades=${env.META_AI_UTILITY_TASKS}, chatFallback=${env.META_AI_FALLBACK_CHAT}`);
console.log(`📰 Noticias a las 08:00: ${env.MORNING_NEWS_ENABLED ? 'activadas' : 'desactivadas (solo /noticias)'}`);
console.log(`🧪 DRY_RUN:              ${env.DRY_RUN}`);
console.log('======================================================\n');

// Difusión automática por grupo cuando hay una nueva versión (respeta grupos pausados)
async function announceChangelogIfNeeded(targetGroupJids?: string[]): Promise<void> {
  const shouldBroadcast =
    CURRENT_VERSION.broadcast === true ||
    guardrailsRepo.getConfig('auto_broadcast_on_start', 'false') === 'true';
  if (!shouldBroadcast) {
    console.log(
      'ℹ️ [Changelog] Difusión automática al inicio desactivada. Usar /novedades broadcast para difundir cuando se decida.'
    );
    return;
  }

  const today = getTodayCordoba();
  const globalLastVersion = guardrailsRepo.getConfig('last_broadcast_version', '');
  const globalLastDate = guardrailsRepo.getConfig('last_broadcast_date', '');
  const filterSet = targetGroupJids && targetGroupJids.length > 0 ? new Set(targetGroupJids) : null;

  const groups = guardrailsService.getAllAuthorizedGroups();
  let sentCount = 0;

  for (const grp of groups) {
    if (filterSet && !filterSet.has(grp.groupJid)) continue;
    if (grp.isPaused) {
      console.log(`🔇 [Changelog] Grupo "${grp.groupName}" pausado; anuncio v${CURRENT_VERSION.version} postergado.`);
      continue;
    }

    const grpLastVersion = guardrailsRepo.getConfig(`last_broadcast_version:${grp.groupJid}`, '');
    const grpLastDate = guardrailsRepo.getConfig(`last_broadcast_date:${grp.groupJid}`, '');
    const alreadyAnnounced =
      grpLastVersion === CURRENT_VERSION.version ||
      (!grpLastVersion && globalLastVersion === CURRENT_VERSION.version);

    if (alreadyAnnounced) continue;

    const effectiveLastVersion = grpLastVersion || globalLastVersion;
    const effectiveLastDate = grpLastDate || globalLastDate;
    const isContinuation = effectiveLastDate === today && effectiveLastVersion !== '';
    const updateMsg = buildUpdateBroadcastMessage(CURRENT_VERSION, isContinuation);

    try {
      const sent = await scheduler.sendMessageToGroup(grp.groupJid, updateMsg);
      if (sent) {
        guardrailsRepo.setConfig(`last_broadcast_version:${grp.groupJid}`, CURRENT_VERSION.version);
        guardrailsRepo.setConfig(`last_broadcast_date:${grp.groupJid}`, today);
        guardrailsRepo.setConfig('last_broadcast_version', CURRENT_VERSION.version);
        guardrailsRepo.setConfig('last_broadcast_date', today);
        sentCount++;
        if (groups.length > 1) {
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    } catch (err: any) {
      console.warn(`⚠️ [Changelog] Error enviando novedades a ${grp.groupJid}:`, err?.message || err);
    }
  }

  if (sentCount > 0) {
    console.log(`✅ [Changelog] Novedades v${CURRENT_VERSION.version} enviadas a ${sentCount} grupo(s).`);
  }
}

// Validación de arranque: al menos un proveedor de IA debe estar disponible
if (!env.AI_API_KEY && !env.GEMINI_FREE_API_KEY && !env.GEMINI_API_KEY && !(env.META_AI_FALLBACK_CHAT && metaAiProvider.isConfigured)) {
  console.error('❌ ERROR FATAL: Configurá AI_API_KEY (Groq), GEMINI_FREE_API_KEY o GEMINI_API_KEY en .env.');
  process.exit(1);
}

async function startBot(): Promise<void> {
  if (isShuttingDown) return;
  connectionState = 'CONNECTING';

  const authDir = getAuthDir();
  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    logger: pino({ level: 'silent' }),
    auth: state,
    browser: Browsers.ubuntu('Chrome'),
    printQRInTerminal: false,
    generateHighQualityLinkPreview: false
  });

  currentSocket = sock;

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    if (sock !== currentSocket) return;
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      if (pendingPairingPhone && !state.creds.registered) {
        const targetPhone = pendingPairingPhone;
        pendingPairingPhone = null;
        currentQr = null;
        connectionState = 'WAITING_QR';
        sock
          .requestPairingCode(targetPhone)
          .then((rawCode) => {
            if (sock !== currentSocket) return;
            currentPairingCode = formatPairingCode(rawCode);
            console.log(`🔑 [Auth] Código de vinculación para ${targetPhone}: ${currentPairingCode}`);
            resolvePairingWaiters({ ok: true, code: currentPairingCode });
          })
          .catch((err: any) => {
            console.error('❌ [Auth] Error pidiendo código de vinculación:', err?.message || err);
            resolvePairingWaiters({ ok: false, error: err?.message || 'Error generando código' });
          });
      } else {
        currentQr = qr;
        connectionState = 'WAITING_QR';
        console.log('\n📲 ESCANEA ESTE CÓDIGO QR PARA VINCULAR EL BOT:');
        qrcode.generate(qr, { small: true });
        console.log('Abre WhatsApp > Dispositivos vinculados > Vincular un dispositivo.\n');
      }
    }

    if (connection === 'close') {
      scheduler.stop();
      const statusCode = (lastDisconnect?.error as Boom)?.output?.statusCode ?? null;
      lastDisconnectCode = statusCode;
      const isLoggedOut = statusCode === DisconnectReason.loggedOut;

      // CRÍTICO: Al escanear QR o ingresar código, WhatsApp cierra con 515 (restartRequired)
      // esperando reconexión inmediata (<1s) para completar el inicio de sesión.
      if (statusCode === DisconnectReason.restartRequired && !isShuttingDown) {
        console.log('🔄 [Reconnect] WhatsApp solicitó reinicio de sesión (515). Reconectando al instante...');
        reconnectController.reset();
        currentQr = null;
        teardownCurrentSocket();
        connectionState = 'CONNECTING';
        setTimeout(() => {
          if (!isShuttingDown) {
            startBot().catch((err) => {
              console.error('❌ Error reconectando tras 515:', err?.message || err);
            });
          }
        }, 400);
        return;
      }

      if (isLoggedOut && !isShuttingDown) {
        currentQr = null;
        currentPairingCode = null;
        pendingPairingPhone = null;
        resolvePairingWaiters({ ok: false, error: 'Sesión cerrada por WhatsApp (401).' });
        teardownCurrentSocket();
        if (!loggedOutAutoResetDone) {
          loggedOutAutoResetDone = true;
          clearAuthDir(authDir);
          connectionState = 'CONNECTING';
          setTimeout(() => {
            if (!isShuttingDown) {
              startBot().catch((err) => {
                console.error('❌ Error regenerando QR tras 401:', err?.message || err);
              });
            }
          }, 1000);
          return;
        }
        connectionState = 'LOGGED_OUT';
        console.error(`❌ Sesión cerrada por el servidor (status: ${statusCode}). Tocá "Generar nuevo QR" en el panel web.`);
        return;
      }

      if (isShuttingDown) {
        currentQr = null;
        connectionState = 'DISCONNECTED';
        return;
      }

      // Evitar que vencimientos de QR (408) escalen el backoff a 60s
      if (statusCode === DisconnectReason.timedOut && connectionState === 'WAITING_QR') {
        reconnectController.reset();
      }

      connectionState = 'DISCONNECTED';
      teardownCurrentSocket();
      const plan = reconnectController.schedule(() => startBot());
      if (plan.scheduled) {
        console.log(
          `⚠️ Conexión cerrada (status: ${statusCode}). Reintento #${plan.attempt} en ${Math.round(plan.delayMs / 1000)}s...`
        );
      }
    } else if (connection === 'open') {
      reconnectController.reset();
      loggedOutAutoResetDone = false;
      currentQr = null;
      currentPairingCode = null;
      pendingPairingPhone = null;
      resolvePairingWaiters({ ok: true });
      connectionState = 'CONNECTED';
      connectedAt = Date.now();

      const botNumber = sock.user?.id.split(':')[0] || sock.user?.id || '';
      const botFullId = sock.user?.id || '';
      const botCleanJid = botFullId ? botFullId.split(':')[0] + '@s.whatsapp.net' : '';
      const botLid = sock.user?.lid ? sock.user.lid.split(':')[0] + '@lid' : '';
      activeBotNumber = botNumber || null;

      reminderService.setBotJids(
        [botCleanJid, botLid, env.BOT_LID, botNumber].filter((x): x is string => Boolean(x))
      );

      console.log('\n======================================================');
      console.log('🚀 ¡BOT ASISTENTE ACTIVO Y OPERATIVO!');
      console.log(`📱 Número: ${botNumber}`);
      console.log(`🎭 Personaje: ${character.displayName} v${CURRENT_VERSION.version}`);
      console.log('======================================================\n');

      scheduler.start();

      // Reconciliación automática de grupos huérfanos al conectar
      setTimeout(async () => {
        if (sock !== currentSocket) return;
        try {
          const participatingGroups = await sock.groupFetchAllParticipating();
          const participatingJids = new Set(Object.keys(participatingGroups || {}));
          const authorized = guardrailsService.getAllAuthorizedGroups();
          let cleanedCount = 0;

          for (const grp of authorized) {
            if (!participatingJids.has(grp.groupJid)) {
              console.warn(
                `🧹 [Cleanup] Bot ya no forma parte del grupo "${grp.groupName}" (${grp.groupJid}). Eliminado de la base de datos.`
              );
              guardrailsService.deauthorizeGroup(grp.groupJid);
              cleanedCount++;
            } else {
              const liveSubject = participatingGroups[grp.groupJid]?.subject;
              if (liveSubject && liveSubject.trim() && liveSubject !== grp.groupName) {
                guardrailsService.updateGroupName(grp.groupJid, liveSubject);
              }
            }
          }
          if (cleanedCount > 0) {
            console.log(`✅ [Cleanup] Limpieza completada: ${cleanedCount} grupo(s) huérfano(s) eliminado(s).`);
          }
        } catch (syncErr: any) {
          console.warn('⚠️ [Cleanup] Error verificando grupos participantes:', syncErr?.message || syncErr);
        }
      }, 4000);

      // Difusión automática de novedades (una vez por grupo, respeta grupos pausados)
      setTimeout(async () => {
        try {
          await announceChangelogIfNeeded();
        } catch (err: any) {
          console.warn('⚠️ [Changelog] Error difundiendo novedades:', err?.message || err);
        }
      }, 6000);
    }
  });

  // Listener de incorporación y remoción de grupos (Guardrails)
  sock.ev.on('group-participants.update', async (update) => {
    if (sock !== currentSocket) return;
    const botFullId = sock.user?.id || '';
    const botCleanJid = botFullId ? botFullId.split(':')[0] + '@s.whatsapp.net' : '';
    const botPhone = botCleanJid.split('@')[0];
    const botLid = sock.user?.lid ? sock.user.lid.split(':')[0] + '@lid' : '';
    const botLidNum = botLid ? botLid.split('@')[0] : '';

    if (update.action === 'remove') {
      const isBotRemoved = update.participants.some(
        (p) => (botPhone && p.includes(botPhone)) || (botLidNum && p.includes(botLidNum))
      );
      if (isBotRemoved) {
        console.warn(`🛡️ [Guardrails] Bot removido del grupo ${update.id}. Eliminado de grupos autorizados.`);
        guardrailsService.deauthorizeGroup(update.id);
      }
      return;
    }

    if (update.action !== 'add') return;

    const isBotAdded = update.participants.some(
      (p) => (botPhone && p.includes(botPhone)) || (botLidNum && p.includes(botLidNum))
    );

    if (isBotAdded && !guardrailsService.isGroupAuthorized(update.id)) {
      let groupName = 'Grupo nuevo de WhatsApp';
      try {
        const meta = await sock.groupMetadata(update.id);
        if (meta?.subject) groupName = meta.subject;
      } catch {}

      const inviter = (update as any).author || 'desconocido';
      const joinReq = guardrailsService.createGroupJoinRequest(update.id, groupName, inviter);
      const adminJids = guardrailsService
        .getAllAdmins()
        .map((a) => a.jid)
        .filter((jid): jid is string => typeof jid === 'string' && jid.includes('@'));

      const alertMsg = [
        '🔔 *SOLICITUD DE INGRESO A NUEVO GRUPO*',
        '---------------------------------------',
        `📌 *Grupo:* ${groupName}`,
        `🆔 *JID:* ${update.id}`,
        `🔢 *Solicitud:* ${joinReq.id}`,
        '',
        '⏳ *Tenés 12 horas para responder:*',
        `• Para autorizar: */aprobar ${joinReq.id}*`,
        `• Para rechazar y salir: */rechazar ${joinReq.id}*`
      ].join('\n');

      for (const adminJid of adminJids) {
        try {
          await sock.sendMessage(adminJid, { text: alertMsg });
        } catch (err: any) {
          console.warn(`⚠️ [Guardrails] Error enviando alerta a admin ${adminJid}:`, err?.message || err);
        }
      }
    }
  });

  // Procesamiento de mensajes entrantes
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (sock !== currentSocket || type !== 'notify') return;
    for (const msg of messages) {
      await eventHandler.handleMessage(msg);
    }
  });
}

const groupExpirationInterval = setInterval(async () => {
  if (!currentSocket) return;
  try {
    const expiredList = guardrailsService.getExpiredGroupRequests();
    for (const req of expiredList) {
      guardrailsService.expireGroupRequest(req.id);
      try {
        await currentSocket.groupLeave(req.groupJid);
      } catch {}
    }
  } catch (err: any) {
    console.error('❌ Error verificando solicitudes expiradas:', err?.message || err);
  }
}, 5 * 60 * 1000);

async function handleShutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n🛑 Recibida señal ${signal}. Cerrando bot de forma ordenada...`);
  clearInterval(groupExpirationInterval);
  reconnectController.cancel();
  eventHandler.dispose();
  scheduler.stop();
  await statusServer.stop();
  teardownCurrentSocket();
  db.close();
  process.exit(0);
}

process.on('SIGINT', () => {
  handleShutdown('SIGINT').catch(() => process.exit(1));
});
process.on('SIGTERM', () => {
  handleShutdown('SIGTERM').catch(() => process.exit(1));
});

statusServer.start().catch((err) => {
  console.error('❌ [StatusServer] No se pudo iniciar el panel web:', err?.message || err);
});

startBot().catch((err) => {
  console.error('❌ Error fatal al iniciar el bot:', err);
});
