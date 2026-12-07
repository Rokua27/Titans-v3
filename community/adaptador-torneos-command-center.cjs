"use strict";

// Adaptador aislado para Titans Command Center.
// Consultas de solo lectura y preparación de propuestas.
// No ejecuta cambios ni envía mensajes.

const consultas = require("../utils/asistenteTorneos/consultas");
const { planificarTorneo } = require("../utils/asistenteTorneos/planificador");
const { validarPlanTorneo } = require("../utils/asistenteTorneos/validador");
const { generarConfirmacion } = require("../utils/asistenteTorneos/confirmacion");

const CONSULTAS_PERMITIDAS = Object.freeze({
    estado: "obtenerEstadoTorneo",
    equipos: "obtenerEquiposInscritos",
    tabla: "obtenerTablaPosiciones",
    fixture: "obtenerFixtureActual",
    resultados: "obtenerResultadosRegistrados",
    jornadas: "obtenerJornadas"
});

const CAMPOS_EQUIPO = Object.freeze([
    "nombre", "tag", "region", "inscrito", "temporada",
    "nivel", "xp", "prestigio", "liga",
    "victorias", "derrotas", "empates", "campeonatos"
]);

const CAMPOS_TABLA = Object.freeze([
    "nombre", "puntos", "pj", "jugados", "victorias",
    "derrotas", "empates", "diferencia", "golesFavor",
    "golesContra", "posicion"
]);

const CAMPOS_PARTIDO = Object.freeze([
    "numero", "equipo1", "equipo2", "ganador",
    "fecha", "jornada", "marcador", "resultado"
]);

const CAMPOS_RESULTADO = Object.freeze([
    "partidoNumero", "equipo1", "equipo2", "ganador",
    "marcador", "resultado", "fecha", "jornada"
]);

function limitarTexto(valor, maximo = 300) {
    if (typeof valor !== "string") return undefined;
    return valor.trim().slice(0, maximo);
}

function valorSeguro(valor) {
    if (typeof valor === "string") return limitarTexto(valor);
    if (typeof valor === "number") {
        return Number.isFinite(valor) ? valor : undefined;
    }
    if (typeof valor === "boolean") return valor;
    return undefined;
}

function proyectarObjeto(origen, campos) {
    if (!origen || typeof origen !== "object" || Array.isArray(origen)) {
        return {};
    }

    const salida = {};

    for (const campo of campos) {
        const valor = valorSeguro(origen[campo]);
        if (valor !== undefined) salida[campo] = valor;
    }

    return salida;
}

function proyectarLista(lista, campos, maximo = 500) {
    if (!Array.isArray(lista)) return [];

    return lista
        .slice(0, maximo)
        .map(item => proyectarObjeto(item, campos));
}

function proyectarPartido(partido) {
    return proyectarObjeto(partido, CAMPOS_PARTIDO);
}

function proyectarEstado(datos) {
    const torneo = proyectarObjeto(datos.torneo, [
        "nombre", "titulo", "premio", "proximaFecha",
        "horaInicio", "formato", "maxEquipos", "estado"
    ]);

    const temporada = proyectarObjeto(datos.temporada, [
        "nombre", "estado", "inscripciones", "fechaInicio", "fechaFin"
    ]);

    return {
        torneo,
        temporada,
        inscritos: Number.isFinite(datos.inscritos) ? datos.inscritos : 0,
        totalEquipos: Number.isFinite(datos.totalEquipos) ? datos.totalEquipos : 0,
        partidosJugados: Number.isFinite(datos.partidosJugados) ? datos.partidosJugados : 0,
        partidosTotales: Number.isFinite(datos.partidosTotales) ? datos.partidosTotales : 0,
        progreso: Number.isFinite(datos.progreso) ? datos.progreso : 0,
        proximoPartido: datos.proximoPartido
            ? proyectarPartido(datos.proximoPartido)
            : null,
        lider: limitarTexto(datos.lider, 120) || null,
        campeonActual: limitarTexto(datos.campeonActual, 120) || null
    };
}

function proyectarEquipos(datos) {
    const equipos = Array.isArray(datos.equipos) ? datos.equipos : [];

    return {
        torneo: proyectarObjeto(datos.torneo, [
            "nombre", "titulo", "estado", "proximaFecha"
        ]),
        equipos: proyectarLista(equipos, CAMPOS_EQUIPO),
        total: Number.isFinite(datos.total) ? datos.total : equipos.length
    };
}

function proyectarTabla(datos) {
    const equipos = Array.isArray(datos.equipos) ? datos.equipos : [];

    return {
        equipos: proyectarLista(equipos, CAMPOS_TABLA),
        total: equipos.length
    };
}

function proyectarFixture(datos) {
    const partidos = Array.isArray(datos.partidos) ? datos.partidos : [];

    return {
        temporada: proyectarObjeto(datos.temporada, [
            "nombre", "estado", "fechaInicio", "fechaFin"
        ]),
        partidos: partidos.slice(0, 500).map(proyectarPartido),
        total: Number.isFinite(datos.total) ? datos.total : partidos.length,
        jugados: Number.isFinite(datos.jugados) ? datos.jugados : 0,
        pendientes: Number.isFinite(datos.pendientes) ? datos.pendientes : 0
    };
}

function proyectarResultados(datos) {
    // La estructura oficial es resultados.resultados.
    const resultados = Array.isArray(datos.resultados)
        ? datos.resultados
        : [];

    return {
        resultados: proyectarLista(resultados, CAMPOS_RESULTADO),
        total: Number.isFinite(datos.total) ? datos.total : resultados.length
    };
}

function proyectarJornadas(datos) {
    const jornadas = Array.isArray(datos.jornadas) ? datos.jornadas : [];

    return {
        jornadas: jornadas.slice(0, 200).map(jornada => {
            const partidos = Array.isArray(jornada?.partidos)
                ? jornada.partidos
                : [];

            return {
                numero: valorSeguro(jornada?.numero),
                fecha: limitarTexto(jornada?.fecha, 100),
                partidos: partidos.slice(0, 100).map(partido => {
                    if (typeof partido === "string") {
                        return limitarTexto(partido, 200);
                    }
                    return proyectarPartido(partido);
                })
            };
        }),
        total: Number.isFinite(datos.total) ? datos.total : jornadas.length
    };
}

const PROYECTORES = Object.freeze({
    estado: proyectarEstado,
    equipos: proyectarEquipos,
    tabla: proyectarTabla,
    fixture: proyectarFixture,
    resultados: proyectarResultados,
    jornadas: proyectarJornadas
});

function consultarTorneo(tipo) {
    const nombreFuncion = CONSULTAS_PERMITIDAS[tipo];

    if (!nombreFuncion) {
        return { valido: false, error: "CONSULTA_NO_PERMITIDA" };
    }

    const funcion = consultas[nombreFuncion];

    if (typeof funcion !== "function") {
        return { valido: false, error: "CONSULTA_NO_DISPONIBLE" };
    }

    try {
        const datosOriginales = funcion();

        if (!datosOriginales || typeof datosOriginales !== "object") {
            return { valido: false, error: "DATOS_NO_DISPONIBLES" };
        }

        const datos = PROYECTORES[tipo](datosOriginales);

        return {
            valido: true,
            tipo,
            estadoDatos: datos.total === 0 && tipo !== "estado"
                ? "sin_registros"
                : "consultado",
            datos
        };
    } catch (error) {
        return {
            valido: false,
            error: "ERROR_CONSULTA"
        };
    }
}

function prepararPropuestaTorneo(interpretacion) {
    if (
        !interpretacion ||
        typeof interpretacion !== "object" ||
        interpretacion.accion !== "crear_torneo"
    ) {
        return {
            valido: false,
            requiereConfirmacion: false,
            errores: ["La solicitud no corresponde a una creación de torneo."]
        };
    }

    const estado = consultas.obtenerEstadoTorneo();
    const torneoActual = estado?.torneo || {};

    const plan = planificarTorneo(interpretacion, torneoActual);

    plan.requiereConfirmacion = true;

    const validacion = validarPlanTorneo(plan, torneoActual);

    if (!validacion.valido) {
        return {
            valido: false,
            requiereConfirmacion: true,
            ejecucionHabilitada: false,
            plan,
            errores: validacion.errores,
            advertencias: validacion.advertencias
        };
    }

    const confirmacion = generarConfirmacion(plan, torneoActual);

    return {
        valido: true,
        requiereConfirmacion: true,
        ejecucionHabilitada: false,
        plan,
        validacion,
        textoConfirmacion: confirmacion.texto
    };
}

module.exports = Object.freeze({
    consultarTorneo,
    prepararPropuestaTorneo
});
