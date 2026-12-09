"use strict";

const crypto = require("node:crypto");
const { canonico } = require("./auditoria-command-center.cjs");

const VIGENCIA_MS = 30 * 60 * 1000;
const PATRON_HUELLA = /^[a-f0-9]{64}$/i;

function huellaDatos(datos) {
  return crypto.createHash("sha256")
    .update(canonico(datos))
    .digest("hex");
}

function esHuellaValida(valor) {
  return typeof valor === "string" && PATRON_HUELLA.test(valor);
}

function validarAprobacion({
  propuesta,
  id,
  identidad,
  ownerLid,
  ahora = Date.now(),
  huellaEstadoActual
}) {
  if (!propuesta || typeof propuesta !== "object") {
    return { valido: false, motivo: "PROPUESTA_NO_EXISTE" };
  }

  if (
    typeof ownerLid !== "string" ||
    !/^\d{5,20}@lid$/.test(ownerLid) ||
    identidad !== ownerLid
  ) {
    return { valido: false, motivo: "IDENTIDAD_NO_AUTORIZADA" };
  }

  if (typeof id !== "string" || id !== propuesta.id) {
    return { valido: false, motivo: "ID_NO_COINCIDE" };
  }

  if (
    !Number.isFinite(propuesta.creadaEn) ||
    !Number.isFinite(propuesta.expiraEn) ||
    !Number.isFinite(ahora) ||
    ahora >= propuesta.expiraEn
  ) {
    return { valido: false, motivo: "PROPUESTA_EXPIRADA" };
  }

  if (propuesta.estado !== "PENDIENTE") {
    return { valido: false, motivo: "PROPUESTA_NO_PENDIENTE" };
  }

  if (propuesta.expiraEn - propuesta.creadaEn !== VIGENCIA_MS) {
    return { valido: false, motivo: "VIGENCIA_INVALIDA" };
  }

  if (
    !propuesta.datos ||
    typeof propuesta.datos !== "object" ||
    Array.isArray(propuesta.datos) ||
    !esHuellaValida(propuesta.huellaDatos) ||
    huellaDatos(propuesta.datos) !== propuesta.huellaDatos
  ) {
    return {
      valido: false,
      motivo: "INTEGRIDAD_DE_PROPUESTA_INVALIDA"
    };
  }

  if (
    !esHuellaValida(propuesta.huellaEstado) ||
    !esHuellaValida(huellaEstadoActual)
  ) {
    return {
      valido: false,
      motivo: "ESTADO_TORNEO_NO_VERIFICABLE"
    };
  }

  if (
    propuesta.huellaEstado.toLowerCase() !==
    huellaEstadoActual.toLowerCase()
  ) {
    return {
      valido: false,
      motivo: "ESTADO_TORNEO_CAMBIO"
    };
  }

  return { valido: true, motivo: "OK" };
}

module.exports = {
  validarAprobacion,
  huellaDatos,
  esHuellaValida,
  VIGENCIA_MS
};
