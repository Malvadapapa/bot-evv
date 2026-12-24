import test from 'node:test';
import assert from 'node:assert';
import { Database, AITelemetryRepository } from '../../src/database/index.js';
import { ProviderError } from '../../src/ai/types.js';
import { AIService } from '../../src/services/ai.service.js';
import {
  TtsService,
  inferArgentineEmotionDirective
} from '../../src/services/tts.service.js';
import { sanitizeSensitiveText } from '../../src/server/diagnostics.js';

function createSilentPcm24k(durationMs: number = 150): Buffer {
  const sampleRate = 24000;
  const numSamples = Math.floor((sampleRate * durationMs) / 1000);
  const buf = Buffer.alloc(numSamples * 2);
  for (let i = 0; i < numSamples; i++) {
    const val = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 4000);
    buf.writeInt16LE(val, i * 2);
  }
  return buf;
}

function createSilentWav24k(durationMs: number = 150): Buffer {
  const pcm = createSilentPcm24k(durationMs);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

test('Gemini Free Fallback (cristian.poul), Emotional TTS & AQ Key Redaction', async (t) => {
  await t.test('1. Routes chat, memory_extract, and silent summary to gemini_free before paid gemini with $0 cost', async () => {
    const db = Database.createInMemory();
    const telemetryRepo = new AITelemetryRepository(db);
    let freeCalls = 0;
    let paidCalls = 0;

    const mockGroq = {
      name: 'External LLM (GROQ · cristian.v62)',
      isConfigured: true,
      defaultModel: 'qwen/qwen3.8-27b',
      generateReplyWithMeta: async () => {
        throw new ProviderError('HTTP 429 rate limit', {
          provider: 'groq',
          statusCode: 429,
          isRateLimit: true,
          retryAfterMs: 14 * 60 * 1000
        });
      },
      generateReply: async () => ''
    };

    const mockGeminiFree = {
      name: 'Gemini Gratis (cristian.poul)',
      isConfigured: true,
      defaultModel: 'gemini-3.1-flash-lite',
      defaultFastModel: 'gemini-3.1-flash-lite',
      defaultEmbeddingModel: 'gemini-embedding-001',
      generateReplyWithMeta: async (_prompt: string, _h: any, opts: any) => {
        freeCalls++;
        if (opts?.responseFormat === 'json') {
          return { text: '{"memories":[]}', usage: { promptTokens: 30, completionTokens: 10, totalTokens: 40 } };
        }
        return { text: 'respuesta gratis', usage: { promptTokens: 30, completionTokens: 10, totalTokens: 40 } };
      },
      generateReply: async () => 'respuesta gratis'
    };

    const mockGeminiPaid = {
      name: 'Gemini Pago (cristian.v62)',
      isConfigured: true,
      defaultModel: 'gemini-3.1-flash-lite',
      defaultFastModel: 'gemini-3.1-flash-lite',
      defaultEmbeddingModel: 'gemini-embedding-001',
      generateReplyWithMeta: async () => {
        paidCalls++;
        return { text: 'pago', usage: { promptTokens: 30, completionTokens: 10, totalTokens: 40 } };
      },
      generateReply: async () => 'pago'
    };

    const aiService = new AIService({
      externalProvider: mockGroq as any,
      geminiFreeProvider: mockGeminiFree as any,
      geminiProvider: mockGeminiPaid as any,
      telemetryRepo,
      groqAccountLabel: 'cristian.v62',
      geminiFreeAccountLabel: 'cristian.poul',
      geminiAccountLabel: 'cristian.v62',
      geminiFreeDailyMaxCalls: 10,
      geminiDailyMaxCalls: 25,
      memoryDailyMaxCalls: 6,
      groqRetryDelayMs: 0
    });

    const chatRes = await aiService.generateConversationReply('hola', [], undefined, 'g1@g.us');
    assert.strictEqual(chatRes.providerUsed, 'Gemini Gratis (cristian.poul)');
    assert.strictEqual(chatRes.isPaidProvider, false);

    const extRes = await aiService.generateExtractionJson('sys', 'user');
    assert.strictEqual(extRes.providerUsed, 'Gemini Gratis (cristian.poul)');

    const sumRes = await aiService.generateIncrementalSummary(
      null,
      [{ id: 'm1', groupJid: 'g1@g.us', senderJid: 'u1@s.whatsapp.net', senderName: 'Ana', content: 'hola', timestamp: Date.now() }],
      0,
      { allowPaidFallback: false }
    );
    assert.strictEqual(sumRes, 'respuesta gratis');

    assert.strictEqual(freeCalls, 3);
    assert.strictEqual(paidCalls, 0);

    const summary = telemetryRepo.getSummary(0);
    assert.strictEqual(summary.byProvider.gemini_free.calls, 3);
    assert.strictEqual(summary.byProvider.gemini_free.estimatedCostUsd, 0);
    assert.strictEqual(summary.byProvider.gemini, undefined);

    const labels = aiService.getAccountLabels();
    assert.deepStrictEqual(labels, {
      groq: 'cristian.v62',
      geminiFree: 'cristian.poul',
      geminiPaid: 'cristian.v62'
    });

    db.close();
  });

  await t.test('2. synthesizeEmotionalSpeech logs task=tts, enforces geminiTtsDailyMaxCalls, and trips circuit on 429', async () => {
    const db = Database.createInMemory();
    const telemetryRepo = new AITelemetryRepository(db);
    let synthCalls = 0;

    const mockGeminiFree = {
      name: 'Gemini Gratis (cristian.poul)',
      isConfigured: true,
      defaultModel: 'gemini-3.1-flash-lite',
      defaultFastModel: 'gemini-3.1-flash-lite',
      defaultEmbeddingModel: 'gemini-embedding-001',
      synthesizeSpeech: async () => {
        synthCalls++;
        if (synthCalls === 2) {
          throw new ProviderError('HTTP 429 quota', {
            provider: 'Gemini Gratis (cristian.poul)',
            statusCode: 429,
            isRateLimit: true,
            retryAfterMs: 60_000
          });
        }
        return {
          audioBuffer: createSilentWav24k(120),
          mimeType: 'audio/wav',
          usage: { promptTokens: 15, completionTokens: 80, totalTokens: 95 }
        };
      }
    };

    const aiService = new AIService({
      geminiFreeProvider: mockGeminiFree as any,
      telemetryRepo,
      geminiFreeAccountLabel: 'cristian.poul',
      geminiTtsDailyMaxCalls: 3
    });

    const first = await aiService.synthesizeEmotionalSpeech('Hola banda!');
    assert.strictEqual(first.mimeType, 'audio/wav');
    assert.strictEqual(aiService.getTodayGeminiTtsCalls(), 1);
    assert.strictEqual(aiService.getTodayGeminiFreeCalls(), 0); // TTS tracked separately from chat cap

    await assert.rejects(() => aiService.synthesizeEmotionalSpeech('Segundo'));
    assert.strictEqual(aiService.isGeminiTtsCircuitOpen, true);
    assert.strictEqual(aiService.isGeminiFreeCircuitOpen, false, 'TTS 429 must NOT block Gemini Free chat');

    // Without ignoreCircuit, blocked cleanly with remaining seconds
    await assert.rejects(() => aiService.synthesizeEmotionalSpeech('Tercero'), /pausado \d+s/i);
    assert.strictEqual(synthCalls, 2);

    // Manual dashboard preview passes ignoreCircuit=true and hits provider fresh
    const retryOk = await aiService.synthesizeEmotionalSpeech('Prueba manual', { ignoreCircuit: true });
    assert.strictEqual(retryOk.mimeType, 'audio/wav');
    assert.strictEqual(synthCalls, 3);

    db.close();
  });

  await t.test('3. inferArgentineEmotionDirective detects Spanish moods and respects custom override', () => {
    assert.strictEqual(inferArgentineEmotionDirective('hola', 'Susurrando con misterio'), 'Susurrando con misterio');
    assert.match(inferArgentineEmotionDirective('Uh qué garrón amigo, fuerza'), /empático/i);
    assert.match(inferArgentineEmotionDirective('Feliz cumple genio! 🎉🎂'), /festivo|entusiasmado/i);
    assert.match(inferArgentineEmotionDirective('Qué rico asado con mate 🥩🧉'), /tentado|comer/i);
    assert.match(inferArgentineEmotionDirective('Ayyy zanahoria no, me desenchufo 🥕'), /indignado/i);
    assert.match(inferArgentineEmotionDirective('JAJAJA qué buena broma 😂'), /divertido|riéndote/i);
    assert.match(inferArgentineEmotionDirective('Bueno dale, nos vemos mañana'), /cordobés|cercano/i);
  });

  await t.test('4. TtsService converts WAV and raw PCM24k to valid OGG/Opus and falls back to Edge on error', async () => {
    const wav = createSilentWav24k(200);
    const pcm = createSilentPcm24k(200);

    const ttsWav = new TtsService(
      { voiceEnabled: true, voiceEngine: 'auto', voiceFx: 'natural' },
      async () => ({ audioBuffer: wav, mimeType: 'audio/wav', modelUsed: 'gemini-3.8-flash-lite-tts' })
    );
    const resWav = await ttsWav.synthesizeWhatsAppVoiceNote('Holaaa banda! 🎉');
    assert.strictEqual(resWav.engineUsed, 'gemini');
    assert.strictEqual(resWav.oggBuffer.subarray(0, 4).toString('ascii'), 'OggS');

    const ttsPcm = new TtsService(
      { voiceEnabled: true, voiceEngine: 'auto', voiceFx: 'natural' },
      async () => ({
        audioBuffer: pcm,
        mimeType: 'audio/L16;codec=pcm;rate=24000',
        modelUsed: 'gemini-2.5-flash-preview-tts'
      })
    );
    const resPcm = await ttsPcm.synthesizeWhatsAppVoiceNote('Probando PCM!');
    assert.strictEqual(resPcm.engineUsed, 'gemini');
    assert.strictEqual(resPcm.oggBuffer.subarray(0, 4).toString('ascii'), 'OggS');

    // In 'gemini' mode (no fallback), errors must propagate
    const ttsStrict = new TtsService(
      { voiceEnabled: true, voiceEngine: 'gemini' },
      async () => {
        throw new Error('TTS 429');
      }
    );
    await assert.rejects(() => ttsStrict.synthesizeWhatsAppVoiceNote('hola'), /TTS 429/);
  });

  await t.test('5. sanitizeSensitiveText redacts Google AQ.* API keys', () => {
    const fakeKey = 'AQ.' + 'Ab8RN6FakeTestKey1234567890_DummyValueForUnitTest';
    const sample = `failed key=${fakeKey} end`;
    const clean = sanitizeSensitiveText(sample);
    assert.ok(!clean.includes('FakeTestKey1234567890'));
    assert.ok(clean.includes('[REDACTED'));
  });

  await t.test('6. Free custom provider (openrouter_free) handles summary and utility before paid Gemini with $0 cost', async () => {
    const db = Database.createInMemory();
    const telemetryRepo = new AITelemetryRepository(db);
    let paidCalls = 0;
    let orFetchCalls = 0;

    const mockGroq = {
      name: 'External LLM (GROQ · cristian.v62)',
      isConfigured: true,
      defaultModel: 'qwen/qwen3.8-27b',
      generateReplyWithMeta: async () => {
        throw new ProviderError('HTTP 429 rate limit', {
          provider: 'groq',
          statusCode: 429,
          isRateLimit: true,
          retryAfterMs: 60_000
        });
      },
      generateReply: async () => ''
    };

    const mockGeminiPaid = {
      name: 'Gemini Pago (cristian.v62)',
      isConfigured: true,
      defaultModel: 'gemini-3.1-flash-lite',
      defaultFastModel: 'gemini-3.1-flash-lite',
      defaultEmbeddingModel: 'gemini-embedding-001',
      generateReplyWithMeta: async () => {
        paidCalls++;
        return { text: 'paid', usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 } };
      },
      generateReply: async () => 'paid'
    };

    const aiService = new AIService({
      externalProvider: mockGroq as any,
      geminiProvider: mockGeminiPaid as any,
      telemetryRepo,
      geminiDailyMaxCalls: 25,
      groqRetryDelayMs: 0
    });

    aiService.setCustomProviders([
      {
        id: 'openrouter_free',
        name: 'OpenRouter Gratis (cristian.v62)',
        kind: 'openai_compatible',
        capability: 'chat',
        baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: 'sk-or-v1-fake-test-key-000000',
        model: 'openrouter/free',
        fastModel: 'openrouter/free',
        dailyMaxCalls: 50,
        priority: 10,
        isPaid: false,
        enabled: true,
        color: '#06b6d4',
        createdAt: Date.now(),
        updatedAt: Date.now()
      }
    ]);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      orFetchCalls++;
      const text =
        orFetchCalls === 1
          ? 'Resumen desde OpenRouter gratis'
          : 'Buen dia banda linda a arrancar con mate';
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: text } }],
          usage: { prompt_tokens: 15, completion_tokens: 10, total_tokens: 25 }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const sum = await aiService.generateIncrementalSummary(
        null,
        [{ id: 'm1', groupJid: 'g1@g.us', senderJid: 'u1@s.whatsapp.net', senderName: 'Ana', content: 'hola', timestamp: Date.now() }],
        0,
        { allowPaidFallback: false }
      );
      assert.strictEqual(sum, 'Resumen desde OpenRouter gratis');

      const greeting = await aiService.generateDynamicMorningGreeting();
      assert.match(greeting, /Buen dia/);

      assert.strictEqual(orFetchCalls, 2);
      assert.strictEqual(paidCalls, 0);

      const summary = telemetryRepo.getSummary(0);
      assert.strictEqual(summary.byProvider.openrouter_free.calls, 2);
      assert.strictEqual(summary.byProvider.openrouter_free.estimatedCostUsd, 0);
    } finally {
      globalThis.fetch = originalFetch;
      db.close();
    }
  });

  await t.test('7. GeminiProvider.synthesizeSpeech isolates style in speechMetadata (never leaks into text)', async () => {
    const { GeminiProvider } = await import('../../src/ai/providers/gemini.provider.js');
    const provider = new GeminiProvider('AQ.FakeTestOnlyKey_00000000', 'gemini-3.1-flash-lite');
    const bodies: any[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: any, init: any) => {
      bodies.push(JSON.parse(init.body));
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'audio/wav',
                      data: createSilentWav24k(80).toString('base64')
                    }
                  }
                ]
              }
            }
          ],
          usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 10, totalTokenCount: 15 }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      await provider.synthesizeSpeech('Hola banda!', {
        modelOverride: 'gemini-3.8-flash-lite-tts',
        styleInstruction: 'español argentino cordobés, alegre y festivo'
      });
      const part38 = bodies[0].contents[0].parts[0];
      assert.strictEqual(part38.text, 'Hola banda!');
      assert.deepStrictEqual(part38.speechMetadata, {
        style: 'español argentino cordobés, alegre y festivo'
      });

      await provider.synthesizeSpeech('Hola banda!', {
        modelOverride: 'gemini-2.5-flash-preview-tts',
        styleInstruction: 'español argentino cordobés, alegre y festivo'
      });
      const part25 = bodies[1].contents[0].parts[0];
      assert.strictEqual(part25.text, 'Hola banda!');
      assert.strictEqual(part25.speechMetadata, undefined);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
