import 'dotenv/config';
import { z } from 'zod';

const boolString = (defaultVal: 'true' | 'false') =>
  z
    .string()
    .default(defaultVal)
    .transform((val) => val.toLowerCase() === 'true');

const envSchema = z.object({
  // WhatsApp group and bot identifiers
  TARGET_GROUP_JID: z.string().default(''),
  BOT_LID: z.string().default(''),

  // Execution options
  DRY_RUN: boolString('false'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  // Status / QR / Config web landing server (Cloudflare Tunnel friendly)
  STATUS_SERVER_HOST: z.string().default('127.0.0.1'),
  STATUS_SERVER_PORT: z.coerce.number().default(3080),
  DASHBOARD_TOKEN: z.string().default(''),

  // Primary AI Provider (Groq / Together / OpenRouter)
  AI_PROVIDER: z.enum(['groq', 'together', 'openrouter']).default('groq'),
  AI_API_KEY: z.string().default(''),
  AI_ACCOUNT_LABEL: z.string().default('cristian.v62'),
  AI_MODEL: z.string().default('qwen/qwen3.8-27b'),
  AI_FAST_MODEL: z.string().default('qwen/qwen3.8-27b'),
  GROQ_DAILY_MAX_CALLS: z.coerce.number().min(0).max(50000).default(0),

  // Free Gemini Account (Fallback for chat/background tasks + Emotional Flash TTS)
  GEMINI_FREE_API_KEY: z.string().default(''),
  GEMINI_FREE_ACCOUNT_LABEL: z.string().default('cristian.poul'),
  GEMINI_FREE_MODEL: z.string().default('gemini-3.1-flash-lite'),
  GEMINI_FREE_FAST_MODEL: z.string().default('gemini-3.1-flash-lite'),
  GEMINI_FREE_DAILY_MAX_CALLS: z.coerce.number().min(0).max(5000).default(100),
  GEMINI_TTS_MODEL: z.string().default('gemini-3.8-flash-lite-tts'),
  GEMINI_TTS_VOICE: z.string().default('Puck'),
  GEMINI_TTS_DAILY_MAX_CALLS: z.coerce.number().min(0).max(500).default(15),

  // Free OpenRouter Account (Auto-seeded into custom providers as free fallback)
  OPENROUTER_API_KEY: z.string().default(''),
  OPENROUTER_ACCOUNT_LABEL: z.string().default('cristian.v62'),
  OPENROUTER_MODEL: z.string().default('openrouter/free'),
  OPENROUTER_DAILY_MAX_CALLS: z.coerce.number().min(0).max(5000).default(50),

  // Secondary AI Provider & Embeddings (Google Gemini PAID API - cheapest live default)
  GEMINI_API_KEY: z.string().default(''),
  GEMINI_ACCOUNT_LABEL: z.string().default('cristian.v62'),
  GEMINI_MODEL: z.string().default('gemini-3.1-flash-lite'),
  GEMINI_FAST_MODEL: z.string().default('gemini-3.1-flash-lite'),
  GEMINI_EMBEDDING_MODEL: z.string().default('gemini-embedding-001'),
  GEMINI_FALLBACK_ENABLED: boolString('true'),
  GEMINI_DAILY_MAX_CALLS: z.coerce.number().min(0).max(5000).default(25),
  GEMINI_EMBED_DAILY_MAX_CALLS: z.coerce.number().min(0).max(5000).default(50),

  // Embedding engine for RAG ('local' = $0 / 0 API calls, 'fts_only' = FTS5 only, 'gemini' = paid API)
  EMBEDDING_PROVIDER: z.enum(['local', 'fts_only', 'gemini']).default('local'),

  // Meta AI Bridge (grouped)
  META_AI_BRIDGE_URL: z.string().default('http://localhost:8788'),
  META_AI_JID: z.string().default(''),
  META_AI_TIMEOUT_MS: z.coerce.number().default(45000),
  META_AI_UTILITY_TASKS: boolString('true'),
  META_AI_FALLBACK_CHAT: boolString('false'),

  // Horoscope API
  SIGASTRA_API_KEY: z.string().default(''),

  // Database & Timezone settings
  DB_PATH: z.string().default('data/bot.sqlite'),
  TIMEZONE: z.string().default('America/Argentina/Cordoba'),

  // Admin security settings (must be set in .env, no hardcoded personal values)
  ADMIN_PHONE_SUFFIX: z.string().default(''),

  // Conversation context & Semantic Interaction Router
  CONTEXT_WINDOW_MESSAGES: z.coerce.number().min(6).max(30).default(20),
  BURST_DEBOUNCE_MS: z.coerce.number().default(5000),
  SPONTANEOUS_GROUP_COOLDOWN_MINUTES: z.coerce.number().default(18),
  SPONTANEOUS_DAILY_CAP: z.coerce.number().default(10),
  QUIET_HOURS_START: z.coerce.number().min(0).max(23).default(1),
  QUIET_HOURS_END: z.coerce.number().min(0).max(23).default(8),

  // Morning briefing & Inactivity settings
  MORNING_NEWS_ENABLED: boolString('false'),
  INACTIVITY_ENABLED: boolString('true'),
  INACTIVITY_THRESHOLD_HOURS: z.coerce.number().default(6),
  INACTIVITY_COOLDOWN_HOURS: z.coerce.number().default(12),
  INACTIVE_MEMBER_ALERT_DAYS: z.coerce.number().default(7),
  MAX_GHOST_ALERTS_PER_DAY: z.coerce.number().default(1),
  GHOST_ALERT_COOLDOWN_HOURS: z.coerce.number().default(2),

  // Nightly Memory Consolidator, Idle Background Worker & Token-Budget Chunker
  IDLE_PROCESSING_ENABLED: boolString('true'),
  SUMMARY_IDLE_MINUTES: z.coerce.number().min(2).max(120).default(10),
  CHUNK_MAX_MESSAGES: z.coerce.number().min(10).max(80).default(35),
  CHUNK_MAX_CHARS: z.coerce.number().min(2000).max(15000).default(5500),
  MEMORY_COOLDOWN_HOURS: z.coerce.number().default(72),
  MEMORY_DAILY_MAX_CALLS: z.coerce.number().min(0).max(100).default(6),
  RAG_IDLE_COOLDOWN_MINUTES: z.coerce.number().min(15).max(1440).default(180),
  MEMORY_BATCH_SIZE: z.coerce.number().default(35),
  MEMORY_BATCH_DELAY_MS: z.coerce.number().default(9000),

  // Direct message anti-flood cooldowns (in milliseconds)
  COOLDOWN_USER_MS: z.coerce.number().default(8000),
  COOLDOWN_GROUP_MS: z.coerce.number().default(2500)
});

export type EnvConfig = z.infer<typeof envSchema>;

export function loadEnv(): EnvConfig {
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    console.error('❌ Error de validación en variables de entorno:');
    console.error(result.error.format());
    process.exit(1);
  }

  return result.data;
}

export const env = loadEnv();
