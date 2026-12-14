"use strict";

const crypto = require("node:crypto");
const { crearAuditoria } = require("./auditoria-command-center.cjs");
const {
  validarAprobacion,
  huellaDatos,
  esHuellaValida,
  VIGENCIA_MS
} = require("./validador-aprobacion-command-center.cjs");

const ACCIONES_PERMITIDAS = new Set([
  "crear_torneo",
  "crear_torneo_catalogo",
  "modificar_torneo_catalogo",
  "archivar_torneo_catalogo",
  "activar_torneo_catalogo",
  "finalizar_torneo_catalogo",
  "configurar_reglas_inscripcion",
  "inscribir_equipo",
  "retirar_inscripcion"
]);

function normalizarDatosAccion(accion, datos) {
  if (
    !datos ||
    typeof datos !== "object" ||
    Array.isArray(datos) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(datos))
  ) return null;

  const claves = Object.keys(datos).sort();
  const idTorneoValido = id =>
    typeof id === "string" && /^TOR-[a-f0-9]{32}$/.test(id);
  const textoValido = (valor, max = 120) =>
    typeof valor === "string" && Boolean(valor.trim()) &&
    valor.trim().length <= max;

  if (accion === "configurar_reglas_inscripcion") {
    if (
      claves.length !== 2 ||
      claves[0] !== "id" ||
      claves[1] !== "reglas" ||
      !idTorneoValido(datos.id)
    ) return null;

    const reglas = datos.reglas;
    if (
      !reglas ||
      typeof reglas !== "object" ||
      Array.isArray(reglas) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(reglas)) ||
      Object.keys(reglas).sort().join(",") !==
        "inscripcionesAbiertas,maxEquipos,suplentesMaximos,titularesPorEquipo" ||
      !Number.isInteger(reglas.maxEquipos) ||
      reglas.maxEquipos < 1 || reglas.maxEquipos > 1000 ||
      !Number.isInteger(reglas.titularesPorEquipo) ||
      reglas.titularesPorEquipo < 1 || reglas.titularesPorEquipo > 20 ||
      !Number.isInteger(reglas.suplentesMaximos) ||
      reglas.suplentesMaximos < 0 || reglas.suplentesMaximos > 10 ||
      typeof reglas.inscripcionesAbiertas !== "boolean"
    ) return null;

    return {
      id: datos.id,
      reglas: {
        maxEquipos: reglas.maxEquipos,
        titularesPorEquipo: reglas.titularesPorEquipo,
        suplentesMaximos: reglas.suplentesMaximos,
        inscripcionesAbiertas: reglas.inscripcionesAbiertas
      }
    };
  }

  if (accion === "inscribir_equipo") {
    const requeridas = [
      "capitanId", "equipoId", "nombreEquipo",
      "suplentes", "titulares", "torneoId"
    ];
    if (
      claves.length !== requeridas.length ||
      claves.some((clave, i) => clave !== requeridas[i]) ||
      !idTorneoValido(datos.torneoId) ||
      !textoValido(datos.equipoId) ||
      !textoValido(datos.nombreEquipo) ||
      !textoValido(datos.capitanId) ||
      !Array.isArray(datos.titulares) ||
      !Array.isArray(datos.suplentes) ||
      datos.titulares.length < 1 ||
      datos.titulares.length > 20 ||
      datos.suplentes.length > 10 ||
      !datos.titulares.every(j => textoValido(j)) ||
      !datos.suplentes.every(j => textoValido(j))
    ) return null;

    const titulares = datos.titulares.map(j => j.trim());
    const suplentes = datos.suplentes.map(j => j.trim());
    const jugadores = [...titulares, ...suplentes];
    const capitanId = datos.capitanId.trim();

    if (
      !titulares.includes(capitanId) ||
      new Set(jugadores).size !== jugadores.length
    ) return null;

    return {
      torneoId: datos.torneoId,
      equipoId: datos.equipoId.trim(),
      nombreEquipo: datos.nombreEquipo.trim(),
      capitanId,
      titulares,
      suplentes
    };
  }

  if (accion === "retirar_inscripcion") {
    if (
      claves.length !== 1 ||
      claves[0] !== "id" ||
      typeof datos.id !== "string" ||
      !/^INS-[a-f0-9]{32}$/.test(datos.id)
    ) return null;

    return { id: datos.id };
  }

  if (
    ![
      "crear_torneo_catalogo",
      "modificar_torneo_catalogo",
      "archivar_torneo_catalogo",
      "activar_torneo_catalogo",
      "finalizar_torneo_catalogo"
    ].includes(accion)
  ) return datos;

  if ([
    "archivar_torneo_catalogo",
    "activar_torneo_catalogo",
    "finalizar_torneo_catalogo"
  ].includes(accion)) {
    if (
      claves.length !== 1 ||
      claves[0] !== "id" ||
      !idTorneoValido(datos.id)
    ) return null;

    return { id: datos.id };
  }

  if (accion === "crear_torneo_catalogo") {
    if (
      claves.length !== 2 ||
      claves[0] !== "juego" ||
      claves[1] !== "nombre" ||
      !textoValido(datos.nombre, 120) ||
      !textoValido(datos.juego, 80)
    ) return null;

    return {
      nombre: datos.nombre.trim(),
      juego: datos.juego.trim()
    };
  }

  if (
    !idTorneoValido(datos.id) ||
    claves.length < 2 ||
    claves.length > 3 ||
    !claves.includes("id") ||
    claves.some(k => !["id", "nombre", "juego"].includes(k))
  ) return null;

  const resultado = { id: datos.id };

  if (Object.hasOwn(datos, "nombre")) {
    if (!textoValido(datos.nombre, 120)) return null;
    resultado.nombre = datos.nombre.trim();
  }

  if (Object.hasOwn(datos, "juego")) {
    if (!textoValido(datos.juego, 80)) return null;
    resultado.juego = datos.juego.trim();
  }

  return Object.keys(resultado).length >= 2 ? resultado : null;
}

function validarDatosAccion(accion, datos) {
  if (accion === "crear_torneo") return true;

  const normalizados = normalizarDatosAccion(accion, datos);
  return Boolean(
    normalizados &&
    JSON.stringify(normalizados) === JSON.stringify(datos)
  );
}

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
        !validarDatosAccion(propuesta.accion, propuesta.datos) ||
        (
          [
            "crear_torneo_catalogo", "modificar_torneo_catalogo",
            "archivar_torneo_catalogo", "activar_torneo_catalogo",
            "finalizar_torneo_catalogo", "configurar_reglas_inscripcion",
            "inscribir_equipo", "retirar_inscripcion"
          ].includes(propuesta.accion) &&
          huellaDatos(propuesta.datos) !== propuesta.huellaDatos
        ) ||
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

    if (evento.tipo === "EJECUCION_INICIADA") {
      if (
        typeof evento.id !== "string" ||
        !/^CC-\d{8}-[A-F0-9]{8}$/.test(evento.id) ||
        !/^[a-f0-9]{32}$/.test(evento.operacionId || "") ||
        !Number.isFinite(evento.fecha) ||
        !/^\d{5,20}@lid$/.test(evento.identidad || "") ||
        !esHuellaValida(evento.huellaEstadoVerificada)
      ) {
        throw new Error("EVENTO_EJECUCION_INICIADA_INVALIDO");
      }

      const actual = propuestas.get(evento.id);

      if (!actual || actual.estado !== "APROBADA") {
        throw new Error("TRANSICION_DE_EJECUCION_INVALIDA");
      }

      actual.estado = "EJECUCION_PENDIENTE";
      actual.operacionId = evento.operacionId;
      actual.ejecucionIniciadaEn = evento.fecha;
      actual.huellaEjecucion = evento.huellaEstadoVerificada.toLowerCase();
      actual.actualizadaEn = evento.fecha;
      actual.resueltaPor = evento.identidad;
      continue;
    }

    if (evento.tipo === "EJECUCION_COMPLETADA") {
      if (
        typeof evento.id !== "string" ||
        !/^[a-f0-9]{32}$/.test(evento.operacionId || "") ||
        !Number.isFinite(evento.fecha) ||
        !/^\d{5,20}@lid$/.test(evento.identidad || "")
      ) {
        throw new Error("EVENTO_EJECUCION_COMPLETADA_INVALIDO");
      }

      const actual = propuestas.get(evento.id);

      if (
        !actual ||
        actual.estado !== "EJECUCION_PENDIENTE" ||
        actual.operacionId !== evento.operacionId
      ) {
        throw new Error("TRANSICION_DE_EJECUCION_INVALIDA");
      }

      actual.estado = "EJECUTADA";
      actual.ejecucionCompletadaEn = evento.fecha;
      actual.actualizadaEn = evento.fecha;
      continue;
    }

    if (evento.tipo === "EJECUCION_RECUPERACION_MANUAL") {
      if (
        typeof evento.id !== "string" ||
        !/^[a-f0-9]{32}$/.test(evento.operacionId || "") ||
        !Number.isFinite(evento.fecha) ||
        !/^\d{5,20}@lid$/.test(evento.identidad || "") ||
        ![
          "ESTADO_TORNEO_DIVERGENTE",
          "ERROR_EJECUCION_NO_RECONCILIABLE"
        ].includes(evento.motivo)
      ) {
        throw new Error("EVENTO_RECUPERACION_MANUAL_INVALIDO");
      }

      const actual = propuestas.get(evento.id);

      if (
        !actual ||
        actual.estado !== "EJECUCION_PENDIENTE" ||
        actual.operacionId !== evento.operacionId
      ) {
        throw new Error("TRANSICION_DE_RECUPERACION_INVALIDA");
      }

      actual.estado = "RECUPERACION_MANUAL";
      actual.motivoRecuperacion = evento.motivo;
      actual.actualizadaEn = evento.fecha;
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
  obtenerHuellaEstadoActual,
  obtenerHuellaEstadoPorAccion = {}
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

  async function resolverHuellaEstado(propuesta) {
    if (!propuesta || typeof propuesta.accion !== "string") {
      return null;
    }

    const resolverPorAccion =
      obtenerHuellaEstadoPorAccion &&
      typeof obtenerHuellaEstadoPorAccion === "object"
        ? obtenerHuellaEstadoPorAccion[propuesta.accion]
        : null;

    // La huella global se reserva exclusivamente para el flujo legado.
    // Las acciones independientes deben tener un resolver propio.
    const resolver = typeof resolverPorAccion === "function"
      ? resolverPorAccion
      : propuesta.accion === "crear_torneo"
        ? obtenerHuellaEstadoActual
        : null;

    if (typeof resolver !== "function") return null;

    return resolver(propuesta);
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

    if (
      [
        "crear_torneo_catalogo", "modificar_torneo_catalogo",
        "archivar_torneo_catalogo", "activar_torneo_catalogo",
        "finalizar_torneo_catalogo", "configurar_reglas_inscripcion",
        "inscribir_equipo", "retirar_inscripcion"
      ].includes(accion)
    ) {
      const normalizados = normalizarDatosAccion(accion, datos);
      if (!normalizados) {
        return { ok: false, motivo: "DATOS_CATALOGO_INVALIDOS" };
      }
      datos = normalizados;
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

    let propuestaParaHuella;

    try {
      propuestaParaHuella = reconstruir(
        auditoria.leerEventos(),
        reloj()
      ).get(id);
    } catch {
      return { ok: false, motivo: "AUDITORIA_NO_VERIFICABLE" };
    }

    if (!propuestaParaHuella) {
      return { ok: false, motivo: "PROPUESTA_NO_EXISTE" };
    }

    let estadoActual;

    try {
      estadoActual = await resolverHuellaEstado(propuestaParaHuella);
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


  async function iniciarEjecucion({ id, identidad } = {}) {
    if (!validarIdentidad(identidad)) {
      return { ok: false, motivo: "IDENTIDAD_NO_AUTORIZADA" };
    }

    if (
      typeof id !== "string" ||
      !/^CC-\d{8}-[A-F0-9]{8}$/.test(id)
    ) {
      return { ok: false, motivo: "ID_PROPUESTA_INVALIDO" };
    }

    let previa;

    try {
      const previas = reconstruir(auditoria.leerEventos(), reloj());
      previa = previas.get(id);

      if (!previa) {
        return { ok: false, motivo: "PROPUESTA_NO_EXISTE" };
      }

      if (previa.estado === "EJECUCION_PENDIENTE") {
        return {
          ok: true,
          estado: previa.estado,
          operacionId: previa.operacionId,
          propuesta: copiarSeguro(previa),
          duplicada: true
        };
      }

      if (previa.estado !== "APROBADA") {
        return {
          ok: false,
          motivo: "PROPUESTA_NO_APROBADA",
          estado: previa.estado
        };
      }
    } catch (error) {
      return { ok: false, motivo: error.message };
    }

    let estadoActual;
    try {
      estadoActual = await resolverHuellaEstado(previa);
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
          resultado = { ok: false, motivo: "PROPUESTA_NO_EXISTE" };
          return null;
        }

        if (propuesta.estado === "EJECUCION_PENDIENTE") {
          resultado = {
            ok: true,
            estado: propuesta.estado,
            operacionId: propuesta.operacionId,
            propuesta: copiarSeguro(propuesta),
            duplicada: true
          };
          return null;
        }

        if (propuesta.estado !== "APROBADA") {
          resultado = {
            ok: false,
            motivo: "PROPUESTA_NO_APROBADA",
            estado: propuesta.estado
          };
          return null;
        }

        if (
          !esHuellaValida(propuesta.huellaDatos) ||
          huellaDatos(propuesta.datos) !== propuesta.huellaDatos
        ) {
          resultado = {
            ok: false,
            motivo: "INTEGRIDAD_PROPUESTA_INVALIDA"
          };
          return null;
        }

        if (
          propuesta.huellaEstado !== huellaActual.toLowerCase()
        ) {
          resultado = {
            ok: false,
            motivo: "ESTADO_TORNEO_CAMBIO"
          };
          return null;
        }

        const operacionId = crypto.randomBytes(16).toString("hex");

        const propuestaEnEjecucion = {
          ...copiarSeguro(propuesta),
          estado: "EJECUCION_PENDIENTE",
          operacionId,
          ejecucionIniciadaEn: ahora,
          huellaEjecucion: huellaActual.toLowerCase(),
          actualizadaEn: ahora,
          resueltaPor: identidad
        };

        resultado = {
          ok: true,
          estado: "EJECUCION_PENDIENTE",
          operacionId,
          propuesta: propuestaEnEjecucion,
          duplicada: false
        };

        return {
          tipo: "EJECUCION_INICIADA",
          id,
          operacionId,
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

  function registrarEjecucionCompletada({
    id,
    operacionId,
    identidad
  } = {}) {
    if (!validarIdentidad(identidad)) {
      return { ok: false, motivo: "IDENTIDAD_NO_AUTORIZADA" };
    }

    if (
      typeof id !== "string" ||
      !/^CC-\d{8}-[A-F0-9]{8}$/.test(id) ||
      typeof operacionId !== "string" ||
      !/^[a-f0-9]{32}$/.test(operacionId)
    ) {
      return { ok: false, motivo: "DATOS_OPERACION_INVALIDOS" };
    }

    const ahora = reloj();
    if (!Number.isFinite(ahora)) {
      return { ok: false, motivo: "RELOJ_NO_VALIDO" };
    }

    let resultado;

    try {
      auditoria.transaccion(eventos => {
        const propuesta = reconstruir(eventos, ahora).get(id);

        if (!propuesta) {
          resultado = { ok: false, motivo: "PROPUESTA_NO_EXISTE" };
          return null;
        }

        if (
          propuesta.estado === "EJECUTADA" &&
          propuesta.operacionId === operacionId
        ) {
          resultado = {
            ok: true,
            estado: "EJECUTADA",
            duplicada: true
          };
          return null;
        }

        if (
          propuesta.estado !== "EJECUCION_PENDIENTE" ||
          propuesta.operacionId !== operacionId
        ) {
          resultado = {
            ok: false,
            motivo: "OPERACION_NO_COINCIDE"
          };
          return null;
        }

        resultado = {
          ok: true,
          estado: "EJECUTADA",
          duplicada: false
        };

        return {
          tipo: "EJECUCION_COMPLETADA",
          id,
          operacionId,
          identidad,
          fecha: ahora
        };
      });
    } catch (error) {
      return { ok: false, motivo: error.message };
    }

    return resultado;
  }

  function registrarRecuperacionManual({
    id,
    operacionId,
    identidad,
    motivo
  } = {}) {
    if (!validarIdentidad(identidad)) {
      return { ok: false, motivo: "IDENTIDAD_NO_AUTORIZADA" };
    }

    if (
      typeof id !== "string" ||
      !/^CC-\d{8}-[A-F0-9]{8}$/.test(id) ||
      typeof operacionId !== "string" ||
      !/^[a-f0-9]{32}$/.test(operacionId)
    ) {
      return { ok: false, motivo: "DATOS_OPERACION_INVALIDOS" };
    }

    const motivosPermitidos = [
      "ESTADO_TORNEO_DIVERGENTE",
      "ERROR_EJECUCION_NO_RECONCILIABLE"
    ];

    if (!motivosPermitidos.includes(motivo)) {
      return { ok: false, motivo: "MOTIVO_RECUPERACION_INVALIDO" };
    }

    const ahora = reloj();
    if (!Number.isFinite(ahora)) {
      return { ok: false, motivo: "RELOJ_NO_VALIDO" };
    }

    let resultado;

    try {
      auditoria.transaccion(eventos => {
        const propuesta = reconstruir(eventos, ahora).get(id);

        if (!propuesta) {
          resultado = { ok: false, motivo: "PROPUESTA_NO_EXISTE" };
          return null;
        }

        if (
          propuesta.estado === "RECUPERACION_MANUAL" &&
          propuesta.operacionId === operacionId &&
          propuesta.motivoRecuperacion === motivo
        ) {
          resultado = {
            ok: true,
            estado: "RECUPERACION_MANUAL",
            duplicada: true
          };
          return null;
        }

        if (
          propuesta.estado !== "EJECUCION_PENDIENTE" ||
          propuesta.operacionId !== operacionId
        ) {
          resultado = {
            ok: false,
            motivo: "OPERACION_NO_COINCIDE"
          };
          return null;
        }

        resultado = {
          ok: true,
          estado: "RECUPERACION_MANUAL",
          duplicada: false
        };

        return {
          tipo: "EJECUCION_RECUPERACION_MANUAL",
          id,
          operacionId,
          identidad,
          fecha: ahora,
          motivo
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
    iniciarEjecucion,
    registrarEjecucionCompletada,
    registrarRecuperacionManual,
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
