import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Database,
  AITelemetryRepository,
  CustomProviderRepository,
  toPublicCustomProvider
} from '../../src/database/index.js';
import { AIService } from '../../src/services/ai.service.js';
import { ExternalLLMProvider } from '../../src/ai/providers/external-llm.provider.js';
import { GeminiProvider } from '../../src/ai/providers/gemini.provider.js';
import { StatusServer } from '../../src/server/status-server.js';
import { ProviderError } from '../../src/ai/types.js';

test('Custom Multi-API Providers, Clickable Cards & Fallback Priority', async (t) => {
  await t.test('1. CustomProviderRepository supports CRUD, masks API keys, and preserves key on blank update', () => {
    const db = Database.createInMemory();
    const repo = new CustomProviderRepository(db);

    const created = repo.upsert({
      id: 'openrouter_free',
      name: 'OpenRouter Gratis',
      kind: 'openai_compatible',
      capability: 'chat',
      baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: 'sk-or-v1-super-secret-123456',
      model: 'meta-llama/llama-3.3-70b-instruct:free',
      fastModel: null,
      dailyMaxCalls: 150,
      priority: 20,
      isPaid: false,
      enabled: true,
      color: '#06b6d4'
    });

    assert.equal(created.apiKey, 'sk-or-v1-super-secret-123456');

    const pub = repo.listPublic();
    assert.equal(pub.length, 1);
    assert.equal('apiKey' in pub[0], false);
    assert.equal(pub[0].hasApiKey, true);
    assert.equal(pub[0].apiKeyPreview, 'sk-o…3456');

    // Update without apiKey preserves existing key
    const updated = repo.upsert({
      id: 'openrouter_free',
      name: 'OpenRouter v2',
      kind: 'openai_compatible',
      capability: 'chat',
      baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: '',
      model: 'meta-llama/llama-3.3-70b-instruct:free',
      fastModel: null,
      dailyMaxCalls: 20,
      priority: 15,
      isPaid: false,
      enabled: true,
      color: '#ec4899'
    });

    assert.equal(updated.name, 'OpenRouter v2');
    assert.equal(updated.dailyMaxCalls, 20);
    assert.equal(updated.apiKey, 'sk-or-v1-super-secret-123456');

    // Reserved IDs are rejected
    assert.throws(() =>
      repo.upsert({
        id: 'groq',
        name: 'Fake Groq',
        kind: 'openai_compatible',
        capability: 'chat',
        baseUrl: 'https://example.com/v1/chat/completions',
        apiKey: 'x',
        model: 'm',
        dailyMaxCalls: 10,
        priority: 10,
        isPaid: false,
        enabled: true
      })
    );

    assert.equal(repo.delete('openrouter_free'), true);
    assert.equal(repo.listAll().length, 0);
  });

  await t.test('2. AIService tries free custom provider before paid Gemini and respects daily cap + timeSeries', async () => {
    const db = Database.createInMemory();
    const telemetryRepo = new AITelemetryRepository(db);
    const customRepo = new CustomProviderRepository(db);

    const customRec = customRepo.upsert({
      id: 'cerebras_free',
      name: 'Cerebras Gratis',
      kind: 'openai_compatible',
      capability: 'chat',
      baseUrl: 'https://api.cerebras.ai/v1/chat/completions',
      apiKey: 'csk-secret-key-999999',
      model: 'llama-3.3-70b',
      fastModel: null,
      dailyMaxCalls: 1,
      priority: 10,
      isPaid: false,
      enabled: true,
      color: '#ec4899'
    });

    let geminiCalls = 0;
    const mockGroq = {
      name: 'External LLM (GROQ)',
      isConfigured: true,
      defaultModel: 'qwen/qwen3.8-27b',
      generateReplyWithMeta: async () => {
        throw new ProviderError('HTTP 429', { provider: 'groq', statusCode: 429, isRateLimit: true });
      }
    } as unknown as ExternalLLMProvider;

    const mockGemini = {
      name: 'Gemini API',
      isConfigured: true,
      defaultModel: 'gemini-3.1-flash-lite',
      generateReplyWithMeta: async () => {
        geminiCalls++;
        return { text: 'Desde Gemini pago', usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } };
      }
    } as unknown as GeminiProvider;

    const originalFetch = globalThis.fetch;
    let customFetchCalls = 0;
    globalThis.fetch = (async (_url: any) => {
      customFetchCalls++;
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Hola desde Cerebras!' } }],
          usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const aiService = new AIService({
        externalProvider: mockGroq,
        geminiProvider: mockGemini,
        telemetryRepo,
        groqRetryDelayMs: 0,
        groqCooldownMs: 60_000
      });
      aiService.setCustomProviders([customRec]);

      // Call 1: Groq 429 -> Cerebras FREE (Gemini NOT touched!)
      const r1 = await aiService.generateConversationReply('hola', []);
      assert.equal(r1.providerUsed, 'Cerebras Gratis');
      assert.equal(customFetchCalls, 1);
      assert.equal(geminiCalls, 0);
      assert.equal(aiService.getTodayCallsForProvider('cerebras_free'), 1);

      // Call 2: Cerebras hit daily cap (1/1) -> falls through to paid Gemini
      const r2 = await aiService.generateConversationReply('otro', []);
      assert.equal(r2.providerUsed, 'Gemini API');
      assert.equal(customFetchCalls, 1);
      assert.equal(geminiCalls, 1);

      const series = telemetryRepo.getTimeSeries(Date.now() - 3600_000, 'today');
      const totalCustomInSeries = series.reduce((acc, b) => acc + (b.byProvider.cerebras_free || 0), 0);
      assert.ok(totalCustomInSeries >= 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test('3. StatusServer /api/providers enforces auth, validates URLs, hides apiKey, and renders modals', async () => {
    const db = Database.createInMemory();
    const customRepo = new CustomProviderRepository(db);
    const token = 'test-token-providers-123';

    const server = new StatusServer({
      host: '127.0.0.1',
      port: 0,
      dashboardToken: token,
      getStatus: () => ({
        state: 'CONNECTED',
        startedAt: Date.now() - 1000,
        connectedAt: Date.now(),
        lastMessageAt: Date.now(),
        lastDisconnectCode: null,
        currentQr: null,
        reconnectAttempt: 0,
        nextRetryAt: null,
        botNumber: '5493510000000',
        activeProviders: ['Groq'],
        authorizedGroupsCount: 1
      }),
      onReconnect: () => {},
      getConfig: () => ({
        aiModel: 'qwen/qwen3.8-27b',
        aiFastModel: 'qwen/qwen3.8-27b',
        groqDailyMaxCalls: 0,
        geminiModel: 'gemini-3.1-flash-lite',
        geminiFastModel: 'gemini-3.1-flash-lite',
        geminiEmbeddingModel: 'gemini-embedding-001',
        embeddingProvider: 'local',
        geminiFallbackEnabled: true,
        geminiDailyMaxCalls: 25,
        geminiEmbedDailyMaxCalls: 50,
        metaUtilityTasksEnabled: false,
        metaFallbackChatEnabled: false,
        morningNewsEnabled: false,
        inactivityEnabled: true,
        spontaneousCooldownMinutes: 18,
        spontaneousDailyCap: 10,
        quietHoursStart: 1,
        quietHoursEnd: 8,
        idleProcessingEnabled: true,
        summaryIdleMinutes: 10,
        chunkMaxMessages: 35,
        chunkMaxChars: 5500,
        voiceEnabled: false,
        voiceId: 'es-AR-TomasNeural',
        voiceFx: 'natural',
        voiceRate: 1.0,
        voicePitchHz: 0,
        voiceReplyToAudio: true,
        voiceTranscribeIncoming: true,
        voiceAllowExplicitRequest: true,
        voiceRandomChancePct: 0,
        voiceMaxChars: 420,
        voiceAllowPaidApi: false,
        voiceAdminBypassQuota: true
      }),
      updateConfig: (p) => p as any,
      getAiMetrics: () => ({ summary: { totals: {}, byProvider: {}, byTask: {} }, events: [], customProviders: [] }),
      listCustomProviders: () => customRepo.listPublic(),
      upsertCustomProvider: (input) => toPublicCustomProvider(customRepo.upsert(input)),
      deleteCustomProvider: (id) => customRepo.delete(id)
    });

    const started = await server.start();
    assert.ok(started);
    const baseUrl = `http://127.0.0.1:${started!.port}`;
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    };

    try {
      // Unauthenticated -> 401
      const unauth = await fetch(`${baseUrl}/api/providers`, { headers: { Accept: 'application/json' } });
      assert.equal(unauth.status, 401);

      // Invalid URL scheme -> 400
      const badUrl = await fetch(`${baseUrl}/api/providers`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Bad API',
          kind: 'openai_compatible',
          capability: 'chat',
          baseUrl: 'ftp://evil.example/api',
          apiKey: 'secret',
          model: 'm1',
          dailyMaxCalls: 10,
          priority: 10,
          isPaid: false,
          enabled: true
        })
      });
      assert.equal(badUrl.status, 400);

      // Valid create -> 200 without leaking apiKey
      const createRes = await fetch(`${baseUrl}/api/providers`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Mistral Gratis',
          kind: 'openai_compatible',
          capability: 'chat',
          baseUrl: 'https://api.mistral.ai/v1/chat/completions',
          apiKey: 'mst-super-secret-value-8888',
          model: 'mistral-small-latest',
          dailyMaxCalls: 200,
          priority: 25,
          isPaid: false,
          enabled: true,
          color: '#f97316'
        })
      });
      assert.equal(createRes.status, 200);
      const createData = (await createRes.json()) as any;
      assert.equal(createData.ok, true);
      assert.equal(createData.provider.hasApiKey, true);
      assert.equal('apiKey' in createData.provider, false);
      assert.equal(JSON.stringify(createData).includes('super-secret-value'), false);

      // Landing HTML includes clickable cards, modals, and Add API button
      const htmlRes = await fetch(`${baseUrl}/`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'text/html' }
      });
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes('modal-builtin-limits'));
      assert.ok(html.includes('modal-custom-provider'));
      assert.ok(html.includes('btn-open-add-api'));
      assert.ok(html.includes('data-edit-builtin="gemini"'));

      // Delete works
      const delRes = await fetch(`${baseUrl}/api/providers?id=${encodeURIComponent(createData.provider.id)}`, {
        method: 'DELETE',
        headers: authHeaders
      });
      assert.equal(delRes.status, 200);
      assert.equal(customRepo.listAll().length, 0);
    } finally {
      await server.stop();
    }
  });
});
