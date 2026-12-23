import fs from 'node:fs';
import path from 'node:path';
import { env } from '../src/config/env.js';
import {
  Database,
  MessageRepository,
  MemoryRepository,
  GuardrailsRepository,
  BirthdayRepository
} from '../src/database/index.js';
import type { MemoryKind } from '../src/database/repositories/memory.repository.js';
import { GeminiProvider } from '../src/ai/providers/gemini.provider.js';
import { AIService, GuardrailsService, MemoryConsolidatorService } from '../src/services/index.js';

interface SeedEntry {
  subjectName: string;
  kind: MemoryKind;
  content: string;
  tags?: string;
  importance?: number;
}

function getArgValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

async function main() {
  const groupJid = getArgValue('--group') || env.TARGET_GROUP_JID;
  const filePath = path.resolve(getArgValue('--file') || 'data/seed-memories.json');
  const reembed = process.argv.includes('--reembed');

  if (!groupJid) {
    console.error('❌ Indicá el grupo con --group <groupJid> o definí TARGET_GROUP_JID en .env.');
    process.exit(1);
  }

  const db = Database.getInstance(env.DB_PATH);
  const messageRepo = new MessageRepository(db);
  const memoryRepo = new MemoryRepository(db);
  const guardrailsRepo = new GuardrailsRepository(db);
  const birthdayRepo = new BirthdayRepository(db);

  const geminiProvider = env.GEMINI_API_KEY
    ? new GeminiProvider(
        env.GEMINI_API_KEY,
        env.GEMINI_MODEL,
        env.GEMINI_FAST_MODEL,
        env.GEMINI_EMBEDDING_MODEL
      )
    : undefined;
  const aiService = new AIService({ geminiProvider });
  const guardrailsService = new GuardrailsService(guardrailsRepo, { targetGroupJid: groupJid });
  const consolidator = new MemoryConsolidatorService(
    memoryRepo,
    messageRepo,
    aiService,
    guardrailsService,
    birthdayRepo
  );

  if (reembed) {
    const updated = await consolidator.reembedMissing(groupJid);
    console.log(`✅ Embeddings faltantes recalculados: ${updated}`);
  }

  if (!fs.existsSync(filePath)) {
    console.log(`ℹ️ No se encontró ${filePath}. Creá ese archivo (gitignored) a partir de scripts/seed-memories.example.json o usá "npm run backfill:memories" para aprender dinámicamente desde SQLite.`);
    db.close();
    return;
  }

  const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as SeedEntry[];
  let inserted = 0;
  let merged = 0;
  let rejected = 0;

  for (const entry of raw) {
    const outcome = await consolidator.upsertMemoryCandidate({
      groupJid,
      subjectName: entry.subjectName,
      kind: entry.kind,
      content: entry.content,
      tags: entry.tags || '',
      importance: entry.importance ?? 3
    });
    if (outcome === 'inserted') inserted++;
    else if (outcome === 'merged') merged++;
    else rejected++;
    await new Promise((r) => setTimeout(r, 250));
  }

  console.log(`✅ Seed completado: +${inserted} nuevos, ${merged} fusionados, ${rejected} filtrados por privacidad.`);
  db.close();
}

main().catch((err) => {
  console.error('❌ Error en seed-memories:', err?.message || err);
  process.exit(1);
});
