"use strict";

function crearEjecutorCatalogoCommandCenter({
    ejecucionAdministrativaHabilitada = false,
    operacionesDeEscrituraHabilitadas = false
} = {}) {
    const habilitado =
        ejecucionAdministrativaHabilitada === true &&
        operacionesDeEscrituraHabilitadas === true;

    async function ejecutar({
        id,
        identidad,
        gestorPropuestas,
        catalogoTorneos
    } = {}) {
        if (!habilitado) {
            return {
                ok: false,
                ejecutado: false,
                motivo: "EJECUCION_CATALOGO_BLOQUEADA"
            };
        }

        if (
            !gestorPropuestas ||
            typeof gestorPropuestas.obtener !== "function" ||
            typeof gestorPropuestas.iniciarEjecucion !== "function" ||
            typeof gestorPropuestas.registrarEjecucionCompletada !== "function" ||
            !catalogoTorneos ||
            typeof catalogoTorneos.crear !== "function"
        ) {
            return {
                ok: false,
                ejecutado: false,
                motivo: "DEPENDENCIAS_CATALOGO_INVALIDAS"
            };
        }

        if (
            typeof id !== "string" ||
            !/^CC-\d{8}-[A-F0-9]{8}$/.test(id) ||
            typeof identidad !== "string" ||
            !/^\d{5,20}@lid$/.test(identidad)
        ) {
            return {
                ok: false,
                ejecutado: false,
                motivo: "IDENTIDAD_O_PROPUESTA_INVALIDA"
            };
        }

        // Verificar la acción antes de iniciar cualquier ejecución.
        let propuestaPrevia;

        try {
            propuestaPrevia = gestorPropuestas.obtener(id);
        } catch {
            return {
                ok: false,
                ejecutado: false,
                motivo: "PROPUESTA_NO_VERIFICABLE"
            };
        }

        if (
            !propuestaPrevia ||
            propuestaPrevia.accion !== "crear_torneo_catalogo" ||
            propuestaPrevia.creadaPor !== identidad ||
            !propuestaPrevia.datos ||
            typeof propuestaPrevia.datos.nombre !== "string" ||
            typeof propuestaPrevia.datos.juego !== "string"
        ) {
            return {
                ok: false,
                ejecutado: false,
                motivo: "PROPUESTA_CATALOGO_INVALIDA"
            };
        }

        if (
            propuestaPrevia.estado !== "APROBADA" &&
            propuestaPrevia.estado !== "EJECUCION_PENDIENTE"
        ) {
            return {
                ok: false,
                ejecutado: false,
                motivo: "PROPUESTA_NO_APROBADA",
                estado: propuestaPrevia.estado
            };
        }

        let inicio;

        try {
            inicio = await gestorPropuestas.iniciarEjecucion({
                id,
                identidad
            });
        } catch {
            return {
                ok: false,
                ejecutado: false,
                motivo: "ERROR_INICIANDO_EJECUCION"
            };
        }

        if (
            inicio?.ok !== true ||
            typeof inicio.operacionId !== "string" ||
            !/^[a-f0-9]{32}$/.test(inicio.operacionId)
        ) {
            return {
                ok: false,
                ejecutado: false,
                motivo: inicio?.motivo || "INICIO_RECHAZADO"
            };
        }

        const propuesta = inicio.propuesta;

        if (
            !propuesta ||
            propuesta.accion !== "crear_torneo_catalogo" ||
            propuesta.creadaPor !== identidad ||
            propuesta.estado !== "EJECUCION_PENDIENTE" ||
            !propuesta.datos ||
            typeof propuesta.datos.nombre !== "string" ||
            typeof propuesta.datos.juego !== "string"
        ) {
            return {
                ok: false,
                ejecutado: false,
                pendiente: true,
                motivo: "PROPUESTA_EN_EJECUCION_INVALIDA",
                operacionId: inicio.operacionId
            };
        }

        // Siempre se reutiliza el mismo identificador.
        // El recibo del catálogo evita crear un segundo torneo.
        let resultadoCreacion;

        try {
            resultadoCreacion = catalogoTorneos.crear({
                nombre: propuesta.datos.nombre,
                juego: propuesta.datos.juego,
                identidad,
                operacionId: inicio.operacionId
            });
        } catch {
            return {
                ok: false,
                ejecutado: false,
                pendiente: true,
                motivo: "ERROR_CREANDO_TORNEO_CATALOGO",
                operacionId: inicio.operacionId
            };
        }

        if (
            resultadoCreacion?.ok !== true ||
            !resultadoCreacion.torneo ||
            typeof resultadoCreacion.torneo.id !== "string"
        ) {
            return {
                ok: false,
                ejecutado: false,
                pendiente: true,
                motivo: resultadoCreacion?.motivo ||
                    "CREACION_CATALOGO_NO_CONFIRMADA",
                operacionId: inicio.operacionId
            };
        }

        let cierre;

        try {
            cierre = gestorPropuestas.registrarEjecucionCompletada({
                id,
                operacionId: inicio.operacionId,
                identidad
            });
        } catch {
            cierre = { ok: false };
        }

        if (cierre?.ok !== true) {
            return {
                ok: false,
                ejecutado: true,
                auditoriaCompleta: false,
                pendiente: true,
                motivo: "EJECUCION_COMPLETADA_AUDITORIA_PENDIENTE",
                operacionId: inicio.operacionId,
                torneo: resultadoCreacion.torneo,
                creacionDuplicada: resultadoCreacion.duplicada === true
            };
        }

        return {
            ok: true,
            ejecutado: true,
            auditoriaCompleta: true,
            estado: cierre.estado,
            operacionId: inicio.operacionId,
            torneo: resultadoCreacion.torneo,
            creacionDuplicada: resultadoCreacion.duplicada === true,
            ejecucionRecuperada: inicio.duplicada === true
        };
    }

    return Object.freeze({
        ejecutar,
        estaHabilitado: () => habilitado
    });
}

module.exports = { crearEjecutorCatalogoCommandCenter };
