import test from 'node:test';
import assert from 'node:assert';
import { StatusServer, type BotStatusSnapshot } from '../../src/server/status-server.js';
import { ReconnectController } from '../../src/bot/reconnect-controller.js';

test('StatusServer Security/QR & ReconnectController Backoff Tests', async (t) => {
  const token = 'test-secret-token-12345';

  await t.test('1. StatusServer stays disabled when DASHBOARD_TOKEN is empty', async () => {
    let liveCfg = {
      aiModel: 'qwen/qwen3.8-27b',
      aiFastModel: 'qwen/qwen3.8-27b',
      groqDailyMaxCalls: 0,
      geminiModel: 'gemini-3.1-flash-lite',
      geminiFastModel: 'gemini-3.1-flash-lite',
      geminiEmbeddingModel: 'gemini-embedding-001',
      embeddingProvider: 'local' as const,
      geminiFallbackEnabled: true,
      geminiDailyMaxCalls: 25,
      geminiEmbedDailyMaxCalls: 50,
      metaUtilityTasksEnabled: true,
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
      chunkMaxChars: 5500
    };

    const srv = new StatusServer({
      host: '127.0.0.1',
      port: 0,
      dashboardToken: '',
      getStatus: () => ({
        state: 'DISCONNECTED',
        startedAt: Date.now(),
        connectedAt: null,
        lastMessageAt: null,
        lastDisconnectCode: null,
        currentQr: null,
        reconnectAttempt: 0,
        nextRetryAt: null,
        botNumber: null,
        activeProviders: [],
        authorizedGroupsCount: 0
      }),
      onReconnect: () => {}
    });

    assert.strictEqual(srv.isEnabled, false);
    const addr = await srv.start();
    assert.strictEqual(addr, null);
  });

  await t.test('2. StatusServer enforces 401 without token, renders landing/QR with SVG, and supports reconnect without logout', async () => {
    let reconnectCount = 0;
    const snap: BotStatusSnapshot = {
      state: 'WAITING_QR',
      startedAt: Date.now() - 65_000,
      connectedAt: null,
      lastMessageAt: Date.now() - 5_000,
      lastDisconnectCode: null,
      currentQr: '2@MOCKQRDATA1234567890',
      reconnectAttempt: 2,
      nextRetryAt: null,
      botNumber: null,
      activeProviders: ['External LLM (GROQ)', 'Gemini API'],
      authorizedGroupsCount: 1
    };

    let liveCfg = {
      aiModel: 'qwen/qwen3.8-27b',
      aiFastModel: 'qwen/qwen3.8-27b',
      groqDailyMaxCalls: 0,
      geminiModel: 'gemini-3.1-flash-lite',
      geminiFastModel: 'gemini-3.1-flash-lite',
      geminiEmbeddingModel: 'gemini-embedding-001',
      embeddingProvider: 'local' as const,
      geminiFallbackEnabled: true,
      geminiDailyMaxCalls: 25,
      geminiEmbedDailyMaxCalls: 50,
      metaUtilityTasksEnabled: true,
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
      chunkMaxChars: 5500
    };

    const srv = new StatusServer({
      host: '127.0.0.1',
      port: 0,
      dashboardToken: token,
      getStatus: () => snap,
      onReconnect: () => {
        reconnectCount++;
      },
      getConfig: () => liveCfg,
      updateConfig: (patch) => {
        liveCfg = { ...liveCfg, ...patch };
        return liveCfg;
      },
      listModels: async () => ({
        groqModels: ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b'],
        geminiModels: ['gemini-3.1-flash-lite', 'gemini-3.5-flash'],
        geminiEmbeddingModels: ['gemini-embedding-001'],
        fetchedAt: Date.now(),
        warnings: []
      }),
      testModels: async () => [
        { name: 'Groq (qwen/qwen3.8-27b)', ok: true, latencyMs: 420, detail: 'OK' }
      ],
      onRequestPairingCode: async (phoneNumber) => ({
        ok: true,
        code: phoneNumber.length >= 10 ? 'ABCD-1234' : undefined
      })
    });

    const addr = await srv.start();
    assert.ok(addr);
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // Unauthenticated requests -> 401
      const unauthStatus = await fetch(`${baseUrl}/status?format=json`);
      assert.strictEqual(unauthStatus.status, 401);

      const unauthModels = await fetch(`${baseUrl}/api/models`);
      assert.strictEqual(unauthModels.status, 401);

      const unauthCfg = await fetch(`${baseUrl}/api/config`);
      assert.strictEqual(unauthCfg.status, 401);

      const unauthQr = await fetch(`${baseUrl}/qr`, { headers: { Accept: 'application/json' } });
      assert.strictEqual(unauthQr.status, 401);

      const unauthReconnect = await fetch(`${baseUrl}/actions/reconnect`, { method: 'POST' });
      assert.strictEqual(unauthReconnect.status, 401);

      // Authenticated JSON /status
      const authStatus = await fetch(`${baseUrl}/status?format=json`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
      });
      assert.strictEqual(authStatus.status, 200);
      const statusJson = (await authStatus.json()) as any;
      assert.strictEqual(statusJson.state, 'WAITING_QR');
      assert.strictEqual(statusJson.hasQr, true);
      assert.strictEqual(statusJson.authorizedGroupsCount, 1);

      // Authenticated /api/qr-svg returns SVG
      const qrSvgRes = await fetch(`${baseUrl}/api/qr-svg`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.strictEqual(qrSvgRes.status, 200);
      const qrSvgJson = (await qrSvgRes.json()) as any;
      assert.match(qrSvgJson.svg, /<svg/i);

      // Authenticated /api/models returns full dropdown catalogs
      const modelsRes = await fetch(`${baseUrl}/api/models`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.strictEqual(modelsRes.status, 200);
      const modelsJson = (await modelsRes.json()) as any;
      assert.ok(modelsJson.groqModels.includes('qwen/qwen3.8-27b'));
      assert.ok(modelsJson.geminiModels.includes('gemini-3.1-flash-lite'));

      // Authenticated POST /api/config updates live configuration
      const cfgPostRes = await fetch(`${baseUrl}/api/config`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ geminiModel: 'gemini-3.5-flash', morningNewsEnabled: true })
      });
      assert.strictEqual(cfgPostRes.status, 200);
      const cfgPostJson = (await cfgPostRes.json()) as any;
      assert.strictEqual(cfgPostJson.config.geminiModel, 'gemini-3.5-flash');
      assert.strictEqual(cfgPostJson.config.morningNewsEnabled, true);

      // Authenticated POST /api/models/test returns probe list
      const testRes = await fetch(`${baseUrl}/api/models/test`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.strictEqual(testRes.status, 200);
      const testJson = (await testRes.json()) as any;
      assert.strictEqual(testJson.results[0].ok, true);

      // Authenticated root landing / renders QR SVG and model dropdown selects
      const landingRes = await fetch(`${baseUrl}/`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'text/html' }
      });
      assert.strictEqual(landingRes.status, 200);
      const landingHtml = await landingRes.text();
      assert.match(landingHtml, /WAITING_QR/);
      assert.match(landingHtml, /<svg/i);
      assert.match(landingHtml, /id="geminiModel"/);
      assert.match(landingHtml, /id="pair-phone-input"/);
      assert.match(landingHtml, /Reconectar/);
      assert.doesNotMatch(landingHtml, /\/actions\/logout/);

      // /qr renders SVG while waiting
      const qrRes = await fetch(`${baseUrl}/qr`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'text/html' }
      });
      assert.strictEqual(qrRes.status, 200);
      assert.match(await qrRes.text(), /<svg/i);

      // ?token= redirects and sets HttpOnly cookie
      const queryRes = await fetch(`${baseUrl}/?token=${token}`, {
        headers: { Accept: 'text/html' },
        redirect: 'manual'
      });
      assert.strictEqual(queryRes.status, 302);
      const setCookie = queryRes.headers.get('set-cookie') || '';
      assert.match(setCookie, /HttpOnly/i);
      assert.match(setCookie, /SameSite=Strict/i);

      // POST /actions/reconnect triggers callback
      const recRes = await fetch(`${baseUrl}/actions/reconnect`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.strictEqual(recRes.status, 200);
      assert.strictEqual(reconnectCount, 1);

      // /actions/pair-phone auth + validation + success
      const unauthPair = await fetch(`${baseUrl}/actions/pair-phone`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phoneNumber: '5493511234567' })
      });
      assert.strictEqual(unauthPair.status, 401);

      const badPair = await fetch(`${baseUrl}/actions/pair-phone`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ phoneNumber: '123' })
      });
      assert.strictEqual(badPair.status, 400);

      const okPair = await fetch(`${baseUrl}/actions/pair-phone`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ phoneNumber: '5493511234567' })
      });
      assert.strictEqual(okPair.status, 200);
      const okPairJson = (await okPair.json()) as any;
      assert.strictEqual(okPairJson.code, 'ABCD-1234');

      // /actions/logout does not exist (404)
      const logoutRes = await fetch(`${baseUrl}/actions/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.strictEqual(logoutRes.status, 404);
    } finally {
      await srv.stop();
    }
  });

  await t.test('3. ReconnectController follows exponential backoff (2s -> 5s -> 15s -> 30s -> 60s cap) and resets on open', () => {
    const controller = new ReconnectController({ jitterRatio: 0 });
    assert.strictEqual(controller.getNextDelayMs(0), 2000);
    assert.strictEqual(controller.getNextDelayMs(1), 5000);
    assert.strictEqual(controller.getNextDelayMs(2), 15000);
    assert.strictEqual(controller.getNextDelayMs(3), 30000);
    assert.strictEqual(controller.getNextDelayMs(4), 60000);
    assert.strictEqual(controller.getNextDelayMs(9), 60000);

    const first = controller.schedule(() => {});
    assert.strictEqual(first.scheduled, true);
    assert.strictEqual(first.delayMs, 2000);
    assert.strictEqual(first.attempt, 1);

    // Concurrent schedule call is ignored (mutex)
    const dup = controller.schedule(() => {});
    assert.strictEqual(dup.scheduled, false);

    // Reset clears pending timer and resets attempt counter
    controller.reset();
    assert.strictEqual(controller.getState().attempt, 0);
    assert.strictEqual(controller.getState().isScheduled, false);

    const afterReset = controller.schedule(() => {});
    assert.strictEqual(afterReset.delayMs, 2000);
    controller.cancel();
  });
});
