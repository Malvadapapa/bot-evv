import test from 'node:test';
import assert from 'node:assert';
import {
  Database,
  MessageRepository,
  MentionRepository,
  StatisticsRepository,
  BirthdayRepository,
  GuardrailsRepository
} from '../../src/database/index.js';
import { MentionService } from '../../src/services/mention.service.js';
import { CommandService } from '../../src/services/command.service.js';
import { AIService } from '../../src/services/ai.service.js';
import { GuardrailsService } from '../../src/services/guardrails.service.js';
import { InteractionRouterService } from '../../src/services/interaction-router.service.js';
import { EventHandler } from '../../src/bot/event-handler.js';
import type { WAMessage, WASocket } from '@whiskeysockets/baileys';

test('Semantic Spontaneous Interaction & Real Context Window Unit Tests', async (t) => {
  const db = Database.createInMemory();
  const messageRepo = new MessageRepository(db);
  const mentionRepo = new MentionRepository(db);
  const statsRepo = new StatisticsRepository(db);
  const birthdayRepo = new BirthdayRepository(db);
  const guardrailsRepo = new GuardrailsRepository(db);
  const mentionService = new MentionService(mentionRepo);

  const groupJid = '120363@g.us';
  const guardrailsService = new GuardrailsService(guardrailsRepo, { targetGroupJid: groupJid });
  const daytimeMs = new Date('2026-12-22T18:00:00.000Z').getTime();

  const sentMessages: Array<{ jid: string; content: any; options?: any }> = [];
  const mockSocket = {
    user: { id: '123456789:0@s.whatsapp.net' },
    readMessages: async () => {},
    sendPresenceUpdate: async () => {},
    sendMessage: async (jid: string, content: any, options?: any) => {
      sentMessages.push({ jid, content, options });
      return { key: { id: `bot-msg-${sentMessages.length}`, remoteJid: jid } };
    }
  } as unknown as WASocket;

  let lastHistoryReceived: any[] = [];
  let lastOptionsReceived: any = null;

  const mockAiService = {
    generateFastJson: async () => ({
      data: {
        shouldReply: true,
        intent: 'topic_hook',
        targetUser: 'Lucas',
        topic: 'café de especialidad',
        confidence: 0.91
      },
      providerUsed: 'mock-8b'
    }),
    generateGroupReply: async (
      _groupJid: string,
      _prompt: string,
      _senderName: string,
      recentHistory: any[],
      options: any
    ) => {
      lastHistoryReceived = recentHistory;
      lastOptionsReceived = options;
      return 'Qué buen dato che, aguante el café recién molido';
    }
  } as unknown as AIService;

  const mockCommandService = {
    isCommand: () => false,
    executeCommand: async () => ({ handled: false })
  } as unknown as CommandService;

  const interactionRouter = new InteractionRouterService(mockAiService, guardrailsService, undefined, {
    timezone: 'America/Argentina/Cordoba',
    quietHoursStart: 1,
    quietHoursEnd: 8,
    globalCooldownMs: 60_000
  });

  const handler = new EventHandler({
    getSocket: () => mockSocket,
    messageRepo,
    mentionService,
    statsRepo,
    commandService: mockCommandService,
    aiService: mockAiService,
    guardrailsService,
    birthdayRepo,
    interactionRouter,
    botCleanJid: '123456789@s.whatsapp.net',
    targetGroupJid: groupJid,
    burstDebounceMs: 40,
    burstMaxWaitMs: 200,
    userCooldownMs: 0,
    groupCooldownMs: 0
  });

  await t.test('1. Passive burst evaluated semantically triggers one natural intervention', async () => {
    const originalDateNow = Date.now;
    Date.now = () => daytimeMs;
    try {
      sentMessages.length = 0;
      await handler.handleMessage({
        key: { remoteJid: groupJid, id: 'm-1', fromMe: false, participant: 'lucas@s.whatsapp.net' },
        message: { conversation: 'me compré un molinillo nuevo para el café' },
        messageTimestamp: daytimeMs,
        pushName: 'Lucas'
      });

      await new Promise((r) => setTimeout(r, 100));

      assert.strictEqual(sentMessages.length, 1);
      assert.match(sentMessages[0].content.text, /café recién molido/);
    } finally {
      Date.now = originalDateNow;
    }
  });

  await t.test('2. Quoting a bot spontaneous reply sets isReplyingToBotJoke and avoids duplicating current message', async () => {
    const replyToJokeMsg: WAMessage = {
      key: { remoteJid: groupJid, id: 'm-reply', fromMe: false, participant: 'lucas@s.whatsapp.net' },
      message: {
        extendedTextMessage: {
          text: 'Qué opinás vos ahora?',
          contextInfo: {
            stanzaId: 'bot-msg-1',
            participant: '123456789@s.whatsapp.net',
            quotedMessage: { conversation: 'Qué buen dato che' }
          }
        }
      },
      messageTimestamp: daytimeMs + 5000,
      pushName: 'Lucas'
    };

    await handler.handleMessage(replyToJokeMsg);

    assert.ok(lastOptionsReceived);
    assert.strictEqual(lastOptionsReceived.isReplyingToBotJoke, true);
    assert.strictEqual(lastOptionsReceived.allowSilence, false);
    assert.ok(lastHistoryReceived.every((h) => h.id !== 'm-reply'), 'No debe duplicar el mensaje disparador en el historial');
  });

  await t.test('3. Gender preference is preserved in conversational replies', async () => {
    const belulaJid = 'belula@s.whatsapp.net';
    birthdayRepo.save(belulaJid, 10, 8, 'female');

    const msgFromBelula: WAMessage = {
      key: { remoteJid: groupJid, id: 'm-belula', fromMe: false, participant: belulaJid },
      message: {
        extendedTextMessage: {
          text: 'Hola @123456789 cómo andás?',
          contextInfo: { mentionedJid: ['123456789@s.whatsapp.net'] }
        }
      },
      messageTimestamp: daytimeMs + 10_000,
      pushName: 'Belula'
    };

    lastOptionsReceived = null;
    await handler.handleMessage(msgFromBelula);

    assert.ok(lastOptionsReceived);
    assert.strictEqual(lastOptionsReceived.userGender, 'female');
  });

  handler.dispose();
  db.close();
});
