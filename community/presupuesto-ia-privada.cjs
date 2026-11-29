"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ZONA_HORARIA = "America/Bogota";
const LIMITE_ABSOLUTO = 7_500_000; // USD 7.50 en microdólares
const LIMITE_OPERATIVO = 7_000_000; // USD 7.00
const VERSION = 1;
const ESPERA_BLOQUEO_MS = 15000;

class ErrorPresupuestoIA extends Error {
  constructor(codigo, mensaje) {
    super(mensaje);
    this.name = "ErrorPresupuestoIA";
    this.codigo = codigo;
  }
}

function aMicros(valor) {
  if (
    typeof valor !== "number" ||
    !Number.isFinite(valor) ||
    valor <= 0 ||
    valor > 7.5
  ) {
    throw new ErrorPresupuestoIA(
      "IMPORTE_INVALIDO",
      "El importe solicitado no es válido."
    );
  }

  const micros = Math.round(valor * 1_000_000);

  if (Math.abs(micros / 1_000_000 - valor) > 0.0000005) {
    throw new ErrorPresupuestoIA(
      "PRECISION_INVALIDA",
      "El importe supera la precisión monetaria permitida."
    );
  }

  return micros;
}

function aMicrosCostoReal(valor) {
  if (
    typeof valor !== "number" ||
    !Number.isFinite(valor) ||
    valor < 0 ||
    valor > Number.MAX_SAFE_INTEGER / 1_000_000
  ) {
    throw new ErrorPresupuestoIA(
      "COSTO_REAL_INVALIDO",
      "El costo real informado no es válido."
    );
  }

  const micros = Math.round(valor * 1_000_000);

  if (
    !Number.isSafeInteger(micros) ||
    Math.abs(micros / 1_000_000 - valor) > 0.0000005
  ) {
    throw new ErrorPresupuestoIA(
      "PRECISION_INVALIDA",
      "El costo real supera la precisión monetaria permitida."
    );
  }

  return micros;
}

function obtenerPeriodo(fecha) {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONA_HORARIA,
    year: "numeric",
    month: "2-digit"
  }).formatToParts(fecha);

  const año = partes.find(p => p.type === "year")?.value;
  const mes = partes.find(p => p.type === "month")?.value;

  if (!año || !mes) {
    throw new ErrorPresupuestoIA(
      "RELOJ_INVALIDO",
      "No se pudo determinar el periodo del presupuesto."
    );
  }

  return `${año}-${mes}`;
}

function registroVacio(periodo) {
  return {
    version: VERSION,
    periodo,
    limiteAbsolutoMicros: LIMITE_ABSOLUTO,
    limiteOperativoMicros: LIMITE_OPERATIVO,
    gastoMicros: 0,
    reservas: {},
    actualizado: new Date().toISOString()
  };
}

function validarRegistro(datos, periodo) {
  if (
    !datos ||
    typeof datos !== "object" ||
    Array.isArray(datos) ||
    datos.version !== VERSION ||
    datos.periodo !== periodo ||
    datos.limiteAbsolutoMicros !== LIMITE_ABSOLUTO ||
    datos.limiteOperativoMicros !== LIMITE_OPERATIVO ||
    !Number.isSafeInteger(datos.gastoMicros) ||
    datos.gastoMicros < 0 ||
    !datos.reservas ||
    typeof datos.reservas !== "object" ||
    Array.isArray(datos.reservas)
  ) {
    throw new ErrorPresupuestoIA(
      "LEDGER_INVALIDO",
      "El registro de presupuesto no supera la validación."
    );
  }

  let gastoCalculado = 0;
  const clavesOperacion = new Set();
  const secuenciasLiquidacion = new Set();
  const liquidaciones = [];

  for (const [id, r] of Object.entries(datos.reservas)) {
    if (
      !/^\d{4}-\d{2}_[0-9a-f-]{36}$/.test(id) ||
      id.slice(0, 7) !== periodo ||
      !r ||
      typeof r !== "object" ||
      !["openai", "gemini"].includes(r.proveedor) ||
      typeof r.claveOperacion !== "string" ||
      !/^[A-Za-z0-9._:-]{8,128}$/.test(r.claveOperacion) ||
      !Number.isSafeInteger(r.reservadoMicros) ||
      r.reservadoMicros <= 0 ||
      !["PENDIENTE", "LIQUIDADA", "CANCELADA"].includes(r.estado)
    ) {
      throw new ErrorPresupuestoIA(
        "LEDGER_INVALIDO",
        "Una reserva del presupuesto no supera la validación."
      );
    }

    if (clavesOperacion.has(r.claveOperacion)) {
      throw new ErrorPresupuestoIA(
        "LEDGER_CLAVE_DUPLICADA",
        "El ledger contiene claves de operación duplicadas."
      );
    }

    clavesOperacion.add(r.claveOperacion);

    if (
      r.costoIncierto !== undefined &&
      (
        r.estado !== "PENDIENTE" ||
        r.costoIncierto !== true ||
        typeof r.marcadaIncierta !== "string" ||
        !Number.isFinite(Date.parse(r.marcadaIncierta))
      )
    ) {
      throw new ErrorPresupuestoIA(
        "LEDGER_INCIDENCIA_INVALIDA",
        "Una reserva con costo incierto no supera la validación."
      );
    }

    if (
      r.incidenciaCritica !== undefined &&
      (
        r.estado !== "LIQUIDADA" ||
        r.incidenciaCritica !== true ||
        ![
          "COSTO_SUPERA_RESERVA",
          "LIMITE_OPERATIVO_SUPERADO",
          "LIMITE_ABSOLUTO_SUPERADO"
        ].includes(r.motivoIncidencia)
      )
    ) {
      throw new ErrorPresupuestoIA(
        "LEDGER_INCIDENCIA_INVALIDA",
        "Una incidencia crítica no supera la validación."
      );
    }

    if (r.estado === "LIQUIDADA") {
      if (
        !Number.isSafeInteger(r.costoRealMicros) ||
        r.costoRealMicros < 0 ||
        !Number.isSafeInteger(r.tokensEntrada) ||
        r.tokensEntrada < 0 ||
        !Number.isSafeInteger(r.tokensSalida) ||
        r.tokensSalida < 0 ||
        !Number.isSafeInteger(r.gastoTotalTrasLiquidacionMicros) ||
        r.gastoTotalTrasLiquidacionMicros < r.costoRealMicros ||
        !Number.isSafeInteger(r.secuenciaLiquidacion) ||
        r.secuenciaLiquidacion < 1 ||
        secuenciasLiquidacion.has(r.secuenciaLiquidacion)
      ) {
        throw new ErrorPresupuestoIA(
          "LEDGER_INVALIDO",
          "La liquidación de una reserva no es válida."
        );
      }

      secuenciasLiquidacion.add(r.secuenciaLiquidacion);
      liquidaciones.push(r);
    }
  }

  liquidaciones.sort(
    (a, b) => a.secuenciaLiquidacion - b.secuenciaLiquidacion
  );

  for (let i = 0; i < liquidaciones.length; i++) {
    const liquidacion = liquidaciones[i];

    if (liquidacion.secuenciaLiquidacion !== i + 1) {
      throw new ErrorPresupuestoIA(
        "LEDGER_SECUENCIA_CONTABLE_INVALIDA",
        "La secuencia de liquidaciones contiene saltos o duplicados."
      );
    }

    gastoCalculado += liquidacion.costoRealMicros;

    if (
      !Number.isSafeInteger(gastoCalculado) ||
      liquidacion.gastoTotalTrasLiquidacionMicros !== gastoCalculado
    ) {
      throw new ErrorPresupuestoIA(
        "LEDGER_SECUENCIA_CONTABLE_INVALIDA",
        "El acumulado registrado no coincide con el orden de liquidación."
      );
    }
  }

  if (gastoCalculado !== datos.gastoMicros) {
    throw new ErrorPresupuestoIA(
      "LEDGER_GASTO_INCONSISTENTE",
      "El gasto acumulado no coincide con las liquidaciones registradas."
    );
  }

  return datos;
}

function crearPresupuestoIAPrivada(opciones = {}) {
  const baseDir = path.resolve(
    opciones.baseDir ||
    path.join(process.cwd(), "database", "presupuesto_ia_privada")
  );

  const reloj = opciones.reloj || (() => new Date());
  const fsEscritura = opciones.fsEscritura || fs;
  const fsBloqueo = opciones.fsBloqueo || fs;

  for (const metodo of [
    "mkdirSync", "openSync", "writeFileSync", "fsyncSync",
    "closeSync", "readFileSync", "unlinkSync", "rmdirSync"
  ]) {
    if (typeof fsBloqueo[metodo] !== "function") {
      throw new ErrorPresupuestoIA(
        "SISTEMA_BLOQUEO_INVALIDO",
        "El adaptador de bloqueo no implementa las operaciones necesarias."
      );
    }
  }

  for (const metodo of [
    "openSync", "writeFileSync", "fsyncSync", "closeSync",
    "renameSync", "existsSync", "unlinkSync"
  ]) {
    if (typeof fsEscritura[metodo] !== "function") {
      throw new ErrorPresupuestoIA(
        "SISTEMA_ARCHIVOS_INVALIDO",
        "El adaptador de escritura no implementa las operaciones necesarias."
      );
    }
  }

  if (typeof reloj !== "function") {
    throw new ErrorPresupuestoIA(
      "RELOJ_INVALIDO",
      "El reloj debe ser una función."
    );
  }

  function ahora() {
    const fecha = reloj();

    if (!(fecha instanceof Date) || Number.isNaN(fecha.getTime())) {
      throw new ErrorPresupuestoIA(
        "RELOJ_INVALIDO",
        "El reloj devolvió una fecha inválida."
      );
    }

    return fecha;
  }

  function asegurarDirectorio() {
    const raiz = path.parse(baseDir).root;
    const partes = baseDir.slice(raiz.length).split(path.sep).filter(Boolean);
    let actual = raiz;

    for (const parte of partes) {
      actual = path.join(actual, parte);

      let stat;

      try {
        stat = fs.lstatSync(actual);
      } catch (error) {
        if (error.code !== "ENOENT") {
          throw new ErrorPresupuestoIA(
            "DIRECTORIO_INSEGURO",
            "No se pudo validar un componente de la ruta del presupuesto."
          );
        }

        try {
          fs.mkdirSync(actual, { mode: 0o700 });
        } catch (errorCreacion) {
          if (errorCreacion.code !== "EEXIST") {
            throw new ErrorPresupuestoIA(
              "DIRECTORIO_INSEGURO",
              "No se pudo crear un componente seguro de la ruta del presupuesto."
            );
          }
        }

        try {
          stat = fs.lstatSync(actual);
        } catch {
          throw new ErrorPresupuestoIA(
            "DIRECTORIO_INSEGURO",
            "No se pudo verificar un componente de la ruta del presupuesto."
          );
        }
      }

      if (!stat.isDirectory() || stat.isSymbolicLink()) {
        throw new ErrorPresupuestoIA(
          "DIRECTORIO_INSEGURO",
          "La ruta del presupuesto contiene un componente que no es un directorio seguro."
        );
      }
    }

    try {
      fs.chmodSync(baseDir, 0o700);
    } catch {
      throw new ErrorPresupuestoIA(
        "DIRECTORIO_INSEGURO",
        "No se pudieron establecer los permisos del directorio del presupuesto."
      );
    }
  }

  function bloquear() {
    asegurarDirectorio();

    const dir = path.join(baseDir, ".presupuesto.lock");
    const ownerFile = path.join(dir, "owner.json");
    const token = crypto.randomUUID();
    const inicio = Date.now();
    const espera = new Int32Array(new SharedArrayBuffer(4));

    while (true) {
      try {
        fsBloqueo.mkdirSync(dir, { mode: 0o700 });
      } catch (error) {
        if (error.code !== "EEXIST" && error.code !== "ENOTEMPTY") {
          throw new ErrorPresupuestoIA(
            "BLOQUEO_FALLIDO",
            "No se pudo adquirir el bloqueo del presupuesto."
          );
        }

        if (Date.now() - inicio >= ESPERA_BLOQUEO_MS) {
          throw new ErrorPresupuestoIA(
            "BLOQUEO_OCUPADO",
            "El presupuesto tiene otra operación o requiere recuperación manual."
          );
        }

        Atomics.wait(espera, 0, 0, 25);
        continue;
      }

      let fd;
      let propietarioCreado = false;

      try {
        fd = fsBloqueo.openSync(
          ownerFile,
          fs.constants.O_CREAT |
          fs.constants.O_EXCL |
          fs.constants.O_WRONLY,
          0o600
        );

        propietarioCreado = true;

        fsBloqueo.writeFileSync(fd, JSON.stringify({
          pid: process.pid,
          token,
          creado: new Date().toISOString()
        }));

        fsBloqueo.fsyncSync(fd);
        fsBloqueo.closeSync(fd);
        fd = undefined;

        return () => {
          try {
            const actual = JSON.parse(
              fsBloqueo.readFileSync(ownerFile, "utf8")
            );

            if (
              actual.token !== token ||
              actual.pid !== process.pid
            ) {
              throw new Error("Propietario distinto.");
            }

            fsBloqueo.unlinkSync(ownerFile);
            fsBloqueo.rmdirSync(dir);
          } catch {
            throw new ErrorPresupuestoIA(
              "BLOQUEO_LIBERACION_FALLIDA",
              "No se pudo liberar el bloqueo del presupuesto."
            );
          }
        };
      } catch (error) {
        if (fd !== undefined) {
          try { fsBloqueo.closeSync(fd); } catch {}
        }

        let errorLimpieza = null;

        if (propietarioCreado) {
          try {
            fsBloqueo.unlinkSync(ownerFile);
          } catch (fallo) {
            errorLimpieza = fallo;
          }
        }

        try {
          fsBloqueo.rmdirSync(dir);
        } catch (fallo) {
          errorLimpieza = errorLimpieza || fallo;
        }

        const fallo = new ErrorPresupuestoIA(
          "BLOQUEO_FALLIDO",
          "No se pudo adquirir el bloqueo del presupuesto."
        );

        fallo.causa = error;

        if (errorLimpieza) {
          fallo.errorLimpieza = errorLimpieza;
        }

        throw fallo;
      }
    }
  }

  function rutaPeriodo(periodo) {
    return path.join(baseDir, `presupuesto-${periodo}.json`);
  }

  function buscarClaveOperacion(claveOperacion) {
    let archivos;

    try {
      archivos = fs.readdirSync(baseDir).filter(nombre =>
        /^presupuesto-\d{4}-(0[1-9]|1[0-2])\.json$/.test(nombre)
      );
    } catch {
      throw new ErrorPresupuestoIA(
        "LEDGER_HISTORICO_LECTURA_FALLIDA",
        "No se pudo inspeccionar el historial del presupuesto."
      );
    }

    const clavesVistas = new Set();
    let encontrada = null;

    for (const nombre of archivos) {
      const periodoArchivo = nombre.slice(
        "presupuesto-".length,
        -".json".length
      );

      const datosArchivo = leer(periodoArchivo);

      for (const [id, reserva] of Object.entries(datosArchivo.reservas)) {
        if (clavesVistas.has(reserva.claveOperacion)) {
          throw new ErrorPresupuestoIA(
            "LEDGER_CLAVE_DUPLICADA",
            "Una clave de operación aparece repetida en el historial."
          );
        }

        clavesVistas.add(reserva.claveOperacion);

        if (reserva.claveOperacion === claveOperacion) {
          encontrada = {
            id,
            periodo: periodoArchivo,
            reserva
          };
        }
      }
    }

    return encontrada;
  }

  function leer(periodo) {
    const archivo = rutaPeriodo(periodo);

    if (!fs.existsSync(archivo)) {
      return registroVacio(periodo);
    }

    try {
      const stat = fs.lstatSync(archivo);

      if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new Error("Archivo no regular.");
      }

      const datos = JSON.parse(fs.readFileSync(archivo, "utf8"));
      return validarRegistro(datos, periodo);
    } catch (error) {
      if (error instanceof ErrorPresupuestoIA) throw error;

      throw new ErrorPresupuestoIA(
        "LEDGER_LECTURA_FALLIDA",
        "No se pudo leer el registro del presupuesto."
      );
    }
  }

  function escribir(periodo, datos) {
    const archivo = rutaPeriodo(periodo);
    const temporal = path.join(
      baseDir,
      `.${periodo}.${crypto.randomUUID()}.tmp`
    );

    let fd;
    let publicado = false;

    try {
      datos.actualizado = ahora().toISOString();

      fd = fsEscritura.openSync(
        temporal,
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        fs.constants.O_WRONLY,
        0o600
      );

      fsEscritura.writeFileSync(fd, JSON.stringify(datos), "utf8");
      fsEscritura.fsyncSync(fd);
      fsEscritura.closeSync(fd);
      fd = undefined;

      fsEscritura.renameSync(temporal, archivo);
      publicado = true;

      const dirFd = fsEscritura.openSync(baseDir, "r");
      try {
        fsEscritura.fsyncSync(dirFd);
      } finally {
        fsEscritura.closeSync(dirFd);
      }
    } catch {
      if (fd !== undefined) {
        try { fsEscritura.closeSync(fd); } catch {}
      }

      if (!publicado) {
        try {
          if (fsEscritura.existsSync(temporal)) {
            fsEscritura.unlinkSync(temporal);
          }
        } catch {}

        throw new ErrorPresupuestoIA(
          "LEDGER_ESCRITURA_FALLIDA",
          "No se pudo publicar el registro del presupuesto."
        );
      }

      throw new ErrorPresupuestoIA(
        "LEDGER_DURABILIDAD_INCIERTA",
        "El registro fue publicado, pero no se pudo confirmar su sincronización. Reintenta con la misma clave de operación."
      );
    }
  }

  function ejecutarBloqueado(fn) {
    const liberar = bloquear();
    let errorOperacion;

    try {
      return fn();
    } catch (error) {
      errorOperacion = error;
      throw error;
    } finally {
      try {
        liberar();
      } catch (errorLiberacion) {
        if (errorOperacion) {
          errorOperacion.errorLiberacion = errorLiberacion;
        } else {
          throw errorLiberacion;
        }
      }
    }
  }

  function sumarPendientes(datos) {
    return Object.values(datos.reservas)
      .filter(r => r.estado === "PENDIENTE")
      .reduce((total, r) => total + r.reservadoMicros, 0);
  }

  function detectarIncidenciaCritica(datos) {
    return Object.values(datos.reservas).some(r =>
      r.estado === "LIQUIDADA" &&
      (
        r.incidenciaCritica === true ||
        r.costoRealMicros > r.reservadoMicros ||
        r.gastoTotalTrasLiquidacionMicros > LIMITE_OPERATIVO ||
        r.gastoTotalTrasLiquidacionMicros > LIMITE_ABSOLUTO
      )
    );
  }

  function contarCostosInciertos(datos) {
    return Object.values(datos.reservas).filter(
      r => r.estado === "PENDIENTE" && r.costoIncierto === true
    ).length;
  }

  function obtenerIncidenciasHistoricas() {
    let archivos;

    try {
      archivos = fs.readdirSync(baseDir).filter(nombre =>
        /^presupuesto-\d{4}-(0[1-9]|1[0-2])\.json$/.test(nombre)
      );
    } catch {
      throw new ErrorPresupuestoIA(
        "LEDGER_HISTORICO_LECTURA_FALLIDA",
        "No se pudo inspeccionar el historial de seguridad del presupuesto."
      );
    }

    let incidenciaCritica = false;
    let reservasInciertas = 0;

    for (const nombre of archivos) {
      const periodo = nombre.slice(
        "presupuesto-".length,
        -".json".length
      );

      const datos = leer(periodo);

      if (detectarIncidenciaCritica(datos)) {
        incidenciaCritica = true;
      }

      reservasInciertas += contarCostosInciertos(datos);
    }

    return Object.freeze({
      incidenciaCritica,
      reservasInciertas
    });
  }

  function reservar({
    proveedor,
    importeMaximoUsd,
    claveOperacion
  } = {}) {
    if (!["openai", "gemini"].includes(proveedor)) {
      throw new ErrorPresupuestoIA(
        "PROVEEDOR_INVALIDO",
        "El proveedor no está admitido."
      );
    }

    if (
      typeof claveOperacion !== "string" ||
      !/^[A-Za-z0-9._:-]{8,128}$/.test(claveOperacion)
    ) {
      throw new ErrorPresupuestoIA(
        "CLAVE_OPERACION_INVALIDA",
        "Se requiere una clave de operación estable para reservar."
      );
    }

    const importe = aMicros(importeMaximoUsd);

    return ejecutarBloqueado(() => {
      const periodo = obtenerPeriodo(ahora());
      const datos = leer(periodo);
      const incidenciasHistoricas = obtenerIncidenciasHistoricas();

      if (
        incidenciasHistoricas.incidenciaCritica ||
        incidenciasHistoricas.reservasInciertas > 0
      ) {
        throw new ErrorPresupuestoIA(
          "PRESUPUESTO_BLOQUEADO_INCIDENCIA",
          "Existe una incidencia de seguridad en el historial mensual que requiere conciliación."
        );
      }

      const existente = buscarClaveOperacion(claveOperacion);

      if (existente) {
        const { id, periodo: periodoExistente, reserva } = existente;

        if (
          reserva.proveedor !== proveedor ||
          reserva.reservadoMicros !== importe
        ) {
          throw new ErrorPresupuestoIA(
            "CLAVE_IDEMPOTENCIA_CONFLICTO",
            "La clave de operación ya fue utilizada con otros datos."
          );
        }

        if (reserva.estado === "CANCELADA") {
          throw new ErrorPresupuestoIA(
            "CLAVE_OPERACION_CANCELADA",
            "La operación asociada a esta clave fue cancelada y no puede reutilizarse."
          );
        }

        if (reserva.costoIncierto === true) {
          throw new ErrorPresupuestoIA(
            "PRESUPUESTO_BLOQUEADO_INCIDENCIA",
            "Existe una operación cuyo costo todavía no ha podido conciliarse."
          );
        }

        return Object.freeze({
          id,
          proveedor: reserva.proveedor,
          periodo: periodoExistente,
          importeReservadoUsd: reserva.reservadoMicros / 1_000_000,
          estado: reserva.estado,
          repetida: true
        });
      }

      const pendientes = sumarPendientes(datos);
      const comprometido = datos.gastoMicros + pendientes;

      if (
        comprometido + importe > LIMITE_OPERATIVO ||
        comprometido + importe > LIMITE_ABSOLUTO
      ) {
        throw new ErrorPresupuestoIA(
          "PRESUPUESTO_AGOTADO",
          "No hay presupuesto operativo suficiente."
        );
      }

      const id = `${periodo}_${crypto.randomUUID()}`;

      datos.reservas[id] = {
        proveedor,
        claveOperacion,
        reservadoMicros: importe,
        estado: "PENDIENTE",
        creado: ahora().toISOString()
      };

      escribir(periodo, datos);

      return Object.freeze({
        id,
        proveedor,
        periodo,
        importeReservadoUsd: importe / 1_000_000,
        estado: "PENDIENTE",
        repetida: false
      });
    });
  }

  function liquidar({
    id,
    costoRealUsd,
    tokensEntrada,
    tokensSalida
  } = {}) {
    if (
      typeof id !== "string" ||
      !/^\d{4}-\d{2}_[0-9a-f-]{36}$/.test(id) ||
      !Number.isSafeInteger(tokensEntrada) ||
      tokensEntrada < 0 ||
      !Number.isSafeInteger(tokensSalida) ||
      tokensSalida < 0
    ) {
      throw new ErrorPresupuestoIA(
        "LIQUIDACION_INVALIDA",
        "Los datos de liquidación no son válidos."
      );
    }

    const costo = aMicrosCostoReal(costoRealUsd);

    const periodo = id.slice(0, 7);

    return ejecutarBloqueado(() => {
      const datos = leer(periodo);
      const reserva = datos.reservas[id];

      if (!reserva) {
        throw new ErrorPresupuestoIA(
          "RESERVA_NO_PENDIENTE",
          "La reserva no existe o ya fue procesada."
        );
      }

      if (reserva.estado === "LIQUIDADA") {
        if (
          reserva.costoRealMicros !== costo ||
          reserva.tokensEntrada !== tokensEntrada ||
          reserva.tokensSalida !== tokensSalida
        ) {
          throw new ErrorPresupuestoIA(
            "LIQUIDACION_CONFLICTO",
            "La reserva ya fue liquidada con otros datos."
          );
        }

        return Object.freeze({
          costoRealUsd: reserva.costoRealMicros / 1_000_000,
          reservaUsd: reserva.reservadoMicros / 1_000_000,
          excedioReserva: reserva.costoRealMicros > reserva.reservadoMicros,
          excedioLimiteAbsoluto:
            reserva.gastoTotalTrasLiquidacionMicros > LIMITE_ABSOLUTO,
          excedioLimiteOperativo:
            reserva.gastoTotalTrasLiquidacionMicros > LIMITE_OPERATIVO,
          incidenciaCritica: detectarIncidenciaCritica(datos),
          repetida: true
        });
      }

      if (reserva.estado !== "PENDIENTE") {
        throw new ErrorPresupuestoIA(
          "RESERVA_NO_PENDIENTE",
          "La reserva no existe o ya fue procesada."
        );
      }

      const nuevoGasto = datos.gastoMicros + costo;

      if (!Number.isSafeInteger(nuevoGasto)) {
        throw new ErrorPresupuestoIA(
          "GASTO_FUERA_DE_RANGO",
          "El gasto acumulado supera el rango contable seguro."
        );
      }

      const excedioReserva = costo > reserva.reservadoMicros;
      const excedioLimiteOperativo = nuevoGasto > LIMITE_OPERATIVO;
      const excedioLimiteAbsoluto = nuevoGasto > LIMITE_ABSOLUTO;
      const incidenciaCritica =
        excedioReserva ||
        excedioLimiteOperativo ||
        excedioLimiteAbsoluto;

      let motivoIncidencia;

      if (excedioLimiteAbsoluto) {
        motivoIncidencia = "LIMITE_ABSOLUTO_SUPERADO";
      } else if (excedioLimiteOperativo) {
        motivoIncidencia = "LIMITE_OPERATIVO_SUPERADO";
      } else if (excedioReserva) {
        motivoIncidencia = "COSTO_SUPERA_RESERVA";
      }

      const secuenciaLiquidacion = Object.values(datos.reservas)
        .filter(r => r.estado === "LIQUIDADA").length + 1;

      if (reserva.costoIncierto === true) {
        reserva.tuvoCostoIncierto = true;
        reserva.resueltaIncierta = ahora().toISOString();
        delete reserva.costoIncierto;
      }

      reserva.estado = "LIQUIDADA";
      reserva.costoRealMicros = costo;
      reserva.secuenciaLiquidacion = secuenciaLiquidacion;
      reserva.tokensEntrada = tokensEntrada;
      reserva.tokensSalida = tokensSalida;
      reserva.gastoTotalTrasLiquidacionMicros = nuevoGasto;
      reserva.liquidada = ahora().toISOString();

      if (incidenciaCritica) {
        reserva.incidenciaCritica = true;
        reserva.motivoIncidencia = motivoIncidencia;
      }

      datos.gastoMicros = nuevoGasto;
      escribir(periodo, datos);

      return Object.freeze({
        costoRealUsd: costo / 1_000_000,
        reservaUsd: reserva.reservadoMicros / 1_000_000,
        excedioReserva: costo > reserva.reservadoMicros,
        excedioLimiteAbsoluto: nuevoGasto > LIMITE_ABSOLUTO,
        excedioLimiteOperativo,
        incidenciaCritica,
        motivoIncidencia: motivoIncidencia || null,
        repetida: false
      });
    });
  }

  function marcarIncierta(id) {
    if (
      typeof id !== "string" ||
      !/^\d{4}-\d{2}_[0-9a-f-]{36}$/.test(id)
    ) {
      throw new ErrorPresupuestoIA(
        "RESERVA_INVALIDA",
        "El identificador de reserva no es válido."
      );
    }

    const periodo = id.slice(0, 7);

    return ejecutarBloqueado(() => {
      const datos = leer(periodo);
      const reserva = datos.reservas[id];

      if (!reserva || reserva.estado !== "PENDIENTE") {
        throw new ErrorPresupuestoIA(
          "RESERVA_NO_PENDIENTE",
          "La reserva no existe o ya fue procesada."
        );
      }

      if (reserva.costoIncierto === true) {
        return true;
      }

      reserva.costoIncierto = true;
      reserva.marcadaIncierta = ahora().toISOString();
      escribir(periodo, datos);

      return true;
    });
  }

  function cancelar(id) {
    if (
      typeof id !== "string" ||
      !/^\d{4}-\d{2}_[0-9a-f-]{36}$/.test(id)
    ) {
      throw new ErrorPresupuestoIA(
        "RESERVA_INVALIDA",
        "El identificador de reserva no es válido."
      );
    }

    const periodo = id.slice(0, 7);

    return ejecutarBloqueado(() => {
      const datos = leer(periodo);
      const reserva = datos.reservas[id];

      if (!reserva || reserva.estado !== "PENDIENTE") {
        throw new ErrorPresupuestoIA(
          "RESERVA_NO_PENDIENTE",
          "La reserva no existe o ya fue procesada."
        );
      }

      if (reserva.costoIncierto === true) {
        throw new ErrorPresupuestoIA(
          "RESERVA_COSTO_INCIERTO",
          "No se puede cancelar una reserva cuyo costo todavía es incierto."
        );
      }

      reserva.estado = "CANCELADA";
      reserva.cancelada = ahora().toISOString();
      escribir(periodo, datos);

      return true;
    });
  }

  function estado() {
    return ejecutarBloqueado(() => {
      const periodo = obtenerPeriodo(ahora());
      const datos = leer(periodo);
      const pendientes = sumarPendientes(datos);
      const comprometido = datos.gastoMicros + pendientes;
      const incidenciasHistoricas = obtenerIncidenciasHistoricas();
      const incidenciaCritica = incidenciasHistoricas.incidenciaCritica;
      const reservasInciertas = incidenciasHistoricas.reservasInciertas;

      return Object.freeze({
        periodo,
        limiteMensualUsd: 7.5,
        limiteOperativoUsd: 7,
        reservaSeguridadUsd: 0.5,
        gastoUsd: datos.gastoMicros / 1_000_000,
        pendienteUsd: pendientes / 1_000_000,
        comprometidoUsd: comprometido / 1_000_000,
        disponibleUsd: Math.max(
          0,
          (LIMITE_OPERATIVO - comprometido) / 1_000_000
        ),
        incidenciaCritica,
        reservasInciertas,
        bloqueado:
          comprometido >= LIMITE_OPERATIVO ||
          incidenciaCritica ||
          reservasInciertas > 0
      });
    });
  }

  return Object.freeze({
    reservar,
    liquidar,
    marcarIncierta,
    cancelar,
    estado
  });
}

module.exports = {
  crearPresupuestoIAPrivada,
  ErrorPresupuestoIA
};
