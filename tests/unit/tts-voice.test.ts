import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSecMsGecV2, formatEdgeVoiceName } from '../../src/services/edge-tts.client.js';
import {
  sanitizeTextForTts,
  TtsService,
  EDGE_SPANISH_VOICES,
  VOICE_FX_CATALOG
} from '../../src/services/tts.service.js';
import {
  getQuotedContext,
  isIncomingAudioMessage,
  getAudioDurationSeconds
} from '../../src/utils/message.js';
import { Database } from '../../src/database/db.js';
import { MessageRepository } from '../../src/database/repositories/message.repository.js';
import { MentionRepository } from '../../src/database/repositories/mention.repository.js';
import { StatisticsRepository } from '../../src/database/repositories/statistics.repository.js';
import { SummaryRepository } from '../../src/database/repositories/summary.repository.js';
import { BirthdayRepository } from '../../src/database/repositories/birthday.repository.js';
import { JobExecutionRepository } from '../../src/database/repositories/job-execution.repository.js';
import { MentionService } from '../../src/services/mention.service.js';
import { SummaryService } from '../../src/services/summary.service.js';
import { ContextMarkerService } from '../../src/services/context-marker.service.js';
import { BirthdayService } from '../../src/services/birthday.service.js';
import { StatisticsService } from '../../src/services/statistics.service.js';
import { CommandService } from '../../src/services/command.service.js';
import { AIService } from '../../src/services/ai.service.js';
import { EventHandler } from '../../src/bot/event-handler.js';
import { StatusServer } from '../../src/server/status-server.js';
import { CURRENT_VERSION } from '../../src/config/changelog.js';

test('WhatsApp Voice Notes (Edge Neural TTS, Vivepop Filters, Audio Context & Dashboard)', async (t) => {
  await t.test('1. generateSecMsGecV2 matches exact Edge v2 token format and Vivepop Python output', () => {
    const token = generateSecMsGecV2(1766530000);
    assert.match(token, /^[0-9A-F]{16}-[0-9A-F]{64}$/);
    assert.equal(
      token,
      '860630124392D133-BADB09B4D1D777BBA2DF5FAB786ECF2308191B550840E0B027B7B053FAD1FC02'
    );
    assert.equal(
      formatEdgeVoiceName('es-AR-ElenaNeural'),
      'Microsoft Server Speech Text to Speech Voice (es-AR, ElenaNeural)'
    );
    assert.equal(EDGE_SPANISH_VOICES.length, 20);
    assert.ok(EDGE_SPANISH_VOICES.some((v) => v.id === 'en-US-AndrewMultilingualNeural'));
    assert.ok(EDGE_SPANISH_VOICES.some((v) => v.id === 'es-UY-MateoNeural'));
    assert.equal(VOICE_FX_CATALOG.length, 6);
  });

  await t.test('2. sanitizeTextForTts strips markdown, URLs, numeric mentions, emojis, and enforces maxChars', () => {
    const raw = 'Hola *banda* 🐶 mirá https://example.com @5493510000000 qué _bueno_ está esto!!';
    const cleaned = sanitizeTextForTts(raw, 200);
    assert.equal(cleaned, 'Hola banda mirá qué bueno está esto!!');

    const long = sanitizeTextForTts('palabra '.repeat(80), 90);
    assert.ok(long.length <= 90);
  });

  await t.test('3. getQuotedContext & audio helpers work on incoming audioMessage', () => {
    const fakeAudioMsg: any = {
      key: { id: 'm1', remoteJid: '123@g.us', participant: '549111@s.whatsapp.net' },
      message: {
        audioMessage: {
          seconds: 12,
          ptt: true,
          contextInfo: {
            participant: '5493515554241@s.whatsapp.net',
            stanzaId: 'bot-prev-1',
            quotedMessage: { conversation: 'Hola!' }
          }
        }
      }
    };

    assert.equal(isIncomingAudioMessage(fakeAudioMsg), true);
    assert.equal(getAudioDurationSeconds(fakeAudioMsg), 12);
    const quoted = getQuotedContext(fakeAudioMsg);
    assert.ok(quoted);
    assert.equal(quoted.participant, '5493515554241@s.whatsapp.net');
    assert.equal(quoted.stanzaId, 'bot-prev-1');
  });

  await t.test('4. CommandService /voz returns replyAudioText and EventHandler sends PTT or falls back to text', async () => {
    const db = Database.createInMemory();
    const msgRepo = new MessageRepository(db);
    const mentionRepo = new MentionRepository(db);
    const statsRepo = new StatisticsRepository(db);
    const summaryRepo = new SummaryRepository(db);
    const bdayRepo = new BirthdayRepository(db);
    const jobRepo = new JobExecutionRepository(db);

    const mockAi = {
      hasExternalProvider: true,
      generateGroupReply: async () => 'Todo joya papá, acá estamos!'
    } as unknown as AIService;

    const cmdService = new CommandService(
      new SummaryService(summaryRepo, msgRepo, mockAi),
      new MentionService(mentionRepo),
      new ContextMarkerService(mentionRepo, msgRepo),
      new BirthdayService(bdayRepo, jobRepo, mockAi, msgRepo),
      new StatisticsService(statsRepo)
    );

    const res = await cmdService.executeCommand('123@g.us', 'user@s.whatsapp.net', 'Cris', '/voz hola banda');
    assert.equal(res.handled, true);
    assert.equal(res.replyAudioText, 'hola banda');

    // Mock TtsService returning a fake OGG buffer
    const sentPayloads: any[] = [];
    const fakeSock: any = {
      user: { id: '5493515554241:1@s.whatsapp.net' },
      readMessages: async () => {},
      sendPresenceUpdate: async () => {},
      sendMessage: async (_jid: string, content: any) => {
        sentPayloads.push(content);
        return { key: { id: `sent-${sentPayloads.length}` } };
      }
    };

    const fakeTts = {
      isEnabled: true,
      getConfig: () => ({
        voiceEnabled: true,
        voiceId: 'es-AR-TomasNeural',
        voiceFx: 'natural',
        voiceRate: 1.0,
        voicePitchHz: 0,
        voiceReplyToAudio: true,
        voiceTranscribeIncoming: false,
        voiceAllowExplicitRequest: true,
        voiceRandomChancePct: 0,
        voiceMaxChars: 420,
        voiceAllowPaidApi: false,
        voiceAdminBypassQuota: true
      }),
      synthesizeWhatsAppVoiceNote: async () => ({
        oggBuffer: Buffer.from('OggS-fake-opus-data'),
        cleanText: 'hola banda',
        voiceId: 'es-AR-TomasNeural',
        voiceFx: 'natural'
      })
    } as unknown as TtsService;

    const handler = new EventHandler({
      getSocket: () => fakeSock,
      messageRepo: msgRepo,
      mentionService: new MentionService(mentionRepo),
      statsRepo,
      commandService: cmdService,
      aiService: mockAi,
      ttsService: fakeTts,
      userCooldownMs: 0,
      groupCooldownMs: 0
    });

    // Normal text mention -> stays text
    await handler.handleMessage({
      key: { id: 't1', remoteJid: '123@g.us', participant: 'u1@s.whatsapp.net' },
      pushName: 'Cris',
      message: { conversation: '@Mequetrefe cómo andás?' }
    } as any);
    assert.equal(sentPayloads[0].text, 'Todo joya papá, acá estamos!');
    assert.equal(sentPayloads[0].audio, undefined);

    // Explicit audio ask -> sends PTT OGG/Opus
    await handler.handleMessage({
      key: { id: 't2', remoteJid: '123@g.us', participant: 'u1@s.whatsapp.net' },
      pushName: 'Cris',
      message: { conversation: '@Mequetrefe decime hola en audio' }
    } as any);
    assert.equal(sentPayloads[1].ptt, true);
    assert.equal(sentPayloads[1].mimetype, 'audio/ogg; codecs=opus');
    assert.ok(Buffer.isBuffer(sentPayloads[1].audio));

    // If TTS throws -> gracefully falls back to text
    (fakeTts as any).synthesizeWhatsAppVoiceNote = async () => {
      throw new Error('TTS offline');
    };
    await handler.handleMessage({
      key: { id: 't3', remoteJid: '123@g.us', participant: 'u1@s.whatsapp.net' },
      pushName: 'Cris',
      message: { conversation: '/voz probando fallback' }
    } as any);
    assert.equal(sentPayloads[2].text, 'probando fallback');
  });

  await t.test('5. StatusServer protects /api/tts/preview with 401 and returns audio/ogg with valid token', async () => {
    const token = 'voice-test-token-456';
    const fakeOgg = Buffer.from('OggS' + 'x'.repeat(120));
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
        voiceEnabled: true,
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
      previewTts: async () => fakeOgg
    });

    const started = await server.start();
    assert.ok(started);
    const baseUrl = `http://127.0.0.1:${started!.port}`;
    try {
      const unauth = await fetch(`${baseUrl}/api/tts/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'hola' })
      });
      assert.equal(unauth.status, 401);

      const ok = await fetch(`${baseUrl}/api/tts/preview`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'hola banda', voiceFx: 'robot' })
      });
      assert.equal(ok.status, 200);
      assert.equal(ok.headers.get('content-type'), 'audio/ogg');
      const arr = Buffer.from(await ok.arrayBuffer());
      assert.equal(arr.subarray(0, 4).toString('ascii'), 'OggS');

      const htmlRes = await fetch(`${baseUrl}/`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'text/html' }
      });
      const html = await htmlRes.text();
      assert.ok(html.includes('nav-voice'));
      assert.ok(html.includes('voice-fx-grid'));
      assert.ok(html.includes('voiceAllowPaidApi'));
      assert.ok(html.includes('voiceAdminBypassQuota'));
      assert.ok(html.includes(`id="header-version-badge" class="version-pill" style="margin-left:4px;">v${CURRENT_VERSION.version}<`));
      assert.ok(html.includes(`id="top-version-badge" class="version-pill">v${CURRENT_VERSION.version}<`));

      const stRes = await fetch(`${baseUrl}/status?format=json`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
      });
      const stData = (await stRes.json()) as any;
      assert.equal(stData.version, CURRENT_VERSION.version);
    } finally {
      await server.stop();
    }
  });

  await t.test('6. Quota-aware audio falls back to text on paid API unless allowed or Admin bypasses', async () => {
    const db = Database.createInMemory();
    const msgRepo = new MessageRepository(db);
    const mentionRepo = new MentionRepository(db);
    const statsRepo = new StatisticsRepository(db);
    const summaryRepo = new SummaryRepository(db);
    const bdayRepo = new BirthdayRepository(db);
    const jobRepo = new JobExecutionRepository(db);

    const mockAiPaid = {
      hasExternalProvider: true,
      isFreeApiAvailable: () => false,
      generateGroupReplyWithMeta: async () => ({
        text: 'Respuesta via Gemini pago',
        providerUsed: 'Gemini API',
        isPaidProvider: true
      }),
      generateGroupReply: async () => 'Respuesta via Gemini pago'
    } as unknown as AIService;

    const cmdService = new CommandService(
      new SummaryService(summaryRepo, msgRepo, mockAiPaid),
      new MentionService(mentionRepo),
      new ContextMarkerService(mentionRepo, msgRepo),
      new BirthdayService(bdayRepo, jobRepo, mockAiPaid, msgRepo),
      new StatisticsService(statsRepo),
      undefined,
      undefined,
      undefined,
      mockAiPaid,
      '5493519999999' // Admin suffix
    );

    const sent: any[] = [];
    const fakeSock: any = {
      user: { id: '5493515554241:1@s.whatsapp.net' },
      readMessages: async () => {},
      sendPresenceUpdate: async () => {},
      sendMessage: async (_jid: string, content: any) => {
        sent.push(content);
        return { key: { id: `q-${sent.length}` } };
      }
    };

    const ttsCfg: any = {
      voiceEnabled: true,
      voiceId: 'es-AR-TomasNeural',
      voiceFx: 'natural',
      voiceRate: 1.0,
      voicePitchHz: 0,
      voiceReplyToAudio: true,
      voiceTranscribeIncoming: false,
      voiceAllowExplicitRequest: true,
      voiceRandomChancePct: 0,
      voiceMaxChars: 420,
      voiceAllowPaidApi: false,
      voiceAdminBypassQuota: true
    };
    const fakeTts = {
      isEnabled: true,
      getConfig: () => ({ ...ttsCfg }),
      synthesizeWhatsAppVoiceNote: async () => ({
        oggBuffer: Buffer.from('OggS-fake-opus'),
        cleanText: 'ok',
        voiceId: 'es-AR-TomasNeural',
        voiceFx: 'natural'
      })
    } as unknown as TtsService;

    const handler = new EventHandler({
      getSocket: () => fakeSock,
      messageRepo: msgRepo,
      mentionService: new MentionService(mentionRepo),
      statsRepo,
      commandService: cmdService,
      aiService: mockAiPaid,
      ttsService: fakeTts,
      userCooldownMs: 0,
      groupCooldownMs: 0
    });

    // Non-admin asks in audio while on paid API + voiceAllowPaidApi=false -> TEXT!
    await handler.handleMessage({
      key: { id: 'q1', remoteJid: '123@g.us', participant: '5493511111111@s.whatsapp.net' },
      pushName: 'Amigo',
      message: { conversation: '@Mequetrefe decime hola en audio' }
    } as any);
    assert.equal(sent[0].text, 'Respuesta via Gemini pago');
    assert.equal(sent[0].audio, undefined);

    // Admin asks in audio while on paid API + voiceAdminBypassQuota=true -> PTT AUDIO!
    await handler.handleMessage({
      key: { id: 'q2', remoteJid: '123@g.us', participant: '5493519999999@s.whatsapp.net' },
      pushName: 'Cristian',
      message: { conversation: '@Mequetrefe decime hola en audio' }
    } as any);
    assert.equal(sent[1].ptt, true);
    assert.equal(sent[1].mimetype, 'audio/ogg; codecs=opus');

    // Now enable voiceAllowPaidApi=true -> Non-admin also gets PTT AUDIO!
    ttsCfg.voiceAllowPaidApi = true;
    await handler.handleMessage({
      key: { id: 'q3', remoteJid: '123@g.us', participant: '5493512222222@s.whatsapp.net' },
      pushName: 'Belu',
      message: { conversation: '@Mequetrefe decime hola en audio' }
    } as any);
    assert.equal(sent[2].ptt, true);
    assert.equal(sent[2].mimetype, 'audio/ogg; codecs=opus');
  });
});
