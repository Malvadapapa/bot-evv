import test from 'node:test';
import assert from 'node:assert';
import {
  Database,
  MemoryRepository,
  MessageRepository,
  GuardrailsRepository
} from '../../src/database/index.js';
import { GuardrailsService } from '../../src/services/guardrails.service.js';
import { MemoryRagService } from '../../src/services/memory-rag.service.js';
import {
  MemoryConsolidatorService,
  isSensitiveMemory
} from '../../src/services/memory-consolidator.service.js';
import type { AIService } from '../../src/services/ai.service.js';

test('Memory Schema, FTS5 Spanish RAG, 72h Cooldown & Privacy Filter Tests', async (t) => {
  const groupJid = '120363999888777@g.us';

  await t.test('1. FTS5 matches Spanish diacritics-insensitively and sanitizes punctuation', () => {
    const db = Database.createInMemory();
    const memoryRepo = new MemoryRepository(db);

    const created = memoryRepo.create({
      groupJid,
      subjectJid: 'cristian@lid',
      subjectName: 'Cristian',
      kind: 'interest',
      content: 'Le encanta la música de Soda Stereo y jugar al fútbol',
      tags: 'musica, rock, futbol',
      importance: 4
    });

    const hits = memoryRepo.searchFts(groupJid, '¿alguien habló de musica o futbol?! *', 5);
    assert.strictEqual(hits.length, 1);
    assert.strictEqual(hits[0].memoryId, created.id);

    // Deleting removes from FTS5 as well
    assert.strictEqual(memoryRepo.delete(created.id), true);
    const hitsAfterDelete = memoryRepo.searchFts(groupJid, 'musica', 5);
    assert.strictEqual(hitsAfterDelete.length, 0);

    db.close();
  });

  await t.test('2. Hybrid RAG excludes memories referenced within last 72h and unifies aliases', async () => {
    const db = Database.createInMemory();
    const memoryRepo = new MemoryRepository(db);
    const guardrailsRepo = new GuardrailsRepository(db);
    const guardrailsService = new GuardrailsService(guardrailsRepo, { targetGroupJid: groupJid });
    guardrailsService.addAliases('5493511112222', ['belula'], 'admin');

    const now = Date.now();
    const recentRef = now - 10 * 3600 * 1000; // 10h ago -> MUST be excluded
    const oldRef = now - 80 * 3600 * 1000;    // 80h ago -> eligible

    memoryRepo.create({
      groupJid,
      subjectJid: '5493511112222@s.whatsapp.net',
      subjectName: 'Belu',
      kind: 'interest',
      content: 'Le gusta escuchar rock nacional y mirar thrillers',
      tags: 'rock, cine, musica',
      embeddingJson: JSON.stringify([0.9, 0.1, 0.0]),
      importance: 4,
      lastReferencedAt: oldRef
    });

    const blockedMem = memoryRepo.create({
      groupJid,
      subjectJid: '5493511112222@s.whatsapp.net',
      subjectName: 'Belu',
      kind: 'fact',
      content: 'Siempre recomienda películas de rock clásico',
      tags: 'rock, peliculas',
      embeddingJson: JSON.stringify([0.95, 0.05, 0.0]),
      importance: 5,
      lastReferencedAt: recentRef
    });

    const mockAi = {
      embedText: async () => [0.92, 0.08, 0.0]
    } as unknown as AIService;

    const rag = new MemoryRagService(memoryRepo, mockAi, guardrailsService, { cooldownHours: 72 });
    const res = await rag.retrieveRelevantMemories({
      groupJid,
      recentMessages: [
        { senderName: 'Belula', content: 'Alguien recomienda una película o algo de rock?' }
      ],
      now
    });

    assert.strictEqual(res.items.length, 1);
    assert.ok(!res.memoryIds.includes(blockedMem.id), 'Recuerdo usado hace 10h debe excluirse');
    assert.match(res.bullets[0], /\[Belu\]/);

    // Mark used and verify subsequent query excludes it
    rag.markUsed(res.memoryIds, now);
    const resAfter = await rag.retrieveRelevantMemories({
      groupJid,
      recentMessages: [{ senderName: 'Belula', content: 'rock y thrillers' }],
      now: now + 60_000
    });
    assert.strictEqual(resAfter.items.length, 0);

    db.close();
  });

  await t.test('3. Deterministic privacy filter blocks medical, financial, and intimate facts', () => {
    assert.strictEqual(isSensitiveMemory('Tiene diagnóstico de diabetes y toma remedios'), true);
    assert.strictEqual(isSensitiveMemory('Cobra $900000 de sueldo y tiene una deuda con el banco'), true);
    assert.strictEqual(isSensitiveMemory('Su CBU es 0000003100012345678901'), true);
    assert.strictEqual(isSensitiveMemory('Hicieron un chisme íntimo sobre una infidelidad'), true);

    // Benign memories pass
    assert.strictEqual(isSensitiveMemory('Le gusta el helado de pistacho y tocar la guitarra'), false);
    assert.strictEqual(isSensitiveMemory('Está armando un bot en Node.js y TypeScript'), false);
  });

  await t.test('4. Consolidator merges near-duplicate memories (cosine > 0.82), filters sensitive ones, and advances cursor', async () => {
    const db = Database.createInMemory();
    const memoryRepo = new MemoryRepository(db);
    const messageRepo = new MessageRepository(db);
    const guardrailsRepo = new GuardrailsRepository(db);
    const guardrailsService = new GuardrailsService(guardrailsRepo, { targetGroupJid: groupJid });

    // Seed existing memory
    memoryRepo.create({
      groupJid,
      subjectJid: 'lean@s.whatsapp.net',
      subjectName: 'Lean',
      kind: 'interest',
      content: 'Le encanta jugar Age of Empires',
      tags: 'juegos',
      embeddingJson: JSON.stringify([1, 0, 0]),
      importance: 3
    });

    // Save 4 messages in SQLite
    for (let i = 1; i <= 4; i++) {
      messageRepo.save({
        id: `m-${i}`,
        groupJid,
        senderJid: 'lean@s.whatsapp.net',
        senderName: 'Lean',
        content: `charla ${i} sobre videojuegos y recetas`,
        timestamp: 1000 + i * 100
      });
    }

    const mockAi = {
      generateExtractionJson: async () => ({
        data: {
          memories: [
            {
              subjectName: 'Lean',
              kind: 'interest',
              content: 'Le encanta jugar Age of Empires II los fines de semana',
              tags: 'juegos, estrategia',
              importance: 4
            },
            {
              subjectName: 'Lean',
              kind: 'fact',
              content: 'Tiene turno con el psiquiatra y toma clonazepam',
              tags: 'salud',
              importance: 5
            },
            {
              subjectName: 'Grupo',
              kind: 'running_joke',
              content: 'Siempre discuten sobre si el mate va dulce o amargo',
              tags: 'mate, humor',
              importance: 3
            }
          ]
        },
        providerUsed: 'mock'
      }),
      embedText: async (text: string) => {
        if (text.includes('Age of Empires')) return [0.98, 0.1, 0.0]; // cosine > 0.82 -> merge!
        return [0.0, 0.0, 1.0]; // distinct -> insert
      }
    } as unknown as AIService;

    const consolidator = new MemoryConsolidatorService(
      memoryRepo,
      messageRepo,
      mockAi,
      guardrailsService,
      undefined,
      { batchSize: 70, batchDelayMs: 0 }
    );

    const stats = await consolidator.consolidateGroup(groupJid);
    assert.strictEqual(stats.batchesProcessed, 1);
    assert.strictEqual(stats.merged, 1);
    assert.strictEqual(stats.inserted, 1);
    assert.strictEqual(stats.rejectedSensitive, 1);
    assert.strictEqual(stats.lastTimestamp, 1400);

    const saved = memoryRepo.getByGroup(groupJid);
    assert.strictEqual(saved.length, 2, 'Solo deben quedar el fusionado y el chiste benigno');
    const cursor = guardrailsService.getConfig(`last_memory_processed_ts:${groupJid}`);
    assert.strictEqual(cursor, '1400');

    db.close();
  });
});
