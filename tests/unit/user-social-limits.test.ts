import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Database,
  GuardrailsRepository,
  MessageRepository
} from '../../src/database/index.js';
import { GuardrailsService } from '../../src/services/guardrails.service.js';
import { StatusServer } from '../../src/server/status-server.js';

test('User Interactions & Per-User Social Battery Limits', async (t) => {
  await t.test('1. Higher custom limit (30/h) scales fatigue proportionally and blocks at 31', () => {
    const db = Database.createInMemory();
    const repo = new GuardrailsRepository(db);
    const guardrails = new GuardrailsService(repo, {
      initialAdminSuffixes: ['5493519999999']
    });

    const userJid = '5493511111111@s.whatsapp.net';
    guardrails.setUserSocialLimit(userJid, 30, 'Nattalia', 'Hace buen uso');

    // 1..11 should be normal (< 40%)
    for (let i = 1; i <= 11; i++) {
      const r = guardrails.checkSocialBattery(userJid, 'Nattalia');
      assert.equal(r.allowed, true);
      assert.equal(r.level, 'normal', `count=${i}`);
      assert.equal(r.limit, 30);
    }

    // 12..19 tired_humor (>= 40% and < 65%)
    for (let i = 12; i <= 19; i++) {
      const r = guardrails.checkSocialBattery(userJid, 'Nattalia');
      assert.equal(r.allowed, true);
      assert.equal(r.level, 'tired_humor', `count=${i}`);
    }

    // 20..25 low_patience (>= 65% and < 85%)
    for (let i = 20; i <= 25; i++) {
      const r = guardrails.checkSocialBattery(userJid, 'Nattalia');
      assert.equal(r.allowed, true);
      assert.equal(r.level, 'low_patience', `count=${i}`);
    }

    // 26..29 very_brief (>= 85%)
    for (let i = 26; i <= 29; i++) {
      const r = guardrails.checkSocialBattery(userJid, 'Nattalia');
      assert.equal(r.allowed, true);
      assert.equal(r.level, 'very_brief', `count=${i}`);
    }

    // 30 exhausted, 31 blocked
    const r30 = guardrails.checkSocialBattery(userJid, 'Nattalia');
    assert.equal(r30.allowed, true);
    assert.equal(r30.level, 'exhausted');

    const r31 = guardrails.checkSocialBattery(userJid, 'Nattalia');
    assert.equal(r31.allowed, false);
    assert.equal(r31.level, 'blocked');

    // Reset battery restores immediately to normal
    const cleared = guardrails.resetUserSocialBattery(userJid);
    assert.ok(cleared >= 30);
    const afterReset = guardrails.checkSocialBattery(userJid, 'Nattalia');
    assert.equal(afterReset.allowed, true);
    assert.equal(afterReset.level, 'normal');
    assert.equal(afterReset.count, 1);
  });

  await t.test('2. VIP unlimited limit (0) never exhausts or blocks', () => {
    const db = Database.createInMemory();
    const repo = new GuardrailsRepository(db);
    const guardrails = new GuardrailsService(repo);

    const vipJid = '5493512222222@s.whatsapp.net';
    guardrails.setUserSocialLimit(vipJid, 0, 'Belu', 'VIP');

    for (let i = 1; i <= 40; i++) {
      const r = guardrails.checkSocialBattery(vipJid, 'Belu');
      assert.equal(r.allowed, true);
      assert.equal(r.level, 'normal');
      assert.equal(r.limit, 0);
    }
  });

  await t.test('3. getUserInteractionsOverview aggregates interactions, messages, commands, and custom limits', () => {
    const db = Database.createInMemory();
    const repo = new GuardrailsRepository(db);
    const msgRepo = new MessageRepository(db);
    const guardrails = new GuardrailsService(repo, {
      initialAdminSuffixes: ['5493519999999']
    });

    const userJid = '5493513333333@s.whatsapp.net';
    const adminJid = '5493519999999@s.whatsapp.net';

    msgRepo.save({
      id: 'm1',
      groupJid: '123@g.us',
      senderJid: userJid,
      senderName: 'Lean',
      content: 'Hola!',
      timestamp: Date.now()
    });
    guardrails.checkCommandRateLimit(userJid, 'Lean', '123@g.us', '/top');
    guardrails.checkSocialBattery(userJid, 'Lean');
    guardrails.checkSocialBattery(adminJid, 'Cristian');
    guardrails.setUserSocialLimit(userJid, 25, 'Lean', 'Buen uso');

    const overview = guardrails.getUserInteractionsOverview();
    assert.equal(overview.defaultLimit, 15);
    assert.equal(overview.summary.customLimitsCount, 1);
    assert.equal(overview.summary.activeLastHour, 2);

    const lean = overview.users.find((u) => u.userJid === userJid)!;
    assert.ok(lean);
    assert.equal(lean.userName, 'Lean');
    assert.equal(lean.lastHourInteractions, 1);
    assert.equal(lean.todayCommands, 1);
    assert.equal(lean.totalGroupMessages, 1);
    assert.equal(lean.effectiveLimit, 25);
    assert.equal(lean.hasCustomLimit, true);
    assert.equal(lean.notes, 'Buen uso');

    const admin = overview.users.find((u) => u.userJid === adminJid)!;
    assert.ok(admin);
    assert.equal(admin.isAdmin, true);
    assert.equal(admin.effectiveLimit, 0);
    assert.equal(overview.recentCommands.length, 1);
  });

  await t.test('4. StatusServer exposes auth-protected /api/users/* endpoints and renders tab + modal', async () => {
    const db = Database.createInMemory();
    const repo = new GuardrailsRepository(db);
    const guardrails = new GuardrailsService(repo);
    const token = 'users-limits-test-token';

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
        activeProviders: [],
        authorizedGroupsCount: 1
      }),
      onReconnect: () => {},
      getUserInteractions: () => guardrails.getUserInteractionsOverview(),
      setUserSocialLimit: (i) => guardrails.setUserSocialLimit(i.userJid, i.hourlyLimit, i.userName, i.notes),
      deleteUserSocialLimit: (jid) => guardrails.deleteUserSocialLimit(jid),
      resetUserSocialBattery: (jid) => guardrails.resetUserSocialBattery(jid),
      setDefaultSocialLimit: (lim) => guardrails.setDefaultSocialBatteryLimit(lim)
    });

    const started = await server.start();
    assert.ok(started);
    const base = `http://127.0.0.1:${started!.port}`;
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    };

    try {
      const unauth = await fetch(`${base}/api/users/interactions`, { headers: { Accept: 'application/json' } });
      assert.equal(unauth.status, 401);

      const saveRes = await fetch(`${base}/api/users/limits`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          userJid: '5493514444444@s.whatsapp.net',
          userName: 'Celes',
          hourlyLimit: 40,
          notes: 'Siempre buena onda'
        })
      });
      assert.equal(saveRes.status, 200);

      const defRes = await fetch(`${base}/api/users/default-limit`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ limit: 20 })
      });
      assert.equal(defRes.status, 200);
      assert.equal(guardrails.getDefaultSocialBatteryLimit(), 20);

      const getRes = await fetch(`${base}/api/users/interactions`, { headers });
      const data = (await getRes.json()) as any;
      assert.equal(data.defaultLimit, 20);
      assert.equal(data.users.length, 1);
      assert.equal(data.users[0].effectiveLimit, 40);

      const htmlRes = await fetch(`${base}/`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'text/html' }
      });
      const html = await htmlRes.text();
      assert.ok(html.includes('nav-users'));
      assert.ok(html.includes('modal-user-limit'));

      const delRes = await fetch(`${base}/api/users/limits?userJid=${encodeURIComponent('5493514444444@s.whatsapp.net')}`, {
        method: 'DELETE',
        headers
      });
      assert.equal(delRes.status, 200);
      assert.equal(guardrails.getUserInteractionsOverview().summary.customLimitsCount, 0);
    } finally {
      await server.stop();
    }
  });
});
