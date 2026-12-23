import test from 'node:test';
import assert from 'node:assert';
import { Database, AITelemetryRepository, MemoryRepository, MessageRepository, estimateModelCostUsd } from '../../src/database/index.js';
import { LocalEmbeddingProvider } from '../../src/ai/providers/local-embedding.provider.js';
import { cosineSimilarity, MemoryRagService } from '../../src/services/memory-rag.service.js';
import { MemoryConsolidatorService } from '../../src/services/memory-consolidator.service.js';
import { AIService } from '../../src/services/ai.service.js';
import { ProviderError } from '../../src/ai/types.js';
import { StatusServer } from '../../src/server/status-server.js';

test('Local Free Embeddings, AI Telemetry & Gemini Budget Cap Tests', async (t) => {
  await t.test('1. LocalEmbeddingProvider generates normalized 256d Spanish vectors with 0 API calls', () => {
    const emb = new LocalEmbeddingProvider(256);
    const vMusic1 = emb.embedText('Le gusta la música rock nacional y tocar la guitarra');
    const vMusic2 = emb.embedText('Estuvo escuchando rock y temas de guitarrista hoy');
    const vFood = emb.embedText('Le encanta cocinar milanesas napolitanas con papas fritas');

    assert.strictEqual(vMusic1.length, 256);
    const norm = Math.sqrt(vMusic1.reduce((acc, x) => acc + x * x, 0));
    assert.ok(Math.abs(norm - 1) < 1e-6, 'Vector must be L2-normalized');

    const simRelated = cosineSimilarity(vMusic1, vMusic2);
    const simUnrelated = cosineSimilarity(vMusic1, vFood);
    assert.ok(
      simRelated > simUnrelated,
      `Expected related similarity (${simRelated.toFixed(3)}) > unrelated (${simUnrelated.toFixed(3)})`
    );
  });

  await t.test('2. embeddingProvider=local never calls GeminiProvider.embedText and logs $0 cost', async () => {
    const db = Database.createInMemory();
    const telemetryRepo = new AITelemetryRepository(db);
    let geminiEmbedCalls = 0;

    const mockGemini = {
      name: 'Gemini API',
      isConfigured: true,
      defaultModel: 'gemini-3.1-flash-lite',
      defaultFastModel: 'gemini-3.1-flash-lite',
      defaultEmbeddingModel: 'gemini-embedding-001',
      embedText: async () => {
        geminiEmbedCalls++;
        return [1, 2, 3];
      }
    };

    const aiService = new AIService({
      geminiProvider: mockGemini as any,
      telemetryRepo,
      embeddingProvider: 'local'
    });

    const vec = await aiService.embedText('recuerdo de fútbol y música', 'RETRIEVAL_DOCUMENT');
    assert.ok(Array.isArray(vec) && vec.length === 256);
    assert.strictEqual(geminiEmbedCalls, 0);

    const summary = telemetryRepo.getSummary(0);
    assert.strictEqual(summary.byProvider.local.calls, 1);
    assert.strictEqual(summary.byProvider.local.estimatedCostUsd, 0);

    db.close();
  });

  await t.test('3. Tracks tokens, 429 fallback from Groq to Gemini, estimated cost, and enforces Gemini daily cap', async () => {
    const db = Database.createInMemory();
    const telemetryRepo = new AITelemetryRepository(db);
    let geminiCalls = 0;

    const mockGroq = {
      name: 'External LLM (GROQ)',
      isConfigured: true,
      defaultModel: 'qwen/qwen3.8-27b',
      generateReplyWithMeta: async () => {
        throw new ProviderError('HTTP 429 Too Many Requests', {
          provider: 'groq',
          statusCode: 429,
          isRateLimit: true,
          retryAfterMs: 60_000
        });
      },
      generateReply: async () => {
        throw new Error('should use generateReplyWithMeta');
      }
    };

    const mockGemini = {
      name: 'Gemini API',
      isConfigured: true,
      defaultModel: 'gemini-3.1-flash-lite',
      defaultFastModel: 'gemini-3.1-flash-lite',
      defaultEmbeddingModel: 'gemini-embedding-001',
      generateReplyWithMeta: async () => {
        geminiCalls++;
        return {
          text: 'Respuesta desde fallback Gemini',
          usage: { promptTokens: 400, completionTokens: 100, totalTokens: 500 }
        };
      },
      generateReply: async () => 'fallback'
    };

    const aiService = new AIService({
      externalProvider: mockGroq as any,
      geminiProvider: mockGemini as any,
      telemetryRepo,
      geminiFallbackEnabled: true,
      geminiDailyMaxCalls: 1, // Strict cap: only 1 Gemini call allowed today
      groqRetryDelayMs: 0
    });

    // First call: Groq 429 -> falls back to Gemini (1/1 allowed)
    const res1 = await aiService.generateConversationReply('hola', [], undefined, 'g1@g.us');
    assert.strictEqual(res1.providerUsed, 'Gemini API');
    assert.strictEqual(geminiCalls, 1);

    // Second call: circuit open + Gemini daily cap reached (1/1) -> blocked!
    await assert.rejects(
      () => aiService.generateConversationReply('otro', [], undefined, 'g1@g.us'),
      /No hay proveedores|fallaron/i
    );
    assert.strictEqual(geminiCalls, 1, 'Gemini daily cap must block additional paid calls');

    const summary = telemetryRepo.getSummary(0);
    assert.strictEqual(summary.totals.rateLimitCalls, 1);
    assert.strictEqual(summary.totals.fallbackCalls, 1);
    assert.strictEqual(summary.totals.budgetCapCalls, 1);
    assert.strictEqual(summary.fallbackReasons['groq:rate_limit'], 1);
    assert.strictEqual(summary.byProvider.gemini.totalTokens, 500);
    assert.ok(summary.byProvider.gemini.estimatedCostUsd > 0);

    const expectedCost = estimateModelCostUsd('gemini', 'gemini-3.1-flash-lite', 400, 100);
    assert.ok(Math.abs(summary.byProvider.gemini.estimatedCostUsd - expectedCost) < 1e-10);

    db.close();
  });

  await t.test('4. GET /api/ai-metrics enforces 401 without token and returns telemetry with token', async () => {
    const token = 'metrics-secret-token-999';
    const srv = new StatusServer({
      host: '127.0.0.1',
      port: 0,
      dashboardToken: token,
      getStatus: () => ({
        state: 'CONNECTED',
        startedAt: Date.now(),
        connectedAt: Date.now(),
        lastMessageAt: null,
        lastDisconnectCode: null,
        currentQr: null,
        reconnectAttempt: 0,
        nextRetryAt: null,
        botNumber: '5493510000000',
        activeProviders: [],
        authorizedGroupsCount: 1
      }),
      onReconnect: () => {},
      getAiMetrics: ({ range, onlyIssues }) => ({
        range,
        onlyIssues,
        geminiTodayCalls: 1,
        geminiDailyMaxCalls: 25,
        summary: { totals: { totalCalls: 3 } },
        events: []
      })
    });

    const addr = await srv.start();
    assert.ok(addr);
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    try {
      const unauth = await fetch(`${baseUrl}/api/ai-metrics`);
      assert.strictEqual(unauth.status, 401);

      const auth = await fetch(`${baseUrl}/api/ai-metrics?range=7d&onlyIssues=1`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.strictEqual(auth.status, 200);
      const body = (await auth.json()) as any;
      assert.strictEqual(body.range, '7d');
      assert.strictEqual(body.onlyIssues, true);
      assert.strictEqual(body.geminiTodayCalls, 1);
    } finally {
      await srv.stop();
    }
  });

  await t.test('5. Dual embeddings coexist across mode switches without losing context and sync independently', async () => {
    const db = Database.createInMemory();
    const telemetryRepo = new AITelemetryRepository(db);
    const memoryRepo = new MemoryRepository(db);
    const messageRepo = new MessageRepository(db);
    const groupJid = '120363555@g.us';

    let geminiEmbedCalls = 0;
    const mockGemini = {
      name: 'Gemini API',
      isConfigured: true,
      defaultModel: 'gemini-3.1-flash-lite',
      defaultFastModel: 'gemini-3.1-flash-lite',
      defaultEmbeddingModel: 'gemini-embedding-001',
      setModels: () => {},
      embedText: async (text: string) => {
        geminiEmbedCalls++;
        if (text.toLowerCase().includes('guitarra') || text.toLowerCase().includes('rock')) {
          return [0.95, 0.05, 0.0];
        }
        return [0.0, 0.0, 1.0];
      }
    };

    const aiService = new AIService({
      geminiProvider: mockGemini as any,
      telemetryRepo,
      embeddingProvider: 'local',
      geminiDailyMaxCalls: 0, // chat cap blocked
      geminiEmbedDailyMaxCalls: 10 // separate embedding cap allowed
    });

    const consolidator = new MemoryConsolidatorService(memoryRepo, messageRepo, aiService);
    const rag = new MemoryRagService(memoryRepo, aiService, undefined, { cooldownHours: 72 });

    // 1. Insert while in local mode -> ONLY local vector saved, 0 Gemini calls
    const outcome = await consolidator.upsertMemoryCandidate({
      groupJid,
      subjectName: 'Cristian',
      kind: 'interest',
      content: 'Le gusta tocar la guitarra y escuchar rock nacional',
      tags: 'musica, rock, guitarra',
      importance: 4
    });
    assert.strictEqual(outcome, 'inserted');
    assert.strictEqual(geminiEmbedCalls, 0);
    let stats = memoryRepo.getEmbeddingStats(groupJid);
    assert.deepStrictEqual(stats, { total: 1, withLocal: 1, withGemini: 0 });

    // 2. Switch to gemini mode BEFORE syncing -> RAG still finds memory via local fallback!
    aiService.updateRuntimeConfig({ embeddingProvider: 'gemini' });
    const resBeforeSync = await rag.retrieveRelevantMemories({
      groupJid,
      recentMessages: [{ senderName: 'Ana', content: 'Alguien sabe de rock o guitarra?' }]
    });
    assert.strictEqual(resBeforeSync.items.length, 1);

    // 3. Sync Gemini vectors explicitly -> fills embedding_json WITHOUT clearing local_embedding_json
    const syncRes = await consolidator.syncEmbeddings(groupJid, 'gemini', 0);
    assert.strictEqual(syncRes.updated, 1);
    assert.strictEqual(syncRes.remainingMissing, 0);
    assert.strictEqual(geminiEmbedCalls, 1);
    stats = memoryRepo.getEmbeddingStats(groupJid);
    assert.deepStrictEqual(stats, { total: 1, withLocal: 1, withGemini: 1 });

    // 4. Separate daily counter: geminiChatToday is 0, geminiEmbedToday is 1
    const counts = aiService.getTodayProviderCalls();
    assert.strictEqual(counts.geminiChatToday, 0);
    assert.strictEqual(counts.geminiEmbedToday, 1);

    db.close();
  });

  await t.test('6. Enforces groqDailyMaxCalls and geminiEmbedDailyMaxCalls independently', async () => {
    const db = Database.createInMemory();
    const telemetryRepo = new AITelemetryRepository(db);
    let groqCalls = 0;
    let gemChatCalls = 0;
    let gemEmbedCalls = 0;

    const mockGroq = {
      name: 'External LLM (GROQ)',
      isConfigured: true,
      defaultModel: 'qwen/qwen3.8-27b',
      generateReplyWithMeta: async () => {
        groqCalls++;
        return { text: 'ok groq', usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } };
      },
      generateReply: async () => 'ok groq'
    };

    const mockGemini = {
      name: 'Gemini API',
      isConfigured: true,
      defaultModel: 'gemini-3.1-flash-lite',
      defaultFastModel: 'gemini-3.1-flash-lite',
      defaultEmbeddingModel: 'gemini-embedding-001',
      generateReplyWithMeta: async () => {
        gemChatCalls++;
        return { text: 'ok gemini', usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } };
      },
      generateReply: async () => 'ok gemini',
      embedText: async () => {
        gemEmbedCalls++;
        return [0.1, 0.2, 0.3];
      }
    };

    const aiService = new AIService({
      externalProvider: mockGroq as any,
      geminiProvider: mockGemini as any,
      telemetryRepo,
      embeddingProvider: 'gemini',
      groqDailyMaxCalls: 1,
      geminiFallbackEnabled: true,
      geminiDailyMaxCalls: 2,
      geminiEmbedDailyMaxCalls: 1
    });

    // Groq 1/1 -> ok
    const r1 = await aiService.generateConversationReply('hola');
    assert.strictEqual(r1.providerUsed, 'External LLM (GROQ)');
    assert.strictEqual(groqCalls, 1);

    // Groq capped -> falls back to Gemini chat (1/2)
    const r2 = await aiService.generateConversationReply('hola 2');
    assert.strictEqual(r2.providerUsed, 'Gemini API');
    assert.strictEqual(groqCalls, 1);
    assert.strictEqual(gemChatCalls, 1);

    // Gemini embeddings 1/1 -> ok
    const e1 = await aiService.embedGemini('hola');
    assert.deepStrictEqual(e1, [0.1, 0.2, 0.3]);
    assert.strictEqual(gemEmbedCalls, 1);

    // Gemini embeddings capped -> returns null (even though chat cap still has room)
    const e2 = await aiService.embedGemini('hola 2');
    assert.strictEqual(e2, null);
    assert.strictEqual(gemEmbedCalls, 1);

    // Gemini chat still has 1 remaining call (1/2 -> 2/2)
    const r3 = await aiService.generateConversationReply('hola 3');
    assert.strictEqual(r3.providerUsed, 'Gemini API');
    assert.strictEqual(gemChatCalls, 2);

    db.close();
  });

  await t.test('7. Telemetry getTimeSeries and getLastActiveProvider power the Run Chart and active badge', () => {
    const db = Database.createInMemory();
    const telemetryRepo = new AITelemetryRepository(db);
    const now = Date.now();

    telemetryRepo.record({
      timestamp: now - 30 * 60_000,
      task: 'chat',
      provider: 'groq',
      model: 'qwen/qwen3.8-27b',
      status: 'ok',
      totalTokens: 120
    });
    telemetryRepo.record({
      timestamp: now - 10 * 60_000,
      task: 'chat',
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      status: 'ok',
      isFallback: true,
      fallbackFrom: 'groq:rate_limit',
      totalTokens: 200
    });
    telemetryRepo.record({
      timestamp: now - 2 * 60_000,
      task: 'embedding',
      provider: 'local',
      model: 'local-es-256d',
      status: 'ok'
    });

    const series = telemetryRepo.getTimeSeries(now - 3600_000, 'today', now);
    assert.ok(series.length >= 6);
    assert.strictEqual(series.reduce((a, b) => a + b.groq, 0), 1);
    assert.strictEqual(series.reduce((a, b) => a + b.gemini, 0), 1);
    assert.strictEqual(series.reduce((a, b) => a + b.local, 0), 1);
    assert.strictEqual(series.reduce((a, b) => a + b.fallbacks, 0), 1);

    const last = telemetryRepo.getLastActiveProvider();
    assert.ok(last);
    assert.strictEqual(last!.provider, 'gemini');
    assert.strictEqual(last!.isFallback, true);

    db.close();
  });
});
