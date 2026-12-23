import test from 'node:test';
import assert from 'node:assert';
import {
  Database,
  GuardrailsRepository,
  BirthdayRepository,
  MemoryRepository
} from '../../src/database/index.js';
import { GuardrailsService } from '../../src/services/guardrails.service.js';
import { PromptConfigService, DEFAULT_PROMPTS, isPromptKey } from '../../src/services/prompt-config.service.js';
import { StatusServer } from '../../src/server/status-server.js';

test('Dashboard Management Tab: Prompts, Birthdays, Aliases & Memories Tests', async (t) => {
  await t.test('1. PromptConfigService manages overrides, defaults, single reset, and full reset', () => {
    const db = Database.createInMemory();
    const guardrailsService = new GuardrailsService(new GuardrailsRepository(db));
    const prompts = new PromptConfigService(guardrailsService);

    assert.strictEqual(prompts.get('chat_system'), DEFAULT_PROMPTS.chat_system.defaultValue);
    assert.strictEqual(prompts.listAll().every((p) => !p.isCustomized), true);

    const saved = prompts.set('chat_system', 'Sos Mequetrefe modo prueba.');
    assert.strictEqual(saved.isCustomized, true);
    assert.strictEqual(prompts.get('chat_system'), 'Sos Mequetrefe modo prueba.');

    prompts.set('holiday_navidad', 'Feliz Navidad personalizada!');
    assert.strictEqual(prompts.listAll().filter((p) => p.isCustomized).length, 2);

    // Single reset
    prompts.reset('chat_system');
    assert.strictEqual(prompts.get('chat_system'), DEFAULT_PROMPTS.chat_system.defaultValue);
    assert.strictEqual(prompts.get('holiday_navidad'), 'Feliz Navidad personalizada!');

    // Reset all
    prompts.reset();
    assert.strictEqual(prompts.listAll().every((p) => !p.isCustomized), true);

    db.close();
  });

  await t.test('2. Protected CRUD API routes and 4-tab landing render cleanly', async () => {
    const db = Database.createInMemory();
    const groupJid = '120363000111@g.us';
    const guardrailsService = new GuardrailsService(new GuardrailsRepository(db), { targetGroupJid: groupJid });
    const promptConfig = new PromptConfigService(guardrailsService);
    const birthdayRepo = new BirthdayRepository(db);
    const memoryRepo = new MemoryRepository(db);

    const token = 'mgmt-token-abc-123';
    const srv = new StatusServer({
      host: '127.0.0.1',
      port: 0,
      dashboardToken: token,
      getStatus: () => ({
        state: 'WAITING_QR',
        startedAt: Date.now(),
        connectedAt: null,
        lastMessageAt: null,
        lastDisconnectCode: null,
        currentQr: '2@TESTQR',
        reconnectAttempt: 0,
        nextRetryAt: null,
        botNumber: null,
        activeProviders: ['GROQ'],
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
      }),
      updateConfig: (p) => ({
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
        chunkMaxChars: 5500,
        ...p
      }),
      getAiMetrics: () => ({ summary: { totals: {} }, events: [], geminiTodayCalls: 0, geminiDailyMaxCalls: 25 }),
      listPrompts: () => promptConfig.listAll(),
      savePrompt: (k, v) => (isPromptKey(k) ? promptConfig.set(k, v) : null),
      resetPrompts: (k) => (k && isPromptKey(k) ? promptConfig.reset(k) : promptConfig.reset()),
      listParticipants: () => [{ senderJid: '5493510001111@s.whatsapp.net', senderName: 'Belu', messageCount: 42 }],
      listBirthdays: () => birthdayRepo.getAll(),
      upsertBirthday: (b) => birthdayRepo.save(b.userJid, b.day, b.month, b.gender ?? null, b.userName ?? null),
      deleteBirthday: (jid) => birthdayRepo.delete(jid),
      listAliases: () => guardrailsService.getAllAliases(),
      addAliases: (phone, words) => guardrailsService.addAliases(phone, words, 'dashboard'),
      deleteAlias: (phone, word) => guardrailsService.removeAlias(phone, word),
      listMemories: () => memoryRepo.getByGroup(groupJid),
      addMemory: async (m) => {
        memoryRepo.create({ groupJid, subjectName: m.subjectName, kind: m.kind, content: m.content, tags: m.tags, importance: m.importance });
        return 'inserted';
      },
      deleteMemory: (id) => memoryRepo.delete(id),
      listGroups: () => guardrailsService.getAllAuthorizedGroups(),
      setGroupPaused: (jid, paused) => ({
        ok: guardrailsService.setGroupPaused(jid, paused),
        isPaused: paused,
        groups: guardrailsService.getAllAuthorizedGroups()
      }),
      getEmbeddingStats: () => memoryRepo.getEmbeddingStats(groupJid),
      syncEmbeddings: async (target) => {
        const items = memoryRepo.getByGroup(groupJid);
        let updated = 0;
        for (const item of items) {
          if (target === 'local' && !item.localEmbeddingJson) {
            memoryRepo.update(item.id, { localEmbeddingJson: JSON.stringify([0.1, 0.2]) });
            updated++;
          } else if (target === 'gemini' && !item.embeddingJson) {
            memoryRepo.update(item.id, { embeddingJson: JSON.stringify([0.3, 0.4]) });
            updated++;
          }
        }
        return { updated, total: items.length, remainingMissing: 0 };
      }
    });

    const addr = await srv.start();
    assert.ok(addr);
    const base = `http://127.0.0.1:${addr.port}`;
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    try {
      // Unauthenticated -> 401
      assert.strictEqual((await fetch(`${base}/api/prompts`)).status, 401);
      assert.strictEqual((await fetch(`${base}/api/birthdays`)).status, 401);
      assert.strictEqual((await fetch(`${base}/api/aliases`)).status, 401);
      assert.strictEqual((await fetch(`${base}/api/memories`)).status, 401);
      assert.strictEqual((await fetch(`${base}/api/memories/embedding-stats`)).status, 401);
      assert.strictEqual((await fetch(`${base}/api/memories/sync-embeddings`, { method: 'POST', body: '{}' })).status, 401);
      assert.strictEqual((await fetch(`${base}/api/groups`)).status, 401);
      assert.strictEqual((await fetch(`${base}/api/groups/pause`, { method: 'POST', body: '{}' })).status, 401);

      // HTML contains accessible sidebar with all 6 views and dynamic group pause control
      const html = await (await fetch(`${base}/`, { headers: { Authorization: `Bearer ${token}`, Accept: 'text/html' } })).text();
      assert.match(html, /role="navigation"/);
      assert.match(html, /role="tabpanel"/);
      assert.match(html, /aria-current="page"/);
      assert.match(html, /id="groups-control-list"/);
      assert.match(html, /id="providers-run-chart"/);
      assert.match(html, /kpi-black/);
      assert.match(html, /data-view="status"/);
      assert.match(html, /data-view="models"/);
      assert.match(html, /data-view="metrics"/);
      assert.match(html, /data-view="prompts"/);
      assert.match(html, /data-view="group"/);
      assert.match(html, /data-view="memories"/);
      assert.match(html, /id="groqDailyMaxCalls"/);
      assert.match(html, /id="geminiEmbedDailyMaxCalls"/);

      // Prompts list contains all 11 prompts + save + reset
      const pList = ((await (await fetch(`${base}/api/prompts`, { headers })).json()) as any).prompts;
      assert.strictEqual(pList.length, 11);
      assert.ok(pList.some((p: any) => p.key === 'utility_birthday'));

      const saveP = await fetch(`${base}/api/prompts`, {
        method: 'POST', headers,
        body: JSON.stringify({ key: 'chat_system', value: 'Prompt editado desde la web' })
      });
      assert.strictEqual(saveP.status, 200);
      assert.strictEqual(promptConfig.get('chat_system'), 'Prompt editado desde la web');

      await fetch(`${base}/api/prompts/reset`, { method: 'POST', headers, body: JSON.stringify({ key: 'chat_system' }) });
      assert.strictEqual(promptConfig.get('chat_system'), DEFAULT_PROMPTS.chat_system.defaultValue);

      // Birthdays CRUD
      await fetch(`${base}/api/birthdays`, {
        method: 'POST', headers,
        body: JSON.stringify({ userJid: '5493510001111@s.whatsapp.net', userName: 'Belu', day: 9, month: 8, gender: 'female' })
      });
      const bList = ((await (await fetch(`${base}/api/birthdays`, { headers })).json()) as any).birthdays;
      assert.strictEqual(bList.length, 1);
      await fetch(`${base}/api/birthdays?userJid=${encodeURIComponent('5493510001111@s.whatsapp.net')}`, { method: 'DELETE', headers });
      assert.strictEqual(birthdayRepo.getAll().length, 0);

      // Aliases CRUD
      await fetch(`${base}/api/aliases`, {
        method: 'POST', headers,
        body: JSON.stringify({ phoneOrJid: '5493510001111', aliases: ['belu', 'belula'] })
      });
      assert.strictEqual(guardrailsService.getAllAliases().length, 2);
      await fetch(`${base}/api/aliases?phone=5493510001111&alias=belula`, { method: 'DELETE', headers });
      assert.strictEqual(guardrailsService.getAllAliases().length, 1);

      // Memories CRUD
      await fetch(`${base}/api/memories`, {
        method: 'POST', headers,
        body: JSON.stringify({ subjectName: 'Belu', kind: 'interest', content: 'Le gusta el rock nacional y tomar mates', tags: 'rock, mate', importance: 4 })
      });
      const mList = ((await (await fetch(`${base}/api/memories`, { headers })).json()) as any).memories;
      assert.strictEqual(mList.length, 1);

      // Embedding stats + sync endpoint
      const embStats1 = (await (await fetch(`${base}/api/memories/embedding-stats`, { headers })).json()) as any;
      assert.strictEqual(embStats1.total, 1);
      assert.strictEqual(embStats1.withLocal, 0);
      assert.strictEqual(embStats1.withGemini, 0);

      const syncRes = (await (
        await fetch(`${base}/api/memories/sync-embeddings`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ target: 'local' })
        })
      ).json()) as any;
      assert.strictEqual(syncRes.ok, true);
      assert.strictEqual(syncRes.updated, 1);
      assert.strictEqual(syncRes.stats.withLocal, 1);

      await fetch(`${base}/api/memories?id=${encodeURIComponent(mList[0].id)}`, { method: 'DELETE', headers });
      assert.strictEqual(memoryRepo.getByGroup(groupJid).length, 0);

      // Groups list + pause/resume toggle
      const gList1 = ((await (await fetch(`${base}/api/groups`, { headers })).json()) as any).groups;
      assert.strictEqual(gList1.length, 1);
      assert.strictEqual(gList1[0].isPaused, false);

      const pauseRes = (await (
        await fetch(`${base}/api/groups/pause`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ groupJid, paused: true })
        })
      ).json()) as any;
      assert.strictEqual(pauseRes.ok, true);
      assert.strictEqual(pauseRes.isPaused, true);
      assert.strictEqual(guardrailsService.isGroupPaused(groupJid), true);

      const resumeRes = (await (
        await fetch(`${base}/api/groups/pause`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ groupJid, paused: false })
        })
      ).json()) as any;
      assert.strictEqual(resumeRes.ok, true);
      assert.strictEqual(resumeRes.isPaused, false);
      assert.strictEqual(guardrailsService.isGroupPaused(groupJid), false);
    } finally {
      await srv.stop();
      db.close();
    }
  });
});
