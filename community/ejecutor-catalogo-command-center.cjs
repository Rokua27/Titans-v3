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
            !catalogoTorneos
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

        const accion = propuestaPrevia?.accion;
        const esCreacion = accion === "crear_torneo_catalogo";
        const esModificacion = accion === "modificar_torneo_catalogo";
        const esArchivado = accion === "archivar_torneo_catalogo";
        const esActivacion = accion === "activar_torneo_catalogo";
        const esFinalizacion = accion === "finalizar_torneo_catalogo";
        const esCambioEstado = esActivacion || esFinalizacion;

        if (
            !propuestaPrevia ||
            (!esCreacion && !esModificacion && !esArchivado && !esCambioEstado) ||
            propuestaPrevia.creadaPor !== identidad ||
            !propuestaPrevia.datos
        ) {
            return {
                ok: false,
                ejecutado: false,
                motivo: "PROPUESTA_CATALOGO_INVALIDA"
            };
        }

        if (esCreacion) {
            if (
                typeof propuestaPrevia.datos.nombre !== "string" ||
                typeof propuestaPrevia.datos.juego !== "string"
            ) {
                return {
                    ok: false,
                    ejecutado: false,
                    motivo: "PROPUESTA_CATALOGO_INVALIDA"
                };
            }
        } else if (esModificacion) {
            const datos = propuestaPrevia.datos;
            const claves = Object.keys(datos);
            const clavesPermitidas = ["id", "nombre", "juego"];

            if (
                typeof datos.id !== "string" ||
                !/^TOR-[a-f0-9]{32}$/.test(datos.id) ||
                claves.some(clave => !clavesPermitidas.includes(clave)) ||
                (!Object.hasOwn(datos, "nombre") &&
                    !Object.hasOwn(datos, "juego")) ||
                (Object.hasOwn(datos, "nombre") &&
                    (typeof datos.nombre !== "string" ||
                        !datos.nombre.trim() ||
                        datos.nombre.trim().length > 120)) ||
                (Object.hasOwn(datos, "juego") &&
                    (typeof datos.juego !== "string" ||
                        !datos.juego.trim() ||
                        datos.juego.trim().length > 80))
            ) {
                return {
                    ok: false,
                    ejecutado: false,
                    motivo: "PROPUESTA_CATALOGO_INVALIDA"
                };
            }
        } else {
            const datos = propuestaPrevia.datos;
            const claves = Object.keys(datos);
            if (
                claves.length !== 1 ||
                claves[0] !== "id" ||
                typeof datos.id !== "string" ||
                !/^TOR-[a-f0-9]{32}$/.test(datos.id)
            ) {
                return {
                    ok: false,
                    ejecutado: false,
                    motivo: "PROPUESTA_CATALOGO_INVALIDA"
                };
            }
        }

        if (
            (esCreacion && typeof catalogoTorneos.crear !== "function") ||
            (esModificacion && typeof catalogoTorneos.modificar !== "function") ||
            (esArchivado && typeof catalogoTorneos.archivar !== "function") ||
            (esCambioEstado && typeof catalogoTorneos.cambiarEstado !== "function")
        ) {
            return {
                ok: false,
                ejecutado: false,
                motivo: "DEPENDENCIAS_CATALOGO_INVALIDAS"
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
            propuesta.accion !== accion ||
            propuesta.creadaPor !== identidad ||
            propuesta.estado !== "EJECUCION_PENDIENTE" ||
            !propuesta.datos
        ) {
            return {
                ok: false,
                ejecutado: false,
                pendiente: true,
                motivo: "PROPUESTA_EN_EJECUCION_INVALIDA",
                operacionId: inicio.operacionId
            };
        }

        let resultadoOperacion;

        try {
            if (esCreacion) {
                resultadoOperacion = catalogoTorneos.crear({
                    nombre: propuesta.datos.nombre,
                    juego: propuesta.datos.juego,
                    identidad,
                    operacionId: inicio.operacionId
                });
            } else if (esModificacion) {
                resultadoOperacion = catalogoTorneos.modificar({
                    id: propuesta.datos.id,
                    ...(Object.hasOwn(propuesta.datos, "nombre")
                        ? { nombre: propuesta.datos.nombre }
                        : {}),
                    ...(Object.hasOwn(propuesta.datos, "juego")
                        ? { juego: propuesta.datos.juego }
                        : {}),
                    identidad,
                    operacionId: inicio.operacionId,
                    huellaEsperada: propuesta.huellaEjecucion
                });
            } else if (esArchivado) {
                resultadoOperacion = catalogoTorneos.archivar({
                    id: propuesta.datos.id,
                    identidad,
                    operacionId: inicio.operacionId,
                    huellaEsperada: propuesta.huellaEjecucion
                });
            } else {
                resultadoOperacion = catalogoTorneos.cambiarEstado({
                    id: propuesta.datos.id,
                    estado: esActivacion ? "ACTIVO" : "FINALIZADO",
                    identidad,
                    operacionId: inicio.operacionId,
                    huellaEsperada: propuesta.huellaEjecucion
                });
            }
        } catch {
            return {
                ok: false,
                ejecutado: false,
                pendiente: true,
                motivo: esCreacion
                    ? "ERROR_CREANDO_TORNEO_CATALOGO"
                    : esModificacion
                        ? "ERROR_MODIFICANDO_TORNEO_CATALOGO"
                        : esArchivado
                            ? "ERROR_ARCHIVANDO_TORNEO_CATALOGO"
                            : esActivacion
                                ? "ERROR_ACTIVANDO_TORNEO_CATALOGO"
                                : "ERROR_FINALIZANDO_TORNEO_CATALOGO",
                operacionId: inicio.operacionId
            };
        }

        if (
            resultadoOperacion?.ok !== true ||
            !resultadoOperacion.torneo ||
            typeof resultadoOperacion.torneo.id !== "string" ||
            ((esModificacion || esArchivado || esCambioEstado) &&
                resultadoOperacion.torneo.id !== propuesta.datos.id)
        ) {
            return {
                ok: false,
                ejecutado: false,
                pendiente: true,
                motivo: resultadoOperacion?.motivo ||
                    (esCreacion
                        ? "CREACION_CATALOGO_NO_CONFIRMADA"
                        : esModificacion
                            ? "MODIFICACION_CATALOGO_NO_CONFIRMADA"
                            : esArchivado
                                ? "ARCHIVADO_CATALOGO_NO_CONFIRMADO"
                                : esActivacion
                                    ? "ACTIVACION_CATALOGO_NO_CONFIRMADA"
                                    : "FINALIZACION_CATALOGO_NO_CONFIRMADA"),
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

        const duplicada = resultadoOperacion.duplicada === true;

        if (cierre?.ok !== true) {
            return {
                ok: false,
                ejecutado: true,
                auditoriaCompleta: false,
                pendiente: true,
                motivo: "EJECUCION_COMPLETADA_AUDITORIA_PENDIENTE",
                operacionId: inicio.operacionId,
                accion,
                torneo: resultadoOperacion.torneo,
                creacionDuplicada: esCreacion && duplicada,
                modificacionDuplicada: esModificacion && duplicada,
                archivadoDuplicado: esArchivado && duplicada,
                activacionDuplicada: esActivacion && duplicada,
                finalizacionDuplicada: esFinalizacion && duplicada
            };
        }

        return {
            ok: true,
            ejecutado: true,
            auditoriaCompleta: true,
            estado: cierre.estado,
            operacionId: inicio.operacionId,
            accion,
            torneo: resultadoOperacion.torneo,
            creacionDuplicada: esCreacion && duplicada,
            modificacionDuplicada: esModificacion && duplicada,
            archivadoDuplicado: esArchivado && duplicada,
            activacionDuplicada: esActivacion && duplicada,
            finalizacionDuplicada: esFinalizacion && duplicada,
            ejecucionRecuperada: inicio.duplicada === true
        };
    }

    return Object.freeze({
        ejecutar,
        estaHabilitado: () => habilitado
    });
}

module.exports = { crearEjecutorCatalogoCommandCenter };
