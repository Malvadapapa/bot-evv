import test from 'node:test';
import assert from 'node:assert';
import { Database, MessageRepository, MentionRepository, StatisticsRepository, BirthdayRepository } from '../../src/database/index.js';
import { MentionService } from '../../src/services/mention.service.js';
import { CommandService } from '../../src/services/command.service.js';
import { AIService } from '../../src/services/ai.service.js';
import { EventHandler } from '../../src/bot/event-handler.js';
import { buildSystemPrompt, buildMetaAIPrompt } from '../../src/config/character.js';
import type { WAMessage, WASocket } from '@whiskeysockets/baileys';

test('Profile Onboarding & Natural Gender Prompt Unit Tests', async (t) => {
  await t.test('1. Prompt formatting: Injects [HORA ACTUAL] and aligns male/female directives', () => {
    const noonCordoba = new Date('2026-12-23T15:30:00.000Z'); // 12:30 Córdoba
    const sysMale = buildSystemPrompt({ userGender: 'male', userName: 'Lean', now: noonCordoba });
    assert.match(sysMale, /Lean/);
    assert.match(sysMale, /género masculino \(él\)/);
    assert.match(sysMale, /compinche/);
    assert.match(sysMale, /\[HORA ACTUAL\]\n12:30 \(hora de Córdoba\)/);

    const sysFemale = buildSystemPrompt({ userGender: 'female', userName: 'Belu', now: noonCordoba });
    assert.match(sysFemale, /género femenino \(ella\)/);
    assert.match(sysFemale, /piropo tierno de mascota/);

    const metaFemale = buildMetaAIPrompt('hola bot', undefined, { userGender: 'female', now: noonCordoba });
    assert.match(metaFemale, /piropo tierno de mascota/);
    assert.match(metaFemale, /\[HORA ACTUAL: 12:30 \(hora de Córdoba\)\]/);
  });

  await t.test('2. Proactive onboarding: First-time user without profile gets cordial invitation on direct mention', async () => {
    const db = Database.createInMemory();
    const messageRepo = new MessageRepository(db);
    const mentionRepo = new MentionRepository(db);
    const statsRepo = new StatisticsRepository(db);
    const birthdayRepo = new BirthdayRepository(db);
    const mentionService = new MentionService(mentionRepo);

    const sentMessages: Array<{ jid: string; content: any }> = [];
    const mockSocket = {
      user: { id: 'bot:0@s.whatsapp.net' },
      readMessages: async () => {},
      sendPresenceUpdate: async () => {},
      sendMessage: async (jid: string, content: any) => {
        sentMessages.push({ jid, content });
        return { key: { id: 'bot-msg-1', remoteJid: jid } };
      }
    } as unknown as WASocket;

    const mockAiService = {
      generateGroupReply: async () => '¡Hola! Todo bien por acá.'
    } as unknown as AIService;

    const mockCommandService = {
      isCommand: () => false,
      executeCommand: async () => ({ handled: false })
    } as unknown as CommandService;

    const handler = new EventHandler({
      getSocket: () => mockSocket,
      messageRepo,
      mentionService,
      statsRepo,
      commandService: mockCommandService,
      aiService: mockAiService,
      birthdayRepo,
      botCleanJid: 'bot@s.whatsapp.net',
      userCooldownMs: 0,
      groupCooldownMs: 0,
      userOnboardingCooldownMs: 60000
    });

    const msg: WAMessage = {
      key: { remoteJid: 'group@g.us', id: 'm-1', fromMe: false, participant: 'newuser@s.whatsapp.net' },
      message: {
        extendedTextMessage: {
          text: 'Hola @bot',
          contextInfo: { mentionedJid: ['bot@s.whatsapp.net'] }
        }
      },
      messageTimestamp: 1000,
      pushName: 'NuevoAmigo'
    };

    await handler.handleMessage(msg);

    assert.strictEqual(sentMessages.length, 1);
    const replyText = sentMessages[0].content.text;
    assert.match(replyText, /no te tengo en mi lista/i);
    assert.match(replyText, /\/registrarse DD\/MM el/);

    handler.dispose();
    db.close();
  });

  await t.test('3. Proactive onboarding: Recurring user with incomplete profile gets update prompt', async () => {
    const db = Database.createInMemory();
    const messageRepo = new MessageRepository(db);
    const mentionRepo = new MentionRepository(db);
    const statsRepo = new StatisticsRepository(db);
    const birthdayRepo = new BirthdayRepository(db);
    const mentionService = new MentionService(mentionRepo);

    const recurringJid = 'recurrente@s.whatsapp.net';
    birthdayRepo.save(recurringJid, 10, 5); // Missing gender

    const sentMessages: Array<{ jid: string; content: any }> = [];
    const mockSocket = {
      user: { id: 'bot:0@s.whatsapp.net' },
      readMessages: async () => {},
      sendPresenceUpdate: async () => {},
      sendMessage: async (jid: string, content: any) => {
        sentMessages.push({ jid, content });
        return { key: { id: 'bot-msg-2', remoteJid: jid } };
      }
    } as unknown as WASocket;

    const handler = new EventHandler({
      getSocket: () => mockSocket,
      messageRepo,
      mentionService,
      statsRepo,
      commandService: { isCommand: () => false, executeCommand: async () => ({ handled: false }) } as any,
      aiService: { generateGroupReply: async () => '¡Hola viejo amigo!' } as any,
      birthdayRepo,
      botCleanJid: 'bot@s.whatsapp.net',
      userCooldownMs: 0,
      groupCooldownMs: 0,
      userOnboardingCooldownMs: 60000
    });

    await handler.handleMessage({
      key: { remoteJid: 'group@g.us', id: 'm-recurrente', fromMe: false, participant: recurringJid },
      message: {
        extendedTextMessage: {
          text: 'Che @bot cómo va?',
          contextInfo: { mentionedJid: ['bot@s.whatsapp.net'] }
        }
      },
      messageTimestamp: 1000,
      pushName: 'ViejoAmigo'
    });

    assert.strictEqual(sentMessages.length, 1);
    assert.match(sentMessages[0].content.text, /traspapelaron/i);
    assert.match(sentMessages[0].content.text, /\/registrarse DD\/MM el/);

    handler.dispose();
    db.close();
  });

  await t.test('4. Proactive onboarding: Users with complete profile do NOT get asked', async () => {
    const db = Database.createInMemory();
    const messageRepo = new MessageRepository(db);
    const mentionRepo = new MentionRepository(db);
    const statsRepo = new StatisticsRepository(db);
    const birthdayRepo = new BirthdayRepository(db);
    const mentionService = new MentionService(mentionRepo);

    birthdayRepo.save('registrado@s.whatsapp.net', 15, 6, 'male');

    const sentMessages: Array<{ jid: string; content: any }> = [];
    const mockSocket = {
      user: { id: 'bot:0@s.whatsapp.net' },
      readMessages: async () => {},
      sendPresenceUpdate: async () => {},
      sendMessage: async (jid: string, content: any) => {
        sentMessages.push({ jid, content });
        return { key: { id: 'bot-msg-3', remoteJid: jid } };
      }
    } as unknown as WASocket;

    const handler = new EventHandler({
      getSocket: () => mockSocket,
      messageRepo,
      mentionService,
      statsRepo,
      commandService: { isCommand: () => false, executeCommand: async () => ({ handled: false }) } as any,
      aiService: { generateGroupReply: async () => 'Todo tranqui por acá!' } as any,
      birthdayRepo,
      botCleanJid: 'bot@s.whatsapp.net',
      userCooldownMs: 0,
      groupCooldownMs: 0
    });

    await handler.handleMessage({
      key: { remoteJid: 'group@g.us', id: 'm-reg', fromMe: false, participant: 'registrado@s.whatsapp.net' },
      message: {
        extendedTextMessage: {
          text: '@bot qué onda?',
          contextInfo: { mentionedJid: ['bot@s.whatsapp.net'] }
        }
      },
      messageTimestamp: 1000,
      pushName: 'Registrado'
    });

    assert.strictEqual(sentMessages.length, 1);
    assert.strictEqual(sentMessages[0].content.text, 'Todo tranqui por acá!');

    handler.dispose();
    db.close();
  });
});
