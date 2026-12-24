/**
 * Gestión de versiones y registro de cambios (Changelog) para Mequetrefe
 */

export interface ReleaseNote {
  version: string;
  date: string;
  title: string;
  highlights: string[];
  fixes: string[];
  broadcast?: boolean;
}

export const CURRENT_VERSION: ReleaseNote = {
  version: '2.5.5',
  date: '24/12/2026',
  title: 'Circuit breaker independiente para voz Gemini TTS y estado en vivo en el panel',
  broadcast: true,
  highlights: [
    'El botón "Generar y escuchar" del panel ahora reintenta directo en Gemini TTS sin quedar bloqueado por pausas previas de 429',
    'Nueva línea de estado y cuota diaria de Gemini Gratis TTS directamente dentro de la pestaña "Voz y Audios", con el motivo exacto en el aviso si hay error'
  ],
  fixes: [
    'Separado el circuit breaker de Gemini TTS (25s) del de Gemini Gratis chat (5 min) para que un límite por minuto en voz no frene las respuestas de texto'
  ]
};

export const CHANGELOG_HISTORY: ReleaseNote[] = [
  {
    version: '2.5.4',
    date: '24/12/2026',
    title: 'Fix de voz con emociones: el audio ya no lee el prompt de estilo',
    highlights: [
      'Ahora la emoción y el acento cordobés se envían separados en speechMetadata.style (nativo de Gemini 3.8 TTS), dejando únicamente el texto literal en el guion del audio'
    ],
    fixes: [
      'Corregido el bug por el cual Gemini Flash TTS leía en voz alta la instrucción de estilo junto con la frase',
      'Compatibilidad limpia con modelos gemini-2.5-* (reintento automático sin metadata si no la soportan)'
    ]
  },
  {
    version: '2.5.3',
    date: '24/12/2026',
    title: 'Vista unificada de Gemini Gratis y APIs personalizadas (OpenRouter) en Modelos IA y RAG',
    highlights: [
      'Ahora tanto Gemini Gratis (modelo + topes de chat y voz) como las APIs personalizadas/OpenRouter aparecen directamente dentro de la pestaña "Modelos IA y RAG", además de Observabilidad IA',
      'Las tarjetas de OpenRouter y otras APIs permiten editar, probar o pausar cada proveedor en caliente desde ambas pestañas'
    ],
    fixes: [
      'Sincronización automática entre los modales de Observabilidad IA y los campos de Modelos IA y RAG'
    ]
  },
  {
    version: '2.5.2',
    date: '24/12/2026',
    title: 'Control de tope diario RAG y adelanto de cursor desde el panel web',
    highlights: [
      'Nuevo campo "Tope memoria RAG / día" en Modelos IA y RAG para ajustar el presupuesto diario de extracción en caliente sin tocar el .env',
      'Nuevo botón "Adelantar cursor a hoy" en la pestaña Memoria RAG para saltear backlogs históricos antiguos en 1 clic'
    ],
    fixes: [
      'META_AI_UTILITY_TASKS desactivado por defecto en .env.example para evitar errores de conexión cuando meta-ai-bridge está apagado'
    ]
  },
  {
    version: '2.5.1',
    date: '24/12/2026',
    title: 'Respaldo gratuito OpenRouter auto-registrado y cobertura en resúmenes/utilidades',
    highlights: [
      'Soporte declarativo de OPENROUTER_API_KEY en .env con auto-registro en el panel (OpenRouter Gratis · cristian.v62) y su propia tarjeta semáforo + línea cyan en el Run Chart',
      'Los proveedores custom gratuitos ahora también respaldan /resumen y utilidades cortas (saludo matutino, cumples, inactividad) antes de recurrir a Gemini pago'
    ],
    fixes: [
      'Aumentado maxTokens a 256 en el botón de prueba de proveedores custom y utilidades para compatibilidad con modelos de razonamiento en openrouter/free',
      'Redacción automática de OPENROUTER_API_KEY en el workflow de diagnóstico del VPS'
    ]
  },
  {
    version: '2.5.0',
    date: '24/12/2026',
    title: 'Cuenta Gemini gratuita para respaldo y voz con emociones (Gemini Flash TTS)',
    highlights: [
      'Mequetrefe ahora suma voz con emociones reales en español argentino/cordobés vía Gemini Flash TTS (gemini-3.8-flash-lite-tts), con detección automática del ánimo del mensaje y fallback automático a Microsoft Edge Neural',
      'Nueva cuenta Gemini gratuita dedicada como respaldo sin costo antes de tocar Gemini pago: refuerza chat, router, /resumen, utilidades y extracción de memoria',
      'Etiquetas claras de cuenta en logs, telemetría y Observabilidad IA (Groq/Gemini Pago vs Gemini Gratis), más nueva tarjeta semáforo, línea teal en el Run Chart y controles de voz en la pestaña "Voz y Audios"'
    ],
    fixes: [
      'Redacción automática de claves de Google AQ.* en logs de diagnóstico y workflow de GitHub Actions'
    ]
  },
  {
    version: '2.4.1',
    date: '24/12/2026',
    title: 'Protección de cuotas Groq/Gemini en memoria de fondo y diagnóstico remoto del VPS',
    highlights: [
      'Blindaje de cuotas de IA: la extracción automática de memoria y los pre-resúmenes en silencio ahora usan únicamente APIs gratuitas y nunca consumen Gemini pago',
      'Presupuesto diario propio para memoria en segundo plano (máx. 6/día por defecto) y cooldown ampliado en silencio (cada 3 h) para reservar el cupo de Groq para charlas reales y saludos',
      'Nuevos endpoints protegidos de diagnóstico y logs sanitizados (/api/diagnostics, /api/logs), CLI local npm run vps:inspect y workflow de respaldo en GitHub Actions'
    ],
    fixes: [
      'Corregida la tormenta de reintentos cada 60 segundos en la consolidación nocturna tras errores 429 y el parseo real de "Please try again in XmYs" de Groq',
      'El cursor automático de memoria ahora salta backlogs históricos antiguos (>48 h) y cuenta con acción para adelantarlo al momento actual'
    ]
  },
  {
    version: '2.4.0',
    date: '23/12/2026',
    title: 'Panel de Usuarios, actividad e límites individuales de batería social',
    highlights: [
      'Nueva pestaña "Usuarios y Límites" en el panel web para ver cómo interactúa cada persona con Mequetrefe (última hora, hoy, 7 días, total, comandos recientes y mensajes en grupo)',
      'Límites individuales por hora editables desde modal (incluye opción VIP Ilimitado = 0, presets 15/25/40 y nota opcional), con escalado proporcional de los mensajes de cansancio',
      'Botón "Recargar" por usuario para reiniciar su batería social al instante y editor del límite global por hora'
    ],
    fixes: [
      'Las interacciones del Administrador ahora también se registran en analítica sin aplicarle límite'
    ]
  },
  {
    version: '2.3.0',
    date: '23/12/2026',
    title: 'Voces ultra naturales (Opus directo sin pérdida) y escucha real de notas de voz',
    highlights: [
      'Calidad de voz mejorada al máximo: ahora usa Opus directo de Microsoft Edge sin doble compresión en modo Natural (y MP3 96 kbps -> Opus 64 kbps en filtros), más el nombre oficial SSML de Vivepop',
      '6 voces nuevas agregadas al selector: 4 voces V2 Multilingües ultra naturales (Andrew, Brian, Ava, Emma) + 2 rioplatenses de Uruguay (Mateo y Valentina)',
      'Escucha real de notas de voz entrantes: ahora transcribe siempre con Groq Whisper (gratis) o Gemini STT (si aplica), incluso si las respuestas en audio están apagadas, y responde directo a lo que dijiste'
    ],
    fixes: [
      'Respuestas con voz activadas por defecto cuando le mandan un audio o lo piden con /voz (las charlas de texto siguen siendo texto)',
      'Corregida la regla del prompt que hacía que Mequetrefe dijera "no tengo oídos" ante audios transcriptos y agregado soporte de reuploadRequest al descargar medias de Baileys'
    ]
  },
  {
    version: '2.2.3',
    date: '23/12/2026',
    title: 'Versión en vivo visible en el header y barra superior del panel web',
    highlights: [
      'El dashboard ahora muestra la versión activa en la pestaña del navegador, el sidebar y una barra superior visible en todas las secciones, actualizándose automáticamente tras cada deploy'
    ],
    fixes: [
      'Reemplazado el texto estático "Panel v2.0" por la versión dinámica real de Mequetrefe'
    ]
  },
  {
    version: '2.2.2',
    date: '23/12/2026',
    title: 'Control de cuota paga en audios y prioridad total para el Administrador',
    highlights: [
      'Si se agota la cuota gratuita de la API, los pedidos de audio responden automáticamente con texto para no consumir Gemini',
      'Nuevos switches en la pestaña "Voz y Audios": permitir audios con API paga (Gemini) y responder siempre al Administrador incluso con cuota de Gemini',
      'Fallback de transcripción de audio entrante vía Gemini STT cuando el Administrador lo requiere o se habilita API paga'
    ],
    fixes: [
      'Protección anti-gasto innecesario en respuestas y transcripciones de voz cuando la cuota gratis no está disponible'
    ]
  },
  {
    version: '2.2.1',
    date: '23/12/2026',
    title: 'Reacciones específicas a emojis de comida/zanahoria y respuesta tierna ante pedidos de imágenes',
    highlights: [
      'Ahora reconoce qué comida o bebida le mandan en emojis (sandía, tomate, pizza, asado, mate, etc.) y reacciona variado en lugar de repetir siempre la misma frase; si mandan zanahoria (🥕) la rechaza en chiste',
      'Cuando le piden crear o dibujar una imagen, responde con ternura de mascota que todavía no puede hacerlo'
    ],
    fixes: [
      'Se quitó el ejemplo literal de comida que provocaba respuestas repetidas ante emojis gastronómicos'
    ]
  },
  {
    version: '2.2.0',
    date: '23/12/2026',
    title: 'Notas de voz WhatsApp (PTT) con voces de Microsoft Edge Neural y filtros de Vivepop',
    highlights: [
      'Mequetrefe ahora puede mandar notas de voz reales (OGG/Opus) gratis con las 14 voces neuronales en español de Microsoft Edge (las mismas de Vivepop)',
      'Nueva pestaña "Voz y Audios" en el panel web para elegir voz, tono (pitch), velocidad, 6 filtros (Natural, Robot, Ardilla, Gigante, Radio, Alien) y probar el audio antes de activarlo',
      'Responde con audio cuando le mandan un audio (transcripción gratis con Groq Whisper), cuando se lo piden ("en audio") o con el comando /voz <texto>'
    ],
    fixes: [
      'Detección de citas al bot dentro de mensajes de audio (audioMessage.contextInfo) y fallback automático a texto si falla la síntesis'
    ]
  },
  {
    version: '2.1.0',
    date: '23/12/2026',
    title: 'Tarjetas clickeables de límites y soporte dinámico multi-API en el panel',
    highlights: [
      'Las tarjetas de Observabilidad IA (Groq, Gemini Chat, Embeddings y Meta AI) ahora se pueden clickear para abrir un modal y editar sus límites diarios, modelos y toggles en caliente',
      'Nuevo botón "+ Agregar API" para registrar dinámicamente proveedores extra (OpenRouter, Cerebras, Together, Mistral, Groq respaldo o Cloudflare Flux Imágenes) con su propia tarjeta semáforo y línea de color en el Run Chart',
      'Los proveedores custom gratuitos se intentan automáticamente como fallback antes de consumir Gemini pago'
    ],
    fixes: [
      'Grilla de tarjetas convertida a auto-fit responsive para acomodar cualquier cantidad de APIs sin romper el diseño',
      'Las API keys se almacenan en SQLite, se enmascaran en las respuestas HTTP y se limpian automáticamente de los logs de errores'
    ]
  },
  {
    version: '2.0.4',
    date: '23/12/2026',
    title: 'Blindaje contra historial con prefijos rotos y protección de respuestas vacías',
    highlights: [
      'Limpieza reforzada de historial antiguo en SQLite para que mensajes viejos con prefijos repetidos o truncados nunca confundan a Groq ni a Gemini'
    ],
    fixes: [
      'Se omiten turnos del bot que queden vacíos o con fragmentos truncados ("[19") tras limpiar prefijos "[HH:mm] Mequetrefe:"',
      'Guardia adicional para impedir que Mequetrefe envíe un mensaje vacío a WhatsApp tras la limpieza'
    ]
  },
  {
    version: '2.0.3',
    date: '23/12/2026',
    title: 'Respuestas más interactivas, sin prefijo de hora repetido y Run Chart de proveedores',
    highlights: [
      'Respuestas más naturales e interactivas (2 a 4 líneas cuando da la charla, repreguntando y siguiendo el hilo)',
      'Mequetrefe ahora recuerda siempre que Cristian es su creador',
      'Panel web de observabilidad mejorado con gráfico Run Chart comparando Groq, Gemini, Meta AI y Local, más tarjetas de consumo con semáforo de estado (verde, amarillo, rojo y negro en fallback)'
    ],
    fixes: [
      'Corregido el bug que anteponía y apilaba "[HH:mm] Mequetrefe:" al inicio de las respuestas',
      'Eliminada la directiva de batería social que hacía inventar promesas de merienda'
    ]
  },
  {
    version: '2.0.2',
    date: '23/12/2026',
    title: 'Mequetrefe v2.0: nueva personalidad, memoria inteligente, /resumen mejorado y vinculación estable',
    highlights: [
      'Vinculación alternativa por número de teléfono de 8 dígitos desde el panel web',
      'Panel web de control con switch para pausar o reactivar respuestas por grupo en vivo'
    ],
    fixes: [
      'Corregida la reconexión instantánea tras el código 515 de WhatsApp (ya no se traba en "Iniciando sesión")',
      'Recuperación automática de QR ante sesiones vencidas (401)'
    ]
  },
  {
    version: '2.0.1',
    date: '23/12/2026',
    title: 'Switch de pausa por grupo y anuncio automático de novedades',
    highlights: [
      'Control de respuestas por grupo en vivo desde el panel web (sin perder la lectura pasiva de mensajes)',
      'Anuncio automático por grupo al actualizar (respeta grupos pausados)'
    ],
    fixes: [
      'Cancelación inmediata de debounce al pausar un grupo y respeto de pausa en SchedulerService'
    ]
  },
  {
    version: '2.0.0',
    date: '23/12/2026',
    title: 'Rediseño v2: Dashboard Sidebar, Groq+Gemini con topes, RAG Dual, /resumen por tramos y Mequetrefe',
    highlights: [
      'Dashboard web accesible con sidebar lateral de 6 vistas (/, /status, /qr) protegido por DASHBOARD_TOKEN: QR SVG en vivo, selector dinámico de modelos, observabilidad IA, 11 prompts editables (Master-Detail con auto-guardado y restablecer) y CRUD de cumpleaños, apodos y recuerdos RAG',
      'Nueva cadena IA con costos controlados: Groq (qwen/qwen3.8-27b) primario con fallback automático y circuit breaker a Gemini (gemini-3.1-flash-lite), topes diarios independientes (Groq, Gemini Chat y Gemini Embeddings) y auto-split ante HTTP 413/TPM',
      'RAG dual en SQLite sin pérdida de contexto (memory_items + FTS5 + vectores local 256d gratis y gemini alternables + sincronización), consolidación incremental nocturna y en silencio, filtro estricto de privacidad y cooldown anti-repetición de 72h',
      '/resumen reparado por tramos con presupuesto de tokens (35 msgs / 5500 chars), fix del inicio del día Córdoba y guardado de checkpoint tras cada fragmento, más Idle Worker en momentos de silencio (IDLE_PROCESSING_ENABLED)',
      'Router semántico con debounce de ráfagas (5s), 5 intents válidos (greeting, congrats, support, topic_hook, banter), silencio nocturno espontáneo (01:00–08:00) y protocolo [SILENCIO]',
      'Nueva personalidad de mascota virtual cordobesa con inyección de [HORA ACTUAL], saludos festivos 24/12 y 31/12 + 6 notas matutinas, saludo de las 08:00 sin noticias automáticas (siguen con /noticias) y 50 frases renovadas de /horoscopo con rotación shuffle-bag'
    ],
    fixes: [
      'Corregida vulnerabilidad de permisos admin por pushName y eliminados LIDs/teléfonos personales hardcodeados del repositorio',
      'Corregido bug donde ADMIN_PHONE_SUFFIX se pasaba como JID del bot en ReminderService y el bug de /resumen que traía mensajes desde timestamp 0',
      'Recuperación automática de QR cuando WhatsApp devuelve LOGGED_OUT (401), reconexión con backoff exponencial (2s → 60s), declaración de @hapi/boom y qrcode en package.json y limpieza de código legacy'
    ]
  },
  {
    version: '1.2.8',
    date: '17/10/2026',
    title: 'Auto-purga de grupos eliminados, sincronización al inicio y gestión de autorización',
    highlights: [
      'Auto-desautorización en tiempo real: Si el bot es eliminado de un grupo de WhatsApp, se desautoriza y elimina automáticamente de la base de datos',
      'Reconciliación automática al iniciar: Al conectarse, sincroniza los grupos autorizados en SQLite con los grupos reales de WhatsApp mediante sock.groupFetchAllParticipating(), purgando grupos huérfanos',
      'Auto-purga proactiva en Scheduler: Detección de errores "forbidden" (403) durante el envío de avisos matutinos o recordatorios, desautorizando de inmediato grupos inaccesibles',
      'Comandos de administración para grupos: Nuevos subcomandos /admin grupos (lista grupos autorizados e IDs) y /admin desautorizar <JID> para control manual'
    ],
    fixes: [
      'Eliminación de errores 403 Forbidden repetitivos en los logs de PM2 al intentar enviar mensajes a grupos donde el bot ya no estaba presente',
      'Prevención de fugas de base de datos manteniendo el registro limpio únicamente con grupos activos'
    ]
  },
  {
    version: '1.2.7',
    date: '17/10/2026',
    title: 'Autenticación oficial de horóscopo con Sigastra y respaldo web anti-caídas',
    highlights: [
      'Autenticación oficial Sigastra API: Integración de Partner Key verificada permanentemente con canal oficial de Telegram',
      'Mecanismo de contingencia anti-caídas: Fallback automático a extracción web pública para garantizar que el horóscopo diario funcione sin interrupciones',
      'Soporte de configuración: Nueva variable de entorno SIGASTRA_API_KEY para gestión declarativa de credenciales astrológicas'
    ],
    fixes: [
      'Solución al error 401 Unauthorized en /horoscopo y /h provocado por la nueva política de seguridad de Sigastra',
      'Corrección de aislamiento en tests unitarios de horóscopo para ejecución offline 100% confiable',
      'Alineación de marca temporal de inactividad de miembros con timestamp relativo en estadísticas'
    ]
  },
  {
    version: '1.2.6',
    date: '29/09/2026',
    title: 'Compatibilidad multi-bot y difusión de mejoras acumuladas',
    highlights: [
      'Compatibilidad con otros bots: Mequetrefe ignora por completo los mensajes y comandos con prefijo "!" (ej: !play, !menu, !help) dirigidos a otros bots',
      'Comandos exclusivos con barra (/): Todos los comandos de Mequetrefe se activan únicamente con "/" (ej: /ayuda, /resumen, /recordar, /top, /micumple)',
      'Personalidad compinche y amigable: Mascota ocurrente y simpática (sabandija mequetrefe) con humor blanco y cero hostilidad o bardeos',
      'Espontaneidad optimizada: Reducción del 40% en intervenciones no solicitadas para interactuar sin saturar los chats'
    ],
    fixes: [
      'Eliminadas respuestas erróneas a otros bots: Mequetrefe ya no responde "Comando no reconocido" ante comandos con prefijo "!"',
      'Scheduler multi-grupo resiliente: Saludos matutinos y noticias entregados con aislamiento de errores entre grupos'
    ]
  },

  {
    version: '1.2.5',
    date: '29/09/2026',
    title: 'Personalidad amable y compinche, optimización de intervenciones y scheduler resiliente',
    highlights: [
      'Personalidad amigable y compinche: Se eliminó todo tono agresivo, insultos o bardeos, priorizando humor blanco y buena onda como mascota sabandija',
      'Espontaneidad optimizada: Reducción del 40% en intervenciones no solicitadas y enfriamientos más largos para no saturar los grupos',
      'Español argentino natural: Tono cercano y ocurrente sin forzar modismos ni modas artificiales',
      'Batería social más empática: Respuestas simpáticas y amigables ante consultas intensivas sin ser cortante'
    ],
    fixes: [
      'Scheduler multi-grupo resiliente: Aislamiento try/catch por grupo para evitar que un grupo inaccesible o con error 403 bloquee a los demás',
      'Ventana de tolerancia matutina: Saludos y resúmenes matutinos garantizados con idempotencia SQLite entre 08:00 y 11:59 ante retrasos del timer'
    ]
  },
  {
    version: '1.2.4',
    date: '24/09/2026',
    title: 'Fallback inteligente en Meta AI, sanitización de LIDs y mejoras en avisos grupales',
    highlights: [
      'Fallback automático e invisible a Groq/Qwen/Gemini ante caídas o sobrecargas de Meta AI ("Something went wrong")',
      'Avisos preventivos de cumpleaños (12:00) y saludos matutinos (08:00) con nombre real y mención interactiva en WhatsApp',
      'Recordatorios para todo el grupo con etiqueta limpia @all y plantillas renovadas con autenticidad cordobesa',
      'Eliminación total del auto-etiquetado del bot en avisos grupales y personales',
      'Aislamiento estricto de interlocutor en prompts para evitar cruce de identidades entre miembros'
    ],
    fixes: [
      'Corregida fuga de LIDs numéricos (@242425150869604) en avisos de cumpleaños, inactividad y recordatorios',
      'Corregido el reenvío de mensajes de error de backend de Meta AI a los grupos de WhatsApp',
      'Corregida omisión de menciones interactivas (mentions array) en avisos del Scheduler',
      'Corregida la forzada conversión a @s.whatsapp.net de apodos registrados con LID'
    ]
  },
  {
    version: '1.2.3',
    date: '23/09/2026',
    title: 'Avisos a todo el grupo con mención real (@all) y difusión de updates a demanda',
    highlights: [
      'Avisos y recordatorios para todo el grupo (@all, @todos) con notificación/mención real a todos los miembros',
      'Limpieza inteligente de frases coloquiales y de pedido ("quiero que avises que...", "deciles que...")',
      'Difusión de novedades y features bajo demanda (/novedades broadcast o a pedido) para no saturar con fixes'
    ],
    fixes: [
      'Corregido error por el cual @all y @todos no eran reconocidos al programar recordatorios grupales',
      'Desactivada la difusión automática en cada reinicio para permitir acumular mejoras durante el desarrollo'
    ]
  },
  {
    version: '1.2.2',
    date: '23/09/2026',
    title: 'Precisión en recordatorios, disparadores naturales y plantillas dinámicas',
    highlights: [
      'Entrega de recordatorios de alta precisión (cada 3 segundos) para tiempos cortos como 15 o 30 segundos',
      'Soporte completo de disparadores naturales ("podés recordarme dentro de 15 segundos")',
      'Plantillas dinámicas con estilo cordobés natural, variadas y adaptadas al género del usuario'
    ],
    fixes: [
      'Corregido error donde el bot se etiquetaba a sí mismo al programar o entregar un recordatorio',
      'Corregido error en /recordar que fallaba por no reconocer los parámetros del comando',
      'Corregido error que mostraba el JID/LID numérico en lugar del nombre real de la persona',
      'Los auto-recordatorios personales ya no muestran la línea "Para: @..." en la confirmación'
    ]
  },
  {
    version: '1.2.1',
    date: '23/09/2026',
    title: 'Avisos y recordatorios programados, identidad estricta y mejoras en registro',
    highlights: [
      'Sistema de avisos y recordatorios por chat (/recordar o en lenguaje natural)',
      'Soporte para recordar a un tercero (@usuario), a todo el grupo (@todos) o auto-recordatorio',
      'Límite de 2 recordatorios por usuario y administración por privado'
    ],
    fixes: [
      'Regla estricta de identidad: el bot respeta siempre el nombre real de WhatsApp y no inventa nombres ajenos',
      'El comando /registrarse ahora acepta fecha y pronombre juntos en una sola línea y tolera corchetes [ ]',
      'Bienvenida a nuevos usuarios corregida sin mensajes confusos'
    ]
  },
  {
    version: '1.2.0',
    date: '23/09/2026',
    title: 'Aislamiento de contexto por grupo, Multi-grupo en Scheduler y Changelog automático',
    highlights: [
      'Aislamiento estricto de contexto entre grupos para que no se mezclen las conversaciones ni recuerdos',
      'El saludo matutino, clima y noticias ahora se envían a todos los grupos autorizados (EVV y pruebas)',
      'Sistema automático de resumen de versión con novedades y arreglos cada vez que se actualiza el bot',
      'Nuevo comando /novedades (o /changelog) para consultar las mejoras y cambios recientes'
    ],
    fixes: [
      'Corregido el scheduler para no limitar el saludo diario y noticias a un único grupo de pruebas',
      'Corregida la fuga de contexto entre chats grupales en las respuestas con Meta AI',
      'Corregido el mensaje de bienvenida/onboarding para evitar duplicaciones'
    ]
  },
  {
    version: '1.1.0',
    date: '22/09/2026',
    title: 'Horóscopo, apodos y mejoras de personalidad cordobesa',
    highlights: [
      'Nuevo comando de horóscopo diario y predicciones cordobesas para chicas',
      'Sistema de apodos y menciones para intervenir con humor compinche',
      'Mejoras en el estilo de habla cordobés y naturalidad en WhatsApp'
    ],
    fixes: [
      'Optimización de tiempos de respuesta del bridge de Meta AI'
    ]
  },
  {
    version: '1.0.0',
    date: '21/09/2026',
    title: 'Lanzamiento oficial de Mequetrefe',
    highlights: [
      'Mascota oficial del grupo de WhatsApp con personalidad de Córdoba Capital',
      'Integración dual Meta AI + Groq Qwen para respuestas rápidas y naturales',
      'Reporte matutino con efemérides, clima de Córdoba/Argentina y noticias de software'
    ],
    fixes: []
  }
];

/**
 * Plantilla amigable de WhatsApp para comunicar la actualización a los grupos.
 * Si es una segunda actualización en el mismo día, genera un mensaje con tono de continuidad.
 */
export function buildUpdateBroadcastMessage(
  release: ReleaseNote = CURRENT_VERSION,
  isSameDayContinuation: boolean = false
): string {
  const highlightsList = release.highlights.map((h) => `• ${h}`).join('\n');
  const fixesList = release.fixes.length > 0
    ? `\n\n🔧 *Correcciones y Ajustes:*\n${release.fixes.map((f) => `• ${f}`).join('\n')}`
    : '';

  if (isSameDayContinuation) {
    return [
      `🚀 *¡Mequetrefe sumó más mejoras hoy! (v${release.version})* 🐶✨`,
      `---------------------------------------`,
      `¡Gente! Se acaban de incorporar más cambios y ajustes hoy completando la actualización anterior:`,
      '',
      `✨ *Novedades:*`,
      highlightsList,
      fixesList,
      '',
      `---------------------------------------`,
      `💡 _Pueden ver todos los cambios acumulados poniendo \`/version\` 😉_`
    ].join('\n');
  }

  return [
    `🚀 *¡Mequetrefe se actualizó a la versión v${release.version}!* 🐶✨`,
    `---------------------------------------`,
    `¡Buenas gente! Acabo de recibir una actualización fresquita con mejoras para andar diez puntos en el grupo:`,
    '',
    `✨ *Novedades y Mejoras:*`,
    highlightsList,
    fixesList,
    '',
    `---------------------------------------`,
    `💡 _Cualquier cosita rara le avisan a Cristian o ponen \`/ayuda\`. ¡A seguir metiéndole onda!_ 🧉💬`
  ].join('\n');
}
