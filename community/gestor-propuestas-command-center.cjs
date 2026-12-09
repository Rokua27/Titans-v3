"use strict";

const crypto = require("node:crypto");
const { crearAuditoria } = require("./auditoria-command-center.cjs");
const {
  validarAprobacion,
  huellaDatos,
  esHuellaValida,
  VIGENCIA_MS
} = require("./validador-aprobacion-command-center.cjs");

const ACCIONES_PERMITIDAS = new Set(["crear_torneo"]);

function copiarSeguro(valor) {
  return JSON.parse(JSON.stringify(valor));
}

function reconstruir(eventos, ahora = Date.now()) {
  const propuestas = new Map();

  for (const evento of eventos) {
    if (!evento || typeof evento.tipo !== "string") {
      throw new Error("EVENTO_COMMAND_CENTER_INVALIDO");
    }

    if (evento.tipo === "PROPUESTA_CREADA") {
      const propuesta = evento.propuesta;
      const esObjetoPlano = propuesta &&
        typeof propuesta === "object" &&
        !Array.isArray(propuesta) &&
        (Object.getPrototypeOf(propuesta) === Object.prototype ||
          Object.getPrototypeOf(propuesta) === null);

      if (
        !esObjetoPlano ||
        typeof propuesta.id !== "string" ||
        !/^CC-\d{8}-[A-F0-9]{8}$/.test(propuesta.id) ||
        propuestas.has(propuesta.id) ||
        !ACCIONES_PERMITIDAS.has(propuesta.accion) ||
        propuesta.estado !== "PENDIENTE" ||
        !Number.isFinite(evento.fecha) ||
        !Number.isFinite(propuesta.creadaEn) ||
        !Number.isFinite(propuesta.expiraEn) ||
        !Number.isFinite(propuesta.actualizadaEn) ||
        propuesta.expiraEn <= propuesta.creadaEn ||
        !/^\d{5,20}@lid$/.test(propuesta.creadaPor || "") ||
        !esHuellaValida(propuesta.huellaDatos) ||
        !esHuellaValida(propuesta.huellaEstado)
      ) {
        throw new Error("PROPUESTA_DUPLICADA_O_INVALIDA");
      }

      propuestas.set(propuesta.id, copiarSeguro(propuesta));
      continue;
    }

    if (
      evento.tipo === "PROPUESTA_APROBADA" ||
      evento.tipo === "PROPUESTA_CANCELADA"
    ) {
      if (
        typeof evento.id !== "string" ||
        !/^CC-\d{8}-[A-F0-9]{8}$/.test(evento.id) ||
        !Number.isFinite(evento.fecha) ||
        !/^\d{5,20}@lid$/.test(evento.identidad || "") ||
        (
          evento.tipo === "PROPUESTA_APROBADA" &&
          !esHuellaValida(evento.huellaEstadoVerificada)
        )
      ) {
        throw new Error("EVENTO_TRANSICION_COMMAND_CENTER_INVALIDO");
      }

      const actual = propuestas.get(evento.id);

      if (!actual || actual.estado !== "PENDIENTE") {
        throw new Error("TRANSICION_DE_PROPUESTA_INVALIDA");
      }

      actual.estado = evento.tipo === "PROPUESTA_APROBADA"
        ? "APROBADA"
        : "CANCELADA";

      actual.actualizadaEn = evento.fecha;
      actual.resueltaPor = evento.identidad;
      continue;
    }

    throw new Error("TIPO_EVENTO_COMMAND_CENTER_DESCONOCIDO");
  }

  for (const propuesta of propuestas.values()) {
    if (propuesta.estado === "PENDIENTE" && ahora >= propuesta.expiraEn) {
      propuesta.estado = "EXPIRADA";
    }
  }

  return propuestas;
}

function crearGestorPropuestasCommandCenter({
  directorio,
  ownerLid,
  reloj = () => Date.now(),
  obtenerHuellaEstadoActual
} = {}) {
  if (!directorio) {
    throw new Error("DIRECTORIO_PROPUESTAS_REQUERIDO");
  }

  const auditoria = crearAuditoria({ directorio });

  function validarIdentidad(identidad) {
    return typeof ownerLid === "string" &&
      /^\d{5,20}@lid$/.test(ownerLid) &&
      identidad === ownerLid;
  }

  function crear({
    accion,
    datos,
    huellaEstado,
    identidad
  } = {}) {
    if (!validarIdentidad(identidad)) {
      return { ok: false, motivo: "IDENTIDAD_NO_AUTORIZADA" };
    }

    if (!ACCIONES_PERMITIDAS.has(accion)) {
      return { ok: false, motivo: "ACCION_NO_PERMITIDA" };
    }

    if (
      !datos ||
      typeof datos !== "object" ||
      Array.isArray(datos)
    ) {
      return { ok: false, motivo: "DATOS_INVALIDOS" };
    }

    if (!esHuellaValida(huellaEstado)) {
      return {
        ok: false,
        motivo: "ESTADO_TORNEO_NO_VERIFICABLE"
      };
    }

    let datosCopiados;
    let huella;

    try {
      datosCopiados = copiarSeguro(datos);
      huella = huellaDatos(datosCopiados);
    } catch (error) {
      return { ok: false, motivo: error.message };
    }

    const ahora = reloj();

    if (!Number.isFinite(ahora)) {
      return { ok: false, motivo: "RELOJ_NO_VALIDO" };
    }

    const id = `CC-${new Date(ahora).toISOString()
      .slice(0, 10).replace(/-/g, "")}-${crypto.randomBytes(4)
      .toString("hex").toUpperCase()}`;

    const propuesta = {
      id,
      accion,
      datos: datosCopiados,
      huellaDatos: huella,
      huellaEstado: huellaEstado.toLowerCase(),
      estado: "PENDIENTE",
      creadaEn: ahora,
      expiraEn: ahora + VIGENCIA_MS,
      actualizadaEn: ahora,
      creadaPor: identidad
    };

    try {
      auditoria.transaccion(eventos => {
        const existentes = reconstruir(eventos, ahora);

        if (existentes.has(id)) {
          throw new Error("ID_PROPUESTA_DUPLICADO");
        }

        return {
          tipo: "PROPUESTA_CREADA",
          fecha: ahora,
          propuesta
        };
      });
    } catch (error) {
      return { ok: false, motivo: error.message };
    }

    return {
      ok: true,
      propuesta: copiarSeguro(propuesta),
      textoConfirmacion:
        `Propuesta ${id}. Para aprobarla escribe: CONFIRMAR ${id}. ` +
        `Para cancelarla: CANCELAR ${id}. Vigencia: 30 minutos. ` +
        "La aprobación no ejecuta ni modifica el torneo."
    };
  }

  async function aprobar({ id, identidad } = {}) {
    if (!validarIdentidad(identidad)) {
      return { ok: false, motivo: "IDENTIDAD_NO_AUTORIZADA" };
    }

    if (typeof obtenerHuellaEstadoActual !== "function") {
      return {
        ok: false,
        motivo: "ESTADO_TORNEO_NO_VERIFICABLE"
      };
    }

    let estadoActual;

    try {
      estadoActual = await obtenerHuellaEstadoActual();
    } catch {
      return {
        ok: false,
        motivo: "ESTADO_TORNEO_NO_VERIFICABLE"
      };
    }

    const huellaActual = typeof estadoActual === "string"
      ? estadoActual
      : estadoActual && estadoActual.disponible === true
        ? estadoActual.huella
        : null;

    if (!esHuellaValida(huellaActual)) {
      return {
        ok: false,
        motivo: "ESTADO_TORNEO_NO_VERIFICABLE"
      };
    }

    const ahora = reloj();

    if (!Number.isFinite(ahora)) {
      return { ok: false, motivo: "RELOJ_NO_VALIDO" };
    }

    let resultado;

    try {
      auditoria.transaccion(eventos => {
        const propuestas = reconstruir(eventos, ahora);
        const propuesta = propuestas.get(id);

        if (!propuesta) {
          resultado = {
            ok: false,
            motivo: "PROPUESTA_NO_EXISTE"
          };
          return null;
        }

        const validacion = validarAprobacion({
          propuesta,
          id,
          identidad,
          ownerLid,
          ahora,
          huellaEstadoActual: huellaActual
        });

        if (!validacion.valido) {
          resultado = {
            ok: false,
            motivo: validacion.motivo
          };
          return null;
        }

        resultado = {
          ok: true,
          estado: "APROBADA",
          ejecucionRealizada: false
        };

        return {
          tipo: "PROPUESTA_APROBADA",
          id,
          identidad,
          fecha: ahora,
          huellaEstadoVerificada: huellaActual.toLowerCase()
        };
      });
    } catch (error) {
      return { ok: false, motivo: error.message };
    }

    return resultado;
  }

  function cancelar({ id, identidad } = {}) {
    if (!validarIdentidad(identidad)) {
      return { ok: false, motivo: "IDENTIDAD_NO_AUTORIZADA" };
    }

    const ahora = reloj();
    let resultado;

    if (!Number.isFinite(ahora)) {
      return { ok: false, motivo: "RELOJ_NO_VALIDO" };
    }

    try {
      auditoria.transaccion(eventos => {
        const propuestas = reconstruir(eventos, ahora);
        const propuesta = propuestas.get(id);

        if (!propuesta) {
          resultado = {
            ok: false,
            motivo: "PROPUESTA_NO_EXISTE"
          };
          return null;
        }

        if (propuesta.estado !== "PENDIENTE") {
          resultado = {
            ok: false,
            motivo: propuesta.estado === "EXPIRADA"
              ? "PROPUESTA_EXPIRADA"
              : "PROPUESTA_NO_PENDIENTE"
          };
          return null;
        }

        resultado = { ok: true, estado: "CANCELADA" };

        return {
          tipo: "PROPUESTA_CANCELADA",
          id,
          identidad,
          fecha: ahora
        };
      });
    } catch (error) {
      return { ok: false, motivo: error.message };
    }

    return resultado;
  }

  function obtener(id) {
    const propuestas = reconstruir(auditoria.leerEventos(), reloj());
    const propuesta = propuestas.get(id);
    return propuesta ? copiarSeguro(propuesta) : null;
  }

  function listar() {
    return [...reconstruir(auditoria.leerEventos(), reloj()).values()]
      .map(copiarSeguro);
  }

  return Object.freeze({
    crear,
    aprobar,
    cancelar,
    obtener,
    listar,
    verificarAuditoria: () => auditoria.leerEventos().length,
    obtenerRutaAuditoria: () => auditoria.obtenerArchivo()
  });
}

module.exports = {
  crearGestorPropuestasCommandCenter,
  VIGENCIA_MS
};
