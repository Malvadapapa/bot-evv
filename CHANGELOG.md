# Changelog de Mequetrefe

Todas las novedades, mejoras y correcciones del bot de WhatsApp para grupos.

---

## [v2.5.5] - 2026-12-24
### 🔧 Correcciones
- **Circuit breaker independiente para Gemini TTS:** Separado `geminiTtsPausedUntil` (cooldown de `25s` por RPM `429`) de `geminiFreePausedUntil` (chat), evitando que un límite de voz frene el respaldo de texto o deje `/api/tts/preview` bloqueado 5 minutos.
- **Preview manual directo:** `POST /api/tts/preview` envía `ignoreCircuit: true` para probar al instante sin esperar el cooldown previo.
- **Diagnóstico visible en `Voz y Audios`:** El toast ahora muestra el mensaje exacto del error y se agregó la línea de estado/cuota diaria de Gemini Gratis TTS (`#voice-gemini-status`).

---

## [v2.5.4] - 2026-12-24
### 🔧 Correcciones
- **Fix de lectura del prompt en Gemini Flash TTS:** Ahora `GeminiProvider.synthesizeSpeech()` envía únicamente el texto literal en `parts[0].text` y separa la emoción/estilo en `parts[0].speechMetadata.style` (soportado por Gemini 3.8+ TTS, verificado vía transcripción con Whisper).
- **Compatibilidad con `gemini-2.5-*`:** Omite `speechMetadata` en modelos 2.5 y reintenta automáticamente sin metadata ante un `HTTP 400`, sin concatenar nunca instrucciones al texto.
- Descriptores de `inferArgentineEmotionDirective()` acortados para `speechMetadata.style`.

---

## [v2.5.3] - 2026-12-24
### ✨ Novedades y Mejoras
- **Vista unificada en `Modelos IA y RAG`:** Agregado selector de **`Gemini Gratis`**, topes de **`Gemini Gratis / día`** y **`Gemini Voz Emociones / día`**, y la sección **`APIs de Respaldo / Personalizadas (OpenRouter, etc.)`** con tarjetas editables y botón **`+ Agregar API`**.

### 🔧 Ajustes
- Sincronización en vivo entre los modales de proveedores en **Observabilidad IA** y la lista en **Modelos IA y RAG**.

---

## [v2.5.2] - 2026-12-24
### ✨ Novedades y Mejoras
- **Tope diario RAG editable en caliente:** Agregado el campo **`Tope memoria RAG / día`** (`memoryDailyMaxCalls`) en **Modelos IA y RAG**.
- **Botón `Adelantar cursor a hoy` en Memoria RAG:** Permite saltar mensajes históricos antiguos vía `POST /api/memories/advance-cursor` con 1 clic.

### 🔧 Ajustes
- Sincronizado `.env.example` con `META_AI_UTILITY_TASKS=false` por defecto para evitar errores `fetch failed` cuando `meta-ai-bridge` no está levantado.

---

## [v2.5.1] - 2026-12-24
### ✨ Novedades y Mejoras
- **Auto-registro de OpenRouter Gratuito (`OPENROUTER_API_KEY`):** Se registra automáticamente como `openrouter_free` en `ai_custom_providers` (etiquetado con `OPENROUTER_ACCOUNT_LABEL`, default `cristian.v62`) respetando cambios manuales del panel si ya existe.
- **Cobertura ampliada de proveedores custom gratis:** Ahora también cubren `/resumen` (`summary`) y tareas cortas (`utility`) antes de tocar Gemini pago.

### 🔧 Correcciones
- `testCustomProvider` y `runUtilityTask` elevan el piso de `maxTokens` a `256` para evitar respuestas vacías en modelos de razonamiento de `openrouter/free`.
- Agregada `OPENROUTER_API_KEY` a la sanitización de logs en `index.ts` y `.github/workflows/diagnose-vps.yml`.

---

## [v2.5.0] - 2026-12-24
### ✨ Novedades y Mejoras
- **Respaldo Gemini Gratuito dedicado (`GEMINI_FREE_API_KEY`):** Nueva cadena de prioridad `Groq → Gemini Gratis → Custom Gratis → Gemini Pago → Meta AI` en chat, router JSON, `memory_extract`, `/resumen` y utilidades.
- **Voz con emociones reales (`Gemini Flash TTS`):** Nuevo motor `auto` / `gemini` / `edge` en `TtsService` usando `gemini-3.8-flash-lite-tts` con dirección automática de emoción en español argentino/cordobés (`inferArgentineEmotionDirective`), conversión `wav`/`pcm24k` → `OGG/Opus` y fallback automático a Microsoft Edge Neural.
- **Identificación clara por cuenta en logs y panel:** Etiquetas `AI_ACCOUNT_LABEL`, `GEMINI_FREE_ACCOUNT_LABEL` y `GEMINI_ACCOUNT_LABEL` visibles en logs, banner, Observabilidad IA (nueva tarjeta **`Gemini Gratis · Respaldo & Voz`** + serie teal en el Run Chart + modal de límites) y selectores nuevos en **`🎙️ Voz y Audios`**.

### 🔧 Seguridad
- Redacción automática de claves `AQ.*` de Google en `sanitizeSensitiveText()` y `.github/workflows/diagnose-vps.yml`.

---

## [v2.4.1] - 2026-12-24
### ✨ Novedades y Mejoras
- **Protección de cuotas en tareas de fondo:** `memory_extract` y el pre-resumen en silencio ahora usan únicamente APIs gratuitas (Groq o proveedores custom gratis) y nunca consumen Gemini pago.
- **Presupuesto diario para memoria RAG:** Nuevo `MEMORY_DAILY_MAX_CALLS` (default `6`), `RAG_IDLE_COOLDOWN_MINUTES` (default `180`), `maxBatches = 4` en la tarea nocturna y límite de lookback de `48 h` para evitar backlogs históricos.
- **Diagnóstico remoto del VPS y logs sanitizados:** Nuevos endpoints autenticados `GET /api/diagnostics`, `GET /api/logs` y `POST /api/memories/advance-cursor`, CLI local `npm run vps:inspect` (`scripts/vps-inspect.mjs`) y workflow manual `.github/workflows/diagnose-vps.yml` en el runner self-hosted.

### 🔧 Correcciones
- `parseRetryAfterFromErrorBody()` lee `"Please try again in XmYs"` en los HTTP `429` de Groq para pausar el circuit breaker correctamente (clamp hasta 30 min).
- La consolidación nocturna se pausa por el día tras errores de cuota/`429` en lugar de reintentar cada 60 segundos.

---

## [v2.4.0] - 2026-12-23
### ✨ Novedades y Mejoras
- **Sección `👥 Usuarios y Límites` en el panel web:** Vista completa de actividad por participante (batería social de la última hora con barra visual, interacciones hoy/7d/total, comandos ejecutados/bloqueados, mensajes de grupo, última interacción y tabla de auditoría de comandos recientes).
- **Límites individuales de batería social (`user_social_limits`):** Modal `#modal-user-limit` para asignar a cada usuario un tope por hora personalizado (`1..500`, o **`0 = Ilimitado VIP`**), notas opcionales y escalado proporcional de los niveles de humor/cansancio (`40%`, `65%`, `85%`, `100%`).
- **Control en vivo:** Botón **🔋 Recargar** para restaurar la batería social de un usuario al instante y editor del límite global por hora (`POST /api/users/default-limit`).

### 🔧 Correcciones
- Las interacciones del Administrador se registran en `social_battery_logs` para reflejarse en métricas sin bloquear ni limitar al Admin.

---

## [v2.3.0] - 2026-12-23
### ✨ Novedades y Mejoras
- **Audio de calidad de estudio (Opus directo sin pérdida):** En modo `natural`, Bot-EVV pide `webm-24khz-16bit-mono-opus` a Microsoft Edge y lo remuxea a OGG con `-c:a copy` (0% doble compresión), y usa `96 kbps MP3 -> 64k Opus (-application audio)` para filtros y fallback.
- **Formato SSML idéntico a Vivepop + 6 voces nuevas:** `formatEdgeVoiceName()` envía el nombre oficial `Microsoft Server Speech Text to Speech Voice (...)`. Catálogo ampliado a **20 voces** sumando las 4 **V2 Multilingües** (*Andrew, Brian, Ava, Emma*) y 2 rioplatenses (*Mateo, Valentina*).
- **Escucha real de notas de voz:** La transcripción de audios entrantes ya no depende de `voiceEnabled`, descarga con `reuploadRequest` de Baileys y etiqueta `(nota de voz transcripta): ...` para que el LLM responda a lo escuchado.

### 🔧 Correcciones
- `DEFAULT_VOICE_CONFIG.voiceEnabled` pasa a `true` (solo responde con audio ante audio entrante, pedido explícito o `/voz`; `voiceRandomChancePct` sigue en `0%`).
- Actualizada la regla en `chat_system` (`character.ts` y `prompt-config.service.ts`) para que no diga *"no tengo oídos"* cuando recibió una transcripción real.
- Aviso en el slider de Tono del panel recomendando dejar `0 Hz` para máxima naturalidad.

---

## [v2.2.3] - 2026-12-23
### ✨ Novedades y Mejoras
- **Versión dinámica en el header del panel:** Ahora se muestra `vX.Y.Z` en el `<title>`, en el sidebar (`#header-version-badge`) y en una barra superior visible en todas las pestañas (`#top-version-badge`), actualizándose en vivo desde `/api/qr-svg` y `/status?format=json`.

---

## [v2.2.2] - 2026-12-23
### ✨ Novedades y Mejoras
- **Control de cuota paga en audios (`Voz y Audios`):** Nuevo toggle `voiceAllowPaidApi` (apagado por defecto) para elegir si se permiten respuestas y transcripciones de audio usando Gemini cuando se agota la cuota gratuita. Si está apagado, Mequetrefe responde con **texto** para proteger el saldo.
- **Prioridad total para el Administrador:** Nuevo toggle `voiceAdminBypassQuota` (activo por defecto) para que al Admin siempre se le responda incluso con audio y superando el tope diario de Gemini si hace falta.
- **Fallback STT con Gemini:** Nuevo método `GeminiProvider.transcribeAudio()` (vía `inlineData`) activado únicamente cuando corresponde (`voiceAllowPaidApi` o Admin).

---

## [v2.2.1] - 2026-12-23
### ✨ Novedades y Mejoras
- **Reacciones específicas a emojis de comida y zanahoria (`🥕`):** Se actualizó `chat_system` en `character.ts` y `prompt-config.service.ts` para nombrar qué comida o bebida se envió y variar la reacción, rechazando la zanahoria (`🥕`) en chiste.
- **Respuesta tierna ante pedidos de imágenes:** Cuando piden crear/dibujar imágenes, responde con ternura de mascota que todavía no puede hacer eso (`=S`).

### 🔧 Correcciones
- Eliminado el ejemplo literal `🍕🍔 → PARÁ que me emocioné, a qué hora caigo` que los modelos rápidos copiaban textual ante cualquier emoji de comida.

---

## [v2.2.0] - 2026-12-23
### ✨ Novedades y Mejoras
- **Notas de voz WhatsApp (PTT OGG/Opus) gratis:** Nuevo cliente nativo en TypeScript para Microsoft Edge Neural TTS (`Sec-MS-GEC` v2 portado de `edge_tts 7.4.2` en Vivepop) + conversión con `ffmpeg-static` (`libopus`, mono, 48 kHz) sin depender de Python.
- **14 voces en español + 6 filtros de Vivepop:** Pestaña **`🎙️ Voz y Audios`** en el panel web con selector de voz (`es-AR-TomasNeural`, `es-AR-ElenaNeural`, etc.), sliders de **Tono (`-30 Hz` a `+30 Hz`)** y **Velocidad (`0.80x` a `1.35x`)**, 6 tarjetas de filtro (*Natural, Robot Cyber, Ardilla Divertida, Gigante Grave, Radio / Walkie, Alienígena*) y reproductor de vista previa en vivo (`POST /api/tts/preview`).
- **Activación selectiva + escucha de audios:** Por defecto responde en texto salvo cuando le mandan un audio (transcrito gratis con Groq Whisper `whisper-large-v3-turbo`), lo piden explícitamente (*"en audio"*, *"mandame un audio"*) o usan **`/voz <texto>`**. Probabilidad aleatoria configurable (`0%` por defecto).

### 🔧 Correcciones
- Soporte de `audioMessage.contextInfo` en `getQuotedContext()` para detectar respuestas con nota de voz citando a Mequetrefe.
- Fallback automático a mensaje de texto si la síntesis o FFmpeg fallan; siempre se guarda la transcripción en texto plano en SQLite para historial, `/resumen` y RAG.

---

## [v2.1.0] - 2026-12-23
### ✨ Novedades y Mejoras
- **Tarjetas clickeables de Observabilidad IA con modal de límites:** Al hacer click en las tarjetas de **Groq**, **Gemini Chat**, **Gemini Embeddings** o **Meta AI** se abre un modal para editar en caliente sus topes diarios, modelos y toggles.
- **Registro dinámico Multi-API (`+ Agregar API`):** Nueva tabla SQLite `ai_custom_providers`, endpoints `/api/providers` y modal con plantillas rápidas (*OpenRouter*, *Cerebras*, *Together AI*, *Mistral AI*, *Groq respaldo*, *Cloudflare Workers AI Flux Imágenes* y *Personalizada*). Cada API nueva suma automáticamente su propia tarjeta semáforo en la grilla responsive y su línea de color en el **Run Chart**.
- **Fallback gratuito primero:** Las APIs custom gratuitas de `chat` se ejecutan automáticamente tras Groq y antes de consumir Gemini pago, respetando sus topes diarios independientes.

### 🔧 Correcciones y Seguridad
- Enmascaramiento de `apiKey` en todos los endpoints HTTP, preservación de clave al editar dejando el campo vacío, validación estricta de URLs (`https://` o `http://localhost`) y scrub de claves en errores de telemetría.

---

## [v2.0.4] - 2026-12-23
### ✨ Novedades y Mejoras
- **Blindaje contra historial con prefijos rotos:** Los mensajes antiguos del bot en SQLite que quedaron apilados o truncados (ej. `[19:44] Mequetrefe: ... [19`) se limpian y omiten automáticamente antes de llamar a Groq o Gemini.

### 🔧 Correcciones
- `stripLeadingBotPrefix()` amplía su iteración a 20 pasadas y descarta fragmentos sueltos de hora/nombre truncado (`[19`, `[19:45]`, `Mequetrefe:`).
- `ExternalLLMProvider` y `GeminiProvider` omiten turnos `assistant`/`model` que queden vacíos tras la limpieza.
- Guardia en `event-handler.ts` para no enviar nunca respuestas vacías a WhatsApp.

---

## [v2.0.3] - 2026-12-23
### ✨ Novedades y Mejoras
- **Observabilidad IA con Run Chart y tarjetas semáforo:** En el panel web ahora se ve un banner con el último proveedor respondiendo, 4 tarjetas grandes con borde dinámico (**verde** lejos del límite, **amarillo** estresado, **rojo** por acabarse, **negro** si hizo fallback) y un gráfico SVG **Run Chart** comparando Groq, Gemini, Meta AI y Local en el tiempo.
- **Respuestas más interactivas y memoria del creador:** Ajustado el prompt base para respuestas de 2–4 líneas más conversacionales y reconocimiento explícito de Cristian como creador; `[HORA ACTUAL]` pasa al final del system prompt para aprovechar el prompt caching de los proveedores.

### 🔧 Correcciones
- **Fix del loop `[HH:mm] Mequetrefe:`:** Los turnos `role: 'assistant'` ahora se envían limpios (sin fecha/nombre antepuesto), `stripLeadingBotPrefix()` limpia cualquier eco repetido antes de enviar a WhatsApp y se quitó la mención forzada a "merienda" en la batería social.

---

## [v2.0.2] - 2026-12-23
### ✨ Novedades y Mejoras
- **Vinculación por número de teléfono en el panel web:** Nueva opción en `Estado y QR` (`POST /actions/pair-phone`) que genera el código de 8 dígitos de Baileys (`sock.requestPairingCode`) como alternativa al QR.

### 🔧 Correcciones
- **Fix crítico de reconexión tras `515 restartRequired`:** WhatsApp cierra con `515` al escanear el QR esperando reconexión inmediata (<1s). Ahora `src/index.ts` resetea el backoff y reconecta en 400 ms, evitando el cuelgue en *"Iniciando sesión..."*.
- Los timeouts `408` mientras se espera un QR ya no escalan el backoff a 60 segundos.

---

## [v2.0.1] - 2026-12-23
### ✨ Novedades y Mejoras
- **Switch de pausa de respuestas por grupo en el panel web:** Nueva tarjeta dinámica en `Estado y QR` (`GET /api/groups`, `POST /api/groups/pause`) que sincroniza los nombres reales de los grupos activos al conectar WhatsApp y permite pausar/reactivar respuestas por grupo en SQLite (`authorized_groups.is_paused`) sin desconectar el bot ni dejar de guardar mensajes en silencio.
- **Anuncio automático por grupo al actualizar:** Al conectarse con una nueva versión (`broadcast: true`), Mequetrefe envía una sola vez el resumen de novedades a cada grupo activo (postergándolo automáticamente en grupos pausados hasta que se reactiven).

### 🔧 Correcciones
- Si se pausa un grupo mientras hay una ráfaga en debounce, se cancela de inmediato para evitar respuestas tardías.
- El `SchedulerService` respeta el estado pausado en saludos matutinos, avisos de cumpleaños, recordatorios, festivos e inactividad (sin marcar jobs como ejecutados ni perder recordatorios).

---

## [v2.0.0] - 2026-12-23
### ✨ Novedades y Mejoras
- **Dashboard web accesible con sidebar lateral de 6 vistas (`/`, `/status`, `/qr`):** Servidor HTTP nativo protegido por `DASHBOARD_TOKEN` (`crypto.timingSafeEqual`, cookie `HttpOnly; SameSite=Strict`, rate-limit) con QR SVG en vivo, selector dinámico de modelos (`ModelCatalogService`), observabilidad/telemetría IA (`ai_telemetry_logs`), editor **Master-Detail** de los 11 prompts del sistema/utilidades (con auto-guardado y restablecer uno/todos), CRUD de cumpleaños, apodos y recuerdos RAG, y notificaciones toast flotantes.
- **Reconexión robusta y recuperación ante `401 LOGGED_OUT`:** `ReconnectController` con backoff exponencial (`2s → 5s → 15s → 30s → 60s`), mutex anti-duplicación, limpieza de listeners y reseteo automático único de credenciales revocadas para volver a emitir QR.
- **Nueva cadena IA con costos controlados (Groq → Gemini → Meta AI utilidades):** Groq (`qwen/qwen3.8-27b`) como primario gratuito con reintento transitorio y circuit breaker hacia Gemini (`gemini-3.1-flash-lite`), **topes diarios independientes** (`GROQ_DAILY_MAX_CALLS`, `GEMINI_DAILY_MAX_CALLS`, `GEMINI_EMBED_DAILY_MAX_CALLS`), y auto-split en Groq ante errores `413` / TPM antes de gastar Gemini. Meta AI queda reservado opcionalmente a utilidades cortas.
- **Ventana conversacional real y formato limpio:** Elevada a 20 mensajes configurables (`CONTEXT_WINDOW_MESSAGES`), formateados con `[HH:mm] Nombre (respondiendo a X): contenido`, etiquetas explícitas `[envió sticker/imagen/audio/video/documento]` y sin duplicar el mensaje actual.
- **Router semántico con debounce e intent `support`:** Buffer de 5s (`maxWait 15s`, cancelable ante `@Bot` o `/`) que evalúa 5 intents (`greeting`, `congrats`, `support`, `topic_hook`, `banter`), con silencio nocturno espontáneo (`01:00–08:00`), cooldowns diferenciados y soporte de `[SILENCIO]`.
- **Memoria RAG dual sin pérdida de contexto:** Tablas `memory_items` (columnas `local_embedding_json` y `embedding_json`) + `memory_fts` (`unicode61 remove_diacritics 2`), modos alternables (`local` 256d gratis / `gemini` / `fts_only`) con fallback transparente y sincronización (`POST /api/memories/sync-embeddings`), filtro estricto de privacidad, deduplicación por coseno (`> 0.82`), cooldown de `72h`, scripts `backfill:memories` / `seed:memories` y comandos admin `/memoria listar|borrar|consolidar`.
- **`/resumen` reparado por tramos + Idle Worker en silencio:** Nuevo `message-chunker.ts` (`35 msgs / 5500 chars`, truncado `320` chars, filtrado de bot/comandos/media), fix de inicio del día Córdoba en checkpoints, guardado tras cada tramo, y worker no bloqueante (`IDLE_PROCESSING_ENABLED=true`) que pre-resume y micro-consolida RAG cuando el grupo está en silencio.
- **Personalidad Mequetrefe, fiestas y mañana limpia:** Ficha cordobesa de mascota virtual con `[HORA ACTUAL]` (hora de Córdoba), saludos especiales el `24/12` y `31/12` + 6 notas matutinas en fechas clave, saludo de las 08:00 sin noticias automáticas (siguen con `/noticias`), `InactivityService` suavizado y 50 frases renovadas de `/horoscopo` con rotación shuffle-bag.

### 🔧 Correcciones
- Eliminada escalación de privilegios por `pushName === 'cristian'` en `CommandService.checkAdminPermission` y removidos teléfonos/LIDs personales hardcodeados del código.
- Corregido bug en `src/index.ts` donde `ADMIN_PHONE_SUFFIX` se incluía dentro de `botJids` de `ReminderService`.
- Corregido bug en `SummaryService` donde `lastMessageTimestamp` arrancaba en `0` mezclando historial viejo en el primer `/resumen` del día.
- Declarados `@hapi/boom` y `qrcode` en `package.json`, sincronizado `.env.example` y eliminado código legacy sin uso (`ai-orchestrator.ts` y `bot-engine.ts`).

---

## [v1.2.8] - 2026-10-17
### ✨ Novedades y Mejoras
- **Auto-desautorización en tiempo real:** Cuando el bot es removido o expulsado de un grupo de WhatsApp (`group-participants.update` con acción `remove`), el grupo es eliminado inmediatamente de la base de datos de grupos autorizados (`authorized_groups`), evitando cualquier intento posterior de interactuar con dicho grupo.
- **Sincronización y depuración al inicio:** Durante la conexión del bot (`connection.update === 'open'`), se consultan los grupos donde el bot participa activamente (`groupFetchAllParticipating()`) y se desautorizan automáticamente aquellos grupos registrados en SQLite donde el bot ya no sea miembro.
- **Auto-purga proactiva en Scheduler:** Si el planificador de tareas encuentra un error `forbidden` (403) al intentar enviar mensajes matutinos, avisos de cumpleaños, noticias o recordatorios, el grupo se desautoriza en el acto para evitar reintentos fallidos en ejecuciones futuras.
- **Comandos de administración para gestión de grupos:**
  - `/admin grupos`: Lista todos los grupos actualmente autorizados en el bot junto a su JID correspondiente.
  - `/admin desautorizar <JID>`: Permite al administrador revocar y eliminar manualmente la autorización de un grupo.

### 🔧 Correcciones
- **Eliminación definitiva de errores 403 Forbidden en PM2:** Solucionada la cascada de errores de advertencia en el log de errores (`bot-evv-error.log`) provocada por grupos residuales o eliminados.

---

## [v1.2.7] - 2026-10-17
### ✨ Novedades y Mejoras
- **Autenticación oficial Sigastra API:** Integración de Partner Key oficial (`SIGASTRA_API_KEY`) verificada permanentemente a través del canal oficial de Telegram `@singastraevv`, permitiendo acceso continuo a las predicciones astrológicas del endpoint v1.
- **Mecanismo anti-caídas de horóscopo:** Implementación de fallback resiliente que extrae directamente la predicción y las líneas de Amor, Trabajo y Energía desde la web pública de Sigastra ante cualquier contingencia de red o API externa.
- **Aislamiento en pruebas unitarias de horóscopo:** Refactorización de mocks en tests de comandos y apodos para asegurar una ejecución de pruebas 100% aislada de internet.

### 🔧 Correcciones
- **Corrección de error 401 Unauthorized:** Solucionada la interrupción del comando `/h` y `/horoscopo` producida por el cambio de políticas y exigencia de Partner Key implementada por Sigastra a partir del 15 de octubre de 2026.
- **Sincronización de inactividad de usuarios:** Ajuste en el repositorio de estadísticas para permitir marcas temporales relativas en la detección de miembros inactivos.

---

## [v1.2.6] - 2026-09-29

### ✨ Novedades y Mejoras
- **Compatibilidad con otros bots (prefijo `!`):** Mequetrefe ahora ignora por completo los mensajes y comandos que comiencen con el símbolo `!` (como `!play`, `!menu`, `!help`, `!skip`, etc.), permitiendo la convivencia limpia con otros bots de música o moderación en el grupo sin interrumpir ni intentar responder.
- **Comandos exclusivos con barra `/`:** Todos los comandos de Mequetrefe quedan unificados y blindados para responder únicamente cuando comienzan con la barra inclinada `/` (ej: `/ayuda`, `/resumen`, `/recordar`, `/top`, `/marcar`, `/micumple`).
- **Personalidad compinche y ocurrente ("Sabandija Mequetrefe"):** Mascota amistosa, cariñosa y pícara con humor blanco en español argentino natural, con eliminación absoluta de insultos, agresiones o respuestas pesadas.
- **Espontaneidad optimizada:** Reducción del 40% en intervenciones no solicitadas para no saturar las charlas del grupo.

### 🔧 Correcciones
- **Eliminación de falsos positivos ante comandos de otros bots:** Se eliminó la respuesta errónea `❓ Comando no reconocido` cuando los miembros del grupo enviaban comandos dirigidos al otro bot.
- **Scheduler multi-grupo tolerante a fallos:** Saludos e informes matutinos aislados por grupo para evitar que errores 403 en un grupo impidan el envío en los demás.

---

## [v1.2.5] - 2026-09-29
### ✨ Novedades y Mejoras
- **Personalidad amable, compinche y ocurrente ("Sabandija Mequetrefe"):** Se erradicó cualquier rasgo de hostilidad, agresividad, bardeos pesados o insultos. El bot se redefine como una mascota de grupo ocurrente, cariñosa y pícara que suma buena onda y humor blanco a las conversaciones.
- **Espontaneidad optimizada y reducción del 40% en intervenciones:** Reducción drástica de intervenciones no solicitadas (probabilidad reducida al 15%, enfriamiento extendido a 50 minutos y acumulación de 30 mensajes) para garantizar que el bot participe sin ser invasivo.
- **Español argentino natural:** Expresión coloquial fluida sin forzar lunfardo ni cordobés artificial; utiliza modismos locales de manera espontánea y simpática.
- **Batería social más empática:** Se suavizaron las respuestas por fatiga o uso excesivo de consultas, respondiendo con gracia y calidez en lugar de ser cortante.

### 🔧 Correcciones
- **Scheduler multi-grupo resiliente con aislamiento de fallos:** Se envolvió el despacho de cada grupo autorizado en bloques `try/catch` aislados. Si un grupo genera un error `forbidden` (403, expulsión del bot o restricciones de admin), el error se captura y registra, permitiendo que los siguientes grupos reciban su saludo y noticias normalmente.
- **Ventana de tolerancia matutina (08:00 - 11:59):** Se sustituyó la comprobación estricta de minuto exacto (`08:00`) por una ventana tolerante con registro de ejecución idempotente en SQLite (`daily_morning_message:{group}:{date}`), asegurando la entrega incluso si el temporizador del proceso se desfasa unos segundos o si el bot se reinicia durante la mañana.

---

## [v1.2.4] - 2026-09-24
### ✨ Novedades y Mejoras
- **Fallback transparente ante fallos de Meta AI ("Something went wrong"):** Detección automática de errores internos o sobrecargas del bridge de Meta AI para activar de forma inmediata el LLM de respaldo (Groq / Qwen / Gemini), evitando que los usuarios en WhatsApp vean mensajes de error técnicos en inglés.
- **Avisos de cumpleaños con nombre real y mención interactiva:** En el aviso preventivo de las 12:00 y en el saludo matutino de las 08:00, el bot resuelve el nombre del miembro y envía el array de menciones nativo (`mentions`) para que WhatsApp dibuje la etiqueta azul interactiva en lugar de números LID crudos.
- **Recordatorios grupales con etiqueta limpia `@all`:** Al dispararse un aviso para todo el grupo, se utiliza la mención `@all` de forma limpia y directa sin volcar masivamente los contactos individuales.
- **Plantillas dinámicas enriquecidas con picardía cordobesa:** Renovación completa de las frases de confirmación y entrega de recordatorios, agregando mayor espontaneidad y rotación de frases.
- **Aislamiento estricto de interlocutores en prompts:** Reglas reforzadas en las directivas del modelo para asociar de manera inequívoca el mensaje al usuario actual sin deducir identidades erróneas a partir del historial.

### 🔧 Correcciones
- **Sanitización de LIDs en todo el proyecto:** Se eliminó la exposición de identificadores de 15 dígitos (`@242425150869604`) en cumpleaños, recordatorios, apodos e inactividad.
- **Eliminación del auto-etiquetado del bot:** Se corrigió la plantilla de avisos para que, cuando el bot programa o entrega un recordatorio del sistema, no se mencione a sí mismo ni incluya su propio JID/LID en el texto.
- **Persistencia de nombres en registro de cumpleaños:** El comando `/registrarse` ahora almacena y asocia el nombre de la persona en la base de datos junto con la fecha y pronombre.
- **Preservación de LIDs en gestión de apodos:** Se corrigió `GuardrailsService` para no forzar erróneamente la extensión `@s.whatsapp.net` en usuarios registrados con `@lid`.

---

## [v1.2.3] - 2026-09-23
### ✨ Novedades y Mejoras
- **Avisos para todo el grupo (@all, @todos) con mención real a todos los miembros:** Al programar un recordatorio para todo el grupo, el scheduler obtiene los participantes del grupo y los incluye en las menciones de WhatsApp, notificando efectivamente a todos los integrantes.
- **Limpieza de verbos de petición y conectores:** Frases como `"quiero que avises que..."`, `"deciles que..."`, `"avises que..."` se limpian de manera inteligente, dejando el mensaje limpio y directo (ej: `"son unos cracks"`).
- **Difusión de novedades y features bajo demanda:** Se desactiva la difusión automática de novedades en cada reinicio para evitar saturar los grupos mientras se codean fixes; el administrador decide cuándo difundir las novedades acumuladas mediante `/novedades broadcast` o a través del asistente.

### 🔧 Correcciones
- **Detección robusta de `@all` y `@todos`:** Se solucionó el problema por el cual `@all` y `@todos` no eran detectados debido a limitaciones de límites de palabra con el símbolo `@`.

---

## [v1.2.2] - 2026-09-23
### ✨ Novedades y Mejoras
- **Chequeo de recordatorios de alta precisión (cada 3 segundos):** Los recordatorios cortos (15 segundos, 30 segundos, 1 minuto) se disparan en el momento exacto sin demoras de hasta 60 segundos.
- **Disparadores naturales ampliados:** Soporte para frases con verbos modales (`@Mequetrefe podés recordarme dentro de 15 segundos que soy pro?`, `me podés avisar`, `te pido que me recuerdes`, etc.).
- **Plantillas dinámicas cordobesas:** Mensajes de confirmación y entrega naturales, no repetitivos, con rotación de frases y adaptación al género del usuario (`fiera`, `campeón`, `reina`, `capa`).

### 🔧 Correcciones
- **Filtro de menciones al propio bot:** Se eliminó el error por el cual el bot seleccionaba su propio LID (`@143839226503193`) al extraer destinatarios de recordatorios, evitando que se auto-etiquetara o se recordara a sí mismo.
- **Corrección en comando `/recordar`:** Se corrigió el flag de comando explícito para que `/recordar en 15 segundos que soy pro` y `/recordar a las 05:02 recordame que soy pro` se interpreten correctamente sin error de parámetros.
- **Resolución de nombres en lugar de JIDs:** Los avisos muestran el nombre real de las personas (ej. `@Nattalia Coder`) en vez de cadenas numéricas o LIDs de WhatsApp.
- **Confirmación limpia para auto-recordatorios:** Las confirmaciones personales ya no muestran la línea redundante `Para: @...`.

---

## [v1.2.1] - 2026-09-23
### ✨ Novedades y Mejoras
- **Sistema de avisos y recordatorios programados:** Soporte para programar recordatorios por chat en lenguaje natural o vía `/recordar <tiempo> <mensaje>`.
- **Menciones destinatarias:** Soporte para recordar a un tercero (`@usuario`), a todo el grupo (`@todos`) o auto-recordatorio personal.
- **Límites de uso y panel de admin en privado:** Límite de 2 recordatorios activos por usuario común (sin límite para administradores) y gestión completa por mensaje privado (DM).
- **Changelog continuo:** Detección de múltiples actualizaciones en el mismo día con mensaje de continuidad y comando `/version` con desglose detallado de novedades y correcciones.

### 🔧 Correcciones
- **Identidad real de usuarios:** Inyección obligatoria del nombre real de WhatsApp (`userName`) en los prompts de IA con prohibición estricta de inferir o inventar nombres ajenos (soluciona la confusión de nombres como "Pablo" vs "Leandro").
- **Parser tolerante de `/registrarse`:** Soporte completo para entradas con corchetes `[ ]` o paréntesis (ej: `/registrarse 27/06 [el]`), y registro atómico de fecha + pronombre en una sola línea.
- **Onboarding limpio para nuevos usuarios:** Bienvenida cordial sin el chiste confuso de base de datos en Excel y sin corchetes en los ejemplos de comando.

---

## [v1.2.0] - 2026-09-23
### ✨ Novedades y Mejoras
- **Aislamiento estricto de contexto entre grupos:** Cada grupo tiene su propio historial y contexto aislado; Meta AI y los LLMs ya no mezclan temas ni personas entre distintos grupos.
- **Distribución multi-grupo en Scheduler:** El saludo matutino (08:00), clima, efemérides y noticias de tecnología ahora se envían a todos los grupos autorizados (EVV y grupo de pruebas), respetando el registro de grupos.
- **Sistema de notificación de actualizaciones (Changelog):** Notificación automática con plantilla amigable a todos los grupos tras cada actualización del bot.
- **Nuevo comando `/novedades` (o `/changelog`):** Permite a cualquier miembro consultar la versión actual, mejoras y correcciones incorporadas. Comando de broadcast exclusivo para admin (`/novedades broadcast`).

### 🔧 Correcciones
- Solucionado el problema donde las noticias y el saludo de la mañana solo se enviaban al grupo de pruebas.
- Solucionada la fuga de memoria cruzada en Meta AI donde el bot recordaba información de un grupo mientras respondía en otro.
- Corregida la duplicación del mensaje de bienvenida/onboarding en reinicios o mensajes seguidos.

---

## [v1.1.0] - 2026-09-22
### ✨ Novedades y Mejoras
- **Horóscopo diario:** Predicciones cordobesas y banco de 50 halagos exclusivos para chicas con el comando `/horoscopo`.
- **Sistema de apodos y entromisión compinche:** Soporte para `/apodo` asociando palabras clave a integrantes para intervenciones graciosas.
- **Personalidad y tono cordobés:** Ajuste en modismos naturales y soltura de chat.

### 🔧 Correcciones
- Optimización de latencia en Meta AI Bridge.
- Rate limiting y guardrails de batería social adaptativos.

---

## [v1.0.0] - 2026-09-21
### ✨ Lanzamiento Oficial
- Personalidad de Mequetrefe (Córdoba Capital).
- Resúmenes automáticos y manuales con `/resumen`.
- Recordatorio de cumpleaños y felicitaciones automáticas.
- Estadísticas de actividad con `/top`.
