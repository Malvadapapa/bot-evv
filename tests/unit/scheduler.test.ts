import test from 'node:test';
import assert from 'node:assert';
import {
  Database,
  SummaryRepository,
  MessageRepository,
  BirthdayRepository,
  StatisticsRepository,
  NewsRepository,
  JobExecutionRepository,
  GuardrailsRepository
} from '../../src/database/index.js';
import { SummaryService } from '../../src/services/summary.service.js';
import { BirthdayService } from '../../src/services/birthday.service.js';
import { InactivityService } from '../../src/services/inactivity.service.js';
import { NewsService } from '../../src/services/news.service.js';
import { WeatherService } from '../../src/services/weather.service.js';
import { SchedulerService } from '../../src/services/scheduler.service.js';
import { HolidayService } from '../../src/services/holiday.service.js';
import { GuardrailsService } from '../../src/services/guardrails.service.js';
import { AIService } from '../../src/services/ai.service.js';

test('SchedulerService Unit Tests (Morning without News, Holiday Dec 24 & Dec 31)', async (t) => {
  const db = Database.createInMemory();
  const summaryRepo = new SummaryRepository(db);
  const messageRepo = new MessageRepository(db);
  const birthdayRepo = new BirthdayRepository(db);
  const statsRepo = new StatisticsRepository(db);
  const newsRepo = new NewsRepository(db);
  const jobExecutionRepo = new JobExecutionRepository(db);
  const guardrailsRepo = new GuardrailsRepository(db);

  const mockAiService = {
    generateIncrementalSummary: async () => 'Resumen',
    generateBirthdayMessage: async (names: string[]) => `¡Feliz cumple ${names.join(', ')}! 🎂`,
    generateBirthdayGreeting: async (name: string) => `¡Feliz cumple @${name}! 🎂`,
    generateInactivityNudge: async () => 'Che grupo, ¿todo bien?',
    generateDynamicMorningGreeting: async () => '☀️ *Buen día, gente!* Que arranquen con toda la onda ☕'
  } as unknown as AIService;

  const mockWeatherService = {
    getArgentinaWeatherSummary: async () => '🌤️ *Clima en Argentina:* 18°C y cielo despejado.'
  } as unknown as WeatherService;

  const targetGroupJid = 'target-group@g.us';
  const guardrailsService = new GuardrailsService(guardrailsRepo, { targetGroupJid });
  const holidayService = new HolidayService(jobExecutionRepo, mockAiService, 'America/Argentina/Cordoba');
  const summaryService = new SummaryService(summaryRepo, messageRepo, mockAiService);
  const birthdayService = new BirthdayService(birthdayRepo, jobExecutionRepo, mockAiService);
  const inactivityService = new InactivityService(messageRepo, statsRepo, mockAiService, {
    enabled: true,
    thresholdMs: 1000,
    cooldownMs: 1000,
    mentionTopActive: false
  });
  const newsService = new NewsService(newsRepo, mockAiService);

  newsService.getLatestUnpublishedNews = async () => [
    {
      id: 'https://test.com/news-1',
      title: 'Noticia Tech 1',
      link: 'https://test.com/news-1',
      source: 'Dev.to (Español)',
      summary: 'Resumen de la noticia de prueba.'
    }
  ];

  const sentMessages: Array<{ groupJid: string; text: string; options?: any }> = [];
  const adapter = {
    sendMessage: async (groupJid: string, text: string, options?: any) => {
      sentMessages.push({ groupJid, text, options });
    },
    getTargetGroupJid: () => targetGroupJid,
    getBotCleanJid: () => 'bot@s.whatsapp.net'
  };

  const scheduler = new SchedulerService(
    summaryService,
    birthdayService,
    inactivityService,
    newsService,
    mockWeatherService,
    mockAiService,
    jobExecutionRepo,
    adapter,
    'America/Argentina/Cordoba',
    undefined,
    holidayService,
    undefined,
    guardrailsService,
    { morningNewsEnabled: false, inactivityEnabled: true }
  );

  await t.test('1. At 00:00 resets summaries and records idempotent execution', async () => {
    summaryRepo.saveCheckpoint({
      groupJid: targetGroupJid,
      cycleDate: '2026-09-11',
      accumulatedSummary: 'Resumen viejo',
      lastMessageId: 'm1',
      lastMessageTimestamp: 1000,
      updatedAt: 1000
    });

    const midnightCordoba = new Date('2026-09-12T03:00:00.000Z');
    await scheduler.tick(midnightCordoba);

    const cp = summaryRepo.getCheckpoint(targetGroupJid);
    assert.strictEqual(cp?.accumulatedSummary, null);
    assert.strictEqual(jobExecutionRepo.isJobExecuted('daily_reset:2026-09-12'), true);
  });

  await t.test('2. At 08:00 dispatches morning greeting WITHOUT automatic news and marks greeted today', async () => {
    sentMessages.length = 0;

    const morningCordoba = new Date('2026-09-12T11:00:00.000Z');
    await scheduler.tick(morningCordoba);

    // Only 1 message: morning greeting (NO automatic news!)
    assert.strictEqual(sentMessages.length, 1);
    assert.match(sentMessages[0].text, /Buen día/);
    assert.match(sentMessages[0].text, /Clima en Argentina/);
    assert.match(sentMessages[0].text, /\/noticias/);
    assert.doesNotMatch(sentMessages[0].text, /Noticia Tech 1/);
    assert.strictEqual(guardrailsService.hasGreetedToday(targetGroupJid, morningCordoba), true);

    // Idempotency
    await scheduler.tick(morningCordoba);
    assert.strictEqual(sentMessages.length, 1);
  });

  await t.test('3. At 12:00 sends advance birthday notice if tomorrow is someone birthday', async () => {
    sentMessages.length = 0;
    const noonCordoba = new Date('2026-09-12T15:00:00.000Z');
    birthdayRepo.save('celebrant@s.whatsapp.net', 13, 9);

    await scheduler.tick(noonCordoba);
    assert.strictEqual(sentMessages.length, 1);
    assert.match(sentMessages[0].text, /Aviso de cumpleaños/i);

    await scheduler.tick(noonCordoba);
    assert.strictEqual(sentMessages.length, 1);
  });

  await t.test('4. Holiday evening greetings: Dec 24 (family/Christmas Eve) vs Dec 31 (distinct New Year Eve), both idempotent', async () => {
    sentMessages.length = 0;
    // Dec 24, 21:00 Córdoba = Dec 25, 00:00 UTC
    const dec24Evening = new Date('2026-12-25T00:00:00.000Z');
    await scheduler.tick(dec24Evening);
    assert.strictEqual(sentMessages.length, 1);
    const xmasMsg = sentMessages[0].text;
    assert.match(xmasMsg, /Nochebuena|Navidad/i);
    assert.match(xmasMsg, /juntitos|vitel toné/i);

    // Idempotent second tick
    await scheduler.tick(dec24Evening);
    assert.strictEqual(sentMessages.length, 1);

    // Dec 31, 21:00 Córdoba = Jan 1, 00:00 UTC
    sentMessages.length = 0;
    const dec31Evening = new Date('2027-01-01T00:00:00.000Z');
    await scheduler.tick(dec31Evening);
    assert.strictEqual(sentMessages.length, 1);
    const nyeMsg = sentMessages[0].text;
    assert.match(nyeMsg, /Fin de Año|2027/i);
    assert.notStrictEqual(nyeMsg, xmasMsg);

    // Idempotent second tick
    await scheduler.tick(dec31Evening);
    assert.strictEqual(sentMessages.length, 1);
  });

  await t.test('5. Idle worker runs 1 summary chunk only after quiet period, then 1 RAG micro-batch', async () => {
    const idleDb = Database.createInMemory();
    const idleSummaryRepo = new SummaryRepository(idleDb);
    const idleMsgRepo = new MessageRepository(idleDb);
    const idleJobRepo = new JobExecutionRepository(idleDb);
    const idleStatsRepo = new StatisticsRepository(idleDb);
    const idleBdayRepo = new BirthdayRepository(idleDb);
    const idleNewsRepo = new NewsRepository(idleDb);
    const groupJid = 'idle-group@g.us';

    let summaryCalls = 0;
    let ragCalls = 0;
    const mockAi = {
      isGroqCircuitOpen: false,
      generateIncrementalSummary: async (_prev: string | null, msgs: any[]) => {
        summaryCalls++;
        return `IdleSummary(${msgs.length})`;
      }
    } as unknown as AIService;

    const mockConsolidator = {
      getPendingMessageCount: () => (ragCalls === 0 ? 32 : 0),
      consolidateSingleIdleBatch: async () => {
        ragCalls++;
        return { batchesProcessed: 1, messagesScanned: 32, inserted: 1, merged: 0, rejectedSensitive: 0, lastTimestamp: Date.now() };
      }
    } as any;

    const idleScheduler = new SchedulerService(
      new SummaryService(idleSummaryRepo, idleMsgRepo, mockAi, { chunkDelayMs: 0, maxMessagesPerChunk: 35 }),
      new BirthdayService(idleBdayRepo, idleJobRepo, mockAi),
      new InactivityService(idleMsgRepo, idleStatsRepo, mockAi, { enabled: false }),
      new NewsService(idleNewsRepo, mockAi),
      mockWeatherService,
      mockAi,
      idleJobRepo,
      {
        sendMessage: async () => {},
        getTargetGroupJid: () => groupJid,
        getBotCleanJid: () => 'bot@s.whatsapp.net'
      },
      'America/Argentina/Cordoba',
      undefined,
      undefined,
      mockConsolidator,
      undefined,
      { idleProcessingEnabled: true, summaryIdleMinutes: 10, ragIdleMinutes: 15, summaryIdleCooldownMs: 0, ragIdleCooldownMs: 0 }
    );

    const baseNow = new Date('2026-12-23T18:00:00.000Z'); // 15:00 Córdoba
    // Seed 25 messages from 2 minutes ago (active group -> MUST skip)
    for (let i = 1; i <= 25; i++) {
      idleMsgRepo.save({
        id: `im-${i}`,
        groupJid,
        senderJid: 'u1@s.whatsapp.net',
        senderName: 'Ana',
        content: `charla ${i}`,
        timestamp: baseNow.getTime() - 2 * 60_000 - (25 - i) * 1000
      });
    }

    assert.strictEqual(await idleScheduler.runIdleBackgroundStep(baseNow), 'skipped');
    assert.strictEqual(summaryCalls, 0);

    // Advance 12 min (silent >= 10 min) -> runs 1 summary chunk
    const silent12 = new Date(baseNow.getTime() + 10 * 60_000);
    assert.strictEqual(await idleScheduler.runIdleBackgroundStep(silent12), 'summary');
    assert.strictEqual(summaryCalls, 1);
    assert.strictEqual(ragCalls, 0);

    // Advance to 18 min silent with summary already caught up -> runs 1 RAG micro-batch
    const silent18 = new Date(baseNow.getTime() + 16 * 60_000);
    assert.strictEqual(await idleScheduler.runIdleBackgroundStep(silent18), 'rag');
    assert.strictEqual(ragCalls, 1);

    idleDb.close();
  });

  db.close();
});
