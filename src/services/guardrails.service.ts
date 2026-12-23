import fs from 'node:fs';
import path from 'node:path';
import type {
  GuardrailsRepository,
  GroupJoinRequest,
  CommandAuditEntry,
  UserAlias,
  UserSocialLimitRecord,
  UserInteractionSummary
} from '../database/repositories/guardrails.repository.js';
import { getTodayCordoba, getStartOfTodayCordobaMs } from '../utils/date.js';

export type SpontaneousIntent = 'greeting' | 'congrats' | 'support' | 'topic_hook' | 'banter';

const DEFAULT_INTENT_COOLDOWNS_MS: Record<Exclude<SpontaneousIntent, 'greeting'>, number> = {
  congrats: 25 * 60 * 1000,   // 25 min — siempre alegrarse ante cosas lindas sin repetir en la misma charla
  support: 25 * 60 * 1000,    // 25 min — acompañar si alguien está mal sin volverse pesado
  topic_hook: 30 * 60 * 1000, // 30 min
  banter: 45 * 60 * 1000      // 45 min
};

export interface SocialBatteryResult {
  allowed: boolean;
  count: number;
  limit?: number;
  level: 'normal' | 'tired_humor' | 'low_patience' | 'very_brief' | 'exhausted' | 'blocked';
  finalMessage?: string;
  personalityDirective?: string;
}

export interface GuardrailsConfig {
  botInstanceId?: string;
  initialAdminSuffixes?: string[];
  targetGroupJid?: string;
}

export class GuardrailsService {
  private botInstanceId: string;
  private memoryBlockedUsers = new Set<string>();
  private userFlirtTimestamps = new Map<string, number>();
  private spontaneousGlobalLast = new Map<string, number>();
  private spontaneousSoftBackoffUntil = new Map<string, number>();
  private spontaneousIntentLast = new Map<string, number>();
  private spontaneousDailyCount = new Map<string, { date: string; count: number }>();

  constructor(
    private guardrailsRepo: GuardrailsRepository,
    config?: GuardrailsConfig
  ) {
    this.botInstanceId = config?.botInstanceId || 'bot-principal';

    // Inicializar configuración dinámica por defecto si no existe
    this.initDefaultConfig();

    // Sembrar administradores iniciales desde .env / config
    if (config?.initialAdminSuffixes && config.initialAdminSuffixes.length > 0) {
      for (const suffix of config.initialAdminSuffixes) {
        const trimmed = suffix.trim();
        const clean = trimmed.replace(/\D/g, '');
        if (clean) {
          let jid: string = `${clean}@s.whatsapp.net`;
          if (trimmed.includes('@')) {
            jid = trimmed;
          } else if (clean.length >= 14 && !clean.startsWith('54')) {
            jid = `${clean}@lid`;
          } else if (clean.length < 8) {
            jid = '';
          }
          this.guardrailsRepo.addAdmin(clean, jid, 'env-initial');
        }
      }
    }

    // Sembrar TARGET_GROUP_JID como grupo autorizado inicial si está configurado
    if (config?.targetGroupJid && config.targetGroupJid.endsWith('@g.us')) {
      if (!this.guardrailsRepo.isGroupAuthorized(config.targetGroupJid)) {
        this.guardrailsRepo.authorizeGroup(
          config.targetGroupJid,
          'Grupo Principal Inicial',
          'env-initial',
          true // intro_sent = 1 para no repetir introducción
        );
      }
    }
  }

  private initDefaultConfig(): void {
    const defaults: Record<string, string> = {
      bot_instance_id: this.botInstanceId,
      commands_per_second: '1',
      commands_per_hour: '30',
      social_battery_limit: '15',
      social_battery_window_hours: '1',
      group_approval_timeout_hours: '12',
      intro_sent_default: 'true'
    };

    for (const [key, val] of Object.entries(defaults)) {
      if (!this.guardrailsRepo.getConfig(key)) {
        this.guardrailsRepo.setConfig(key, val);
      }
    }
  }

  // ============================================================
  // 1. Control de Permisos y Administradores
  // ============================================================

  public isAdmin(phoneOrJid: string): boolean {
    return this.guardrailsRepo.isAdmin(phoneOrJid);
  }

  public getAllAdmins(): Array<{ phone: string; jid: string | null; addedBy: string; createdAt: number }> {
    return this.guardrailsRepo.getAllAdmins();
  }

  public getAllAdminJids(): string[] {
    const admins = this.guardrailsRepo.getAllAdmins();
    return admins.map((a) => a.jid || `${a.phone}@s.whatsapp.net`);
  }

  public addAdmin(phoneOrJid: string, addedBy: string = 'admin'): boolean {
    const cleanPhone = phoneOrJid.split('@')[0].replace(/\D/g, '');
    if (!cleanPhone || cleanPhone.length < 6) return false;
    this.guardrailsRepo.addAdmin(cleanPhone, `${cleanPhone}@s.whatsapp.net`, addedBy);
    return true;
  }

  public removeAdmin(phoneOrJid: string): boolean {
    const cleanPhone = phoneOrJid.split('@')[0].replace(/\D/g, '');
    return this.guardrailsRepo.removeAdmin(cleanPhone);
  }

  // ============================================================
  // 2. Rate Limiting de Comandos (1/s, 30/h)
  // ============================================================

  public checkCommandRateLimit(
    userJid: string,
    userName: string,
    groupJid: string,
    commandText: string
  ): { allowed: boolean; reason?: string } {
    const now = Date.now();
    const cleanPhone = userJid.split('@')[0].replace(/\D/g, '');
    const entryId = `cmd-${userJid}-${now}-${Math.random().toString(36).slice(2, 6)}`;

    // Administradores quedan exentos de rate limiting
    if (this.isAdmin(userJid)) {
      this.guardrailsRepo.logCommand({
        id: entryId,
        userJid,
        userName,
        userPhone: cleanPhone,
        groupJid,
        command: commandText,
        timestamp: now,
        result: 'allowed'
      });
      return { allowed: true };
    }

    // Regla 1: Máximo 1 comando por segundo
    const lastCmdTime = this.guardrailsRepo.getLastAllowedCommandTimestamp(userJid);
    if (now - lastCmdTime < 1000) {
      this.guardrailsRepo.logCommand({
        id: entryId,
        userJid,
        userName,
        userPhone: cleanPhone,
        groupJid,
        command: commandText,
        timestamp: now,
        result: 'blocked',
        blockReason: 'rate_limit_1_per_sec'
      });
      return { allowed: false, reason: 'Demasiado rápido (máx 1 comando/segundo).' };
    }

    // Regla 2: Máximo 30 comandos por hora (ventana móvil de 3600s)
    const oneHourAgo = now - 3600 * 1000;
    const cmdsInLastHour = this.guardrailsRepo.getRecentCommandCount(userJid, oneHourAgo);
    const maxCmdsPerHour = parseInt(this.guardrailsRepo.getConfig('commands_per_hour', '30'), 10) || 30;

    if (cmdsInLastHour >= maxCmdsPerHour) {
      this.guardrailsRepo.logCommand({
        id: entryId,
        userJid,
        userName,
        userPhone: cleanPhone,
        groupJid,
        command: commandText,
        timestamp: now,
        result: 'blocked',
        blockReason: 'rate_limit_30_per_hour'
      });
      return { allowed: false, reason: `Límite por hora alcanzado (${maxCmdsPerHour}/hora).` };
    }

    // Comando permitido
    this.guardrailsRepo.logCommand({
      id: entryId,
      userJid,
      userName,
      userPhone: cleanPhone,
      groupJid,
      command: commandText,
      timestamp: now,
      result: 'allowed'
    });
    return { allowed: true };
  }

  // ============================================================
  // 3. Límite de Preguntas / Batería Social (configurable global y por usuario)
  // ============================================================

  public getDefaultSocialBatteryLimit(): number {
    const raw = parseInt(this.guardrailsRepo.getConfig('social_battery_limit', '15'), 10);
    if (!Number.isFinite(raw) || raw < 1) return 15;
    return Math.min(500, raw);
  }

  public setDefaultSocialBatteryLimit(limit: number): number {
    const clamped = Math.max(1, Math.min(500, Math.round(limit)));
    this.guardrailsRepo.setConfig('social_battery_limit', String(clamped));
    return clamped;
  }

  public getEffectiveSocialBatteryLimit(userJid: string): {
    limit: number;
    hasCustomLimit: boolean;
    customLimit: number | null;
    notes: string;
  } {
    if (this.isAdmin(userJid)) {
      return { limit: 0, hasCustomLimit: false, customLimit: null, notes: '' };
    }
    const custom = this.guardrailsRepo.getUserSocialLimit(userJid);
    if (custom) {
      return {
        limit: custom.hourlyLimit,
        hasCustomLimit: true,
        customLimit: custom.hourlyLimit,
        notes: custom.notes
      };
    }
    return {
      limit: this.getDefaultSocialBatteryLimit(),
      hasCustomLimit: false,
      customLimit: null,
      notes: ''
    };
  }

  public setUserSocialLimit(
    userJid: string,
    hourlyLimit: number,
    userName?: string | null,
    notes?: string
  ): UserSocialLimitRecord {
    return this.guardrailsRepo.setUserSocialLimit(userJid, hourlyLimit, userName, notes);
  }

  public deleteUserSocialLimit(userJid: string): boolean {
    return this.guardrailsRepo.deleteUserSocialLimit(userJid);
  }

  public resetUserSocialBattery(userJid: string): number {
    const oneHourAgo = Date.now() - 3600 * 1000;
    return this.guardrailsRepo.resetUserSocialBattery(userJid, oneHourAgo);
  }

  private computeBatteryLevel(
    count: number,
    limit: number
  ): SocialBatteryResult['level'] {
    if (limit === 0) return 'normal';
    if (count > limit) return 'blocked';
    if (count === limit) return 'exhausted';
    const pct = count / limit;
    if (pct >= 0.85) return 'very_brief';
    if (pct >= 0.65) return 'low_patience';
    if (pct >= 0.40) return 'tired_humor';
    return 'normal';
  }

  public getUserInteractionsOverview(now: number = Date.now()): {
    defaultLimit: number;
    users: UserInteractionSummary[];
    recentCommands: CommandAuditEntry[];
    summary: {
      activeLastHour: number;
      activeToday: number;
      customLimitsCount: number;
      exhaustedUsersCount: number;
    };
  } {
    const defaultLimit = this.getDefaultSocialBatteryLimit();
    const startOfToday = getStartOfTodayCordobaMs(new Date(now));
    const aggregates = this.guardrailsRepo.getUserInteractionAggregates(now, startOfToday);
    const customList = this.guardrailsRepo.listUserSocialLimits();
    const customByJid = new Map(customList.map((c) => [c.userJid, c]));

    const users: UserInteractionSummary[] = aggregates.map((agg) => {
      const admin = this.isAdmin(agg.userJid);
      const custom = customByJid.get(agg.userJid);
      const effectiveLimit = admin ? 0 : custom ? custom.hourlyLimit : defaultLimit;
      const batteryLevel = this.computeBatteryLevel(agg.lastHourInteractions, effectiveLimit);
      return {
        ...agg,
        isAdmin: admin,
        effectiveLimit,
        hasCustomLimit: Boolean(custom),
        customLimit: custom ? custom.hourlyLimit : null,
        notes: custom?.notes || '',
        batteryLevel
      };
    });

    users.sort((a, b) => {
      if (b.lastHourInteractions !== a.lastHourInteractions) {
        return b.lastHourInteractions - a.lastHourInteractions;
      }
      if (b.todayInteractions !== a.todayInteractions) {
        return b.todayInteractions - a.todayInteractions;
      }
      if (b.totalInteractions !== a.totalInteractions) {
        return b.totalInteractions - a.totalInteractions;
      }
      return b.totalGroupMessages - a.totalGroupMessages;
    });

    return {
      defaultLimit,
      users,
      recentCommands: this.guardrailsRepo.getRecentCommandAudits(30),
      summary: {
        activeLastHour: users.filter((u) => u.lastHourInteractions > 0).length,
        activeToday: users.filter((u) => u.todayInteractions > 0 || u.todayCommands > 0).length,
        customLimitsCount: customList.length,
        exhaustedUsersCount: users.filter(
          (u) => u.batteryLevel === 'exhausted' || u.batteryLevel === 'blocked'
        ).length
      }
    };
  }

  public checkSocialBattery(userJid: string, _userName: string): SocialBatteryResult {
    const now = Date.now();

    // Administradores quedan exentos de límite de batería social (se registra para analítica)
    if (this.isAdmin(userJid)) {
      this.guardrailsRepo.recordSocialInteraction(userJid, now);
      return { allowed: true, count: 0, limit: 0, level: 'normal' };
    }

    const { limit: effectiveLimit } = this.getEffectiveSocialBatteryLimit(userJid);
    const oneHourAgo = now - 3600 * 1000;
    const previousCount = this.guardrailsRepo.getSocialInteractionCount(userJid, oneHourAgo);
    const currentCount = previousCount + 1;

    // Registrar interacción
    this.guardrailsRepo.recordSocialInteraction(userJid, now);

    // Usuario con límite personalizado 0 (VIP / Ilimitado)
    if (effectiveLimit === 0) {
      return {
        allowed: true,
        count: currentCount,
        limit: 0,
        level: 'normal'
      };
    }

    const level = this.computeBatteryLevel(currentCount, effectiveLimit);

    if (level === 'blocked') {
      return {
        allowed: false,
        count: currentCount,
        limit: effectiveLimit,
        level: 'blocked'
      };
    }

    if (level === 'exhausted') {
      return {
        allowed: true,
        count: currentCount,
        limit: effectiveLimit,
        level: 'exhausted',
        finalMessage: 'Nos vemos dentro de una hora, che. Mi batería social necesita recargarse 🔋😴'
      };
    }

    if (level === 'very_brief') {
      return {
        allowed: true,
        count: currentCount,
        limit: effectiveLimit,
        level: 'very_brief',
        personalityDirective:
          'BATERÍA SOCIAL MUY BAJA (13-14): Estás exhausto de tanto hablar con esta misma persona pero mantén la simpatía. Responde de forma muy breve, amigable y con sueño (máximo 5 a 10 palabras), ej: "me duermo parado amigo, dame un ratito 🔋😴".'
      };
    }

    if (level === 'low_patience') {
      return {
        allowed: true,
        count: currentCount,
        limit: effectiveLimit,
        level: 'low_patience',
        personalityDirective:
          'BATERÍA SOCIAL BAJA (10-12): Mostrá cansancio con humor sano y picardía (ej: "che me vas a fundir las neuronas hoy 😂", "pará un toque crack 🔋"). Breve, simpático y directo, sin agresividad.'
      };
    }

    if (level === 'tired_humor') {
      return {
        allowed: true,
        count: currentCount,
        limit: effectiveLimit,
        level: 'tired_humor',
        personalityDirective:
          'BATERÍA SOCIAL MEDIA (6-9): Mantené la charla con buena onda y humor tranquilo; si suma, tirá un comentario simpático sobre que venís charlando seguido hoy, sin inventar promesas ni comidas.'
      };
    }

    return {
      allowed: true,
      count: currentCount,
      limit: effectiveLimit,
      level: 'normal'
    };
  }

  // ============================================================
  // 4. Gestión de Grupos Autorizados y Solicitudes de Ingreso
  // ============================================================

  public isGroupAuthorized(groupJid: string): boolean {
    return this.guardrailsRepo.isGroupAuthorized(groupJid);
  }

  public isIntroSent(groupJid: string): boolean {
    return this.guardrailsRepo.isIntroSent(groupJid);
  }

  public markIntroSent(groupJid: string): void {
    this.guardrailsRepo.markIntroSent(groupJid);
  }

  public getPendingRequestByGroup(groupJid: string): GroupJoinRequest | null {
    return this.guardrailsRepo.getPendingRequestByGroup(groupJid);
  }

  public getAllPendingRequests(): GroupJoinRequest[] {
    return this.guardrailsRepo.getAllPendingRequests();
  }

  public authorizeGroup(groupJid: string, groupName: string, authorizedBy: string = 'admin', introSent: boolean = true): void {
    this.guardrailsRepo.authorizeGroup(groupJid, groupName, authorizedBy, introSent);
  }

  public deauthorizeGroup(groupJid: string): void {
    this.guardrailsRepo.deauthorizeGroup(groupJid);
  }

  public isGroupPaused(groupJid: string): boolean {
    return this.guardrailsRepo.isGroupPaused(groupJid);
  }

  public setGroupPaused(groupJid: string, paused: boolean): boolean {
    return this.guardrailsRepo.setGroupPaused(groupJid, paused);
  }

  public updateGroupName(groupJid: string, groupName: string): void {
    this.guardrailsRepo.updateGroupName(groupJid, groupName);
  }

  public createGroupJoinRequest(
    groupJid: string,
    groupName: string,
    invitedByJid: string
  ): GroupJoinRequest {
    const existing = this.guardrailsRepo.getPendingRequestByGroup(groupJid);
    if (existing) return existing;

    const timeoutHours = parseInt(this.guardrailsRepo.getConfig('group_approval_timeout_hours', '12'), 10) || 12;
    const now = Date.now();
    const expiresAt = now + timeoutHours * 3600 * 1000;
    const id = `SOL-${Math.floor(100 + Math.random() * 900)}`;
    const cleanPhone = invitedByJid.split('@')[0].replace(/\D/g, '') || 'desconocido';

    const req: GroupJoinRequest = {
      id,
      groupJid,
      groupName: groupName || 'Grupo de WhatsApp',
      invitedByJid,
      invitedByPhone: cleanPhone,
      status: 'pending',
      createdAt: now,
      expiresAt
    };

    this.guardrailsRepo.createJoinRequest(req);
    return req;
  }

  public approveGroupJoinRequest(
    requestId: string,
    adminJid: string
  ): { success: boolean; request?: GroupJoinRequest; message: string } {
    const req = this.guardrailsRepo.getJoinRequest(requestId);
    if (!req) {
      return { success: false, message: `No se encontró la solicitud "${requestId}".` };
    }

    if (req.status !== 'pending') {
      return { success: false, message: `La solicitud "${requestId}" ya fue procesada (${req.status}).` };
    }

    this.guardrailsRepo.updateJoinRequestStatus(requestId, 'approved', adminJid);
    this.guardrailsRepo.authorizeGroup(req.groupJid, req.groupName, adminJid, false);

    return {
      success: true,
      request: req,
      message: `✅ Grupo "${req.groupName}" aprobado con éxito. El bot ya puede interactuar en el grupo.`
    };
  }

  public rejectGroupJoinRequest(
    requestId: string,
    adminJid: string
  ): { success: boolean; request?: GroupJoinRequest; message: string } {
    const req = this.guardrailsRepo.getJoinRequest(requestId);
    if (!req) {
      return { success: false, message: `No se encontró la solicitud "${requestId}".` };
    }

    if (req.status !== 'pending') {
      return { success: false, message: `La solicitud "${requestId}" ya fue procesada (${req.status}).` };
    }

    this.guardrailsRepo.updateJoinRequestStatus(requestId, 'rejected', adminJid);
    this.guardrailsRepo.deauthorizeGroup(req.groupJid);

    return {
      success: true,
      request: req,
      message: `🚫 Solicitud "${requestId}" rechazada. El bot abandonará el grupo "${req.groupName}".`
    };
  }

  public getExpiredGroupRequests(): GroupJoinRequest[] {
    return this.guardrailsRepo.getExpiredPendingRequests();
  }

  public expireGroupRequest(requestId: string): void {
    this.guardrailsRepo.updateJoinRequestStatus(requestId, 'expired', 'system_timeout');
  }

  // ============================================================
  // 5. Backups Persistentes
  // ============================================================

  public createBackup(): { filePath: string; summary: string; tableCounts: Record<string, number> } {
    const data = this.guardrailsRepo.exportBackupData();
    const backupDir = path.resolve(process.cwd(), 'data', 'backups');
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }

    const timestampStr = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `backup-${timestampStr}.json`;
    const filePath = path.join(backupDir, fileName);

    const payload = {
      botInstanceId: this.botInstanceId,
      backupCreatedAt: new Date().toISOString(),
      data
    };

    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf-8');

    const tableCounts: Record<string, number> = {};
    for (const [table, rows] of Object.entries(data)) {
      tableCounts[table] = rows.length;
    }

    const summary = `📦 *BACKUP EXITOSO*\n• Archivo: ${fileName}\n• Grupos: ${tableCounts.authorized_groups || 0}\n• Usuarios: ${tableCounts.user_statistics || 0}\n• Cumpleaños: ${tableCounts.birthdays || 0}\n• Mensajes guardados: ${tableCounts.messages || 0}`;

    return { filePath, summary, tableCounts };
  }

  // ============================================================
  // 6. Configuración Dinámica
  // ============================================================

  public getConfig(key: string, defaultValue: string = ''): string {
    return this.guardrailsRepo.getConfig(key, defaultValue);
  }

  public setConfig(key: string, value: string): void {
    this.guardrailsRepo.setConfig(key, value);
  }

  public getAllConfig(): Record<string, string> {
    return this.guardrailsRepo.getAllConfig();
  }

  // ============================================================
  // 7. Enmascaramiento de Secretos y Errores Amigables
  // ============================================================

  public maskSecrets(text: string): string {
    if (!text) return '';
    return text
      .replace(/(gsk_[A-Za-z0-9_-]{20,})/g, 'gsk_***')
      .replace(/(AIza[A-Za-z0-9_-]{20,})/g, 'AIza***')
      .replace(/((?:AI_API_KEY|GEMINI_API_KEY|DASHBOARD_TOKEN|SIGASTRA_API_KEY)\s*=\s*['"]?)[^'"\s]+/gi, '$1***')
      .replace(/(\b[A-Za-z0-9]{32,}\b)/g, '***');
  }

  public formatSafeErrorMessage(): string {
    return 'Uh, se me cruzaron los cables che... ya me anoto el temita para revisar. Probá de nuevo en un ratito! 🐶🔧';
  }

  // ============================================================
  // 8. Cooldown de Halagos / Flirteo Espontáneo (3 horas por chica)
  // ============================================================

  public canFlirtSpontaneously(userJid: string): boolean {
    const cleanPhone = userJid.split('@')[0].replace(/\D/g, '');
    const lastFlirt = this.userFlirtTimestamps.get(cleanPhone) || 0;
    const cooldownMs = 3 * 3600 * 1000; // 3 horas
    return Date.now() - lastFlirt >= cooldownMs;
  }

  public recordSpontaneousFlirt(userJid: string): void {
    const cleanPhone = userJid.split('@')[0].replace(/\D/g, '');
    this.userFlirtTimestamps.set(cleanPhone, Date.now());
  }

  // ============================================================
  // 9. Gestión de Apodos y Palabras de Activación
  // ============================================================

  public addAliases(phoneOrJid: string, aliases: string[], addedBy: string = 'admin'): string[] {
    const cleanPhone = phoneOrJid.split('@')[0].replace(/\D/g, '');
    const isLid = phoneOrJid.includes('@lid') || (cleanPhone.length >= 14 && !cleanPhone.startsWith('54'));
    const jid = isLid ? `${cleanPhone}@lid` : `${cleanPhone}@s.whatsapp.net`;
    const added: string[] = [];

    for (const alias of aliases) {
      const clean = alias.trim().toLowerCase();
      if (clean.length >= 2) {
        this.guardrailsRepo.addUserAlias(cleanPhone, jid, clean, addedBy);
        added.push(clean);
      }
    }
    return added;
  }

  public removeAlias(phoneOrJid: string, alias: string): boolean {
    const cleanPhone = phoneOrJid.split('@')[0].replace(/\D/g, '');
    return this.guardrailsRepo.removeUserAlias(cleanPhone, alias);
  }

  public getAliases(phoneOrJid: string): string[] {
    const cleanPhone = phoneOrJid.split('@')[0].replace(/\D/g, '');
    return this.guardrailsRepo.getAliasesByPhone(cleanPhone);
  }

  public getAllAliases(): UserAlias[] {
    return this.guardrailsRepo.getAllAliases();
  }

  public findUserByAlias(aliasWord: string): UserAlias | null {
    return this.guardrailsRepo.findUserByAlias(aliasWord);
  }

  public getAllAuthorizedGroups(): Array<{ groupJid: string; groupName: string; introSent: boolean; isPaused: boolean }> {
    return this.guardrailsRepo.getAllAuthorizedGroups();
  }

  // ============================================================
  // 10. Cooldowns diferenciados del Router Semántico y Saludo Diario
  // ============================================================

  public hasGreetedToday(groupJid: string, date: Date = new Date()): boolean {
    const today = getTodayCordoba(date);
    return this.guardrailsRepo.getConfig(`bot_greeted:${groupJid}:${today}`, 'false') === 'true';
  }

  public markGreetedToday(groupJid: string, date: Date = new Date()): void {
    const today = getTodayCordoba(date);
    this.guardrailsRepo.setConfig(`bot_greeted:${groupJid}:${today}`, 'true');
  }

  public canTriggerSpontaneousGroup(
    groupJid: string,
    now: number = Date.now(),
    globalCooldownMs: number = 18 * 60 * 1000,
    dailyCap: number = 10
  ): boolean {
    const softUntil = this.spontaneousSoftBackoffUntil.get(groupJid) || 0;
    if (now < softUntil) return false;

    const lastGlobal = this.spontaneousGlobalLast.get(groupJid) || 0;
    if (lastGlobal > 0 && now - lastGlobal < globalCooldownMs) return false;

    const today = getTodayCordoba(new Date(now));
    const tracker = this.spontaneousDailyCount.get(groupJid);
    if (tracker && tracker.date === today && tracker.count >= dailyCap) {
      return false;
    }

    return true;
  }

  public canTriggerSpontaneousIntent(
    groupJid: string,
    intent: SpontaneousIntent,
    now: number = Date.now()
  ): boolean {
    if (intent === 'greeting') {
      return !this.hasGreetedToday(groupJid, new Date(now));
    }
    const key = `${groupJid}:${intent}`;
    const last = this.spontaneousIntentLast.get(key) || 0;
    const cooldown = DEFAULT_INTENT_COOLDOWNS_MS[intent];
    return last === 0 || now - last >= cooldown;
  }

  public recordSpontaneousIntent(
    groupJid: string,
    intent: SpontaneousIntent,
    now: number = Date.now()
  ): void {
    this.spontaneousGlobalLast.set(groupJid, now);
    this.spontaneousIntentLast.set(`${groupJid}:${intent}`, now);
    this.spontaneousSoftBackoffUntil.delete(groupJid);

    const today = getTodayCordoba(new Date(now));
    const tracker = this.spontaneousDailyCount.get(groupJid);
    if (!tracker || tracker.date !== today) {
      this.spontaneousDailyCount.set(groupJid, { date: today, count: 1 });
    } else {
      tracker.count++;
    }

    if (intent === 'greeting') {
      this.markGreetedToday(groupJid, new Date(now));
    }
  }

  public recordSpontaneousSoftBackoff(
    groupJid: string,
    now: number = Date.now(),
    backoffMs: number = 4 * 60 * 1000
  ): void {
    this.spontaneousSoftBackoffUntil.set(groupJid, now + backoffMs);
  }
}
