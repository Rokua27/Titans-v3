const path = require("node:path");
const { crearServicioCommandCenter } = require("../community/servicio-command-center.cjs");
const directorioDatosTitans = process.env.TITANS_DATA_DIR?.trim()
    ? path.resolve(process.env.TITANS_DATA_DIR.trim())
    : path.join(process.cwd(), "database");
const monitor = require("../utils/monitor");
const { procesarMensaje } = require("../utils/comunidadBot/motor");
const {
    obtenerServicioIACompartida
} = require("../utils/titansb/motor");
const {
    obtenerComando,
    obtenerTodosLosComandos
} = require("../utils/commandHandler");
const ejecutarFiltroModeracion = require("../utils/filtroModeracion");
const { obtenerRol } = require("../utils/roles");
const { tienePermiso, tienePermisoEquipo } = require("../utils/permisos");
const { obtenerEquipoUsuario } = require("../utils/equipos");
const {
    agregarXP,
    actualizarNombre
} = require("../utils/comunidad");
const { registrarAnuncioLogro, reconciliarAnunciosLogros } = require("../utils/colaAnunciosLogros");
const { desbloquearLogro, obtenerTitulo } = require("../utils/logros");
const filtroAprendizaje = require("../utils/titansb/filtroAprendizaje");
const { manejarRegistroPrivado, esIdentidadAdmitida } = require("../community/registration-private-handler");
const { tienePerfilIdentidadExacta } = require("../utils/titansb/perfilesMiembros");
const { manejarEdicionPrivada } = require("../community/profile-edit-handler");
const { entregaPremios, procesarColaEntregasPremios } = require("../utils/economiaCompartida");
const { crearManejadorPremiosPrivado } = require("../community/handler-premios-privado.cjs");

const {
    crearAlmacenAtencionPrivada
} = require("../community/almacen-atencion-privada.cjs");

const {
    crearConsultorConocimientoOficial
} = require("../community/consultor-conocimiento-oficial.cjs");

const {
    crearConsultorComandosPublicos
} = require("../community/consultor-comandos-publicos.cjs");

const {
    crearConsultorConocimientoLocalPrivado
} = require("../community/consultor-conocimiento-local-privado.cjs");

const {
    crearServicioAtencionPrivada
} = require("../community/servicio-atencion-privada.cjs");

const databaseAtencionPrivada = require("../utils/database");

const manejarPremiosPrivado = crearManejadorPremiosPrivado({
    entrega: entregaPremios,
    esIdentidadAdmitida,
    procesarCola: procesarColaEntregasPremios
});

// ============================================================
// 🔐 ATENCIÓN PRIVADA TITANSB
// ============================================================
// Se habilita únicamente con una clave de cifrado válida.
// No se configura proveedor IA ni se realizan llamadas externas.

function crearServicioAtencionPrivadaSeguro() {
    const secreto = process.env.TITANS_PRIVATE_DATA_KEY;

    if (
        typeof secreto !== "string" ||
        !/^[a-fA-F0-9]{64}$/.test(secreto)
    ) {
        console.error(
            "TitansB | Atención privada desactivada: clave de cifrado ausente o inválida."
        );
        return null;
    }

    try {
        const almacen = crearAlmacenAtencionPrivada({
            baseDir: path.join(directorioDatosTitans, "atencion_privada"),
            obtenerSecreto: () => secreto
        });

        const consultor = crearConsultorConocimientoOficial({
            database: databaseAtencionPrivada
        });

        const consultorComandos = crearConsultorComandosPublicos({
            obtenerTodosLosComandos
        });

        const consultorLocal = crearConsultorConocimientoLocalPrivado();

        // Orden de consulta:
        // 1. Comandos públicos registrados.
        // 2. Conocimiento oficial de torneos y comunidad.
        // 3. Conocimiento local aprobado de Titans.
        const consultarConocimiento = async pregunta => {
            const resultadoComandos = await consultorComandos.consultar(pregunta);

            if (resultadoComandos?.oficial === true) {
                return resultadoComandos;
            }

            const resultadoOficial = await consultor.consultar(pregunta);

            if (resultadoOficial?.oficial === true) {
                return resultadoOficial;
            }

            // Una detección temática oficial sin respuesta significa
            // silencio. No se permite que otra fuente suplante esa respuesta.
            if (
                Array.isArray(resultadoOficial?.temasDetectados) &&
                resultadoOficial.temasDetectados.length > 0
            ) {
                return resultadoOficial;
            }

            return consultorLocal.consultar(pregunta);
        };

        const verificarConocimiento = async candidato => {
            const evidencias = candidato?.evidencias;

            if (!Array.isArray(evidencias) || evidencias.length === 0) {
                return false;
            }

            const fuentes = new Set(evidencias.map(e => e?.fuente));

            // Una respuesta debe proceder de una sola fuente verificable.
            if (fuentes.size !== 1) {
                return false;
            }

            const fuente = evidencias[0]?.fuente;

            if (fuente === "registro_comandos_publicos") {
                return consultorComandos.verificarEvidencias(candidato);
            }

            if (fuente === "conocimiento_titans_aprobado") {
                return consultorLocal.verificarEvidencias(candidato);
            }

            return consultor.verificarEvidencias(candidato);
        };

        return crearServicioAtencionPrivada({
            almacen,
            consultarConocimientoOficial: consultarConocimiento,
            verificarRespuestaOficial: verificarConocimiento,
            proveedorIACompartida: async ({
                pregunta,
                identidad,
                historial,
                memorias,
                reglas
            }) => obtenerServicioIACompartida().consultar({
                canal: "privado",
                identidad,
                mensaje: pregunta,
                contexto: {
                    historial,
                    memorias,
                    reglas
                }
            }),
            autorizarUsoIA: async ({ identidad, sock }) => {
                return esIdentidadAdmitida(identidad) && Boolean(sock) && tienePerfilIdentidadExacta(identidad);
            },
            verificarEvidenciasIA: verificarConocimiento
        });
    } catch (error) {
        console.error(
            "⚠️ TitansB | Atención privada desactivada por configuración inválida:",
            error?.code || error?.name || "ERROR_INTERNO"
        );

        return null;
    }
}

const servicioAtencionPrivada =
    crearServicioAtencionPrivadaSeguro();

const servicioCommandCenter = crearServicioCommandCenter({});

console.info(
    "TitansB | Atención privada:",
    servicioAtencionPrivada ? "INICIALIZADA" : "DESACTIVADA"
);

async function procesarMensajesEnLote(mensajes, procesar) {
  for (const mensaje of mensajes) {
    try {
      await procesar(mensaje);
    } catch (error) {
      console.error("❌ Error procesando mensaje del lote:", error);
    }
  }
}

async function manejarMensajes(sock, message) {
  if (!Array.isArray(message?.messages)) return;

  await procesarMensajesEnLote(message.messages, async (msg) => {
    await manejarMensajeIndividual(sock, {
      ...message,
      messages: [msg]
    });
  });
}

function debeBloquearComandoPrivado(from, texto) {
    return (
        typeof from === "string" &&
        !from.endsWith("@g.us") &&
        typeof texto === "string" &&
        texto.startsWith("!")
    );
}

async function manejarMensajeIndividual(sock, message) {
  try {
    if (!message.messages) return;

    const msg = message.messages[0];

    console.log("🔎 C6.5.24 msg.key (identificadores omitidos):", {
      hasRemoteJid: typeof msg.key?.remoteJid === "string",
      hasParticipant: typeof msg.key?.participant === "string",
      hasSenderPn: typeof msg.key?.senderPn === "string",
      hasSenderLid: typeof msg.key?.senderLid === "string",
      hasParticipantPn: typeof msg.key?.participantPn === "string",
      hasParticipantLid: typeof msg.key?.participantLid === "string",
      fromMe: Boolean(msg.key?.fromMe)
    });

    console.log("🧪 Entró a manejarMensajes");

    // Ignorar mensajes del propio bot
    if (msg.key.fromMe) return;

    // Ignorar eventos sin contenido
    if (!msg.message) return;

    const from = msg.key.remoteJid;

    if (from && from.endsWith("@g.us")) {
      console.log(`📌 GRUPO TITANS | ID: ${from}`);
    }

    // 🔇 SISTEMA DE MUTE AUTOMÁTICO
  // ======================================

    // ======================================
    // 📝 EXTRAER TEXTO DEL MENSAJE
    // ======================================

    let texto = "";
    const mensaje = msg.message;

    if (mensaje?.conversation) {
      texto = mensaje.conversation;
    } else if (mensaje?.extendedTextMessage?.text) {
      texto = mensaje.extendedTextMessage.text;
    } else if (mensaje?.imageMessage?.caption) {
      texto = mensaje.imageMessage.caption;
    } else if (mensaje?.videoMessage?.caption) {
      texto = mensaje.videoMessage.caption;
    } else if (mensaje?.buttonsResponseMessage?.selectedButtonId) {
      texto = mensaje.buttonsResponseMessage.selectedButtonId;
    } else if (mensaje?.listResponseMessage?.singleSelectReply?.selectedRowId) {
      texto = mensaje.listResponseMessage.singleSelectReply.selectedRowId;
    }

    // Limpiar texto
    texto = (texto || "").trim();

    console.log("🧪 Texto recibido:", Boolean(texto));

    const sender = msg.key.participant || msg.key.remoteJid;

    // ======================================
    // 🔐 TITANS COMMAND CENTER
    // Interceptar antes de moderación, XP y motor comunitario.
    // ======================================
    try {
        const resultadoCommandCenter =
            await servicioCommandCenter.procesarMensaje({
                sock,
                msg,
                from,
                texto
            });

        if (resultadoCommandCenter?.atendido) return;
    } catch (error) {
        console.error(
            "Titans Command Center | Error interno; mensaje aislado.",
            error?.code || error?.name || "ERROR_INTERNO"
        );
        // Fallo cerrado: nunca continuar hacia el motor comunitario.
        if (
            typeof process.env.TITANS_COMMAND_CENTER_GROUP_ID === "string" &&
            from === process.env.TITANS_COMMAND_CENTER_GROUP_ID.trim()
        ) {
            return;
        }
    }


// ======================================
// 🛡️ FILTRO GLOBAL DE MODERACIÓN
// ======================================
// Se ejecuta antes de ignorar mensajes sin texto.
// Esto permite moderar stickers, imágenes, videos,
// audios, documentos y demás mensajes multimedia.

const mensajeBloqueado = await ejecutarFiltroModeracion(sock, msg);

if (mensajeBloqueado) return;



  // ======================================
  const identidadParticipanteXP = [
    msg.key?.participant,
    msg.key?.participantLid,
    msg.key?.participantPn
].find(id =>
    typeof id === 'string' &&
    id === id.trim() &&
    /^[^@\s]+@(?:lid|s\.whatsapp\.net|c\.us)$/i.test(id)
);

// ⭐ SISTEMA DE XP AUTOMÁTICO TITANSB
  // ======================================
  if (from && from.endsWith('@g.us') && identidadParticipanteXP) {
    let textoXP = '';

    if (msg.message.conversation) {
      textoXP = msg.message.conversation;
    } else if (msg.message.extendedTextMessage?.text) {
      textoXP = msg.message.extendedTextMessage.text;
    }

    textoXP = textoXP.trim();

    if (textoXP && !textoXP.startsWith('!')) {
      const nombrePerfil = msg.pushName || 'Jugador';
      await actualizarNombre(identidadParticipanteXP, nombrePerfil);

      const resultadoXP = await agregarXP(identidadParticipanteXP, 5, {
        messageId: msg.key.id
      });

      const usuarioActual = resultadoXP.usuario;

      if (usuarioActual && resultadoXP.motivo === 'otorgada') {
        reconciliarAnunciosLogros({
          userId: identidadParticipanteXP,
          grupo: from,
          nombre: usuarioActual.nombre || 'Titán'
        });
      }


      if (resultadoXP.motivo === 'otorgada' && usuarioActual) {
        console.log('⭐ XP otorgada a:', identidadParticipanteXP);
        console.log('📈 XP actual:', usuarioActual.xp);

        if (resultadoXP.subioNivel) {
          await sock.sendMessage(from, {
            text:
              `╔══════════════════════════════╗
║      🎉 𝗟𝗘𝗩𝗘𝗟 𝗨𝗣 🎉       ║
╚══════════════════════════════╝

👑 *¡UN TITÁN HA EVOLUCIONADO!*

🎮 Usuario: *${nombrePerfil}*
🏅 Nuevo nivel: *${usuarioActual.nivel}*
💰 Recompensa: *+${resultadoXP.monedasNivel} monedas*

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
⚔️ Sigue participando para convertirte en una leyenda de la comunidad.
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
🏆 𝗟𝗜𝗚𝗔 𝗧𝗜𝗧𝗔𝗡𝗦 𝗧𝗘𝗔𝗠
🌟 Sistema de progresión Premium Esports
🤖 𝗧𝗶𝘁𝗮𝗻𝘀𝗕𝗼𝘁 𝘃𝟯
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`
          });
        }

        // Nivel 10 → Guerrero Legendario
        if (usuarioActual.nivel >= 10) {
          const resultado10 = desbloquearLogro(identidadParticipanteXP, 'nivel_10');
          if (resultado10.nuevo) {
            registrarAnuncioLogro({
              userId: identidadParticipanteXP,
              logro: 'nivel_10',
              grupo: from,
              datos: {
                nombre: usuarioActual.nombre || 'Titán',
                logro: resultado10.logro.nombre,
                titulo: obtenerTitulo(identidadParticipanteXP)
              }
            });
          }
        }

        // Nivel 25 → Titán Supremo
        if (usuarioActual.nivel >= 25) {
          const resultado25 = desbloquearLogro(identidadParticipanteXP, 'nivel_25');
          if (resultado25.nuevo) {
            registrarAnuncioLogro({
              userId: identidadParticipanteXP,
              logro: 'nivel_25',
              grupo: from,
              datos: {
                nombre: usuarioActual.nombre || 'Titán',
                logro: resultado25.logro.nombre,
                titulo: obtenerTitulo(identidadParticipanteXP)
              }
            });
          }
        }
      }
    }
  }

// ======================================
// 🎁 VERIFICACIÓN Y CAPTURA PRIVADA DE PREMIOS
// ======================================

if (
    from &&
    !from.endsWith("@g.us") &&
    texto &&
    esIdentidadAdmitida(from)
) {
    try {
        const resultadoPremios =
            await manejarPremiosPrivado(sock, from, texto, msg);

        if (resultadoPremios?.atendido) return;
    } catch (error) {
        console.error(
            "⚠️ TitansB | Fallo interno en el manejador privado de premios."
        );
        return;
    }
}

// ======================================
// 🔐 RESPUESTAS DE REGISTRO EN CHAT PRIVADO
// ======================================

if (
    from &&
    !from.endsWith("@g.us") &&
    texto &&
    esIdentidadAdmitida(from)
) {
    try {
        const resultadoRegistro =
            await manejarRegistroPrivado(sock, from, texto);

        if (resultadoRegistro?.atendido) return;
    } catch (error) {
        console.error(
            "⚠️ TitansB | No se pudo procesar el registro privado:",
            error.message
        );

        // Evita que una respuesta del registro se procese
        // accidentalmente como mensaje ordinario.
        return;
    }
}

// ======================================
// ✏️ RESPUESTAS DE EDICIÓN EN CHAT PRIVADO
// ======================================

if (
    from &&
    !from.endsWith("@g.us") &&
    texto &&
    esIdentidadAdmitida(from)
) {
    try {
        const resultadoEdicion =
            await manejarEdicionPrivada(sock, from, texto);

        if (resultadoEdicion?.atendido) return;
    } catch (error) {
        console.error(
            "⚠️ TitansB | No se pudo procesar la edición privada:",
            error.message
        );
        return;
    }
}

// Los comandos generales solo se ejecutan desde grupos.
// Las respuestas privadas siguen llegando a sus manejadores
// cuando no utilizan el prefijo de comandos.
if (debeBloquearComandoPrivado(from, texto)) {
    console.log("TitansB | Comando privado bloqueado por contexto.");
    return;
}

// ============================================================
// 🧠 ATENCIÓN PRIVADA
// ============================================================

if (
    typeof from === "string" &&
    !from.endsWith("@g.us") &&
    texto &&
    !texto.startsWith("!") &&
    esIdentidadAdmitida(from) &&
    !servicioAtencionPrivada
) {
    console.error(
        "TitansB | Atención privada | Mensaje recibido, pero el servicio está desactivado."
    );
}

if (
    typeof from === "string" &&
    !from.endsWith("@g.us") &&
    texto &&
    !texto.startsWith("!") &&
    esIdentidadAdmitida(from) &&
    servicioAtencionPrivada
) {
    try {
        const resultado = await servicioAtencionPrivada.atender({
            identidad: from,
            mensaje: texto,
            sock
        });

        if (
            resultado?.atendido === true &&
            typeof resultado.respuesta === "string" &&
            resultado.respuesta.trim()
        ) {
            await sock.sendMessage(from, {
                text: resultado.respuesta
            });
            console.info(
                "TitansB | Atención privada | Respuesta enviada."
            );
        } else {
            console.info(
                "TitansB | Atención privada | Sin respuesta:",
                resultado?.motivo || "RESULTADO_INVALIDO"
            );
        }

        // También se detiene cuando el resultado es silencio.
        return;
    } catch (error) {
        console.error(
            "⚠️ TitansB | Atención privada no completada:",
            error?.code || error?.name || "ERROR_INTERNO"
        );

        return;
    }
}

// ============================================================
 // 🔒 AISLAMIENTO FINAL DE MENSAJES PRIVADOS
 // Los manejadores privados ya tuvieron oportunidad de atenderlos.
 // Ningún mensaje privado debe continuar hacia el motor comunitario.
 // ============================================================
if (typeof from === "string" && !from.endsWith("@g.us")) {
    return;
}

// ======================================
// 🧠 APRENDIZAJE SILENCIOSO DE TITANSB
// ======================================

if (
    from &&
    from.endsWith("@g.us") &&
    texto &&
    !texto.startsWith("!")
) {
    try {

        const resultado =
            filtroAprendizaje.aprenderConProteccion(
                from,
                texto
            );

        if (resultado?.guardado) {

            console.log(
                `🧠 TitansB | aprendizaje guardado | ` +
                `grupo=${from} | ` +
                `tipo=${resultado.memoria?.tipo || "general"}`
            );

        }

    } catch (error) {

        console.error(
            "⚠️ TitansB | Error en aprendizaje:",
            error.message
        );

    }
}

// ======================================
// 🤖 MIEMBRO VIRTUAL DE LA COMUNIDAD
// ======================================
await procesarMensaje(sock, msg, texto);

// ======================================
// 📝 IGNORAR MENSAJES SIN TEXTO
// ======================================

if (!texto) return;

    // Mostrar mensajes en consola
    console.log(`[MENSAJE] ${from}: ${texto}`);

    // ======================================
    // ⚙️ SISTEMA DE COMANDOS
    // ======================================

    if (!texto.startsWith("!")) return;

    const args = texto.slice(1).trim().split(/\s+/);
    const nombreComando = args.shift().toLowerCase();

    const comando = obtenerComando(nombreComando);

    console.log("🧪 Comando detectado:", nombreComando);

    if (!comando) return;

const rol = await obtenerRol(sock, from, sender);


// ==========================================

// 🛡️ VERIFICACIÓN DE PERMISOS

// ==========================================


// Permiso mediante jerarquía de Staff

const permisoStaff = tienePermiso(

    rol.nombre,

    comando.permisos

);


// Permiso mediante rango dentro del equipo

const equipoUsuario = obtenerEquipoUsuario(sender);


const permisoEquipo = tienePermisoEquipo(

    equipoUsuario,

    sender,

    comando.permisos

);


// El usuario puede acceder si tiene cualquiera

// de los dos tipos de permiso.

const autorizado = permisoStaff || permisoEquipo;


if (!autorizado) {

    return await sock.sendMessage(from, {

        text:
`╔══════════════════════╗
║   🚫 ACCESO DENEGADO ║
╚══════════════════════╝

❌ No tienes permisos para usar este comando.

👤 Tu rol: ${rol.titulo}

🔒 Permiso requerido:
${comando.permisos.join(", ")}

⚔️ TitansBot v3`

    });

}

    try {
      await comando.ejecutar(sock, from, args, msg);


      monitor.registrarEvento("COMANDO_EJECUTADO", {
        estado: "OK",
        componente: "COMMAND_HANDLER",
        codigo: "COMMAND_EXECUTION_OK",
        descripcion: "Comando ejecutado correctamente.",
        comando: nombreComando,
        grupo: from,
        autorId: msg.key?.participant || msg.key?.remoteJid || null,
        autorNombre:
          msg.pushName ||
          msg.message?.extendedTextMessage?.contextInfo?.participant ||
          null,
        argumentos: args
      });
    } catch (error) {
      console.error(`❌ Error ejecutando ${nombreComando}:`, error);
        monitor.registrarEvento("ERROR_COMANDO", {
          estado: "ERROR",
          componente: "COMMAND_HANDLER",
          codigo: "COMMAND_EXECUTION_ERROR",
          descripcion: error.message,
          comando: nombreComando,
          grupo: from,
          autorId: msg.key?.participant || msg.key?.remoteJid || null,
          autorNombre:
            msg.pushName ||
            msg.message?.extendedTextMessage?.contextInfo?.participant ||
            null,
          argumentos: args
        });

      await sock.sendMessage(from, {
        text: "❌ Ocurrió un error al ejecutar el comando."
      });
    }

  } catch (error) {
    console.error("❌ Error general en manejarMensajes:", error);
  }
}

manejarMensajes.procesarMensajesEnLote = procesarMensajesEnLote;
module.exports = manejarMensajes;
