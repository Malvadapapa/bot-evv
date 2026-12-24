import { SummaryService } from './summary.service.js';
import { BirthdayService } from './birthday.service.js';
import { InactivityService } from './inactivity.service.js';
import { NewsService } from './news.service.js';
import { WeatherService } from './weather.service.js';
import { AIService } from './ai.service.js';
import { JobExecutionRepository } from '../database/repositories/job-execution.repository.js';
import { getTodayCordoba } from '../utils/date.js';
import type { ReminderService } from './reminder.service.js';
import type { HolidayService } from './holiday.service.js';
import type { MemoryConsolidatorService } from './memory-consolidator.service.js';
import type { GuardrailsService } from './guardrails.service.js';

export interface SchedulerOptions {
  morningNewsEnabled?: boolean;
  inactivityEnabled?: boolean;
  idleProcessingEnabled?: boolean;
  summaryIdleMinutes?: number;
  ragIdleMinutes?: number;
  summaryIdleCooldownMs?: number;
  ragIdleCooldownMs?: number;
}

export interface SchedulerTargetAdapter {
  sendMessage(groupJid: string, text: string, options?: { mentions?: string[] }): Promise<void>;
  getTargetGroupJid?(): string;
  getTargetGroupJids?(): string[];
  getGroupParticipants?(groupJid: string): Promise<string[]>;
  getBotCleanJid(): string;
  deauthorizeGroup?(groupJid: string): void;
  isGroupPaused?(groupJid: string): boolean;
}


export class SchedulerService {
  private timer: NodeJS.Timeout | null = null;
  private isRunning: boolean = false;
  private isIdleWorkerRunning: boolean = false;
  private lastIdleSummaryByGroup = new Map<string, number>();
  private lastIdleRagByGroup = new Map<string, number>();
  private nightlyMemoryFailedDate = new Map<string, string>();
  private reminderTimer: NodeJS.Timeout | null = null;

  constructor(
    private summaryService: SummaryService,
    private birthdayService: BirthdayService,
    private inactivityService: InactivityService,
    private newsService: NewsService,
    private weatherService: WeatherService,
    private aiService: AIService,
    private jobExecutionRepo: JobExecutionRepository,
    private adapter: SchedulerTargetAdapter,
    private timezone: string = 'America/Argentina/Cordoba',
    private reminderService?: ReminderService,
    private holidayService?: HolidayService,
    private memoryConsolidator?: MemoryConsolidatorService,
    private guardrailsService?: GuardrailsService,
    private options: SchedulerOptions = {}
  ) {}

  public updateOptions(patch: Partial<SchedulerOptions>): void {
    if (typeof patch.morningNewsEnabled === 'boolean') {
      this.options.morningNewsEnabled = patch.morningNewsEnabled;
    }
    if (typeof patch.inactivityEnabled === 'boolean') {
      this.options.inactivityEnabled = patch.inactivityEnabled;
    }
    if (typeof patch.idleProcessingEnabled === 'boolean') {
      this.options.idleProcessingEnabled = patch.idleProcessingEnabled;
    }
    if (typeof patch.summaryIdleMinutes === 'number' && patch.summaryIdleMinutes >= 1) {
      this.options.summaryIdleMinutes = patch.summaryIdleMinutes;
    }
    if (typeof patch.ragIdleMinutes === 'number' && patch.ragIdleMinutes >= 1) {
      this.options.ragIdleMinutes = patch.ragIdleMinutes;
    }
    if (typeof patch.summaryIdleCooldownMs === 'number' && patch.summaryIdleCooldownMs >= 0) {
      this.options.summaryIdleCooldownMs = patch.summaryIdleCooldownMs;
    }
    if (typeof patch.ragIdleCooldownMs === 'number' && patch.ragIdleCooldownMs >= 0) {
      this.options.ragIdleCooldownMs = patch.ragIdleCooldownMs;
    }
  }

  /**
   * Background Idle Worker: processes AT MOST 1 lightweight summary chunk or 1 RAG micro-batch
   * while a group is silent and Groq's circuit breaker is closed. Never blocks reminders.
   */
  public async runIdleBackgroundStep(overrideDate?: Date): Promise<'summary' | 'rag' | 'skipped'> {
    if (this.isIdleWorkerRunning) return 'skipped';
    if (this.options.idleProcessingEnabled === false) return 'skipped';
    if (this.aiService.isGroqCircuitOpen) return 'skipped';
    if (typeof this.aiService.isFreeApiAvailable === 'function' && !this.aiService.isFreeApiAvailable()) {
      return 'skipped';
    }
    if (typeof this.summaryService.getLastHumanMessageTimestamp !== 'function') return 'skipped';

    this.isIdleWorkerRunning = true;
    try {
      const now = overrideDate || new Date();
      const nowMs = now.getTime();
      const targetGroups = this.getTargetGroups();
      if (targetGroups.length === 0) return 'skipped';

      const botJid = this.adapter.getBotCleanJid();
      const summaryIdleMs = (this.options.summaryIdleMinutes ?? 10) * 60_000;
      const ragIdleMs = (this.options.ragIdleMinutes ?? 15) * 60_000;
      const summaryCooldownMs = this.options.summaryIdleCooldownMs ?? 20 * 60_000;
      const ragCooldownMs = this.options.ragIdleCooldownMs ?? 180 * 60_000;
      const ragLookbackMs = 48 * 3600 * 1000;

      for (const groupJid of targetGroups) {
        const lastHumanTs = this.summaryService.getLastHumanMessageTimestamp(groupJid, botJid);
        if (!lastHumanTs || nowMs - lastHumanTs < summaryIdleMs) continue;

        // Priority 1: Pre-summarize pending messages of today in silence (1 chunk max, free APIs only)
        const lastSummaryAttempt = this.lastIdleSummaryByGroup.get(groupJid) || 0;
        if (nowMs - lastSummaryAttempt >= summaryCooldownMs) {
          const stats = this.summaryService.getPendingSummaryStats(groupJid, now, botJid);
          const staleSummaryWindow = nowMs - stats.lastCheckpointUpdatedAt >= 45 * 60_000;
          if (stats.eligibleCount >= 20 || (stats.eligibleCount >= 8 && staleSummaryWindow)) {
            this.lastIdleSummaryByGroup.set(groupJid, nowMs);
            console.log(
              `🤫 [IdleWorker] Pre-resumiendo 1 tramo en silencio para ${groupJid} (${stats.eligibleCount} msgs pendientes)...`
            );
            await this.summaryService.processPendingChunks(groupJid, {
              maxChunks: 1,
              botCleanJid: botJid,
              now,
              chunkDelayMs: 0,
              allowPaidFallback: false
            });
            return 'summary';
          }
        }

        // Priority 2: Micro-consolidate RAG memory in silence (1 budget chunk max, free APIs only)
        const canRunRag =
          typeof this.aiService.canRunBackgroundMemory === 'function'
            ? this.aiService.canRunBackgroundMemory()
            : true;
        if (this.memoryConsolidator && canRunRag && nowMs - lastHumanTs >= ragIdleMs) {
          const lastRagAttempt = this.lastIdleRagByGroup.get(groupJid) || 0;
          if (nowMs - lastRagAttempt >= ragCooldownMs) {
            const pendingRag = this.memoryConsolidator.getPendingMessageCount(groupJid, botJid, {
              maxAgeLookbackMs: ragLookbackMs,
              now: nowMs
            });
            if (pendingRag >= 30) {
              this.lastIdleRagByGroup.set(groupJid, nowMs);
              console.log(
                `🧠 [IdleWorker] Micro-consolidando RAG en silencio para ${groupJid} (${pendingRag} msgs pendientes)...`
              );
              await this.memoryConsolidator.consolidateSingleIdleBatch(groupJid, botJid, {
                maxAgeLookbackMs: ragLookbackMs,
                now: nowMs
              });
              return 'rag';
            }
          }
        }
      }

      return 'skipped';
    } catch (err: any) {
      console.warn('⚠️ [IdleWorker] Error en ciclo silencioso:', err?.message || err);
      return 'skipped';
    } finally {
      this.isIdleWorkerRunning = false;
    }
  }

  public getTargetGroups(): string[] {
    if (this.adapter.getTargetGroupJids) {
      const list = this.adapter.getTargetGroupJids();
      if (Array.isArray(list) && list.length > 0) {
        return Array.from(new Set(list.filter(Boolean)));
      }
    }
    if (this.adapter.getTargetGroupJid) {
      const single = this.adapter.getTargetGroupJid();
      if (single) return [single];
    }
    return [];
  }

  public start(): void {
    if (this.timer) return;
    console.log(`⏰ [SchedulerService] Iniciado con zona horaria ${this.timezone}`);

    // Ejecutar verificación inicial inmediata
    this.tick().catch(console.error);

    // Heartbeat cada 60 segundos para jobs generales
    this.timer = setInterval(() => {
      this.tick().catch(console.error);
    }, 60000);

    // Heartbeat rápido cada 3 segundos para recordatorios programados
    if (this.reminderService) {
      this.reminderTimer = setInterval(() => {
        this.checkDueReminders().catch(console.error);
      }, 3000);
    }
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.reminderTimer) {
      clearInterval(this.reminderTimer);
      this.reminderTimer = null;
    }
  }

  private isPaused(groupJid: string): boolean {
    if (this.adapter.isGroupPaused?.(groupJid)) return true;
    if (this.guardrailsService?.isGroupPaused(groupJid)) return true;
    return false;
  }

  public async sendMessageToGroup(groupJid: string, text: string): Promise<boolean> {
    if (this.isPaused(groupJid)) return false;
    await this.adapter.sendMessage(groupJid, text);
    return true;
  }

  /**
   * Revisa y entrega recordatorios que hayan alcanzado su tiempo objetivo (precisión de segundos)
   */
  public async checkDueReminders(): Promise<void> {
    if (!this.reminderService) return;
    try {
      const now = Date.now();
      const dueReminders = this.reminderService.getDueReminders(now);
      for (const reminder of dueReminders) {
        if (this.isPaused(reminder.groupJid)) continue;
        try {
          const delivery = this.reminderService.formatDeliveryMessage(reminder);
          const mentions = [...delivery.mentions];
          console.log(`🔔 [Scheduler] Entregando recordatorio ${reminder.id} en ${reminder.groupJid} (menciones: ${mentions.length})...`);
          await this.adapter.sendMessage(reminder.groupJid, delivery.text, {
            mentions
          });
          this.reminderService.markAsSent(reminder.id);
        } catch (e: any) {
          const errMsg = e?.message || String(e);
          console.error(`❌ [Scheduler] Error entregando recordatorio ${reminder.id}:`, errMsg);
          if (errMsg.includes('forbidden') || errMsg.includes('403')) {
            console.warn(`⚠️ [Scheduler] Grupo ${reminder.groupJid} no permite mensajes (forbidden/expulsado). Eliminado automáticamente de la base de datos.`);
            this.adapter.deauthorizeGroup?.(reminder.groupJid);
            this.reminderService.markAsSent(reminder.id);
          }
        }
      }
      // 5. (not in checkDueReminders)
    } catch (err: any) {
      console.error('❌ [Scheduler] Error en checkDueReminders:', err?.message || err);
    }
  }

  /**
   * Heartbeat periódico que verifica qué jobs deben ejecutarse según la hora en Córdoba
   */
  public async tick(overrideDate?: Date): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;

    try {
      const now = overrideDate || new Date();

      // 0. Avisos y Recordatorios Programados
      await this.checkDueReminders();

      const targetGroups = this.getTargetGroups();
      if (targetGroups.length === 0) return;

      const cordobaFormatter = new Intl.DateTimeFormat('es-AR', {
        timeZone: this.timezone,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      });
      const timeStr = cordobaFormatter.format(now); // "HH:mm"
      const today = getTodayCordoba(now);

      // 1. Reset Diario (00:00)
      if (timeStr === '00:00') {
        const jobKey = `daily_reset:${today}`;
        if (!this.jobExecutionRepo.isJobExecuted(jobKey)) {
          console.log(`🔄 [Scheduler] Ejecutando reset diario de resúmenes (${today})...`);
          this.summaryService.resetAllForNewDay();
          this.jobExecutionRepo.recordJobExecution(jobKey, 'system');
        }
      }

      // 1b. Consolidación Nocturna de Memoria (Ventana 03:30 a 05:00)
      const [hourStr, minStr] = timeStr.split(':');
      const hour = parseInt(hourStr, 10);
      const min = parseInt(minStr, 10);
      const totalMinutes = hour * 60 + min;
      const isNightlyMemoryWindow = totalMinutes >= 3 * 60 + 30 && totalMinutes <= 5 * 60;

      if (this.memoryConsolidator && isNightlyMemoryWindow) {
        const canRunNightly =
          typeof this.aiService.canRunBackgroundMemory === 'function'
            ? this.aiService.canRunBackgroundMemory()
            : true;
        if (canRunNightly) {
          const botJid = this.adapter.getBotCleanJid();
          for (const targetGroupJid of targetGroups) {
            const memJobKey = `nightly_memory_consolidation:${targetGroupJid}:${today}`;
            if (this.nightlyMemoryFailedDate.get(targetGroupJid) === today) continue;
            if (!this.jobExecutionRepo.isJobExecuted(memJobKey)) {
              try {
                console.log(`🧠 [Scheduler] Iniciando consolidación nocturna de memoria para ${targetGroupJid} (${today})...`);
                const stats = await this.memoryConsolidator.consolidateGroup(targetGroupJid, {
                  botCleanJid: botJid,
                  maxBatches: 4,
                  maxAgeLookbackMs: 48 * 3600 * 1000,
                  now: now.getTime()
                });
                this.jobExecutionRepo.recordJobExecution(memJobKey, targetGroupJid);
                console.log(
                  `✅ [Scheduler] Memoria consolidada en ${targetGroupJid}: +${stats.inserted} nuevos, ${stats.merged} fusionados, ${stats.rejectedSensitive} filtrados por privacidad.`
                );
              } catch (memErr: any) {
                const errMsg = memErr?.message || String(memErr);
                this.nightlyMemoryFailedDate.set(targetGroupJid, today);
                if (/429|rate.?limit|budget_cap|tope diario|no hay proveedor/i.test(errMsg)) {
                  this.jobExecutionRepo.recordJobExecution(memJobKey, targetGroupJid);
                }
                console.error(
                  `❌ [Scheduler] Error en consolidación nocturna para ${targetGroupJid} (pausado por hoy para evitar reintentos):`,
                  errMsg
                );
              }
            }
          }
        }
      }

      // 2. Mensaje Diario Matutino (Ventana 08:00 a 11:59) con tolerancia e idempotencia por grupo
      const isMorningWindow = hour >= 8 && hour < 12;
      const sendMorningNews = this.options.morningNewsEnabled === true;

      if (isMorningWindow) {
        let morningNews: import('./news.service.js').TechNewsItem[] | undefined;
        for (const targetGroupJid of targetGroups) {
          if (this.isPaused(targetGroupJid)) continue;
          const jobKey = `daily_morning_message:${targetGroupJid}:${today}`;
          if (!this.jobExecutionRepo.isJobExecuted(jobKey)) {
            try {
              console.log(`☀️ [Scheduler] Generando mensaje matutino para ${targetGroupJid} (${today})...`);
              if (sendMorningNews && !morningNews) {
                morningNews = await this.newsService.getLatestUnpublishedNews(3);
              }
              await this.sendMorningBriefing(targetGroupJid, false, jobKey, now, morningNews);
              if (targetGroups.length > 1) {
                await new Promise((resolve) => setTimeout(resolve, 2000));
              }
            } catch (groupErr: any) {
              const errMsg = groupErr?.message || String(groupErr);
              console.error(`❌ [Scheduler] Error enviando mensaje matutino a ${targetGroupJid}:`, errMsg);
              // Si el grupo es forbidden (código 403), registrar el job y auto-eliminarlo de la base de datos
              if (errMsg.includes('forbidden') || errMsg.includes('403')) {
                console.warn(`⚠️ [Scheduler] Grupo ${targetGroupJid} no permite mensajes (forbidden/expulsado). Eliminado automáticamente de la base de datos.`);
                this.jobExecutionRepo.recordJobExecution(jobKey, targetGroupJid);
                this.adapter.deauthorizeGroup?.(targetGroupJid);
              }
            }
          }
        }
      }

      // 3. Aviso Preventivo de Cumpleaños de Mañana (12:00)
      if (timeStr === '12:00') {
        for (const targetGroupJid of targetGroups) {
          if (this.isPaused(targetGroupJid)) continue;
          try {
            const advanceNotice = this.birthdayService.getTomorrowAdvanceNotification(targetGroupJid, now);
            if (advanceNotice) {
              console.log(`🎂 [Scheduler] Enviando aviso preventivo de cumpleaños para ${targetGroupJid}...`);
              await this.adapter.sendMessage(targetGroupJid, advanceNotice.text, {
                mentions: advanceNotice.mentions
              });
              if (targetGroups.length > 1) {
                await new Promise((resolve) => setTimeout(resolve, 1500));
              }
            }
          } catch (bdayErr: any) {
            const errMsg = bdayErr?.message || String(bdayErr);
            console.error(`❌ [Scheduler] Error enviando aviso de cumpleaños a ${targetGroupJid}:`, errMsg);
            if (errMsg.includes('forbidden') || errMsg.includes('403')) {
              console.warn(`⚠️ [Scheduler] Grupo ${targetGroupJid} no permite mensajes (forbidden/expulsado). Eliminado automáticamente de la base de datos.`);
              this.adapter.deauthorizeGroup?.(targetGroupJid);
            }
          }
        }
      }

      // 3b. Saludos Festivos Nocturnos (24 de diciembre y 31 de diciembre, 20:00 a 22:59)
      if (this.holidayService && hour >= 20 && hour < 23) {
        for (const targetGroupJid of targetGroups) {
          if (this.isPaused(targetGroupJid)) continue;
          try {
            const holidayMsg = await this.holidayService.getEveningHolidayMessage(targetGroupJid, now);
            if (holidayMsg) {
              console.log(`🎉 [Scheduler] Enviando saludo festivo (${holidayMsg.holidayKey}) para ${targetGroupJid}...`);
              await this.adapter.sendMessage(targetGroupJid, holidayMsg.text);
              if (targetGroups.length > 1) {
                await new Promise((resolve) => setTimeout(resolve, 1500));
              }
            }
          } catch (holErr: any) {
            const errMsg = holErr?.message || String(holErr);
            console.error(`❌ [Scheduler] Error enviando saludo festivo a ${targetGroupJid}:`, errMsg);
            if (errMsg.includes('forbidden') || errMsg.includes('403')) {
              this.adapter.deauthorizeGroup?.(targetGroupJid);
            }
          }
        }
      }

      // 4. Verificación de Inactividad (cada 30 minutos)
      const minute = now.getMinutes();
      if (this.options.inactivityEnabled !== false && (minute === 0 || minute === 30)) {
        const botJid = this.adapter.getBotCleanJid();
        for (const targetGroupJid of targetGroups) {
          if (this.isPaused(targetGroupJid)) continue;
          try {
            const inactivityResult = await this.inactivityService.evaluateInactivityNudge(targetGroupJid, botJid, now);
            if (inactivityResult) {
              const logType =
                inactivityResult.type === 'ghost_alert'
                  ? `👻 [Scheduler] Alerta de miembro ausente en ${targetGroupJid}...`
                  : `🤖 [Scheduler] Reactivando grupo ${targetGroupJid}...`;
              console.log(logType);
              await this.adapter.sendMessage(targetGroupJid, inactivityResult.text, {
                mentions: inactivityResult.mentionedJid ? [inactivityResult.mentionedJid] : []
              });
              if (targetGroups.length > 1) {
                await new Promise((resolve) => setTimeout(resolve, 1500));
              }
            }
          } catch (inacErr: any) {
            const errMsg = inacErr?.message || String(inacErr);
            console.error(`❌ [Scheduler] Error en evaluación de inactividad para ${targetGroupJid}:`, errMsg);
            if (errMsg.includes('forbidden') || errMsg.includes('403')) {
              console.warn(`⚠️ [Scheduler] Grupo ${targetGroupJid} no permite mensajes (forbidden/expulsado). Eliminado automáticamente de la base de datos.`);
              this.adapter.deauthorizeGroup?.(targetGroupJid);
            }
          }
        }
      }

      // 5. Idle background pre-summary / micro-RAG (non-blocking, max 1 chunk per cycle)
      void this.runIdleBackgroundStep(now).catch(() => {});

    } catch (err: any) {
      console.error(`❌ [SchedulerService] Error en tick:`, err?.message || err);
    } finally {
      this.isRunning = false;
    }
  }

  /**
   * Construye y despacha el saludo matutino completo:
   * 1. Saludo dinámico, fecha y clima en Argentina, cumpleaños si hay, y cierre con "Les dejo algunas noticias =)".
   * 2. Despacho secuencial de 3 a 4 noticias en mensajes separados con título, resumen y link.
   */
  public async sendMorningBriefing(
    targetJid: string,
    isTest: boolean = false,
    jobKey?: string,
    date?: Date,
    prefetchedNews?: import('./news.service.js').TechNewsItem[]
  ): Promise<void> {
    const now = date || new Date();

    // Fecha en español argentino
    const dateFormatter = new Intl.DateTimeFormat('es-AR', {
      timeZone: this.timezone,
      weekday: 'long',
      day: 'numeric',
      month: 'long'
    });
    const rawDateStr = dateFormatter.format(now);
    const capitalizedDate = rawDateStr.charAt(0).toUpperCase() + rawDateStr.slice(1);

    // 1. Saludo dinámico (varía entre 16+ opciones o IA)
    const dynamicGreeting = await this.aiService.generateDynamicMorningGreeting(capitalizedDate);

    // 2. Reporte del clima en Argentina
    const weatherText = await this.weatherService.getArgentinaWeatherSummary();

    // 3. Cumpleaños de hoy (si aplica)
    const birthdayCelebration = await this.birthdayService.getTodayCelebrationMessage(targetJid, now);
    const mentions: string[] = [];

    // 4. Construcción del Mensaje 1 (Saludo Matutino)
    const greetingSections: string[] = [
      dynamicGreeting,
      '',
      `📅 Hoy es ${capitalizedDate}.`,
      weatherText
    ];

    if (birthdayCelebration) {
      greetingSections.push('');
      greetingSections.push(birthdayCelebration.text);
      if (birthdayCelebration.mentions && birthdayCelebration.mentions.length > 0) {
        mentions.push(...birthdayCelebration.mentions);
      }
    }

    const morningHolidayNote = this.holidayService?.getMorningHolidayNote(now) || null;
    if (morningHolidayNote) {
      greetingSections.push('');
      greetingSections.push(morningHolidayNote);
    }

    const sendMorningNews = isTest || this.options.morningNewsEnabled === true;

    greetingSections.push('');
    greetingSections.push(
      sendMorningNews
        ? '💪 ¡Que tengan un excelente día! Recuerden que pueden pedir /resumen o consultar /ayuda en cualquier momento.\n\nLes dejo algunas noticias =)'
        : '💪 ¡Que tengan un excelente día! Si quieren noticias tech tiren /noticias, o /resumen y /ayuda cuando necesiten.'
    );

    const mainGreetingMessage = greetingSections.join('\n');
    await this.adapter.sendMessage(targetJid, mainGreetingMessage, {
      mentions: mentions.length > 0 ? mentions : undefined
    });

    // Registrar que el bot ya saludó hoy para que el router semántico no repita el saludo
    this.guardrailsService?.markGreetedToday(targetJid, now);

    // 5. Despacho de noticias solo si está habilitado en configuración o es test manual
    if (sendMorningNews) {
      try {
        const newsItems =
          prefetchedNews && prefetchedNews.length > 0
            ? prefetchedNews
            : await this.newsService.getLatestUnpublishedNews(3);

        const messageDelayMs = isTest ? 300 : 1200;
        for (const item of newsItems) {
          await new Promise((resolve) => setTimeout(resolve, messageDelayMs));
          const singleNewsMessage = this.newsService.formatSingleNewsItem(item);
          await this.adapter.sendMessage(targetJid, singleNewsMessage);
        }
      } catch (newsErr: any) {
        console.warn(`⚠️ [Scheduler] Error enviando noticias a ${targetJid}:`, newsErr?.message || newsErr);
      }
    }

    // Registrar idempotencia si es la ejecución programada de las 08:00
    if (!isTest && jobKey) {
      this.jobExecutionRepo.recordJobExecution(jobKey, targetJid);
    }
  }

  /**
   * Despacha un mensaje a todos los grupos autorizados registrados
   */
  public async broadcastCustomMessage(text: string): Promise<string[]> {
    const groups = this.getTargetGroups();
    const sentGroups: string[] = [];
    for (const jid of groups) {
      if (this.isPaused(jid)) continue;
      try {
        await this.adapter.sendMessage(jid, text);
        sentGroups.push(jid);
        if (groups.length > 1) {
          await new Promise((r) => setTimeout(r, 1500));
        }
      } catch (e: any) {
        console.error(`❌ [Scheduler] Error enviando broadcast a ${jid}:`, e?.message || e);
      }
    }
    return sentGroups;
  }

  /**
   * Despacha un bloque de N noticias tech en mensajes separados (para el comando /noticias [n])
   */
  public async sendNewsBriefingOnly(targetJid: string, count: number = 1): Promise<void> {
    const newsItems = await this.newsService.getLatestUnpublishedNews(count);

    if (newsItems.length === 0) {
      await this.adapter.sendMessage(targetJid, '📰 No hay noticias nuevas inéditas disponibles en este momento.');
      return;
    }

    for (let i = 0; i < newsItems.length; i++) {
      const item = newsItems[i];
      if (i > 0) {
        await new Promise((resolve) => setTimeout(resolve, 800));
      }
      const singleNewsMessage = this.newsService.formatSingleNewsItem(item);
      await this.adapter.sendMessage(targetJid, singleNewsMessage);
    }
  }
}
