import test from 'node:test';
import assert from 'node:assert';
import { Database, MessageRepository, SummaryRepository } from '../../src/database/index.js';
import { SummaryService } from '../../src/services/summary.service.js';
import { AIService } from '../../src/services/ai.service.js';
import { ProviderError } from '../../src/ai/types.js';
import { getStartOfTodayCordobaMs } from '../../src/utils/date.js';
import { chunkMessagesByBudget } from '../../src/utils/message-chunker.js';

test('SummaryService Unit Tests (Today Cycle, Budget Chunks, Partial Save & 413 Auto-Split)', async (t) => {
  await t.test('1. Requires API key when no external provider is configured', async () => {
    const db = Database.createInMemory();
    const summaryRepo = new SummaryRepository(db);
    const messageRepo = new MessageRepository(db);
    const aiService = new AIService({});
    const service = new SummaryService(summaryRepo, messageRepo, aiService, { chunkDelayMs: 0 });
    const startOfToday = getStartOfTodayCordobaMs();

    messageRepo.save({
      id: 'msg-err-1',
      groupJid: 'group-err@g.us',
      senderJid: 'user-1@s.whatsapp.net',
      senderName: 'Alice',
      content: 'Discutiendo el backend',
      timestamp: startOfToday + 10_000
    });

    await assert.rejects(
      async () => {
        await service.getOrGenerateSummary('group-err@g.us');
      },
      (err: any) => {
        assert.match(err.message, /requiere configurar una API Key externa/i);
        return true;
      }
    );

    db.close();
  });

  await t.test('2. Excludes yesterday messages and updates checkpoint incrementally today', async () => {
    const db = Database.createInMemory();
    const summaryRepo = new SummaryRepository(db);
    const messageRepo = new MessageRepository(db);
    const startOfToday = getStartOfTodayCordobaMs();

    const mockAiService = {
      generateIncrementalSummary: async (prev: string | null, msgs: any[]) => {
        return prev ? `${prev} + Resumen de ${msgs.length} mensajes` : `Resumen de ${msgs.length} mensajes`;
      }
    } as unknown as AIService;

    const service = new SummaryService(summaryRepo, messageRepo, mockAiService, { chunkDelayMs: 0 });

    // Yesterday message — MUST be excluded
    messageRepo.save({
      id: 'm-yesterday',
      groupJid: 'group-1@g.us',
      senderJid: 'u-1@s.whatsapp.net',
      senderName: 'Alice',
      content: 'Charla vieja de ayer',
      timestamp: startOfToday - 60_000
    });

    // Today messages
    messageRepo.save({
      id: 'm-1',
      groupJid: 'group-1@g.us',
      senderJid: 'u-1@s.whatsapp.net',
      senderName: 'Alice',
      content: 'Tema 1',
      timestamp: startOfToday + 1000
    });
    messageRepo.save({
      id: 'm-2',
      groupJid: 'group-1@g.us',
      senderJid: 'u-2@s.whatsapp.net',
      senderName: 'Bob',
      content: 'Tema 2',
      timestamp: startOfToday + 2000
    });

    const firstSummary = await service.getOrGenerateSummary('group-1@g.us');
    assert.match(firstSummary, /Resumen de 2 mensajes/);

    const cp1 = summaryRepo.getCheckpoint('group-1@g.us');
    assert.strictEqual(cp1?.lastMessageId, 'm-2');
    assert.strictEqual(cp1?.lastMessageTimestamp, startOfToday + 2000);

    // Immediate second call without new messages -> 0 LLM calls
    const secondCall = await service.getOrGenerateSummary('group-1@g.us');
    assert.match(secondCall, /sin mensajes nuevos desde el último tramo/i);

    // New message today
    messageRepo.save({
      id: 'm-3',
      groupJid: 'group-1@g.us',
      senderJid: 'u-1@s.whatsapp.net',
      senderName: 'Alice',
      content: 'Tema 3',
      timestamp: startOfToday + 3000
    });

    const thirdSummary = await service.getOrGenerateSummary('group-1@g.us');
    assert.match(thirdSummary, /Resumen de 2 mensajes \+ Resumen de 1 mensajes/);

    const cp2 = summaryRepo.getCheckpoint('group-1@g.us');
    assert.strictEqual(cp2?.lastMessageId, 'm-3');
    assert.strictEqual(cp2?.lastMessageTimestamp, startOfToday + 3000);

    db.close();
  });

  await t.test('3. Chunker filters noise, truncates long texts, respects maxMessages/maxChars, and saves partial progress on chunk #2 failure', async () => {
    const db = Database.createInMemory();
    const summaryRepo = new SummaryRepository(db);
    const messageRepo = new MessageRepository(db);
    const startOfToday = getStartOfTodayCordobaMs();
    const groupJid = 'group-chunks@g.us';

    // Save 90 useful messages + noise (bot, command, media placeholder)
    const sampleLong = 'texto largo '.repeat(60); // > 700 chars
    for (let i = 1; i <= 90; i++) {
      messageRepo.save({
        id: `c-${i}`,
        groupJid,
        senderJid: `u-${i % 3}@s.whatsapp.net`,
        senderName: `User${i % 3}`,
        content: i === 5 ? sampleLong : `Mensaje de charla número ${i} con algo de contenido`,
        timestamp: startOfToday + i * 1000
      });
    }
    messageRepo.save({
      id: 'noise-cmd',
      groupJid,
      senderJid: 'u-1@s.whatsapp.net',
      senderName: 'User1',
      content: '/resumen',
      timestamp: startOfToday + 91_000
    });
    messageRepo.save({
      id: 'noise-media',
      groupJid,
      senderJid: 'u-1@s.whatsapp.net',
      senderName: 'User1',
      content: '[envió sticker]',
      timestamp: startOfToday + 92_000
    });
    messageRepo.save({
      id: 'noise-bot',
      groupJid,
      senderJid: 'bot@s.whatsapp.net',
      senderName: 'Mequetrefe',
      content: 'Respuesta del bot que no debe re-resumirse',
      timestamp: startOfToday + 93_000
    });

    const raw = messageRepo.getMessagesSince(groupJid, startOfToday, 200);
    const chunks = chunkMessagesByBudget(raw, {
      maxMessages: 35,
      maxChars: 5500,
      maxSingleMsgChars: 320,
      botCleanJid: 'bot@s.whatsapp.net'
    });
    assert.strictEqual(chunks.length, 3);
    assert.strictEqual(chunks[0].messages.length, 35);
    assert.strictEqual(chunks[1].messages.length, 35);
    assert.strictEqual(chunks[2].messages.length, 20);
    assert.ok(chunks[0].formattedLines[4].length <= 340, 'Long message must be truncated');

    // Simulate failure on chunk #2: chunk #1 MUST stay persisted in SQLite!
    let calls = 0;
    const flakyAi = {
      generateIncrementalSummary: async (prev: string | null, msgs: any[]) => {
        calls++;
        if (calls === 2) throw new Error('Simulated 429 on chunk 2');
        return `${prev ? prev + ' | ' : ''}Tramo(${msgs.length})`;
      }
    } as unknown as AIService;

    const service = new SummaryService(summaryRepo, messageRepo, flakyAi, {
      maxMessagesPerChunk: 35,
      maxCharsPerChunk: 5500,
      chunkDelayMs: 0,
      maxChunksOnDemand: 4,
      botCleanJid: 'bot@s.whatsapp.net'
    });

    const res1 = await service.processPendingChunks(groupJid);
    assert.strictEqual(res1.chunksProcessed, 1);
    assert.strictEqual(res1.remainingPending, 2);

    const cpAfterFail = summaryRepo.getCheckpoint(groupJid);
    assert.strictEqual(cpAfterFail?.lastMessageId, 'c-35');
    assert.strictEqual(cpAfterFail?.accumulatedSummary, 'Tramo(35)');

    // Second run resumes cleanly from c-36 (chunk #2 & #3)
    const res2 = await service.processPendingChunks(groupJid);
    assert.strictEqual(res2.chunksProcessed, 2);
    assert.strictEqual(res2.remainingPending, 0);
    assert.strictEqual(summaryRepo.getCheckpoint(groupJid)?.accumulatedSummary, 'Tramo(35) | Tramo(35) | Tramo(20)');

    db.close();
  });

  await t.test('4. HTTP 413 payload-too-large auto-splits on Groq without burning paid Gemini', async () => {
    let groqCalls = 0;
    let geminiCalls = 0;

    const mockGroq = {
      name: 'External LLM (GROQ)',
      isConfigured: true,
      defaultModel: 'qwen/qwen3.8-27b',
      generateReplyWithMeta: async (prompt: string) => {
        groqCalls++;
        // Fail only on the first oversized call (10 messages)
        if (groqCalls === 1) {
          throw new ProviderError('HTTP 413 Request too large', {
            provider: 'groq',
            statusCode: 413,
            isPayloadTooLarge: true
          });
        }
        return {
          text: `OK(${prompt.split('\n').filter((l) => l.startsWith('[')).length})`,
          usage: { promptTokens: 50, completionTokens: 20, totalTokens: 70 }
        };
      },
      generateReply: async () => 'ok'
    };

    const mockGemini = {
      name: 'Gemini API',
      isConfigured: true,
      defaultModel: 'gemini-3.1-flash-lite',
      generateReplyWithMeta: async () => {
        geminiCalls++;
        return { text: 'gemini', usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 } };
      },
      generateReply: async () => 'gemini'
    };

    const aiService = new AIService({
      externalProvider: mockGroq as any,
      geminiProvider: mockGemini as any,
      groqRetryDelayMs: 0
    });

    const msgs = Array.from({ length: 10 }, (_, idx) => ({
      id: `s-${idx}`,
      groupJid: 'g@g.us',
      senderJid: 'u@s.whatsapp.net',
      senderName: 'Ana',
      content: `mensaje ${idx}`,
      timestamp: 1000 + idx
    }));

    const out = await aiService.generateIncrementalSummary(null, msgs);
    assert.strictEqual(groqCalls, 3, '1 initial 413 + 2 half-splits on Groq');
    assert.strictEqual(geminiCalls, 0, 'Must NOT consume paid Gemini when auto-split succeeds on Groq');
    assert.ok(out.includes('OK(5)'));
  });
});
