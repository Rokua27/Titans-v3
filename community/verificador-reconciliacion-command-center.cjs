"use strict";

const { isDeepStrictEqual } = require("node:util");

const CAMPOS_PERMITIDOS = Object.freeze([
  "nombre", "premio", "proximaFecha",
  "horaInicio", "maxEquipos", "formato"
]);

function fallo(motivo, extra = {}) {
  return { verificable: false, motivo, cambiosVerificados: [], ...extra };
}

function verificarCambiosAplicados({ plan, modelo, operacionId } = {}) {
  if (typeof operacionId !== "string" || !/^[a-f0-9]{32}$/.test(operacionId)) {
    return fallo("OPERACION_ID_INVALIDO");
  }

  if (
    !modelo || modelo.disponible !== true ||
    !modelo.datos || typeof modelo.datos !== "object" ||
    Array.isArray(modelo.datos) ||
    !modelo.datos.torneo ||
    typeof modelo.datos.torneo !== "object" ||
    Array.isArray(modelo.datos.torneo)
  ) {
    return fallo("ESTADO_TORNEO_NO_VERIFICABLE");
  }

  if (
    !plan || typeof plan !== "object" ||
    plan.accion !== "crear_torneo" ||
    !plan.cambios || typeof plan.cambios !== "object" ||
    Array.isArray(plan.cambios) ||
    (plan.pendientes !== undefined && !Array.isArray(plan.pendientes))
  ) {
    return fallo("PLAN_NO_VALIDO");
  }

  if (Array.isArray(plan.pendientes) && plan.pendientes.length > 0) {
    return fallo("CONFIGURACION_PENDIENTE");
  }

  const campos = Object.keys(plan.cambios);
  if (campos.length === 0) return fallo("SIN_CAMBIOS_PARA_VERIFICAR");

  const noPermitidos = campos.filter(campo => !CAMPOS_PERMITIDOS.includes(campo));
  if (noPermitidos.length > 0) {
    return fallo("CAMPOS_NO_PERMITIDOS", { campos: noPermitidos });
  }

  const constancia = modelo.datos.commandCenter;
  if (!constancia || constancia.operacionId !== operacionId) {
    return fallo("CONSTANCIA_OPERACION_NO_COINCIDE");
  }

  const torneoActual = modelo.datos.torneo;
  const cambiosVerificados = [];

  for (const campo of campos) {
    if (
      !Object.prototype.hasOwnProperty.call(torneoActual, campo) ||
      !isDeepStrictEqual(torneoActual[campo], plan.cambios[campo])
    ) {
      return fallo("CAMBIO_NO_COINCIDE", { campo, cambiosVerificados });
    }
    cambiosVerificados.push(campo);
  }

  return {
    verificable: true,
    motivo: "CONSTANCIA_Y_CAMBIOS_VERIFICADOS",
    operacionId,
    cambiosVerificados
  };
}

module.exports = Object.freeze({
  verificarCambiosAplicados,
  CAMPOS_PERMITIDOS
});
