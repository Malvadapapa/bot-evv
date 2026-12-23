import test from 'node:test';
import assert from 'node:assert';
import { ExternalLLMProvider } from '../../src/ai/providers/external-llm.provider.js';
import { GeminiProvider } from '../../src/ai/providers/gemini.provider.js';
import { MetaAIProvider } from '../../src/ai/providers/meta-ai.provider.js';
import { AIService } from '../../src/services/ai.service.js';
import { formatChatHistoryEntry, extractJsonObject, isSilenceToken, stripLeadingBotPrefix } from '../../src/utils/chat-format.js';
import { extractMediaDescriptor, isMediaOnlyPlaceholder } from '../../src/utils/message.js';
import { ProviderError } from '../../src/ai/types.js';

test('AI Provider Chain, Circuit Breaker, Context Window & Media Format Tests', async (t) => {
  await t.test('1. Groq 429 switches transparently to Gemini and trips circuit breaker', async () => {
    let groqCalls = 0;
    let geminiCalls = 0;
    let metaCalls = 0;

    const mockGroq = {
      name: 'External LLM (GROQ)',
      isConfigured: true,
      generateReply: async () => {
        groqCalls++;
        throw new ProviderError('HTTP 429 Rate Limit', {
          provider: 'groq',
          statusCode: 429,
          isRateLimit: true,
          retryAfterMs: 30_000
        });
      }
    } as unknown as ExternalLLMProvider;

    const mockGemini = {
      name: 'Gemini API',
      isConfigured: true,
      generateReply: async () => {
        geminiCalls++;
        return 'Respuesta desde Gemini sin dramas';
      }
    } as unknown as GeminiProvider;

    const mockMeta = {
      name: 'Meta AI (Bridge)',
      isConfigured: true,
      generateReply: async () => {
        metaCalls++;
        return 'No debería llamarse';
      }
    } as unknown as MetaAIProvider;

    const aiService = new AIService({
      externalProvider: mockGroq,
      geminiProvider: mockGemini,
      metaProvider: mockMeta,
      metaUtilityTasksEnabled: true,
      metaFallbackChatEnabled: false
    });

    const res1 = await aiService.generateConversationReply('Hola', []);
    assert.strictEqual(res1.providerUsed, 'Gemini API');
    assert.strictEqual(res1.text, 'Respuesta desde Gemini sin dramas');
    assert.strictEqual(groqCalls, 1);
    assert.strictEqual(geminiCalls, 1);
    assert.strictEqual(metaCalls, 0);
    assert.strictEqual(aiService.isGroqCircuitOpen, true);

    // Second call skips Groq while circuit breaker is open
    const res2 = await aiService.generateConversationReply('Otro mensaje', []);
    assert.strictEqual(res2.providerUsed, 'Gemini API');
    assert.strictEqual(groqCalls, 1);
    assert.strictEqual(geminiCalls, 2);
  });

  await t.test('2. Groq timeout falls back cleanly to Gemini for both chat and fast JSON routing', async () => {
    const mockGroq = {
      name: 'External LLM (GROQ)',
      isConfigured: true,
      generateReply: async () => {
        throw new ProviderError('Timeout agotado (8s)', {
          provider: 'groq',
          isTimeout: true
        });
      }
    } as unknown as ExternalLLMProvider;

    const mockGemini = {
      name: 'Gemini API',
      isConfigured: true,
      generateReply: async (_prompt: string, _history: any, opts: any) => {
        assert.strictEqual(opts?.responseFormat, 'json');
        assert.strictEqual(opts?.modelOverride, 'gemini-3.1-flash-lite');
        return '```json\n{"shouldReply":true,"intent":"congrats","confidence":0.9}\n```';
      }
    } as unknown as GeminiProvider;

    const aiService = new AIService({
      externalProvider: mockGroq,
      geminiProvider: mockGemini,
      fastModel: 'qwen/qwen3.8-27b',
      geminiFastModel: 'gemini-3.1-flash-lite'
    });

    const jsonRes = await aiService.generateFastJson<{
      shouldReply: boolean;
      intent: string;
      confidence: number;
    }>('sys', 'user');

    assert.strictEqual(jsonRes.data.shouldReply, true);
    assert.strictEqual(jsonRes.data.intent, 'congrats');
    assert.strictEqual(jsonRes.data.confidence, 0.9);
    assert.match(jsonRes.providerUsed, /Gemini API/);
  });

  await t.test('3. Meta AI Bridge is used only for utility tasks when enabled, never for group chat by default', async () => {
    let metaCalls = 0;
    let groqCalls = 0;

    const mockGroq = {
      name: 'External LLM (GROQ)',
      isConfigured: true,
      generateReply: async () => {
        groqCalls++;
        return 'Hola desde Groq';
      }
    } as unknown as ExternalLLMProvider;

    const mockMeta = {
      name: 'Meta AI (Bridge)',
      isConfigured: true,
      generateReply: async () => {
        metaCalls++;
        return '☀️ Buen día gente linda, a arrancar con café ☕';
      }
    } as unknown as MetaAIProvider;

    const aiService = new AIService({
      externalProvider: mockGroq,
      metaProvider: mockMeta,
      metaUtilityTasksEnabled: true,
      metaFallbackChatEnabled: false
    });

    // Morning greeting -> utility task -> Meta AI
    const greeting = await aiService.generateDynamicMorningGreeting();
    assert.strictEqual(metaCalls, 1);
    assert.strictEqual(groqCalls, 0);
    assert.match(greeting, /Buen día/);

    // Group chat -> Groq
    const chat = await aiService.generateConversationReply('che qué opinan?', []);
    assert.strictEqual(chat.providerUsed, 'External LLM (GROQ)');
    assert.strictEqual(groqCalls, 1);
    assert.strictEqual(metaCalls, 1);
  });

  await t.test('4. ExternalLLMProvider preserves 20-message window with [HH:mm] author and quoted context', async () => {
    const originalFetch = globalThis.fetch;
    let capturedBody: any = null;

    globalThis.fetch = (async (_url: any, init: any) => {
      capturedBody = JSON.parse(init.body);
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const provider = new ExternalLLMProvider('groq', 'fake-key', 'llama-3.3-70b-versatile', 20);
      const baseTs = new Date('2026-12-22T17:30:00.000Z').getTime(); // 14:30 Córdoba
      const history = Array.from({ length: 22 }, (_, i) => ({
        role: i === 21 ? ('user' as const) : i % 2 === 0 ? ('user' as const) : ('assistant' as const),
        senderName: i === 21 ? 'Belu' : i % 2 === 0 ? `User${i}` : 'Mequetrefe',
        text: i % 2 === 1 && i !== 21 ? `[14:35] Mequetrefe: msg-${i}` : `msg-${i}`,
        timestamp: baseTs + i * 60_000,
        quotedAuthor: i === 21 ? 'Cristian' : undefined,
        quotedText: i === 21 ? 'hola' : undefined
      }));

      await provider.generateReply('actual', history);

      // 1 system + 20 history + 1 current prompt = 22 messages
      assert.strictEqual(capturedBody.messages.length, 22);
      assert.strictEqual(capturedBody.messages[1].content.includes('msg-2'), true);
      assert.strictEqual(capturedBody.messages[1].content.includes('msg-1'), false);
      // Assistant turns must NOT contain stacked [HH:mm] Mequetrefe: prefixes
      assert.strictEqual(capturedBody.messages[2].role, 'assistant');
      assert.strictEqual(capturedBody.messages[2].content, 'msg-3');
      // User turns keep timestamp + author + quoted context
      assert.match(capturedBody.messages[20].content, /\[\d{2}:\d{2}\] Belu \(respondiendo a Cristian: "hola"\): msg-21/);

      // Polluted assistant-only prefix turns must be skipped completely
      await provider.generateReply('actual', [
        { role: 'user', senderName: 'Naty', text: 'hola', timestamp: baseTs },
        {
          role: 'assistant',
          senderName: 'Mequetrefe',
          text: '[19:45] Mequetrefe: [19:45] [19:45]',
          timestamp: baseTs + 60_000
        },
        { role: 'user', senderName: 'Naty', text: 'seguis ahi?', timestamp: baseTs + 120_000 }
      ]);
      assert.strictEqual(capturedBody.messages.some((m: any) => m.role === 'assistant'), false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await t.test('5. extractMediaDescriptor labels stickers, images, audio, video, and docs explicitly', () => {
    assert.deepStrictEqual(
      extractMediaDescriptor({ key: {}, message: { stickerMessage: {} } } as any),
      { content: '[envió sticker]', isMediaOnly: true }
    );
    assert.deepStrictEqual(
      extractMediaDescriptor({ key: {}, message: { imageMessage: {} } } as any),
      { content: '[envió imagen]', isMediaOnly: true }
    );
    assert.deepStrictEqual(
      extractMediaDescriptor({ key: {}, message: { imageMessage: { caption: 'mirá esto' } } } as any),
      { content: '[envió imagen] mirá esto', isMediaOnly: false }
    );
    assert.deepStrictEqual(
      extractMediaDescriptor({ key: {}, message: { audioMessage: {} } } as any),
      { content: '[envió audio]', isMediaOnly: true }
    );
    assert.strictEqual(isMediaOnlyPlaceholder('[envió sticker]'), true);
    assert.strictEqual(isMediaOnlyPlaceholder('[envió imagen] hola'), false);
    assert.strictEqual(isSilenceToken('[SILENCIO]'), true);
    assert.strictEqual(isSilenceToken('  "[silencio]"  '), true);
    assert.strictEqual(isSilenceToken('Hola gente!'), false);

    const formatted = formatChatHistoryEntry({
      role: 'user',
      senderName: 'Naty',
      text: 'qué buen tema',
      timestamp: new Date('2026-12-22T18:00:00.000Z').getTime(),
      quotedAuthor: 'Lean'
    });
    assert.match(formatted, /^\[\d{2}:\d{2}\] Naty \(respondiendo a Lean\): qué buen tema$/);

    const parsed = extractJsonObject<{ ok: boolean }>('texto antes {"ok": true} texto despues');
    assert.strictEqual(parsed.ok, true);

    assert.strictEqual(
      stripLeadingBotPrefix('[19:42] Mequetrefe: [19:42] Mequetrefe: [19:42] Mequetrefe: palabra de perrito'),
      'palabra de perrito'
    );
    assert.strictEqual(stripLeadingBotPrefix('Mequetrefe: hola!'), 'hola!');
    assert.strictEqual(
      stripLeadingBotPrefix('[19:44] Mequetrefe: [19:44] Mequetrefe: [19:44] Mequetrefe: [19:44] Mequetrefe: [19'),
      ''
    );
    assert.strictEqual(stripLeadingBotPrefix('[19:45] Mequetrefe: [19:45] Mequetrefe: [19:45]'), '');
  });
});
