"use strict";

const {
  ejecutarPlanTorneo: ejecutarPlanTorneoOficial
} = require("../utils/asistenteTorneos/ejecutor");

function crearEjecutorCommandCenter({
  ejecucionAdministrativaHabilitada = false,
  operacionesDeEscrituraHabilitadas = false,
  ejecutarPlanTorneo = ejecutarPlanTorneoOficial
} = {}) {
  const habilitado =
    ejecucionAdministrativaHabilitada === true &&
    operacionesDeEscrituraHabilitadas === true &&
    typeof ejecutarPlanTorneo === "function";

  function recuperar(gestorPropuestas, datos, motivo) {
    const resultado = gestorPropuestas.registrarRecuperacionManual({
      id: datos.id,
      operacionId: datos.operacionId,
      identidad: datos.identidad,
      motivo
    });

    return {
      ok: false,
      ejecutado: false,
      recuperacionRegistrada: resultado?.ok === true,
      motivo: resultado?.ok
        ? motivo
        : "RECUPERACION_MANUAL_NO_REGISTRADA",
      operacionId: datos.operacionId
    };
  }

  async function ejecutar({
    id,
    identidad,
    gestorPropuestas,
    obtenerModelo
  } = {}) {
    if (!habilitado) {
      return {
        ok: false,
        ejecutado: false,
        motivo: "EJECUCION_ADMINISTRATIVA_BLOQUEADA"
      };
    }

    if (
      !gestorPropuestas ||
      typeof gestorPropuestas.iniciarEjecucion !== "function" ||
      typeof gestorPropuestas.registrarEjecucionCompletada !== "function" ||
      typeof gestorPropuestas.registrarRecuperacionManual !== "function" ||
      typeof obtenerModelo !== "function"
    ) {
      return {
        ok: false,
        ejecutado: false,
        motivo: "DEPENDENCIAS_DE_EJECUCION_INVALIDAS"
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

    if (!inicio?.ok) {
      return {
        ok: false,
        ejecutado: false,
        motivo: inicio?.motivo || "INICIO_RECHAZADO"
      };
    }

    const operacion = {
      id,
      identidad,
      operacionId: inicio.operacionId
    };

    // Una operación pendiente puede seguir activa o requerir
    // revisión tras una interrupción. Nunca se repite ni se
    // convierte automáticamente en recuperación manual.
    if (inicio.duplicada === true) {
      return {
        ok: false,
        ejecutado: false,
        pendiente: true,
        motivo: "EJECUCION_YA_PENDIENTE",
        operacionId: inicio.operacionId
      };
    }

    const propuesta = inicio.propuesta;
    const datos = propuesta?.datos;
    const plan = datos?.plan;
    const torneoBase = datos?.torneoBase;

    if (
      !propuesta ||
      propuesta.estado !== "APROBADA" ||
      !plan ||
      plan.accion !== "crear_torneo" ||
      plan.requiereConfirmacion !== true ||
      !torneoBase ||
      typeof torneoBase !== "object" ||
      Array.isArray(torneoBase)
    ) {
      return recuperar(
        gestorPropuestas,
        operacion,
        "ERROR_EJECUCION_NO_RECONCILIABLE"
      );
    }

    let modelo;

    try {
      modelo = await obtenerModelo();
    } catch {
      return recuperar(
        gestorPropuestas,
        operacion,
        "ERROR_EJECUCION_NO_RECONCILIABLE"
      );
    }

    if (
      modelo?.disponible !== true ||
      typeof modelo.huella !== "string" ||
      modelo.huella.toLowerCase() !==
        String(propuesta.huellaEstado).toLowerCase()
    ) {
      return recuperar(
        gestorPropuestas,
        operacion,
        "ESTADO_TORNEO_DIVERGENTE"
      );
    }

    // La autorización se expresa en una copia. El plan auditado
    // originalmente permanece intacto.
    const planAutorizado = {
      ...plan,
      requiereConfirmacion: false
    };

    let resultadoEjecucion;

    try {
      resultadoEjecucion = await ejecutarPlanTorneo(
        planAutorizado,
        { torneoEsperado: torneoBase, operacionId: inicio.operacionId }
      );
    } catch {
      resultadoEjecucion = {
        ejecutado: false,
        errores: ["ERROR_EJECUCION_TORNEO"]
      };
    }

    if (resultadoEjecucion?.ejecutado !== true) {
      const errores = Array.isArray(resultadoEjecucion?.errores)
        ? resultadoEjecucion.errores
        : [];

      const motivo = errores.includes("ESTADO_TORNEO_CAMBIO")
        ? "ESTADO_TORNEO_DIVERGENTE"
        : "ERROR_EJECUCION_NO_RECONCILIABLE";

      const recuperacion = recuperar(
        gestorPropuestas,
        operacion,
        motivo
      );

      return {
        ...recuperacion,
        errores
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
        motivo: "EJECUCION_COMPLETADA_AUDITORIA_PENDIENTE",
        operacionId: inicio.operacionId,
        cambiosAplicados: resultadoEjecucion.cambiosAplicados || []
      };
    }

    return {
      ok: true,
      ejecutado: true,
      auditoriaCompleta: true,
      estado: cierre.estado,
      operacionId: inicio.operacionId,
      cambiosAplicados: resultadoEjecucion.cambiosAplicados || []
    };
  }

  return Object.freeze({
    ejecutar,
    estaHabilitado: () => habilitado
  });
}

module.exports = { crearEjecutorCommandCenter };
