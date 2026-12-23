import { env } from '../src/config/env.js';
import {
  Database,
  MessageRepository,
  MemoryRepository,
  GuardrailsRepository,
  BirthdayRepository
} from '../src/database/index.js';
import { ExternalLLMProvider } from '../src/ai/providers/external-llm.provider.js';
import { GeminiProvider } from '../src/ai/providers/gemini.provider.js';
import { AIService, GuardrailsService, MemoryConsolidatorService } from '../src/services/index.js';

function getArgValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

async function main() {
  const groupJid = getArgValue('--group') || env.TARGET_GROUP_JID;
  const reembed = process.argv.includes('--reembed');
  const maxBatches = Number(getArgValue('--max-batches') || 50);

  if (!groupJid) {
    console.error('❌ Indicá el grupo con --group <groupJid> o definí TARGET_GROUP_JID en .env.');
    process.exit(1);
  }

  const db = Database.getInstance(env.DB_PATH);
  const messageRepo = new MessageRepository(db);
  const memoryRepo = new MemoryRepository(db);
  const guardrailsRepo = new GuardrailsRepository(db);
  const birthdayRepo = new BirthdayRepository(db);

  const externalProvider = env.AI_API_KEY
    ? new ExternalLLMProvider(env.AI_PROVIDER, env.AI_API_KEY, env.AI_MODEL)
    : undefined;
  const geminiProvider = env.GEMINI_API_KEY
    ? new GeminiProvider(
        env.GEMINI_API_KEY,
        env.GEMINI_MODEL,
        env.GEMINI_FAST_MODEL,
        env.GEMINI_EMBEDDING_MODEL
      )
    : undefined;

  const aiService = new AIService({
    externalProvider,
    geminiProvider,
    fastModel: env.AI_FAST_MODEL,
    geminiFastModel: env.GEMINI_FAST_MODEL
  });

  const guardrailsService = new GuardrailsService(guardrailsRepo, {
    targetGroupJid: groupJid
  });

  const consolidator = new MemoryConsolidatorService(
    memoryRepo,
    messageRepo,
    aiService,
    guardrailsService,
    birthdayRepo,
    {
      batchSize: env.MEMORY_BATCH_SIZE,
      batchDelayMs: env.MEMORY_BATCH_DELAY_MS
    }
  );

  if (reembed) {
    console.log(`🔁 Calculando embeddings faltantes para ${groupJid}...`);
    const updated = await consolidator.reembedMissing(groupJid);
    console.log(`✅ Embeddings actualizados: ${updated}`);
  } else {
    console.log(`🧠 Ejecutando backfill dinámico de memoria para ${groupJid} (maxBatches=${maxBatches})...`);
    const res = await consolidator.consolidateGroup(groupJid, { maxBatches });
    console.log('✅ Backfill completado:', res);
  }

  db.close();
}

main().catch((err) => {
  console.error('❌ Error en backfill-memories:', err?.message || err);
  process.exit(1);
});
