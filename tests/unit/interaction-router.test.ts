import test from 'node:test';
import assert from 'node:assert';
import {
  Database,
  MessageRepository,
  MentionRepository,
  SummaryRepository,
  BirthdayRepository,
  StatisticsRepository,
  GuardrailsRepository
} from '../../src/database/index.js';
import { GuardrailsService } from '../../src/services/guardrails.service.js';
import { InteractionRouterService } from '../../src/services/interaction-router.service.js';
import { SummaryService } from '../../src/services/summary.service.js';
import { MentionService } from '../../src/services/mention.service.js';
import { ContextMarkerService } from '../../src/services/context-marker.service.js';
import { BirthdayService } from '../../src/services/birthday.service.js';
import { StatisticsService } from '../../src/services/statistics.service.js';
import { CommandService } from '../../src/services/command.service.js';
import { AIService } from '../../src/services/ai.service.js';
import { EventHandler } from '../../src/bot/event-handler.js';
import type { WASocket } from '@whiskeysockets/baileys';

test('Burst Debouncer, Semantic Interaction Router & [SILENCIO] Tests', async (t) => {
  const groupJid = '120363000111222@g.us';
  // Daytime in Córdoba: 15:00 local = 18:00 UTC
  const daytimeMs = new Date('2026-12-22T18:00:00.000Z').getTime();
  // Quiet hours in Córdoba: 03:00 local = 06:00 UTC
  const quietNightMs = new Date('2026-12-22T06:00:00.000Z').getTime();

  function createEnv(routerHandler: () => Promise<any>, groupReplyText = '¡Qué alegría che!') {
    const db = Database.createInMemory();
    const messageRepo = new MessageRepository(db);
    const mentionRepo = new MentionRepository(db);
    const summaryRepo = new SummaryRepository(db);
    const birthdayRepo = new BirthdayRepository(db);
    const statsRepo = new StatisticsRepository(db);
    const guardrailsRepo = new GuardrailsRepository(db);
    const guardrailsService = new GuardrailsService(guardrailsRepo, { targetGroupJid: groupJid });

    let routerCalls = 0;
    let replyCalls = 0;
    const mockAiService = {
      generateFastJson: async () => {
        routerCalls++;
        return { data: await routerHandler(), providerUsed: 'mock-8b' };
      },
      generateGroupReply: async () => {
        replyCalls++;
        return groupReplyText;
      }
    } as unknown as AIService;

    const router = new InteractionRouterService(mockAiService, guardrailsService, undefined, {
      timezone: 'America/Argentina/Cordoba',
      quietHoursStart: 1,
      quietHoursEnd: 8,
      globalCooldownMs: 18 * 60 * 1000,
      dailyCap: 10
    });

    const commandService = new CommandService(
      new SummaryService(summaryRepo, messageRepo, mockAiService),
      new MentionService(mentionRepo),
      new ContextMarkerService(mentionRepo, messageRepo),
      new BirthdayService(birthdayRepo, {} as any, mockAiService),
      new StatisticsService(statsRepo),
      undefined,
      undefined,
      undefined,
      mockAiService,
      '',
      guardrailsService
    );

    const sentMessages: Array<{ jid: string; content: any }> = [];
    const mockSocket = {
      user: { id: '5493510000001:0@s.whatsapp.net', name: 'Mequetrefe' },
      readMessages: async () => {},
      sendPresenceUpdate: async () => {},
      sendMessage: async (jid: string, content: any) => {
        sentMessages.push({ jid, content });
        return { key: { id: `bot-${sentMessages.length}`, remoteJid: jid } };
      }
    } as unknown as WASocket;

    const eventHandler = new EventHandler({
      getSocket: () => mockSocket,
      messageRepo,
      mentionService: new MentionService(mentionRepo),
      statsRepo,
      commandService,
      aiService: mockAiService,
      guardrailsService,
      birthdayRepo,
      interactionRouter: router,
      botCleanJid: '5493510000001@s.whatsapp.net',
      targetGroupJid: groupJid,
      burstDebounceMs: 60,
      burstMaxWaitMs: 250,
      userCooldownMs: 0,
      groupCooldownMs: 0
    });

    return {
      db,
      guardrailsService,
      router,
      eventHandler,
      sentMessages,
      getRouterCalls: () => routerCalls,
      getReplyCalls: () => replyCalls
    };
  }

  await t.test('1. Burst of 5 messages triggers only 1 router evaluation; ! commands ignored', async () => {
    const env = createEnv(async () => ({
      shouldReply: false,
      intent: 'none',
      targetUser: null,
      topic: null,
      confidence: 0.2
    }));

    const originalDateNow = Date.now;
    Date.now = () => daytimeMs;
    try {
      for (let i = 1; i <= 5; i++) {
        await env.eventHandler.handleMessage({
          key: { id: `b-${i}`, remoteJid: groupJid, fromMe: false, participant: `u${i}@s.whatsapp.net` },
          message: { conversation: `mensaje de charla ${i}` },
          messageTimestamp: daytimeMs + i * 100,
          pushName: `User${i}`
        } as any);
        await new Promise((r) => setTimeout(r, 15));
      }

      // BOTardo command should be completely ignored
      await env.eventHandler.handleMessage({
        key: { id: 'b-bang', remoteJid: groupJid, fromMe: false, participant: 'u9@s.whatsapp.net' },
        message: { conversation: '!play soda stereo' },
        messageTimestamp: daytimeMs + 1000,
        pushName: 'User9'
      } as any);

      await new Promise((r) => setTimeout(r, 130));

      assert.strictEqual(env.getRouterCalls(), 1, 'Una ráfaga de 5 mensajes debe disparar una sola evaluación');
      assert.strictEqual(env.sentMessages.length, 0);
    } finally {
      Date.now = originalDateNow;
      env.eventHandler.dispose();
      env.db.close();
    }
  });

  await t.test('2. Congrats triggers on a single person sharing good news (no 2-sender requirement)', async () => {
    const env = createEnv(async () => ({
      shouldReply: true,
      intent: 'congrats',
      targetUser: 'Belu',
      topic: 'aprobó el final',
      confidence: 0.9
    }));

    const decision = await env.router.evaluateBurst({
      groupJid,
      burstMessages: [
        { id: 'c1', senderJid: 'belu@s.whatsapp.net', senderName: 'Belu', content: 'Aprobé el último final de la facu!', timestamp: daytimeMs }
      ],
      now: daytimeMs
    });

    assert.strictEqual(decision.shouldReply, true);
    assert.strictEqual(decision.intent, 'congrats');

    env.eventHandler.dispose();
    env.db.close();
  });

  await t.test('3. Thresholds, quiet hours, greeting 1/day, and media-only bursts', async () => {
    const env = createEnv(async () => ({
      shouldReply: true,
      intent: 'banter',
      targetUser: null,
      topic: 'chiste',
      confidence: 0.89 // below 0.92 banter threshold
    }));

    // Below banter threshold
    const banterDrop = await env.router.evaluateBurst({
      groupJid,
      burstMessages: [{ id: 't1', senderJid: 'u1@s.whatsapp.net', senderName: 'Lean', content: 'jaja qué personaje', timestamp: daytimeMs }],
      now: daytimeMs
    });
    assert.strictEqual(banterDrop.shouldReply, false);
    assert.strictEqual(banterDrop.rejectedReason, 'below_threshold');

    // Quiet hours (03:00 Córdoba) -> blocked without LLM call
    const beforeCalls = env.getRouterCalls();
    const quietDrop = await env.router.evaluateBurst({
      groupJid,
      burstMessages: [{ id: 't2', senderJid: 'u1@s.whatsapp.net', senderName: 'Lean', content: 'siguen despiertos?', timestamp: quietNightMs }],
      now: quietNightMs
    });
    assert.strictEqual(quietDrop.shouldReply, false);
    assert.strictEqual(quietDrop.rejectedReason, 'quiet_hours');
    assert.strictEqual(env.getRouterCalls(), beforeCalls);

    // Media-only burst -> blocked without LLM call
    const mediaDrop = await env.router.evaluateBurst({
      groupJid,
      burstMessages: [{ id: 't3', senderJid: 'u1@s.whatsapp.net', senderName: 'Lean', content: '[envió sticker]', timestamp: daytimeMs }],
      now: daytimeMs
    });
    assert.strictEqual(mediaDrop.shouldReply, false);
    assert.strictEqual(mediaDrop.rejectedReason, 'media_or_other_bot');
    assert.strictEqual(env.getRouterCalls(), beforeCalls);

    // Greeting already sent today -> blocked
    env.guardrailsService.markGreetedToday(groupJid, new Date(daytimeMs));
    assert.strictEqual(env.guardrailsService.canTriggerSpontaneousIntent(groupJid, 'greeting', daytimeMs), false);

    env.eventHandler.dispose();
    env.db.close();
  });

  await t.test('4. [SILENCIO] aborts sending on spontaneous intervention', async () => {
    const env = createEnv(
      async () => ({
        shouldReply: true,
        intent: 'topic_hook',
        targetUser: 'Lean',
        topic: 'café',
        confidence: 0.91
      }),
      '[SILENCIO]'
    );

    const originalDateNow = Date.now;
    Date.now = () => daytimeMs;
    try {
      await env.eventHandler.handleMessage({
        key: { id: 's-1', remoteJid: groupJid, fromMe: false, participant: 'lean@s.whatsapp.net' },
        message: { conversation: 'me hice un café riquísimo recién' },
        messageTimestamp: daytimeMs,
        pushName: 'Lean'
      } as any);

      await new Promise((r) => setTimeout(r, 120));

      assert.strictEqual(env.getReplyCalls(), 1);
      assert.strictEqual(env.sentMessages.length, 0, '[SILENCIO] debe abortar el envío');
    } finally {
      Date.now = originalDateNow;
      env.eventHandler.dispose();
      env.db.close();
    }
  });

  await t.test('5. Direct @mention cancels pending burst debounce to prevent double replies', async () => {
    const env = createEnv(async () => ({
      shouldReply: true,
      intent: 'topic_hook',
      targetUser: null,
      topic: 'música',
      confidence: 0.95
    }), 'Te respondo directo!');

    const originalDateNow = Date.now;
    Date.now = () => daytimeMs;
    try {
      await env.eventHandler.handleMessage({
        key: { id: 'p-1', remoteJid: groupJid, fromMe: false, participant: 'u1@s.whatsapp.net' },
        message: { conversation: 'alguien escuchó el nuevo disco' },
        messageTimestamp: daytimeMs,
        pushName: 'User1'
      } as any);

      // Direct mention arrives before debounce flushes
      await env.eventHandler.handleMessage({
        key: { id: 'd-1', remoteJid: groupJid, fromMe: false, participant: 'u1@s.whatsapp.net' },
        message: {
          extendedTextMessage: {
            text: '@5493510000001 qué disco recomendás?',
            contextInfo: { mentionedJid: ['5493510000001@s.whatsapp.net'] }
          }
        },
        messageTimestamp: daytimeMs + 10,
        pushName: 'User1'
      } as any);

      await new Promise((r) => setTimeout(r, 120));

      assert.strictEqual(env.getRouterCalls(), 0, 'El debounce debió cancelarse por la mención directa');
      assert.strictEqual(env.sentMessages.length, 1);
    } finally {
      Date.now = originalDateNow;
      env.eventHandler.dispose();
      env.db.close();
    }
  });

  await t.test('6. New support intent is accepted and respects intent cooldown', async () => {
    const env = createEnv(async () => ({
      shouldReply: true,
      intent: 'support',
      targetUser: 'Belu',
      topic: 'tuvo un mal día',
      confidence: 0.91
    }));

    const decision = await env.router.evaluateBurst({
      groupJid,
      burstMessages: [
        { id: 'sup-1', senderJid: 'belu@s.whatsapp.net', senderName: 'Belu', content: 'Hoy tuve un día horrible en el laburo', timestamp: daytimeMs }
      ],
      now: daytimeMs
    });

    assert.strictEqual(decision.shouldReply, true);
    assert.strictEqual(decision.intent, 'support');

    env.guardrailsService.recordSpontaneousIntent(groupJid, 'support', daytimeMs);
    assert.strictEqual(env.guardrailsService.canTriggerSpontaneousIntent(groupJid, 'support', daytimeMs + 5 * 60_000), false);
    assert.strictEqual(env.guardrailsService.canTriggerSpontaneousIntent(groupJid, 'support', daytimeMs + 26 * 60_000), true);

    env.eventHandler.dispose();
    env.db.close();
  });

  await t.test('7. Paused group records messages passively but silences mentions, commands, and bursts', async () => {
    const env = createEnv(async () => ({
      shouldReply: true,
      intent: 'topic_hook',
      targetUser: null,
      topic: 'música',
      confidence: 0.95
    }), 'No debería salir');

    env.guardrailsService.setGroupPaused(groupJid, true);

    const originalDateNow = Date.now;
    Date.now = () => daytimeMs;
    try {
      // Passive message
      await env.eventHandler.handleMessage({
        key: { id: 'pz-1', remoteJid: groupJid, fromMe: false, participant: 'u1@s.whatsapp.net' },
        message: { conversation: 'mensaje pasivo en grupo pausado' },
        messageTimestamp: daytimeMs,
        pushName: 'User1'
      } as any);

      // Direct mention
      await env.eventHandler.handleMessage({
        key: { id: 'pz-2', remoteJid: groupJid, fromMe: false, participant: 'u1@s.whatsapp.net' },
        message: {
          extendedTextMessage: {
            text: '@5493510000001 hola estás?',
            contextInfo: { mentionedJid: ['5493510000001@s.whatsapp.net'] }
          }
        },
        messageTimestamp: daytimeMs + 100,
        pushName: 'User1'
      } as any);

      // Explicit command
      await env.eventHandler.handleMessage({
        key: { id: 'pz-3', remoteJid: groupJid, fromMe: false, participant: 'u1@s.whatsapp.net' },
        message: { conversation: '/top' },
        messageTimestamp: daytimeMs + 200,
        pushName: 'User1'
      } as any);

      await new Promise((r) => setTimeout(r, 120));

      assert.strictEqual(env.sentMessages.length, 0, 'Un grupo pausado no debe recibir respuestas');
      assert.strictEqual(env.getRouterCalls(), 0, 'Un grupo pausado no debe consultar el router');
      assert.strictEqual(env.getReplyCalls(), 0, 'Un grupo pausado no debe llamar a la IA');
      // Passive ingestion still works
      const savedMsgs = env.db.sqlite
        .prepare('SELECT id FROM messages WHERE group_jid = ?')
        .all(groupJid) as any[];
      assert.strictEqual(savedMsgs.length, 3, 'Los mensajes deben seguir guardándose en silencio');

      // Resume group -> direct mention replies again
      env.guardrailsService.setGroupPaused(groupJid, false);
      await env.eventHandler.handleMessage({
        key: { id: 'pz-4', remoteJid: groupJid, fromMe: false, participant: 'u1@s.whatsapp.net' },
        message: {
          extendedTextMessage: {
            text: '@5493510000001 ahora sí?',
            contextInfo: { mentionedJid: ['5493510000001@s.whatsapp.net'] }
          }
        },
        messageTimestamp: daytimeMs + 500,
        pushName: 'User1'
      } as any);
      assert.strictEqual(env.sentMessages.length, 1);
    } finally {
      Date.now = originalDateNow;
      env.eventHandler.dispose();
      env.db.close();
    }
  });
});
