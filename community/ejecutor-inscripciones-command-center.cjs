"use strict";

function crearEjecutorInscripcionesCommandCenter({
    ejecucionAdministrativaHabilitada = false,
    operacionesDeEscrituraHabilitadas = false
} = {}) {
    const habilitado =
        ejecucionAdministrativaHabilitada === true &&
        operacionesDeEscrituraHabilitadas === true;

    const ACCIONES = [
        "configurar_reglas_inscripcion",
        "inscribir_equipo",
        "retirar_inscripcion"
    ];

    function validarDatos(accion, datos) {
        if (!datos || typeof datos !== "object" || Array.isArray(datos)) {
            return false;
        }

        const claves = Object.keys(datos);

        if (accion === "configurar_reglas_inscripcion") {
            const permitidas = ["id", "reglas"];
            const r = datos.reglas;

            return claves.length === 2 &&
                claves.every(k => permitidas.includes(k)) &&
                typeof datos.id === "string" &&
                /^TOR-[a-f0-9]{32}$/.test(datos.id) &&
                r && typeof r === "object" && !Array.isArray(r) &&
                Object.keys(r).length === 4 &&
                Number.isInteger(r.maxEquipos) &&
                r.maxEquipos >= 1 && r.maxEquipos <= 1000 &&
                Number.isInteger(r.titularesPorEquipo) &&
                r.titularesPorEquipo >= 1 && r.titularesPorEquipo <= 20 &&
                Number.isInteger(r.suplentesMaximos) &&
                r.suplentesMaximos >= 0 && r.suplentesMaximos <= 10 &&
                typeof r.inscripcionesAbiertas === "boolean";
        }

        if (accion === "inscribir_equipo") {
            const permitidas = [
                "torneoId", "equipoId", "nombreEquipo",
                "capitanId", "titulares", "suplentes"
            ];

            if (
                claves.length !== permitidas.length ||
                !claves.every(k => permitidas.includes(k)) ||
                typeof datos.torneoId !== "string" ||
                !/^TOR-[a-f0-9]{32}$/.test(datos.torneoId) ||
                ![datos.equipoId, datos.nombreEquipo, datos.capitanId]
                    .every(v => typeof v === "string" && v.trim().length > 0 && v.length <= 120) ||
                !Array.isArray(datos.titulares) ||
                !Array.isArray(datos.suplentes) ||
                !datos.titulares.length ||
                datos.titulares.length > 20 ||
                datos.suplentes.length > 10 ||
                !datos.titulares.every(v => typeof v === "string" && v.trim() && v.length <= 120) ||
                !datos.suplentes.every(v => typeof v === "string" && v.trim() && v.length <= 120) ||
                !datos.titulares.includes(datos.capitanId)
            ) {
                return false;
            }

            const jugadores = [...datos.titulares, ...datos.suplentes];
            return new Set(jugadores).size === jugadores.length;
        }

        if (accion === "retirar_inscripcion") {
            return claves.length === 1 &&
                claves[0] === "id" &&
                typeof datos.id === "string" &&
                /^INS-[a-f0-9]{32}$/.test(datos.id);
        }

        return false;
    }

    async function ejecutar({
        id,
        identidad,
        gestorPropuestas,
        catalogoTorneos,
        inscripcionesTorneos
    } = {}) {
        if (!habilitado) {
            return {
                ok: false,
                ejecutado: false,
                motivo: "EJECUCION_INSCRIPCIONES_BLOQUEADA"
            };
        }

        if (
            !gestorPropuestas ||
            typeof gestorPropuestas.obtener !== "function" ||
            typeof gestorPropuestas.iniciarEjecucion !== "function" ||
            typeof gestorPropuestas.registrarEjecucionCompletada !== "function" ||
            !catalogoTorneos ||
            !inscripcionesTorneos
        ) {
            return {
                ok: false,
                ejecutado: false,
                motivo: "DEPENDENCIAS_INSCRIPCIONES_INVALIDAS"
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

        let previa;

        try {
            previa = gestorPropuestas.obtener(id);
        } catch {
            return {
                ok: false,
                ejecutado: false,
                motivo: "PROPUESTA_NO_VERIFICABLE"
            };
        }

        const accion = previa?.accion;

        if (
            !previa ||
            !ACCIONES.includes(accion) ||
            previa.creadaPor !== identidad ||
            !validarDatos(accion, previa.datos)
        ) {
            return {
                ok: false,
                ejecutado: false,
                motivo: "PROPUESTA_INSCRIPCION_INVALIDA"
            };
        }

        if (
            previa.estado !== "APROBADA" &&
            previa.estado !== "EJECUCION_PENDIENTE"
        ) {
            return {
                ok: false,
                ejecutado: false,
                motivo: "PROPUESTA_NO_APROBADA",
                estado: previa.estado
            };
        }

        if (
            (accion === "configurar_reglas_inscripcion" &&
                typeof catalogoTorneos.configurarReglasInscripcion !== "function") ||
            (accion === "inscribir_equipo" &&
                typeof inscripcionesTorneos.inscribir !== "function") ||
            (accion === "retirar_inscripcion" &&
                typeof inscripcionesTorneos.retirar !== "function")
        ) {
            return {
                ok: false,
                ejecutado: false,
                motivo: "ALMACEN_INSCRIPCIONES_INVALIDO"
            };
        }

        let inicio;

        try {
            inicio = await gestorPropuestas.iniciarEjecucion({ id, identidad });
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
            !validarDatos(accion, propuesta.datos) ||
            !/^[a-f0-9]{64}$/.test(propuesta.huellaEjecucion || "")
        ) {
            return {
                ok: false,
                ejecutado: false,
                pendiente: true,
                motivo: "PROPUESTA_EN_EJECUCION_INVALIDA",
                operacionId: inicio.operacionId
            };
        }

        const datos = propuesta.datos;
        let resultadoOperacion;

        try {
            if (accion === "configurar_reglas_inscripcion") {
                resultadoOperacion = await catalogoTorneos.configurarReglasInscripcion({
                    id: datos.id,
                    reglas: datos.reglas,
                    identidad,
                    operacionId: inicio.operacionId,
                    huellaEsperada: propuesta.huellaEjecucion
                });
            } else if (accion === "inscribir_equipo") {
                resultadoOperacion = await inscripcionesTorneos.inscribir({
                    ...datos,
                    identidad,
                    operacionId: inicio.operacionId,
                    huellaEsperada: propuesta.huellaEjecucion
                });
            } else {
                resultadoOperacion = await inscripcionesTorneos.retirar({
                    id: datos.id,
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
                motivo: "ERROR_EJECUTANDO_ACCION_INSCRIPCION",
                operacionId: inicio.operacionId,
                accion
            };
        }

        const entidad = accion === "configurar_reglas_inscripcion"
            ? resultadoOperacion?.torneo
            : resultadoOperacion?.inscripcion;

        const entidadConfirmada =
            accion === "configurar_reglas_inscripcion"
                ? entidad?.id === datos.id
                : accion === "inscribir_equipo"
                    ? entidad?.torneoId === datos.torneoId &&
                      typeof entidad?.id === "string" &&
                      /^INS-[a-f0-9]{32}$/.test(entidad.id)
                    : entidad?.id === datos.id &&
                      entidad?.estado === "RETIRADO";

        if (resultadoOperacion?.ok !== true || !entidadConfirmada) {
            return {
                ok: false,
                ejecutado: false,
                pendiente: true,
                motivo: resultadoOperacion?.motivo ||
                    "RESULTADO_INSCRIPCION_NO_CONFIRMADO",
                operacionId: inicio.operacionId,
                accion
            };
        }

        let cierre;

        try {
            cierre = await gestorPropuestas.registrarEjecucionCompletada({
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
                accion,
                torneo: accion === "configurar_reglas_inscripcion" ? entidad : undefined,
                inscripcion: accion !== "configurar_reglas_inscripcion" ? entidad : undefined
            };
        }

        return {
            ok: true,
            ejecutado: true,
            auditoriaCompleta: true,
            estado: cierre.estado,
            operacionId: inicio.operacionId,
            accion,
            torneo: accion === "configurar_reglas_inscripcion" ? entidad : undefined,
            inscripcion: accion !== "configurar_reglas_inscripcion" ? entidad : undefined,
            duplicada: resultadoOperacion.duplicada === true,
            ejecucionRecuperada: inicio.duplicada === true
        };
    }

    return Object.freeze({
        ejecutar,
        estaHabilitado: () => habilitado
    });
}

module.exports = { crearEjecutorInscripcionesCommandCenter };
