import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  Database,
  AITelemetryRepository,
  MemoryRepository,
  MessageRepository,
  SummaryRepository,
  BirthdayRepository,
  StatisticsRepository,
  NewsRepository,
  JobExecutionRepository,
  GuardrailsRepository
} from '../../src/database/index.js';
import { parseRetryAfterFromErrorBody, ProviderError } from '../../src/ai/types.js';
import { AIService } from '../../src/services/ai.service.js';
import { GuardrailsService } from '../../src/services/guardrails.service.js';
import { MemoryConsolidatorService } from '../../src/services/memory-consolidator.service.js';
import { SummaryService } from '../../src/services/summary.service.js';
import { BirthdayService } from '../../src/services/birthday.service.js';
import { InactivityService } from '../../src/services/inactivity.service.js';
import { NewsService } from '../../src/services/news.service.js';
import { WeatherService } from '../../src/services/weather.service.js';
import { SchedulerService } from '../../src/services/scheduler.service.js';
import { sanitizeSensitiveText, readSanitizedPm2Logs } from '../../src/server/diagnostics.js';
import { StatusServer } from '../../src/server/status-server.js';

test('Quota Protection, Backlog Cap, Retry Storm Fix & VPS Diagnostics Tests', async (t) => {
  await t.test('1. parseRetryAfterFromErrorBody handles minutes, seconds, hours clamp, and ms', () => {
    assert.strictEqual(
      parseRetryAfterFromErrorBody('Limit 100, Used 100. Please try again in 14m24s.'),
      (14 * 60 + 24) * 1000
    );
    assert.strictEqual(
      parseRetryAfterFromErrorBody('Please try again in 1h2m3s.'),
      30 * 60 * 1000
    );
    assert.strictEqual(parseRetryAfterFromErrorBody('Please try again in 45.5s.'), 45500);
    assert.strictEqual(parseRetryAfterFromErrorBody('Please try again in 500ms.'), 1000);
    assert.strictEqual(parseRetryAfterFromErrorBody('No retry hint here'), undefined);
  });

  await t.test('2. generateExtractionJson never falls back to paid Gemini by default and enforces memoryDailyMaxCalls', async () => {
    const db = Database.createInMemory();
    const telemetryRepo = new AITelemetryRepository(db);
    let groqCalls = 0;
    let geminiCalls = 0;

    const mockGroq = {
      name: 'External LLM (GROQ)',
      isConfigured: true,
      defaultModel: 'qwen/qwen3.8-27b',
      generateReplyWithMeta: async () => {
        groqCalls++;
        if (groqCalls === 1) {
          throw new ProviderError('HTTP 429 try again in 14m24s', {
            provider: 'groq',
            statusCode: 429,
            isRateLimit: true,
            retryAfterMs: 14 * 60 * 1000
          });
        }
        return {
          text: '{"memories":[]}',
          usage: { promptTokens: 50, completionTokens: 10, totalTokens: 60 }
        };
      },
      generateReply: async () => '{"memories":[]}'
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
          text: '{"memories":[]}',
          usage: { promptTokens: 50, completionTokens: 10, totalTokens: 60 }
        };
      },
      generateReply: async () => '{"memories":[]}'
    };

    const aiService = new AIService({
      externalProvider: mockGroq as any,
      geminiProvider: mockGemini as any,
      telemetryRepo,
      geminiFallbackEnabled: true,
      geminiDailyMaxCalls: 25,
      memoryDailyMaxCalls: 1,
      groqRetryDelayMs: 0
    });

    await assert.rejects(() => aiService.generateExtractionJson('sys', 'user'));
    assert.strictEqual(geminiCalls, 0, 'Must NOT burn paid Gemini quota on background memory_extract');
    assert.strictEqual(aiService.isGroqCircuitOpen, true);
    assert.strictEqual(aiService.canRunBackgroundMemory(), false);

    // Next attempt hits memoryDailyMaxCalls=1 even before touching Groq
    await assert.rejects(
      () => aiService.generateExtractionJson('sys', 'user'),
      /Tope diario de extracción de memoria/i
    );
    assert.strictEqual(groqCalls, 1);
    assert.strictEqual(geminiCalls, 0);

    db.close();
  });

  await t.test('3. generateIncrementalSummary with allowPaidFallback=false skips paid Gemini on Groq 429', async () => {
    const db = Database.createInMemory();
    const telemetryRepo = new AITelemetryRepository(db);
    let geminiCalls = 0;

    const mockGroq = {
      name: 'External LLM (GROQ)',
      isConfigured: true,
      defaultModel: 'qwen/qwen3.8-27b',
      generateReplyWithMeta: async () => {
        throw new ProviderError('HTTP 429', {
          provider: 'groq',
          statusCode: 429,
          isRateLimit: true,
          retryAfterMs: 60_000
        });
      },
      generateReply: async () => ''
    };

    const mockGemini = {
      name: 'Gemini API',
      isConfigured: true,
      defaultModel: 'gemini-3.1-flash-lite',
      defaultFastModel: 'gemini-3.1-flash-lite',
      defaultEmbeddingModel: 'gemini-embedding-001',
      generateReplyWithMeta: async () => {
        geminiCalls++;
        return { text: 'gemini summary', usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 } };
      },
      generateReply: async () => 'gemini summary'
    };

    const aiService = new AIService({
      externalProvider: mockGroq as any,
      geminiProvider: mockGemini as any,
      telemetryRepo,
      geminiFallbackEnabled: true,
      geminiDailyMaxCalls: 25,
      groqRetryDelayMs: 0
    });

    const sampleMsgs = [
      { id: 'm1', groupJid: 'g@g.us', senderJid: 'u1@s.whatsapp.net', senderName: 'Ana', content: 'hola', timestamp: Date.now() }
    ];

    await assert.rejects(() =>
      aiService.generateIncrementalSummary(null, sampleMsgs, 0, { allowPaidFallback: false })
    );
    assert.strictEqual(geminiCalls, 0);

    // Explicit allowPaidFallback=true still allows Gemini for on-demand /resumen
    const out = await aiService.generateIncrementalSummary(null, sampleMsgs, 0, { allowPaidFallback: true });
    assert.strictEqual(out, 'gemini summary');
    assert.strictEqual(geminiCalls, 1);

    db.close();
  });

  await t.test('4. MemoryConsolidatorService fast-forwards stale cursor with maxAgeLookbackMs and supports advanceCursorToNow', async () => {
    const db = Database.createInMemory();
    const memoryRepo = new MemoryRepository(db);
    const messageRepo = new MessageRepository(db);
    const guardrailsRepo = new GuardrailsRepository(db);
    const guardrailsService = new GuardrailsService(guardrailsRepo, { targetGroupJid: 'g@g.us' });
    const now = new Date('2026-12-24T15:00:00.000Z').getTime();

    // Very old messages (10 days ago) — must be skipped when maxAgeLookbackMs = 48h
    for (let i = 1; i <= 5; i++) {
      messageRepo.save({
        id: `old-${i}`,
        groupJid: 'g@g.us',
        senderJid: 'u1@s.whatsapp.net',
        senderName: 'Ana',
        content: `mensaje viejo ${i}`,
        timestamp: now - 10 * 24 * 3600 * 1000 + i * 1000
      });
    }

    let extractCalls = 0;
    const mockAi = {
      getEmbeddingProviderMode: () => 'local',
      embedLocal: () => [1, 0],
      generateExtractionJson: async () => {
        extractCalls++;
        return { data: { memories: [] }, providerUsed: 'mock' };
      }
    } as unknown as AIService;

    const consolidator = new MemoryConsolidatorService(memoryRepo, messageRepo, mockAi, guardrailsService);
    const stats = await consolidator.consolidateGroup('g@g.us', {
      maxAgeLookbackMs: 48 * 3600 * 1000,
      now
    });

    assert.strictEqual(extractCalls, 0);
    assert.strictEqual(stats.messagesScanned, 0);
    assert.strictEqual(stats.lastTimestamp, now - 48 * 3600 * 1000);

    const jumped = consolidator.advanceCursorToNow('g@g.us', now);
    assert.strictEqual(jumped, now);
    assert.strictEqual(guardrailsService.getConfig('last_memory_processed_ts:g@g.us'), String(now));

    db.close();
  });

  await t.test('5. SchedulerService backs off nightly memory consolidation after rate_limit instead of retrying every minute', async () => {
    const db = Database.createInMemory();
    const jobRepo = new JobExecutionRepository(db);
    const summaryRepo = new SummaryRepository(db);
    const msgRepo = new MessageRepository(db);
    const bdayRepo = new BirthdayRepository(db);
    const statsRepo = new StatisticsRepository(db);
    const newsRepo = new NewsRepository(db);
    const groupJid = 'g@g.us';

    let consolidateCalls = 0;
    const mockConsolidator = {
      consolidateGroup: async () => {
        consolidateCalls++;
        throw new Error('HTTP 429 rate limit reached');
      },
      getPendingMessageCount: () => 0
    } as any;

    const mockAi = {
      isGroqCircuitOpen: false,
      canRunBackgroundMemory: () => true,
      isFreeApiAvailable: () => true
    } as unknown as AIService;

    const scheduler = new SchedulerService(
      new SummaryService(summaryRepo, msgRepo, mockAi),
      new BirthdayService(bdayRepo, jobRepo, mockAi),
      new InactivityService(msgRepo, statsRepo, mockAi, { enabled: false }),
      new NewsService(newsRepo, mockAi),
      new WeatherService(),
      mockAi,
      jobRepo,
      {
        sendMessage: async () => {},
        getTargetGroupJid: () => groupJid,
        getBotCleanJid: () => 'bot@s.whatsapp.net'
      },
      'America/Argentina/Cordoba',
      undefined,
      undefined,
      mockConsolidator,
      undefined,
      { idleProcessingEnabled: false }
    );

    // 04:57, 04:58, 04:59 Córdoba = 07:57, 07:58, 07:59 UTC
    await scheduler.tick(new Date('2026-12-24T07:57:00.000Z'));
    await scheduler.tick(new Date('2026-12-24T07:58:00.000Z'));
    await scheduler.tick(new Date('2026-12-24T07:59:00.000Z'));

    assert.strictEqual(consolidateCalls, 1, 'Nightly consolidation must NOT retry every minute after 429');
    assert.strictEqual(jobRepo.isJobExecuted(`nightly_memory_consolidation:${groupJid}:2026-12-24`), true);

    db.close();
  });

  await t.test('6. sanitizeSensitiveText and readSanitizedPm2Logs redact secrets and tokens', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-evv-logs-'));
    try {
      const errLog = path.join(tmpDir, 'bot-evv-error.log');
      const outLog = path.join(tmpDir, 'bot-evv-out.log');
      fs.writeFileSync(
        errLog,
        [
          'error with gsk_1234567890abcdef',
          'gemini key AIzaSyABCDEFGH123456789',
          'header Authorization: Bearer supersecretvalue123',
          'url https://example.com/?token=my_query_secret&foo=1',
          'custom customSecretXYZ987'
        ].join('\n'),
        'utf8'
      );
      fs.writeFileSync(outLog, 'line1\nline2\nline3\n', 'utf8');

      const sanitized = sanitizeSensitiveText('ok customSecretXYZ987', ['customSecretXYZ987']);
      assert.strictEqual(sanitized, 'ok [REDACTED]');

      const logs = readSanitizedPm2Logs({
        type: 'both',
        lines: 2,
        extraSecrets: ['customSecretXYZ987'],
        customPaths: { out: outLog, error: errLog }
      });

      assert.strictEqual(logs.out?.lines.length, 2);
      assert.deepStrictEqual(logs.out?.lines, ['line2', 'line3']);
      const joinedErr = (logs.error?.lines || []).join('\n');
      assert.ok(!joinedErr.includes('my_query_secret'));
      assert.ok(!joinedErr.includes('customSecretXYZ987'));
      assert.ok(joinedErr.includes('[REDACTED]'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await t.test('7. StatusServer diagnostics, logs, and advance-cursor routes require DASHBOARD_TOKEN', async () => {
    const token = 'diag-secret-token-42';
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
      getDiagnostics: () => ({ version: '2.4.1', ok: true }),
      getLogs: ({ type, lines }) => ({ type, lines, out: { lines: ['ok'] } }),
      advanceMemoryCursor: (groupJid) => ({
        ok: true,
        updatedGroups: [{ groupJid: groupJid || 'g@g.us', cursorTimestamp: 123456 }]
      })
    });

    const addr = await srv.start();
    assert.ok(addr);
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      assert.strictEqual((await fetch(`${base}/api/diagnostics`)).status, 401);
      assert.strictEqual((await fetch(`${base}/api/logs`)).status, 401);
      assert.strictEqual(
        (await fetch(`${base}/api/memories/advance-cursor`, { method: 'POST' })).status,
        401
      );

      const h = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      const diag = await fetch(`${base}/api/diagnostics`, { headers: h });
      assert.strictEqual(diag.status, 200);
      assert.strictEqual(((await diag.json()) as any).version, '2.4.1');

      const logs = await fetch(`${base}/api/logs?type=out&lines=15`, { headers: h });
      assert.strictEqual(logs.status, 200);
      const logsJson = (await logs.json()) as any;
      assert.strictEqual(logsJson.type, 'out');
      assert.strictEqual(logsJson.lines, 15);

      const adv = await fetch(`${base}/api/memories/advance-cursor`, {
        method: 'POST',
        headers: h,
        body: JSON.stringify({ groupJid: 'g1@g.us' })
      });
      assert.strictEqual(adv.status, 200);
      assert.strictEqual(((await adv.json()) as any).updatedGroups[0].groupJid, 'g1@g.us');
    } finally {
      await srv.stop();
    }
  });
});
