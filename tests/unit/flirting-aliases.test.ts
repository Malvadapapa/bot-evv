import test from 'node:test';
import assert from 'node:assert';
import {
  Database,
  MessageRepository,
  MentionRepository,
  SummaryRepository,
  BirthdayRepository,
  StatisticsRepository,
  GuardrailsRepository,
  HoroscopeRepository
} from '../../src/database/index.js';
import { SummaryService } from '../../src/services/summary.service.js';
import { MentionService } from '../../src/services/mention.service.js';
import { ContextMarkerService } from '../../src/services/context-marker.service.js';
import { BirthdayService } from '../../src/services/birthday.service.js';
import { StatisticsService } from '../../src/services/statistics.service.js';
import { CommandService } from '../../src/services/command.service.js';
import { AIService } from '../../src/services/ai.service.js';
import { GuardrailsService } from '../../src/services/guardrails.service.js';
import { HoroscopeService } from '../../src/services/horoscope.service.js';
import { FEMALE_HOROSCOPE_AFFIRMATIONS, getRandomFemaleAffirmation } from '../../src/config/character.js';

test('Aliases (Memory/RAG Identity) & Dynamic Horoscope Affirmations Suite', async (suite) => {
  function setupTestEnv() {
    const db = Database.createInMemory();
    const messageRepo = new MessageRepository(db);
    const mentionRepo = new MentionRepository(db);
    const summaryRepo = new SummaryRepository(db);
    const birthdayRepo = new BirthdayRepository(db);
    const statsRepo = new StatisticsRepository(db);
    const guardrailsRepo = new GuardrailsRepository(db);
    const horoscopeRepo = new HoroscopeRepository(db);

    const authorizedGroupJid = '120363412758439456@g.us';
    const adminJid = '5493519993811@s.whatsapp.net';
    const girlPhone = '5493510002222';
    const girlJid = `${girlPhone}@s.whatsapp.net`;
    const boyJid = '5493512223333@s.whatsapp.net';

    birthdayRepo.save(girlJid, 15, 5, 'female');
    birthdayRepo.save(boyJid, 20, 8, 'male');

    const guardrailsService = new GuardrailsService(guardrailsRepo, {
      botInstanceId: 'bot-test',
      initialAdminSuffixes: ['3811'],
      targetGroupJid: authorizedGroupJid
    });

    const mockAiService = {} as unknown as AIService;
    const summaryService = new SummaryService(summaryRepo, messageRepo, mockAiService);
    const mentionService = new MentionService(mentionRepo);
    const markerService = new ContextMarkerService(mentionRepo, messageRepo);
    const birthdayService = new BirthdayService(birthdayRepo, {} as any, mockAiService);
    const statisticsService = new StatisticsService(statsRepo);
    const horoscopeService = new HoroscopeService(horoscopeRepo);

    horoscopeService.getDailyHoroscope = async (sign: any, isFull?: boolean) => {
      return horoscopeService.formatHoroscopeMessage(
        sign,
        {
          sign: sign.sigastraName,
          text: 'Hoy la luna te favorece para encarar proyectos con total energía y decisión.',
          url: `https://sigastra.com/es/horoscopo-diario/${sign.sigastraName.toLowerCase()}`,
          editorial: { canonical: `https://sigastra.com/es/horoscopo-diario/${sign.sigastraName.toLowerCase()}` }
        },
        Boolean(isFull)
      );
    };

    const commandService = new CommandService(
      summaryService,
      mentionService,
      markerService,
      birthdayService,
      statisticsService,
      undefined,
      undefined,
      horoscopeService,
      mockAiService,
      '3811',
      guardrailsService
    );

    return {
      db,
      guardrailsService,
      commandService,
      authorizedGroupJid,
      adminJid,
      girlPhone,
      girlJid,
      boyJid
    };
  }

  await suite.test('Banco de 50 afirmaciones del horóscopo usa rotación shuffle-bag sin repetir en un ciclo', () => {
    assert.strictEqual(FEMALE_HOROSCOPE_AFFIRMATIONS.length, 50);
    for (const aff of FEMALE_HOROSCOPE_AFFIRMATIONS) {
      assert.ok(aff.includes('Mequetrefe'));
      assert.ok(aff.length > 30);
    }

    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      seen.add(getRandomFemaleAffirmation());
    }
    assert.ok(seen.size >= 49, 'La rotación shuffle-bag evita repeticiones dentro del ciclo');
  });

  await suite.test('Horóscopo: incluye nota de Mequetrefe solo para usuarias femeninas', async () => {
    const env = setupTestEnv();

    const girlCmd = await env.commandService.executeCommand(env.authorizedGroupJid, env.girlJid, 'Belu', '/h');
    assert.ok(girlCmd.handled);
    assert.ok(girlCmd.replyText?.includes('Mequetrefe'));

    const boyCmd = await env.commandService.executeCommand(env.authorizedGroupJid, env.boyJid, 'Martín', '/h');
    assert.ok(boyCmd.handled);
    assert.ok(!boyCmd.replyText?.includes('Mequetrefe'));

    env.db.close();
  });

  await suite.test('Gestión de apodos vía comando /apodo para unificación de identidad en Memoria/RAG', async () => {
    const env = setupTestEnv();

    const nonAdminResult = await env.commandService.executeCommand(
      env.authorizedGroupJid,
      env.boyJid,
      'Martín',
      `/apodo ${env.girlPhone} belu, belula`
    );
    assert.ok(nonAdminResult.replyText?.includes('exclusivamente para administradores'));

    const adminResult = await env.commandService.executeCommand(
      env.adminJid,
      env.adminJid,
      'Admin',
      `/apodo ${env.girlPhone} belu, belula`
    );
    assert.ok(adminResult.replyText?.includes('belu, belula'));
    assert.match(adminResult.replyText || '', /memoria y el RAG/i);

    const aliases = env.guardrailsService.getAliases(env.girlPhone);
    assert.deepStrictEqual(aliases, ['belu', 'belula']);

    const listResult = await env.commandService.executeCommand(env.adminJid, env.adminJid, 'Admin', '/apodo listar');
    assert.ok(listResult.replyText?.includes(env.girlPhone));

    const removeResult = await env.commandService.executeCommand(
      env.adminJid,
      env.adminJid,
      'Admin',
      `/apodo quitar ${env.girlPhone} belula`
    );
    assert.ok(removeResult.replyText?.includes('eliminado'));
    assert.deepStrictEqual(env.guardrailsService.getAliases(env.girlPhone), ['belu']);

    env.db.close();
  });
});
