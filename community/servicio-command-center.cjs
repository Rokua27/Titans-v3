"use strict";

// Identidad exclusiva del propietario, independiente de los permisos
// globales de SuperAdmin. La variable contiene un LID, nunca un PN.
const esLidValido = id =>
    typeof id === "string" &&
    /^\d{5,20}@lid$/.test(id);

const PROPIETARIO_LID =
    typeof process.env.TITANS_COMMAND_CENTER_OWNER_LID === "string"
        ? process.env.TITANS_COMMAND_CENTER_OWNER_LID.trim()
        : "";

const FORMATO_GRUPO = /^\d{5,30}(?:-\d{5,30})?@g\.us$/;

const esPnValido = id =>
    typeof id === "string" &&
    /^\d{5,20}@(s\.whatsapp\.net|c\.us)$/.test(id);

const digitosPn = id =>
    esPnValido(id) ? id.split("@")[0] : null;

function obtenerIdentidadCommandCenter(msg) {
    const key = msg?.key;
    if (!key || typeof key !== "object") return null;

    // Sin un LID explícito y válido del propietario, no hay autorización.
    if (!esLidValido(PROPIETARIO_LID)) return null;

    const pnConfigurado =
        typeof process.env.TITANS_COMMAND_CENTER_OWNER_PN === "string"
            ? process.env.TITANS_COMMAND_CENTER_OWNER_PN.trim()
            : "";

    if (pnConfigurado && !/^\d{5,20}$/.test(pnConfigurado)) {
        return null;
    }

    const participant = key.participant;
    const participantLid = key.participantLid;
    const participantPn = key.participantPn;

    if (participantPn != null && !esPnValido(participantPn)) {
        return null;
    }

    const pnRecibido = digitosPn(participantPn);

    if (
        pnConfigurado &&
        pnRecibido &&
        pnRecibido !== pnConfigurado
    ) {
        return null;
    }

    // El LID explícito es la prueba principal de identidad.
    if (participantLid != null) {
        if (
            !esLidValido(participantLid) ||
            participantLid !== PROPIETARIO_LID
        ) {
            return null;
        }

        if (participant != null) {
            if (esLidValido(participant)) {
                if (participant !== participantLid) return null;
            } else if (esPnValido(participant)) {
                if (
                    participantPn != null &&
                    digitosPn(participant) !== pnRecibido
                ) {
                    return null;
                }

                if (
                    pnConfigurado &&
                    digitosPn(participant) !== pnConfigurado
                ) {
                    return null;
                }
            } else {
                return null;
            }
        }

        return PROPIETARIO_LID;
    }

    // Compatibilidad: participant puede ser un LID directo.
    // Nunca se convierte ni se infiere un LID desde un número telefónico.
    if (esLidValido(participant) && participant === PROPIETARIO_LID) {
        return PROPIETARIO_LID;
    }

    return null;
}



function normalizarTextoCommandCenter(texto) {
    return texto.normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase();
}

function detectarConsultaTorneo(texto) {
    const t = normalizarTextoCommandCenter(texto);

    // Se reconocen las intenciones por sus términos principales.
    // No es obligatorio mencionar literalmente la palabra "torneo".
    if (/\b(equipos inscritos|equipos registrados|lista de equipos|listado de equipos|participantes inscritos|participantes registrados|inscripciones|inscritos|equipos|participantes)\b/.test(t)) {
        return "equipos";
    }

    if (/\b(tabla de posiciones|tabla|posiciones|clasificacion|ranking)\b/.test(t)) {
        return "tabla";
    }

    if (/\b(resultados|marcadores|marcador|quien gano|ganador|partidos jugados)\b/.test(t)) {
        return "resultados";
    }

    if (/\b(jornadas|fechas disputadas|rondas|ronda)\b/.test(t)) {
        return "jornadas";
    }

    if (/\b(fixture|calendario|proximos partidos|partidos pendientes|partidos|encuentros|programacion)\b/.test(t)) {
        return "fixture";
    }

    // Consultas generales sobre torneos registrados o en curso.
    // La fuente oficial disponible informa del torneo configurado actualmente.
    if (
        /\b(torneos?|campeonatos?|competencias?|competiciones?|eventos?)\b/.test(t) &&
        /\b(activos?|activas?|vigentes?|actual|actuales|registrados?|registradas?|disponibles?|abiertos?|abiertas?|en curso)\b/.test(t)
    ) {
        return "estado";
    }

    if (
        /\b(estado|situacion|resumen|avance|progreso)\b/.test(t) &&
        /\b(torneo|campeonato|competencia|competicion|evento)\b/.test(t)
    ) {
        return "estado";
    }

    return null;
}

function detectarCreacionTorneo(texto) {
    const t = normalizarTextoCommandCenter(texto);

    const accion =
        /\b(crear|crea|creemos|organizar|organiza|organicemos|preparar|prepara|preparemos|proponer|propone|montar|monta|armar|arma|armemos|planear|planea|lanzar|lanza|iniciar|inicia|hagamos)\b/;

    const actividad =
        /\b(torneo|campeonato|competencia|competicion)\b/;

    return (
        (accion.test(t) && actividad.test(t)) ||
        /\b(torneo|campeonato|competencia|competicion)\s+nuevo\b/.test(t)
    );
}

function extraerDatosTorneoCommandCenter(texto) {
    const datos = {};

    function campo(nombre, expresion) {
        const match = texto.match(expresion);
        if (match && match[1]) datos[nombre] = match[1].trim();
    }

    campo("nombre", /(?:^|[;\n])\s*(?:nombre(?: del torneo)?|torneo)\s*[:=]\s*([^;\n]+)/i);
    campo("premio", /(?:^|[;\n])\s*premio\s*[:=]\s*([^;\n]+)/i);
    campo("fecha", /(?:^|[;\n])\s*fecha\s*[:=]\s*([^;\n]+)/i);
    campo("hora", /(?:^|[;\n])\s*hora\s*[:=]\s*([^;\n]+)/i);
    campo("formato", /(?:^|[;\n])\s*formato\s*[:=]\s*([^;\n]+)/i);
    campo("serie", /(?:^|[;\n])\s*serie\s*[:=]\s*([^;\n]+)/i);

    const equipos = texto.match(/(?:^|[;\n])\s*(?:max(?:imo)?\s*)?equipos\s*[:=]\s*(\d+)/i);
    if (equipos) datos.maxEquipos = Number(equipos[1]);

    if (datos.formato) {
        const formato = normalizarTextoCommandCenter(datos.formato);
        const formatos = {
            "eliminacion directa": "eliminacion_directa",
            "todos contra todos": "todos_contra_todos",
            "fase de grupos": "fase_de_grupos",
            "suizo": "suizo"
        };
        datos.formato = formatos[formato] || datos.formato;
    }

    if (datos.serie) datos.serie = datos.serie.toUpperCase();
    return datos;
}

function crearServicioCommandCenter({ dependencias = {} } = {}) {
    const adaptadorTorneos = dependencias.adaptadorTorneos || require("./adaptador-torneos-command-center.cjs");
    const obtenerServicioIA = dependencias.obtenerServicioIA ||
        (() => require("../utils/titansb/motor").obtenerServicioIACompartida());

    async function procesarMensaje({ sock, msg, from, texto }) {
        const grupoConfigurado =
            typeof process.env.TITANS_COMMAND_CENTER_GROUP_ID === "string"
                ? process.env.TITANS_COMMAND_CENTER_GROUP_ID.trim()
                : "";

        // Sin grupo válido no se intercepta ningún grupo.
        if (!FORMATO_GRUPO.test(grupoConfigurado)) {
            return { atendido: false, motivo: "GRUPO_NO_CONFIGURADO" };
        }

        // El aislamiento se aplica exclusivamente al grupo configurado.
        if (from !== grupoConfigurado) {
            return { atendido: false, motivo: "OTRO_GRUPO" };
        }

        // Desde aquí, ningún mensaje del Command Center continúa
        // hacia los sistemas comunitarios, aunque no esté autorizado.
        if (!esLidValido(PROPIETARIO_LID)) {
            console.error(
                "Titans Command Center | Acceso desactivado: LID del propietario no configurado o inválido."
            );
            return { atendido: true, autorizado: false };
        }

        const identidad = obtenerIdentidadCommandCenter(msg);

        if (identidad !== PROPIETARIO_LID) {
            console.warn(
                "Titans Command Center | Mensaje rechazado: identidad no autorizada."
            );
            return { atendido: true, autorizado: false };
        }

        if (typeof texto !== "string" || !texto.trim()) {
            return { atendido: true, autorizado: true };
        }

        if (!sock || typeof sock.sendMessage !== "function") {
            console.error(
                "Titans Command Center | No se puede responder: conexión no disponible."
            );
            return { atendido: true, autorizado: true };
        }


        const contextoOperativo = {
            ejecucionAdministrativaHabilitada: false,
            operacionesDeEscrituraHabilitadas: false
        };

        const esSolicitudCreacion = detectarCreacionTorneo(texto);
        const tipoConsulta = esSolicitudCreacion
            ? null
            : detectarConsultaTorneo(texto);
        if (tipoConsulta) {
            try {
                contextoOperativo.consultaTorneo =
                    adaptadorTorneos.consultarTorneo(tipoConsulta);
            } catch (error) {
                console.error(
                    "Titans Command Center | Consulta de torneo fallida.",
                    error?.code || error?.name || "ERROR_INTERNO"
                );
                contextoOperativo.consultaTorneo = {
                    valido: false,
                    error: "CONSULTA_NO_DISPONIBLE"
                };
            }
        }

        if (esSolicitudCreacion) {
            const datos = extraerDatosTorneoCommandCenter(texto);

            if (Object.keys(datos).length > 0) {
                try {
                    const propuesta = adaptadorTorneos.prepararPropuestaTorneo({
                        accion: "crear_torneo",
                        datos
                    });

                    if (
                        propuesta?.valido === true &&
                        propuesta?.requiereConfirmacion === true &&
                        propuesta?.ejecucionHabilitada === false &&
                        typeof propuesta.textoConfirmacion === "string"
                    ) {
                        await sock.sendMessage(from, {
                            text:
                                "⚠️ PROPUESTA PENDIENTE DE APROBACIÓN DEL PROPIETARIO.\n" +
                                "No se ha creado ni modificado ningún torneo.\n\n" +
                                propuesta.textoConfirmacion +
                                "\n\n🔒 Ejecución administrativa deshabilitada."
                        });

                        return {
                            atendido: true,
                            autorizado: true,
                            propuestaTorneo: true,
                            ejecucionAdministrativa: false
                        };
                    }

                    contextoOperativo.propuestaTorneo = {
                        valido: false,
                        requiereConfirmacion: true,
                        errores: propuesta?.errores || ["PROPUESTA_NO_VALIDADA"],
                        advertencias: propuesta?.advertencias || []
                    };
                } catch (error) {
                    console.error(
                        "Titans Command Center | Preparación de propuesta fallida.",
                        error?.code || error?.name || "ERROR_INTERNO"
                    );
                    contextoOperativo.propuestaTorneo = {
                        valido: false,
                        errores: ["NO_SE_PUDO_PREPARAR_LA_PROPUESTA"]
                    };
                }
            } else {
                contextoOperativo.solicitudCreacionTorneo = {
                    detectada: true,
                    datosRecibidos: {},
                    instruccion: "Solicita al propietario los datos que faltan. No inventes valores."
                };
            }
        }

        let respuestaIA;

        try {
            // Carga diferida: reutiliza el servicio, proveedor y presupuesto
            // existentes en TitansB. No crea un cliente IA independiente.
            const servicioIA = obtenerServicioIA();

            respuestaIA = await servicioIA.consultar({
                canal: "command_center",

                identidad: "titans-command-center-owner",
                mensaje: texto,
                contexto: {
                    entorno: "Titans Command Center",
                    modalidad: "asistencia ejecutiva y preparación de propuestas",
                    ejecucionAdministrativaHabilitada: false,
                    contextoOperativo
                }
            });
        } catch (error) {
            console.error(
                "Titans Command Center | Consulta IA no disponible.",
                error?.codigo || error?.code || error?.name || "ERROR_INTERNO"
            );

            await sock.sendMessage(from, {
                text:
                    "⚠️ *TITANS COMMAND CENTER*\n\n" +
                    "No pude procesar la consulta en este momento. " +
                    "No se ha ejecutado ninguna acción administrativa."
            });

            return { atendido: true, autorizado: true, errorIA: true };
        }

        await sock.sendMessage(from, {
            text: respuestaIA.texto
        });

        console.info(
            "Titans Command Center | Consulta IA procesada."
        );

        return { atendido: true, autorizado: true, respuestaIA: true };
    }

    return Object.freeze({ procesarMensaje });
}

module.exports = { crearServicioCommandCenter };
