import { downloadMediaMessage, type WASocket, type WAMessage } from '@whiskeysockets/baileys';
import {
  getMentionedJids,
  getSenderJid,
  getQuotedContext,
  extractMediaDescriptor,
  isIncomingAudioMessage,
  getAudioDurationSeconds
} from '../utils/message.js';
import type { TtsService } from '../services/tts.service.js';
import { isSilenceToken } from '../utils/chat-format.js';
import { MessageRepository, type StoredMessage } from '../database/repositories/message.repository.js';
import { BirthdayRepository } from '../database/repositories/birthday.repository.js';
import { MentionService } from '../services/mention.service.js';
import { StatisticsRepository } from '../database/repositories/statistics.repository.js';
import { CommandService } from '../services/command.service.js';
import { AIService } from '../services/ai.service.js';
import { character } from '../config/character.js';
import type { ChatMessage } from '../ai/types.js';
import type { GuardrailsService } from '../services/guardrails.service.js';
import type { ReminderService } from '../services/reminder.service.js';
import type { MemoryRagService } from '../services/memory-rag.service.js';
import type { InteractionRouterService, BurstMessageInput } from '../services/interaction-router.service.js';
import { GroupBurstBuffer } from './burst-debouncer.js';

export interface EventHandlerConfig {
  getSocket: () => WASocket | null;
  messageRepo: MessageRepository;
  mentionService: MentionService;
  statsRepo: StatisticsRepository;
  commandService: CommandService;
  aiService: AIService;
  guardrailsService?: GuardrailsService;
  birthdayRepo?: BirthdayRepository;
  reminderService?: ReminderService;
  memoryRagService?: MemoryRagService;
  interactionRouter?: InteractionRouterService;
  ttsService?: TtsService;
  groqApiKey?: string;
  botCleanJid?: string;
  botLid?: string;
  targetGroupJid?: string;
  contextWindowMessages?: number;
  burstDebounceMs?: number;
  burstMaxWaitMs?: number;
  userCooldownMs?: number;
  groupCooldownMs?: number;
  dryRun?: boolean;
  userOnboardingCooldownMs?: number;
  onHumanMessage?: (timestamp: number) => void;
}

interface PendingBurstItem extends BurstMessageInput {
  msg: WAMessage;
}

function parseRawQuoted(raw: string | undefined): { author?: string; text?: string } {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return {
        author: typeof parsed.author === 'string' ? parsed.author : undefined,
        text: typeof parsed.text === 'string' ? parsed.text : undefined
      };
    }
  } catch {}
  return {};
}

export class EventHandler {
  private processedMsgIds = new Set<string>();
  private userCooldowns = new Map<string, number>();
  private groupCooldowns = new Map<string, number>();
  private userOnboardingCooldowns = new Map<string, number>();
  private botJokeMsgIds = new Set<string>();
  private burstBuffer: GroupBurstBuffer<PendingBurstItem>;
  private readonly contextWindowMessages: number;

  constructor(private config: EventHandlerConfig) {
    this.contextWindowMessages = config.contextWindowMessages ?? 20;
    this.burstBuffer = new GroupBurstBuffer<PendingBurstItem>({
      debounceMs: config.burstDebounceMs ?? 5000,
      maxWaitMs: config.burstMaxWaitMs ?? 15000,
      maxItems: 12,
      onFlush: async (groupJid, items) => {
        await this.handleBurstFlush(groupJid, items);
      }
    });
  }

  public dispose(): void {
    this.burstBuffer.dispose();
  }

  public cancelPendingBurst(groupJid: string): void {
    this.burstBuffer.cancel(groupJid);
  }

  public async handleMessage(msg: WAMessage): Promise<void> {
    const msgId = msg.key.id;
    const remoteJid = msg.key.remoteJid || '';
    const fromMe = msg.key.fromMe;

    // 0. Ignorar estados de WhatsApp (@broadcast)
    if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@broadcast')) {
      return;
    }

    // 1. Ignorar mensajes propios para evitar bucles infinitos
    if (fromMe) return;

    // 2. Deduplicación de eventos
    if (!msgId || this.processedMsgIds.has(msgId)) return;
    this.addProcessedId(msgId);

    const isGroup = remoteJid.endsWith('@g.us');
    const descriptor = extractMediaDescriptor(msg);
    const incomingIsAudio = isIncomingAudioMessage(msg);
    let text = descriptor.content.trim();
    const senderJid = getSenderJid(msg);
    const pushName = msg.pushName || 'Usuario';

    // Evitar bucle si el sender coincide con el JID o LID del bot
    const botLidClean = this.config.botLid ? this.config.botLid.replace(/@.*$/, '') : '';
    const isBotSender =
      (this.config.botCleanJid && senderJid === this.config.botCleanJid) ||
      (this.config.botLid && senderJid === this.config.botLid) ||
      (botLidClean && senderJid.includes(botLidClean)) ||
      (this.config.reminderService && this.config.reminderService.isBotJid(senderJid));
    if (isBotSender) {
      return;
    }

    // 2b. Regla Multi-bot: Ignorar completamente comandos y mensajes que comiencen con '!' (otros bots del grupo)
    const cleanLeadingText = text.replace(/^@\S+\s+/i, '').trim();
    if (text.startsWith('!') || cleanLeadingText.startsWith('!')) {
      return;
    }

    // 3. Gatekeeper de Grupos y Privados (DMs)
    if (!isGroup) {
      const isAdmin = this.config.guardrailsService
        ? this.config.guardrailsService.isAdmin(senderJid)
        : false;

      if (!isAdmin) return;
      if (!this.config.commandService.isCommand(text)) return;
    } else {
      const isAuthorized = this.config.guardrailsService
        ? this.config.guardrailsService.isGroupAuthorized(remoteJid)
        : !this.config.targetGroupJid || remoteJid === this.config.targetGroupJid;

      if (!isAuthorized) {
        const isAdmin = this.config.commandService.checkAdminPermission(senderJid, pushName);
        const isApproving = text.startsWith('/aprobar');
        if (!(isAdmin && isApproving)) {
          return;
        }
      }
    }

    const rawTimestamp = msg.messageTimestamp;
    const timestamp =
      typeof rawTimestamp === 'number'
        ? rawTimestamp < 1e11
          ? rawTimestamp * 1000
          : rawTimestamp
        : Date.now();
    const mentionedJids = getMentionedJids(msg);
    const quoted = getQuotedContext(msg);

    // Notificar actividad humana para /status
    this.config.onHumanMessage?.(timestamp);

    // Resolver rawQuoted con autor legible si existe cita
    let rawQuotedJson: string | undefined;
    if (quoted) {
      const quotedParticipant = quoted.participant || '';
      const resolvedAuthor =
        (quotedParticipant ? this.config.messageRepo.getUserNameByJid(quotedParticipant) : null) ||
        (quotedParticipant ? quotedParticipant.split('@')[0] : 'alguien');
      rawQuotedJson = JSON.stringify({
        author: resolvedAuthor,
        text: (quoted.text || '').replace(/\s+/g, ' ').trim().slice(0, 120)
      });
    }

    // 4. Ingestión Pasiva: Registrar mensajes (texto + etiquetas multimedia + citas) en grupos autorizados
    if (text && isGroup) {
      this.config.messageRepo.save({
        id: msgId,
        groupJid: remoteJid,
        senderJid,
        senderName: pushName,
        content: text,
        timestamp,
        rawQuoted: rawQuotedJson
      });

      if (!descriptor.isMediaOnly) {
        this.config.mentionService.recordMentions(
          remoteJid,
          msgId,
          senderJid,
          pushName,
          text,
          mentionedJids,
          timestamp
        );
      }

      this.config.statsRepo.recordMessage(remoteJid, senderJid, pushName, timestamp);
    }

    // Pausa manual de respuestas por grupo: seguimos guardando mensajes en silencio, pero no respondemos
    if (isGroup && this.config.guardrailsService?.isGroupPaused(remoteJid)) {
      this.burstBuffer.cancel(remoteJid);
      return;
    }

    const sock = this.config.getSocket();
    if (!sock) return;

    const botFullId = sock.user?.id || '';
    const botCleanJid =
      this.config.botCleanJid || (botFullId ? botFullId.split(':')[0] + '@s.whatsapp.net' : '');
    const botLid = sock.user?.lid ? sock.user.lid.split(':')[0] + '@lid' : this.config.botLid || '';

    const botPhoneNum = botCleanJid.split('@')[0];
    const botLidNum = botLid ? botLid.split('@')[0] : '';

    // Onboarding de primer ingreso a un grupo autorizado
    const isApproving = text.startsWith('/aprobar');
    if (
      isGroup &&
      !isApproving &&
      this.config.guardrailsService &&
      !this.config.guardrailsService.isIntroSent(remoteJid)
    ) {
      this.config.guardrailsService.markIntroSent(remoteJid);
      const introMsg =
        'Hola a todos 👋 Soy Mequetrefe, el bot asistente de este grupo. Estoy acá para dar una mano con recordatorios, menciones, resúmenes y tirar buena onda. Para ver qué puedo hacer, tiren /ayuda. ¡Un gusto sumarme!';
      if (this.config.dryRun) {
        console.log(`🧪 [DRY_RUN Intro] en ${remoteJid}: "${introMsg}"`);
      } else {
        try {
          await sock.sendMessage(remoteJid, { text: introMsg });
        } catch (e: any) {
          console.warn(`⚠️ [Guardrails] Error enviando intro a ${remoteJid}:`, e?.message || e);
        }
      }
    }

    // 5. Manejo de Comandos Explícitos (/...)
    if (this.config.commandService.isCommand(text)) {
      if (isGroup) {
        this.burstBuffer.cancel(remoteJid);
      }

      if (this.config.guardrailsService) {
        const commandName = text.trim().split(/\s+/)[0];
        const rateLimitCheck = this.config.guardrailsService.checkCommandRateLimit(
          senderJid,
          pushName,
          remoteJid,
          commandName
        );
        if (!rateLimitCheck.allowed) {
          console.log(
            `🛡️ [Guardrails] Comando bloqueado por rate limit: ${senderJid} -> ${commandName} (${rateLimitCheck.reason})`
          );
          return;
        }
      }

      try {
        console.log(`⚡ [Comando] De ${pushName} en ${remoteJid}: "${text}"`);
        const cmdResult = await this.config.commandService.executeCommand(
          remoteJid,
          senderJid,
          pushName,
          text,
          mentionedJids
        );

        if (cmdResult.handled && cmdResult.replyAudioText) {
          if (this.config.dryRun) {
            console.log(`🧪 [DRY_RUN Voz] Para ${remoteJid}: "${cmdResult.replyAudioText.slice(0, 80)}"`);
          } else {
            await this.sendVoiceOrTextReply(sock, remoteJid, cmdResult.replyAudioText, msg, true, botCleanJid);
          }
        } else if (cmdResult.handled && cmdResult.replyText) {
          if (this.config.dryRun) {
            console.log(
              `🧪 [DRY_RUN] Comando ejecutado para ${remoteJid}: "${cmdResult.replyText.slice(0, 80)}..."`
            );
          } else {
            const quoteOption = cmdResult.quotedMessageId
              ? { quoted: { key: { id: cmdResult.quotedMessageId, remoteJid } } as any }
              : { quoted: msg };
            await sock.sendMessage(remoteJid, { text: cmdResult.replyText }, quoteOption);
          }
        }

        if (cmdResult.action === 'group_approved' && cmdResult.actionGroupJid) {
          if (this.config.guardrailsService) {
            const alreadySent = this.config.guardrailsService.isIntroSent(cmdResult.actionGroupJid);
            this.config.guardrailsService.markIntroSent(cmdResult.actionGroupJid);
            if (!alreadySent && cmdResult.actionGroupJid !== remoteJid) {
              const introMsg =
                'Hola a todos 👋 Soy Mequetrefe, el bot asistente de este grupo. Estoy acá para dar una mano con recordatorios, menciones, resúmenes y tirar buena onda. Para ver qué puedo hacer, tiren /ayuda. ¡Un gusto sumarme!';
              await sock.sendMessage(cmdResult.actionGroupJid, { text: introMsg });
            }
          }
        } else if (cmdResult.action === 'group_rejected' && cmdResult.actionGroupJid) {
          try {
            await sock.groupLeave(cmdResult.actionGroupJid);
            console.log(`👋 [Guardrails] Bot salió del grupo rechazado: ${cmdResult.actionGroupJid}`);
          } catch (e: any) {
            console.warn(
              `⚠️ [Guardrails] Error al salir del grupo rechazado ${cmdResult.actionGroupJid}:`,
              e?.message || e
            );
          }
        }
      } catch (err: any) {
        console.error(`❌ Error ejecutando comando en ${remoteJid}:`, err?.message || err);
      }
      return;
    }

    // 6. Activación conversacional en grupos
    let isQuotingBot = false;
    const profileName = sock.user?.name || '';
    const dynamicNames = Array.from(
      new Set([character.displayName, character.keyName, profileName, 'bot', 'vector'])
    ).filter((n) => Boolean(n && n.trim().length > 1));
    const nameRegex = new RegExp(
      `@(${dynamicNames.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`,
      'i'
    );

    const isSenderAdmin =
      typeof this.config.commandService.checkAdminPermission === 'function'
        ? this.config.commandService.checkAdminPermission(senderJid, pushName)
        : false;

    let incomingWasAudio = false;
    if (isGroup) {
      let isMentioned =
        (botPhoneNum && mentionedJids.some((j) => j.includes(botPhoneNum))) ||
        (botLidNum && mentionedJids.some((j) => j.includes(botLidNum))) ||
        nameRegex.test(text);

      isQuotingBot = Boolean(
        quoted?.participant &&
          ((botPhoneNum && quoted.participant.includes(botPhoneNum)) ||
            (botLidNum && quoted.participant.includes(botLidNum)))
      );

      if (incomingIsAudio && this.config.ttsService) {
        const voiceCfg = this.config.ttsService.getConfig();
        const audioSecs = getAudioDurationSeconds(msg);
        console.log(
          `🎙️ [Voice] Audio entrante de ${pushName} (${audioSecs}s) · quotingBot=${isQuotingBot} · voiceEnabled=${this.config.ttsService.isEnabled}`
        );
        if (
          voiceCfg.voiceTranscribeIncoming &&
          audioSecs <= 65 &&
          (isQuotingBot || voiceCfg.voiceReplyToAudio)
        ) {
          const canUsePaidForAudio = Boolean(
            voiceCfg.voiceAllowPaidApi || (isSenderAdmin && voiceCfg.voiceAdminBypassQuota)
          );
          const freeAvailable =
            typeof this.config.aiService.isFreeApiAvailable === 'function'
              ? this.config.aiService.isFreeApiAvailable()
              : true;

          const silentLogger: any = {
            level: 'silent',
            trace() {},
            debug() {},
            info() {},
            warn() {},
            error() {},
            fatal() {},
            child() {
              return this;
            }
          };
          const dlCtx = {
            logger: silentLogger,
            reuploadRequest: sock.updateMediaMessage
          };

          let transcript = '';
          let transcriptProvider = '';
          let rawBuf: Buffer | null = null;
          if (freeAvailable && this.config.groqApiKey) {
            try {
              rawBuf = (await downloadMediaMessage(msg, 'buffer', {}, dlCtx)) as Buffer;
              transcript = await this.config.ttsService.transcribeAudioWithGroq(
                rawBuf,
                this.config.groqApiKey
              );
              if (transcript) transcriptProvider = 'groq-whisper';
            } catch (err: any) {
              console.warn(`⚠️ [Voice] Error transcribiendo con Groq Whisper:`, err?.message || err);
            }
          }

          if (
            !transcript &&
            canUsePaidForAudio &&
            typeof this.config.aiService.transcribeAudioWithGemini === 'function'
          ) {
            try {
              if (!rawBuf) {
                rawBuf = (await downloadMediaMessage(msg, 'buffer', {}, dlCtx)) as Buffer;
              }
              transcript = await this.config.aiService.transcribeAudioWithGemini(
                rawBuf,
                'audio/ogg',
                isSenderAdmin && voiceCfg.voiceAdminBypassQuota,
                remoteJid
              );
              if (transcript) transcriptProvider = 'gemini-stt';
            } catch (err: any) {
              console.warn(`⚠️ [Voice] Error transcribiendo con Gemini STT:`, err?.message || err);
            }
          } else if (!transcript && !freeAvailable && !canUsePaidForAudio) {
            console.log(
              `🛡️ [Voice] Cuota gratuita agotada: omitiendo transcripción paga de audio de ${pushName}.`
            );
          }

          if (transcript) {
            console.log(`🎧 [Voice] Transcripción OK (${transcriptProvider}): "${transcript.slice(0, 80)}"`);
            text = `(nota de voz transcripta): ${transcript}`;
            // Persist transcript so history/summary/RAG see what was said
            this.config.messageRepo.save({
              id: msgId,
              groupJid: remoteJid,
              senderJid,
              senderName: pushName,
              content: text,
              timestamp,
              rawQuoted: rawQuotedJson
            });
            if (nameRegex.test(transcript) || /\bmequetrefe\b/i.test(transcript)) {
              isMentioned = true;
            }
          } else if (isQuotingBot) {
            text = '(te mandó una nota de voz pero el audio llegó vacío o no se pudo transcribir)';
          }
        }
        if (isQuotingBot || isMentioned) {
          incomingWasAudio = true;
        }
      }

      // Si NO es mención ni cita directa -> encolar en debounce de ráfagas para el router semántico
      if (!isMentioned && !isQuotingBot) {
        if (this.config.interactionRouter && text) {
          this.burstBuffer.push(remoteJid, {
            id: msgId,
            senderJid,
            senderName: pushName,
            content: text,
            timestamp,
            msg
          });
        }
        return;
      }

      // Mención o cita directa: cancelar cualquier evaluación espontánea pendiente en este grupo
      this.burstBuffer.cancel(remoteJid);
    }

    // 7. Batería Social (15 preguntas/interacciones por hora por usuario en menciones directas)
    let socialBatteryDirective: string | undefined;
    if (this.config.guardrailsService) {
      const battery = this.config.guardrailsService.checkSocialBattery(senderJid, pushName);
      if (!battery.allowed) {
        console.log(
          `🔋 [Batería Social] Silencio absoluto para ${pushName} (${senderJid}) - Límite de 15 superado.`
        );
        return;
      }

      if (battery.level === 'exhausted' && battery.finalMessage) {
        console.log(`🔋 [Batería Social] Nivel 15 para ${pushName} (${senderJid}). Enviando cierre.`);
        if (this.config.dryRun) {
          console.log(`🧪 [DRY_RUN Batería Social] ${battery.finalMessage}`);
        } else {
          const sent = await sock.sendMessage(
            remoteJid,
            { text: battery.finalMessage },
            { quoted: msg }
          );
          const botMsgId = sent?.key?.id || `bot-${Date.now()}`;
          this.addProcessedId(botMsgId);
          this.config.messageRepo.save({
            id: botMsgId,
            groupJid: remoteJid,
            senderJid: botCleanJid,
            senderName: character.displayName,
            content: battery.finalMessage,
            timestamp: Date.now()
          });
        }
        return;
      }

      socialBatteryDirective = battery.personalityDirective;
    }

    // 8. Cooldown anti-flood por usuario
    const now = Date.now();
    const userCooldown = this.config.userCooldownMs ?? 1200;
    const lastUserTime = this.userCooldowns.get(senderJid) || 0;
    if (now - lastUserTime < userCooldown) {
      console.log(`⏱️ [Cooldown] Ignorado flood de ${pushName} en ${remoteJid}`);
      return;
    }

    this.userCooldowns.set(senderJid, now);
    this.groupCooldowns.set(remoteJid, now);

    // 8.5. Intercepción de recordatorios en lenguaje natural
    if (this.config.reminderService) {
      const candidateReminderText = text.replace(/^@\S+\s+/i, '').trim();
      const reminderParsed = this.config.reminderService.parseReminderRequest(
        candidateReminderText,
        senderJid,
        pushName,
        mentionedJids
      );

      if (reminderParsed.isReminder) {
        if (
          reminderParsed.error ||
          !reminderParsed.targetTimestamp ||
          !reminderParsed.timeLabel ||
          !reminderParsed.message
        ) {
          const errReply =
            reminderParsed.error ||
            '⚠️ No pude entender el horario del aviso. Probá con: "a las 18:00", "en 30m" o "mañana a las 9am".';
          if (this.config.dryRun) {
            console.log(`🧪 [DRY_RUN Recordatorio] Error: ${errReply}`);
          } else {
            await sock.sendMessage(remoteJid, { text: errReply }, { quoted: msg });
          }
          return;
        }

        const isAdmin = this.config.commandService.checkAdminPermission(senderJid, pushName);
        const result = this.config.reminderService.createReminder({
          groupJid: remoteJid,
          createdByJid: senderJid,
          createdByName: pushName,
          message: reminderParsed.message,
          targetTimestamp: reminderParsed.targetTimestamp,
          timeLabel: reminderParsed.timeLabel,
          targetJid: reminderParsed.targetJid,
          targetName: reminderParsed.targetName,
          isGroupBroadcast: reminderParsed.isGroupBroadcast,
          isAdmin
        });

        if (!result.success || !result.reminder) {
          const errMsg = `⚠️ ${result.error || 'No se pudo agendar el recordatorio.'}`;
          if (this.config.dryRun) {
            console.log(`🧪 [DRY_RUN Recordatorio] Límite: ${errMsg}`);
          } else {
            await sock.sendMessage(remoteJid, { text: errMsg }, { quoted: msg });
          }
          return;
        }

        const confirmMsg = this.config.reminderService.formatConfirmationMessage(
          result.reminder,
          reminderParsed.timeLabel
        );

        if (this.config.dryRun) {
          console.log(`🧪 [DRY_RUN Recordatorio] Confirmado: ${confirmMsg}`);
        } else {
          const sent = await sock.sendMessage(remoteJid, { text: confirmMsg }, { quoted: msg });
          const botMsgId = sent?.key?.id || `bot-${Date.now()}`;
          this.addProcessedId(botMsgId);
          this.config.messageRepo.save({
            id: botMsgId,
            groupJid: remoteJid,
            senderJid: botCleanJid,
            senderName: character.displayName,
            content: confirmMsg,
            timestamp: Date.now()
          });
        }
        return;
      }
    }

    // 9. Respuesta conversacional directa vía IA (ventana real + RAG, sin [SILENCIO])
    try {
      console.log(`🎯 [Interacción] ${pushName} habló con el bot en ${remoteJid}: "${text}"`);

      try {
        await sock.readMessages([msg.key]);
      } catch {}

      await sock.sendPresenceUpdate('composing', remoteJid);

      let cleanPrompt = text;
      if (botPhoneNum) cleanPrompt = cleanPrompt.replace(new RegExp(`@${botPhoneNum}`, 'gi'), '');
      if (botLidNum) cleanPrompt = cleanPrompt.replace(new RegExp(`@${botLidNum}`, 'gi'), '');
      cleanPrompt = cleanPrompt.replace(nameRegex, '').trim();

      const recentStored = this.loadHistoryExcluding(remoteJid, msgId);
      const recentHistory = this.toChatMessages(recentStored, botPhoneNum, botLidNum);

      // RAG híbrido (FTS5 + embeddings)
      let ragBullets: string[] = [];
      let ragMemoryIds: string[] = [];
      if (this.config.memoryRagService) {
        const ragRes = await this.config.memoryRagService.retrieveRelevantMemories({
          groupJid: remoteJid,
          recentMessages: [
            ...recentStored,
            { senderJid, senderName: pushName, content: cleanPrompt || text }
          ],
          activeParticipantJids: [senderJid],
          activeParticipantNames: [pushName],
          now
        });
        ragBullets = ragRes.bullets;
        ragMemoryIds = ragRes.memoryIds;
      }

      const userProfile = this.config.birthdayRepo?.get(senderJid);
      const userGender = userProfile?.gender || null;
      const isReplyingToBotJoke = Boolean(quoted?.stanzaId && this.botJokeMsgIds.has(quoted.stanzaId));

      const adminBypassPaidCap = Boolean(
        isSenderAdmin && this.config.ttsService?.getConfig().voiceAdminBypassQuota
      );
      const genOpts = {
        userGender,
        userName: pushName,
        isReplyingToBotJoke,
        personalityDirective: socialBatteryDirective,
        relevantMemories: ragBullets,
        allowSilence: false,
        maxHistoryMessages: this.contextWindowMessages,
        bypassPaidCap: adminBypassPaidCap
      };

      let aiReply = '';
      let usedPaidProvider = false;
      if (typeof this.config.aiService.generateGroupReplyWithMeta === 'function') {
        const metaRes = await this.config.aiService.generateGroupReplyWithMeta(
          remoteJid,
          cleanPrompt || text,
          pushName,
          recentHistory,
          genOpts
        );
        aiReply = metaRes.text;
        usedPaidProvider = metaRes.isPaidProvider;
      } else {
        aiReply = await this.config.aiService.generateGroupReply(
          remoteJid,
          cleanPrompt || text,
          pushName,
          recentHistory,
          genOpts
        );
      }

      if (!aiReply || !aiReply.trim()) {
        try {
          await sock.sendPresenceUpdate('paused', remoteJid);
        } catch {}
        console.warn(`⚠️ [Interacción] Respuesta vacía tras limpieza para ${remoteJid}; omitiendo envío.`);
        return;
      }

      const ttsBody = aiReply;
      let onboardingSuffix = '';

      // Onboarding proactivo (cada 24h, exclusivamente en menciones directas)
      const hasBirthday = Boolean(userProfile && userProfile.day > 0 && userProfile.month > 0);
      const hasGender = Boolean(
        userProfile && (userProfile.gender === 'male' || userProfile.gender === 'female')
      );
      const isProfileIncomplete = !hasBirthday || !hasGender;

      if (isProfileIncomplete && this.config.birthdayRepo) {
        const memLast = this.userOnboardingCooldowns.get(senderJid) || 0;
        const dbLastStr =
          this.config.guardrailsService?.getConfig(`onboard_prompt:${senderJid}`, '0') || '0';
        const dbLast = parseInt(dbLastStr, 10) || 0;
        const lastOnboardingPrompt = Math.max(memLast, dbLast);
        const onboardingCooldown = this.config.userOnboardingCooldownMs ?? 24 * 60 * 60 * 1000;

        if (now - lastOnboardingPrompt >= onboardingCooldown) {
          this.userOnboardingCooldowns.set(senderJid, now);
          this.config.guardrailsService?.setConfig(`onboard_prompt:${senderJid}`, String(now));
          const isNeverRegistered = !userProfile;

          if (isNeverRegistered) {
            onboardingSuffix =
              '\n\n¡Che, no te tengo en mi lista! Si querés que te salude para tu cumple y sepa cómo tratarte, tirame un `/registrarse DD/MM el` (o `ella`) 😉🎂';
          } else {
            onboardingSuffix =
              '\n\n¡Che, sabés qué? Se me traspapelaron algunos de tus datos... ¿cuándo cumplís y preferís que te trate de él o ella? Tirame un `/registrarse DD/MM el` (o `ella`) así te anoto bien! 😉🎂';
          }
          aiReply += onboardingSuffix;
        }
      }

      try {
        await sock.sendPresenceUpdate('paused', remoteJid);
      } catch {}

      let preferAudio = false;
      if (this.config.ttsService?.isEnabled) {
        const vCfg = this.config.ttsService.getConfig();
        const explicitAudioAsk =
          vCfg.voiceAllowExplicitRequest &&
          /\b(en audio|por audio|mandame un audio|manda un audio|con tu voz|hablame|nota de voz|decilo en audio)\b/i.test(
            text
          );
        const randomAudio =
          vCfg.voiceRandomChancePct > 0 && Math.random() * 100 < vCfg.voiceRandomChancePct;
        const wantsAudio = Boolean(
          (incomingWasAudio && vCfg.voiceReplyToAudio) || explicitAudioAsk || randomAudio
        );

        if (wantsAudio) {
          const freeAvailable =
            typeof this.config.aiService.isFreeApiAvailable === 'function'
              ? this.config.aiService.isFreeApiAvailable()
              : true;
          const usedPaidOrExhausted = Boolean(usedPaidProvider || !freeAvailable);
          const allowPaidForSender = Boolean(
            vCfg.voiceAllowPaidApi || (isSenderAdmin && vCfg.voiceAdminBypassQuota)
          );
          if (usedPaidOrExhausted && !allowPaidForSender) {
            preferAudio = false;
            console.log(
              `🛡️ [Voice] Cuota gratuita agotada / respuesta vía API paga: respondiendo en texto a ${pushName} (voiceAllowPaidApi=false).`
            );
          } else {
            preferAudio = true;
          }
        }
      }

      if (this.config.dryRun) {
        console.log(
          `🧪 [DRY_RUN${preferAudio ? ' Voz' : ''}] Respuesta IA para ${remoteJid}: "${aiReply.slice(0, 80)}..."`
        );
      } else {
        await this.sendVoiceOrTextReply(
          sock,
          remoteJid,
          preferAudio ? ttsBody : aiReply,
          msg,
          preferAudio,
          botCleanJid,
          preferAudio ? aiReply : undefined
        );
      }

      if (ragMemoryIds.length > 0 && this.config.memoryRagService) {
        this.config.memoryRagService.markUsed(ragMemoryIds, Date.now());
      }
    } catch (err: any) {
      console.error(`❌ Error generando respuesta IA para ${remoteJid}:`, err?.message || err);
    }
  }

  /**
   * Evaluates a debounced burst of passive group messages via the semantic router.
   */
  private async handleBurstFlush(groupJid: string, items: PendingBurstItem[]): Promise<void> {
    if (!this.config.interactionRouter || items.length === 0) return;
    if (this.config.guardrailsService?.isGroupPaused(groupJid)) return;

    const sock = this.config.getSocket();
    if (!sock) return;

    const now = Date.now();
    const lastItem = items[items.length - 1];
    const botFullId = sock.user?.id || '';
    const botCleanJid =
      this.config.botCleanJid || (botFullId ? botFullId.split(':')[0] + '@s.whatsapp.net' : '');
    const botLid = sock.user?.lid ? sock.user.lid.split(':')[0] + '@lid' : this.config.botLid || '';
    const botPhoneNum = botCleanJid.split('@')[0];
    const botLidNum = botLid ? botLid.split('@')[0] : '';

    const burstIds = new Set(items.map((i) => i.id));
    const recentStoredAll = this.config.messageRepo.getRecentMessages(
      groupJid,
      this.contextWindowMessages + items.length
    );
    const priorHistory = recentStoredAll
      .filter((m) => !burstIds.has(m.id))
      .slice(-this.contextWindowMessages);

    const decision = await this.config.interactionRouter.evaluateBurst({
      groupJid,
      burstMessages: items,
      recentContext: priorHistory.slice(-8).map((m) => `${m.senderName}: ${m.content}`),
      now
    });

    if (!decision.shouldReply || decision.intent === 'none') {
      return;
    }

    const intentDescriptions: Record<string, string> = {
      greeting: 'Saludo general cálido y breve al grupo (primer saludo del día).',
      congrats: `Alguien compartió algo lindo o una buena noticia${decision.targetUser ? ` (${decision.targetUser})` : ''}${decision.topic ? ` sobre ${decision.topic}` : ''}. Alegrate genuinamente con buena onda.`,
      support: `Alguien contó que está triste, nervioso, cansado o tuvo un mal día${decision.targetUser ? ` (${decision.targetUser})` : ''}. Dejá la joda y bancalo cortito y sincero (sin consejos médicos ni autoayuda).`,
      topic_hook: `El grupo está charlando sobre ${decision.topic || 'un tema interesante'}. Sumá un aporte breve, curiosidad, recomendación o referencia natural si encaja.`,
      banter: `Pie claro de humor blanco${decision.topic ? ` sobre ${decision.topic}` : ''}. Tirale un remate corto y simpático, cero agresividad.`
    };

    try {
      const historyForGen = this.toChatMessages(
        recentStoredAll.filter((m) => m.id !== lastItem.id).slice(-this.contextWindowMessages),
        botPhoneNum,
        botLidNum
      );

      let ragBullets: string[] = [];
      let ragMemoryIds: string[] = [];
      if (this.config.memoryRagService) {
        const ragRes = await this.config.memoryRagService.retrieveRelevantMemories({
          groupJid,
          recentMessages: recentStoredAll.slice(-8),
          activeParticipantJids: items.map((i) => i.senderJid),
          activeParticipantNames: items.map((i) => i.senderName),
          now
        });
        ragBullets = ragRes.bullets;
        ragMemoryIds = ragRes.memoryIds;
      }

      const lastUserGender = this.config.birthdayRepo?.get(lastItem.senderJid)?.gender || null;

      const aiReply = await this.config.aiService.generateGroupReply(
        groupJid,
        lastItem.content,
        lastItem.senderName,
        historyForGen,
        {
          userGender: lastUserGender,
          userName: decision.targetUser || lastItem.senderName,
          intentHint: intentDescriptions[decision.intent] || intentDescriptions.topic_hook,
          relevantMemories: ragBullets,
          allowSilence: true,
          maxHistoryMessages: this.contextWindowMessages
        }
      );

      // Si el modelo decide [SILENCIO], abortar sin enviar ni quemar cooldown del RAG
      if (isSilenceToken(aiReply)) {
        console.log(`🤫 [Router] Modelo eligió [SILENCIO] para ${groupJid} (intent: ${decision.intent}).`);
        this.config.guardrailsService?.recordSpontaneousSoftBackoff(groupJid, now);
        return;
      }

      if (this.config.dryRun) {
        console.log(
          `🧪 [DRY_RUN Espontáneo:${decision.intent}] en ${groupJid}: "${aiReply.slice(0, 100)}"`
        );
      } else {
        const sent = await sock.sendMessage(groupJid, { text: aiReply }, { quoted: lastItem.msg });
        const botMsgId = sent?.key?.id || `bot-${Date.now()}`;
        this.addProcessedId(botMsgId);
        if (sent?.key?.id) {
          this.botJokeMsgIds.add(sent.key.id);
          if (this.botJokeMsgIds.size > 200) {
            const first = this.botJokeMsgIds.values().next().value;
            if (first) this.botJokeMsgIds.delete(first);
          }
        }
        this.config.messageRepo.save({
          id: botMsgId,
          groupJid,
          senderJid: botCleanJid || 'bot@s.whatsapp.net',
          senderName: character.displayName,
          content: aiReply,
          timestamp: Date.now()
        });
      }

      this.config.guardrailsService?.recordSpontaneousIntent(groupJid, decision.intent, now);
      if (ragMemoryIds.length > 0 && this.config.memoryRagService) {
        this.config.memoryRagService.markUsed(ragMemoryIds, Date.now());
      }
    } catch (err: any) {
      console.error(`❌ Error generando intervención espontánea en ${groupJid}:`, err?.message || err);
    }
  }

  private loadHistoryExcluding(groupJid: string, excludeMsgId: string): StoredMessage[] {
    const raw = this.config.messageRepo.getRecentMessages(
      groupJid,
      this.contextWindowMessages + 1
    );
    return raw.filter((m) => m.id !== excludeMsgId).slice(-this.contextWindowMessages);
  }

  private toChatMessages(
    stored: StoredMessage[],
    botPhoneNum: string,
    botLidNum: string
  ): ChatMessage[] {
    return stored.map((m) => {
      const isBot =
        (Boolean(botPhoneNum) && m.senderJid.includes(botPhoneNum)) ||
        (Boolean(botLidNum) && m.senderJid.includes(botLidNum));
      const quoted = parseRawQuoted(m.rawQuoted);
      return {
        id: m.id,
        role: isBot ? 'assistant' : 'user',
        senderName: m.senderName,
        text: m.content,
        timestamp: m.timestamp,
        quotedAuthor: quoted.author,
        quotedText: quoted.text
      };
    });
  }

  private async sendVoiceOrTextReply(
    sock: WASocket,
    remoteJid: string,
    spokenOrText: string,
    quotedMsg: WAMessage,
    preferAudio: boolean,
    botCleanJid: string,
    fallbackFullText?: string
  ): Promise<void> {
    const textToStore = fallbackFullText || spokenOrText;
    let sent: any = null;

    if (preferAudio && this.config.ttsService?.isEnabled) {
      try {
        await sock.sendPresenceUpdate('recording', remoteJid);
      } catch {}
      try {
        const { oggBuffer } = await this.config.ttsService.synthesizeWhatsAppVoiceNote(spokenOrText);
        sent = await sock.sendMessage(
          remoteJid,
          {
            audio: oggBuffer,
            mimetype: 'audio/ogg; codecs=opus',
            ptt: true
          },
          { quoted: quotedMsg }
        );
      } catch (err: any) {
        console.warn(`⚠️ [Voice] Error enviando nota de voz, haciendo fallback a texto:`, err?.message || err);
      } finally {
        try {
          await sock.sendPresenceUpdate('paused', remoteJid);
        } catch {}
      }
    }

    if (!sent) {
      sent = await sock.sendMessage(remoteJid, { text: textToStore }, { quoted: quotedMsg });
    }

    const botMsgId = sent?.key?.id || `bot-${Date.now()}`;
    this.addProcessedId(botMsgId);
    this.config.messageRepo.save({
      id: botMsgId,
      groupJid: remoteJid,
      senderJid: botCleanJid,
      senderName: character.displayName,
      content: textToStore,
      timestamp: Date.now()
    });
  }

  private addProcessedId(id: string) {
    this.processedMsgIds.add(id);
    if (this.processedMsgIds.size > 1000) {
      const first = this.processedMsgIds.values().next().value;
      if (first) this.processedMsgIds.delete(first);
    }
  }
}
