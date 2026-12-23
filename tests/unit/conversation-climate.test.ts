import test from 'node:test';
import assert from 'node:assert';
import { Database, MessageRepository, StatisticsRepository, BirthdayRepository } from '../../src/database/index.js';
import { EventHandler } from '../../src/bot/event-handler.js';
import { MetaAIProvider } from '../../src/ai/providers/meta-ai.provider.js';
import { AIService } from '../../src/services/ai.service.js';
import { buildSystemPrompt, buildMetaAIPrompt, formatWhatsAppText } from '../../src/config/character.js';
import { ProviderError } from '../../src/ai/types.js';
import type { WAMessage, WASocket } from '@whiskeysockets/baileys';

test('Conversation Climate, Fallback Chain and Prompt Calibration Tests', async (t) => {
  await t.test('1. MetaAIProvider detects canned refusal phrases in English and Spanish', () => {
    const provider = new MetaAIProvider('http://localhost:8788');

    assert.strictEqual(
      provider.isCannedRefusal("Sorry, I can't help you with this request right now."),
      true
    );
    assert.strictEqual(
      provider.isCannedRefusal('Something went wrong. Please try again'),
      true
    );
    assert.strictEqual(
      provider.isCannedRefusal('Algo salió mal. Por favor intentá de nuevo.'),
      true
    );
    assert.strictEqual(
      provider.isCannedRefusal('Todo tranqui por acá, tomando unos mates 🧉'),
      false
    );
  });

  await t.test('2. AIService prioritizes Groq and falls back automatically to Gemini on error/429', async () => {
    let groqCalled = false;
    let geminiCalled = false;

    const mockGroq = {
      name: 'External LLM (GROQ)',
      isConfigured: true,
      generateReply: async () => {
        groqCalled = true;
        throw new ProviderError('HTTP 429', { provider: 'groq', statusCode: 429, isRateLimit: true });
      }
    };

    const mockGemini = {
      name: 'Gemini API',
      isConfigured: true,
      generateReply: async () => {
        geminiCalled = true;
        return 'Respuesta tranquila desde Gemini';
      }
    };

    const aiService = new AIService({
      externalProvider: mockGroq as any,
      geminiProvider: mockGemini as any
    });

    const result = await aiService.generateConversationReply('qué onda che?', [], { userName: 'Belu' });
    assert.strictEqual(groqCalled, true);
    assert.strictEqual(geminiCalled, true);
    assert.strictEqual(result.providerUsed, 'Gemini API');
    assert.match(result.text, /Gemini/);
  });

  await t.test('3. formatWhatsAppText cleans formal punctuation and trailing periods', () => {
    assert.strictEqual(
      formatWhatsAppText('¿Cómo andás hoy, che?'),
      'Cómo andás hoy, che?'
    );
    assert.strictEqual(
      formatWhatsAppText('¡Qué buena noticia! Me alegro un montón.'),
      'Qué buena noticia! Me alegro un montón'
    );
    assert.strictEqual(formatWhatsAppText('Esperando el mensaje...'), 'Esperando el mensaje...');
    assert.strictEqual(
      formatWhatsAppText('[19:38] Mequetrefe: [19:38] Mequetrefe: jsjsjs todo bien'),
      'jsjsjs todo bien'
    );
  });

  await t.test('4. Character prompts enforce mascot persona, creator, [HORA ACTUAL] at end, anti-hallucination, organic memory, and [SILENCIO]', () => {
    const sysPrompt = buildSystemPrompt({
      relevantMemories: ['- [Lean] Le gusta jugar Age of Empires'],
      allowSilence: true
    });
    assert.match(sysPrompt, /mascota virtual/i);
    assert.match(sysPrompt, /Cristian es tu creador/);
    assert.match(sysPrompt, /sin ¿ ni ¡/);
    assert.match(sysPrompt, /2 a 4 líneas/);
    assert.match(sysPrompt, /\[sticker\]/);
    assert.match(sysPrompt, /\[HORA ACTUAL\]/);
    assert.match(sysPrompt, /\[RECUERDOS RELEVANTES\]/);
    assert.match(sysPrompt, /\[SILENCIO\]/);
    assert.match(sysPrompt, /zanahoria \(🥕\)/);
    assert.match(sysPrompt, /todavía no podés hacer eso/);
    assert.strictEqual(sysPrompt.includes('PARÁ que me emocioné, a qué hora caigo'), false);
    assert.ok(sysPrompt.lastIndexOf('[HORA ACTUAL]\n') > sysPrompt.indexOf('[RECUERDOS RELEVANTES]'), '[HORA ACTUAL] must stay at end for prompt caching');

    const metaPrompt = buildMetaAIPrompt('hola', undefined, { allowSilence: true });
    assert.match(metaPrompt, /CERO tono de asistente/);
    assert.match(metaPrompt, /Prohibido usar "culiau"/);
    assert.match(metaPrompt, /\[SILENCIO\]/);
  });

  await t.test('5. EventHandler handles concurrent messages from different users without dropping by group cooldown', async () => {
    const db = Database.createInMemory();
    const msgRepo = new MessageRepository(db);
    const statsRepo = new StatisticsRepository(db);
    const birthdayRepo = new BirthdayRepository(db);

    const groupJid = '120363412758439456@g.us';
    const user1Jid = 'nattalia@s.whatsapp.net';
    const user2Jid = 'cristian@s.whatsapp.net';
    const botCleanJid = 'bot@s.whatsapp.net';

    const sentMessages: Array<{ jid: string; content: any }> = [];
    const mockSocket = {
      user: { id: 'bot:1@s.whatsapp.net' },
      readMessages: async () => {},
      sendPresenceUpdate: async () => {},
      sendMessage: async (jid: string, content: any) => {
        sentMessages.push({ jid, content });
        return { key: { id: `bot-msg-${sentMessages.length}`, remoteJid: jid } };
      }
    } as unknown as WASocket;

    const mockAiService = {
      generateGroupReply: async (_g: string, prompt: string) => `Respuesta a: ${prompt}`
    } as unknown as AIService;

    const mockCommandService = {
      isCommand: () => false,
      executeCommand: async () => ({ handled: false })
    } as any;

    const handler = new EventHandler({
      getSocket: () => mockSocket,
      messageRepo: msgRepo,
      mentionService: { recordMentions: () => {} } as any,
      statsRepo,
      commandService: mockCommandService,
      aiService: mockAiService,
      birthdayRepo,
      botCleanJid,
      userCooldownMs: 1000,
      groupCooldownMs: 5000
    });

    const msg1: WAMessage = {
      key: { remoteJid: groupJid, id: 'user-msg-1', fromMe: false, participant: user1Jid },
      message: {
        extendedTextMessage: {
          text: '@bot como estas?',
          contextInfo: { mentionedJid: [botCleanJid] }
        }
      },
      messageTimestamp: 1000,
      pushName: 'Nattalia'
    };

    const msg2: WAMessage = {
      key: { remoteJid: groupJid, id: 'user-msg-2', fromMe: false, participant: user2Jid },
      message: {
        extendedTextMessage: {
          text: '@bot recomendame una peli',
          contextInfo: { mentionedJid: [botCleanJid] }
        }
      },
      messageTimestamp: 1001,
      pushName: 'Cristian'
    };

    await handler.handleMessage(msg1);
    await handler.handleMessage(msg2);

    assert.strictEqual(sentMessages.length, 2);
    assert.match(sentMessages[0].content.text, /como estas\?/);
    assert.match(sentMessages[1].content.text, /recomendame una peli/);

    handler.dispose();
    db.close();
  });
});
