import type { JobExecutionRepository } from '../database/repositories/job-execution.repository.js';
import type { AIService } from './ai.service.js';
import type { PromptConfigService } from './prompt-config.service.js';
import { getCordobaDayAndMonth } from '../utils/date.js';

export interface HolidayMessageResult {
  holidayKey: string;
  text: string;
}

/**
 * Handles festive day greetings in Argentina:
 * - Evening messages on Dec 24 (Christmas Eve / family) and Dec 31 (distinct New Year's Eve message).
 * - Morning holiday notes for key Argentine dates integrated into the 08:00 greeting.
 */
export class HolidayService {
  constructor(
    private jobExecutionRepo: JobExecutionRepository,
    private aiService?: AIService,
    private timezone: string = 'America/Argentina/Cordoba',
    private promptConfigService?: PromptConfigService
  ) {}

  private getCordobaParts(date: Date): { year: number; month: number; day: number; hour: number } {
    const formatter = new Intl.DateTimeFormat('es-AR', {
      timeZone: this.timezone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      hour12: false
    });
    const parts = formatter.formatToParts(date);
    return {
      year: Number(parts.find((p) => p.type === 'year')?.value || date.getUTCFullYear()),
      month: Number(parts.find((p) => p.type === 'month')?.value || date.getUTCMonth() + 1),
      day: Number(parts.find((p) => p.type === 'day')?.value || date.getUTCDate()),
      hour: Number(parts.find((p) => p.type === 'hour')?.value || date.getUTCHours())
    };
  }

  /**
   * Returns a special evening greeting on Dec 24 (20:00-22:59) or Dec 31 (20:00-22:59) in Córdoba.
   * Strictly idempotent per group and year.
   */
  public async getEveningHolidayMessage(
    groupJid: string,
    date: Date = new Date()
  ): Promise<HolidayMessageResult | null> {
    const { year, month, day, hour } = this.getCordobaParts(date);

    // Evening festive window: 20:00 to 22:59 local time
    if (hour < 20 || hour >= 23) return null;

    if (month === 12 && day === 24) {
      const jobKey = `holiday_evening:navidad:${groupJid}:${year}`;
      if (this.jobExecutionRepo.isJobExecuted(jobKey)) return null;

      const text =
        this.promptConfigService?.get('holiday_navidad') ||
        '🎄✨ Feliz Nochebuena y Feliz Navidad, mi gente hermosa 🎅❤️\n\nQue la pasen juntitos, con risas y mucha comida rica. Yo me anoto para el vitel toné, guárdenme un platito 🥺🐶🥂';

      this.jobExecutionRepo.recordJobExecution(jobKey, groupJid);
      return { holidayKey: 'navidad', text };
    }

    if (month === 12 && day === 31) {
      const jobKey = `holiday_evening:fin_de_anio:${groupJid}:${year}`;
      if (this.jobExecutionRepo.isJobExecuted(jobKey)) return null;

      const template =
        this.promptConfigService?.get('holiday_fin_de_anio') ||
        '🎆🥂 Feliz fin de año y un comienzo de {nextYear} a todo trapo, banda 🎉\n\nGracias por las charlas, los memes y por aguantar a esta mascota comilona. A brindar fuerte y a seguir pechando la máquina juntos 🐶🍾';
      const text = template.replace(/\{nextYear\}/g, String(year + 1));

      this.jobExecutionRepo.recordJobExecution(jobKey, groupJid);
      return { holidayKey: 'fin_de_anio', text };
    }

    return null;
  }

  /**
   * Returns an optional festive line to append to the 08:00 morning greeting on Argentine holidays.
   */
  public getMorningHolidayNote(date: Date = new Date()): string | null {
    const { day, month } = getCordobaDayAndMonth(date);

    if (month === 12 && day === 25) {
      return '🎄 *Feliz Navidad* gente linda, que haya sobrado comida 🤤';
    }
    if (month === 1 && day === 1) {
      return '🎆 *Feliz Año Nuevo* banda, arranquemos con todo (después de la siesta)';
    }
    if (month === 7 && day === 20) {
      return '🧉 *Feliz Día del Amigo*, qué suerte ser la mascota de este grupo';
    }
    if (month === 9 && day === 21) {
      return '🌸 *Feliz Primavera* mis flores, hoy estoy más chamuyero que nunca';
    }
    if (month === 5 && day === 25) {
      return '🇦🇷 *Feliz 25 de Mayo*, quién convida locro y pastelitos';
    }
    if (month === 7 && day === 9) {
      return '🇦🇷 *Feliz Día de la Independencia*, hoy se festeja comiendo';
    }

    return null;
  }

  /**
   * Optional helper retained for future AI-personalized holiday notes without changing test determinism.
   */
  public getAiService(): AIService | undefined {
    return this.aiService;
  }
}
