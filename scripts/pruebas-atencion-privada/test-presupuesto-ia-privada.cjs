"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  crearPresupuestoIAPrivada,
  ErrorPresupuestoIA
} = require("../../community/presupuesto-ia-privada.cjs");

const root = fs.mkdtempSync(
  path.join(os.tmpdir(), "titans-presupuesto-ia-")
);

let fecha = new Date("2026-11-23T05:00:00.000Z");
let aprobadas = 0;
let contadorDirectorios = 0;
let contadorClaves = 0;

function clave() {
  return `prueba-op-${String(++contadorClaves).padStart(8, "0")}`;
}

function crear(baseDir = path.join(root, `datos-${++contadorDirectorios}`), opciones = {}) {
  return crearPresupuestoIAPrivada({
    baseDir,
    reloj: opciones.reloj || (() => new Date(fecha)),
    ...(opciones.fsEscritura ? { fsEscritura: opciones.fsEscritura } : {}),
    ...(opciones.fsBloqueo ? { fsBloqueo: opciones.fsBloqueo } : {})
  });
}

function reservar(p, proveedor = "openai", importe = 1, operacion = clave()) {
  return p.reservar({
    proveedor,
    importeMaximoUsd: importe,
    claveOperacion: operacion
  });
}

async function prueba(nombre, fn) {
  await fn();
  aprobadas++;
  console.log(`OK ${aprobadas}: ${nombre}`);
}

function esperarCodigo(codigo) {
  return error =>
    error instanceof ErrorPresupuestoIA && error.codigo === codigo;
}

async function ejecutar() {
  try {
    await prueba("Rechaza enlaces simbólicos en cualquier componente de la ruta", async () => {
      const realParent = path.join(root, "ruta-real-enlace");
      const enlacePadre = path.join(root, "padre-simbolico");
      const destinoFinal = path.join(root, "destino-final");
      const enlaceFinal = path.join(root, "final-simbolico");

      fs.mkdirSync(realParent, { recursive: true });
      fs.symlinkSync(realParent, enlacePadre, "dir");

      assert.throws(
        () => crear(path.join(enlacePadre, "presupuesto")).estado(),
        esperarCodigo("DIRECTORIO_INSEGURO")
      );

      fs.mkdirSync(destinoFinal, { recursive: true });
      fs.symlinkSync(destinoFinal, enlaceFinal, "dir");

      assert.throws(
        () => crear(enlaceFinal).estado(),
        esperarCodigo("DIRECTORIO_INSEGURO")
      );
    });

    await prueba("Inicia con USD 7 operativos y USD 0.50 de reserva", async () => {
      const p = crear();
      const estado = p.estado();

      assert.strictEqual(estado.limiteMensualUsd, 7.5);
      assert.strictEqual(estado.limiteOperativoUsd, 7);
      assert.strictEqual(estado.reservaSeguridadUsd, 0.5);
      assert.strictEqual(estado.gastoUsd, 0);
      assert.strictEqual(estado.disponibleUsd, 7);
    });

    await prueba("Reserva y descuenta correctamente el disponible", async () => {
      const p = crear();
      const r = reservar(p, "openai", 2);

      assert.strictEqual(r.importeReservadoUsd, 2);
      assert.strictEqual(r.estado, "PENDIENTE");
      assert.strictEqual(r.repetida, false);
      assert.strictEqual(p.estado().pendienteUsd, 2);
      assert.strictEqual(p.estado().disponibleUsd, 5);
    });

    await prueba("Repetir una reserva devuelve el mismo identificador", async () => {
      const p = crear();
      const operacion = clave();
      const primera = reservar(p, "openai", 2, operacion);
      const segunda = reservar(p, "openai", 2, operacion);

      assert.strictEqual(segunda.id, primera.id);
      assert.strictEqual(segunda.repetida, true);
      assert.strictEqual(p.estado().pendienteUsd, 2);
    });

    await prueba("Rechaza reutilizar una clave con datos diferentes", async () => {
      const p = crear();
      const operacion = clave();

      reservar(p, "openai", 2, operacion);

      assert.throws(
        () => reservar(p, "gemini", 2, operacion),
        esperarCodigo("CLAVE_IDEMPOTENCIA_CONFLICTO")
      );
    });

    await prueba("Liquida una reserva y registra tokens y costo", async () => {
      const p = crear();
      const r = reservar(p, "openai", 2);

      const resultado = p.liquidar({
        id: r.id,
        costoRealUsd: 0.75,
        tokensEntrada: 1000,
        tokensSalida: 500
      });

      assert.strictEqual(resultado.costoRealUsd, 0.75);
      assert.strictEqual(resultado.excedioReserva, false);
      assert.strictEqual(resultado.repetida, false);
      assert.strictEqual(p.estado().gastoUsd, 0.75);
      assert.strictEqual(p.estado().pendienteUsd, 0);
    });

    await prueba("Repetir una liquidación idéntica no duplica el gasto", async () => {
      const p = crear();
      const r = reservar(p);
      const datos = {
        id: r.id,
        costoRealUsd: 0.25,
        tokensEntrada: 100,
        tokensSalida: 50
      };

      p.liquidar(datos);
      const repetida = p.liquidar(datos);

      assert.strictEqual(repetida.repetida, true);
      assert.strictEqual(p.estado().gastoUsd, 0.25);
    });

    await prueba("Rechaza liquidar una reserva con datos diferentes", async () => {
      const p = crear();
      const r = reservar(p);

      p.liquidar({
        id: r.id,
        costoRealUsd: 0.25,
        tokensEntrada: 100,
        tokensSalida: 50
      });

      assert.throws(
        () => p.liquidar({
          id: r.id,
          costoRealUsd: 0.30,
          tokensEntrada: 100,
          tokensSalida: 50
        }),
        esperarCodigo("LIQUIDACION_CONFLICTO")
      );
    });

    await prueba("Admite liquidaciones fuera del orden de creación y recupera el registro", async () => {
      const baseDir = path.join(root, "liquidaciones-invertidas");
      const p = crear(baseDir);
      const a = reservar(p, "openai", 2);
      const b = reservar(p, "gemini", 2);

      p.liquidar({
        id: b.id,
        costoRealUsd: 0.50,
        tokensEntrada: 200,
        tokensSalida: 100
      });

      p.liquidar({
        id: a.id,
        costoRealUsd: 0.75,
        tokensEntrada: 300,
        tokensSalida: 150
      });

      assert.strictEqual(p.estado().gastoUsd, 1.25);

      const recreado = crear(baseDir);
      assert.strictEqual(recreado.estado().gastoUsd, 1.25);
      assert.strictEqual(recreado.estado().pendienteUsd, 0);
    });

    await prueba("La liquidación de costo cero es válida", async () => {
      const p = crear();
      const r = reservar(p);

      const resultado = p.liquidar({
        id: r.id,
        costoRealUsd: 0,
        tokensEntrada: 0,
        tokensSalida: 0
      });

      assert.strictEqual(resultado.costoRealUsd, 0);
      assert.strictEqual(p.estado().gastoUsd, 0);
    });

    await prueba("Registra un exceso real sobre USD 7.50 como incidencia crítica", async () => {
      const baseDir = path.join(root, `exceso-absoluto-${++contadorDirectorios}`);
      const p = crear(baseDir);
      const r = reservar(p, "openai", 1);

      const resultado = p.liquidar({
        id: r.id,
        costoRealUsd: 8,
        tokensEntrada: 1000,
        tokensSalida: 1000
      });

      assert.strictEqual(resultado.excedioReserva, true);
      assert.strictEqual(resultado.excedioLimiteAbsoluto, true);
      assert.strictEqual(resultado.incidenciaCritica, true);
      assert.strictEqual(resultado.motivoIncidencia, "LIMITE_ABSOLUTO_SUPERADO");
      assert.strictEqual(p.estado().gastoUsd, 8);
      assert.strictEqual(p.estado().incidenciaCritica, true);
      assert.strictEqual(p.estado().bloqueado, true);

      assert.throws(
        () => reservar(p),
        esperarCodigo("PRESUPUESTO_BLOQUEADO_INCIDENCIA")
      );

      const recuperado = crear(baseDir);
      assert.strictEqual(recuperado.estado().bloqueado, true);
    });

    await prueba("Un exceso sobre la reserva bloquea aunque no supere USD 7", async () => {
      const p = crear();
      const r = reservar(p, "openai", 1);

      const resultado = p.liquidar({
        id: r.id,
        costoRealUsd: 1.25,
        tokensEntrada: 100,
        tokensSalida: 50
      });

      assert.strictEqual(resultado.excedioReserva, true);
      assert.strictEqual(resultado.excedioLimiteOperativo, false);
      assert.strictEqual(resultado.incidenciaCritica, true);
      assert.strictEqual(p.estado().gastoUsd, 1.25);
      assert.strictEqual(p.estado().bloqueado, true);

      assert.throws(
        () => reservar(p),
        esperarCodigo("PRESUPUESTO_BLOQUEADO_INCIDENCIA")
      );
    });

    await prueba("Costo incierto bloquea, no se cancela y puede conciliarse", async () => {
      const p = crear();
      const r = reservar(p, "openai", 1);

      assert.strictEqual(p.marcarIncierta(r.id), true);
      assert.strictEqual(p.marcarIncierta(r.id), true);
      assert.strictEqual(p.estado().reservasInciertas, 1);
      assert.strictEqual(p.estado().bloqueado, true);

      assert.throws(
        () => p.cancelar(r.id),
        esperarCodigo("RESERVA_COSTO_INCIERTO")
      );

      assert.throws(
        () => reservar(p),
        esperarCodigo("PRESUPUESTO_BLOQUEADO_INCIDENCIA")
      );

      p.liquidar({
        id: r.id,
        costoRealUsd: 0.5,
        tokensEntrada: 100,
        tokensSalida: 50
      });

      assert.strictEqual(p.estado().reservasInciertas, 0);
      assert.strictEqual(p.estado().gastoUsd, 0.5);
      assert.strictEqual(p.estado().bloqueado, false);
    });

    await prueba("Incidencia crítica de noviembre bloquea diciembre", async () => {
      const fechaAnterior = fecha;
      const baseDir = path.join(root, `historico-critico-${++contadorDirectorios}`);

      try {
        fecha = new Date("2026-11-23T05:00:00.000Z");
        const noviembre = crear(baseDir);
        const r = reservar(noviembre, "openai", 1);

        noviembre.liquidar({
          id: r.id,
          costoRealUsd: 1.25,
          tokensEntrada: 100,
          tokensSalida: 50
        });

        fecha = new Date("2026-12-01T05:00:00.000Z");
        const diciembre = crear(baseDir);

        assert.strictEqual(diciembre.estado().incidenciaCritica, true);
        assert.strictEqual(diciembre.estado().bloqueado, true);
        assert.strictEqual(diciembre.estado().gastoUsd, 0);
        assert.strictEqual(diciembre.estado().disponibleUsd, 7);

        assert.throws(
          () => reservar(diciembre),
          esperarCodigo("PRESUPUESTO_BLOQUEADO_INCIDENCIA")
        );
      } finally {
        fecha = fechaAnterior;
      }
    });

    await prueba("Costo incierto de noviembre bloquea diciembre", async () => {
      const fechaAnterior = fecha;
      const baseDir = path.join(root, `historico-incierto-${++contadorDirectorios}`);

      try {
        fecha = new Date("2026-11-23T05:00:00.000Z");
        const noviembre = crear(baseDir);
        const r = reservar(noviembre, "openai", 1);
        noviembre.marcarIncierta(r.id);

        fecha = new Date("2026-12-01T05:00:00.000Z");
        const diciembre = crear(baseDir);

        assert.strictEqual(diciembre.estado().reservasInciertas, 1);
        assert.strictEqual(diciembre.estado().bloqueado, true);
        assert.strictEqual(diciembre.estado().gastoUsd, 0);

        assert.throws(
          () => reservar(diciembre),
          esperarCodigo("PRESUPUESTO_BLOQUEADO_INCIDENCIA")
        );
      } finally {
        fecha = fechaAnterior;
      }
    });

    await prueba("Reserva normal pendiente de noviembre no bloquea diciembre", async () => {
      const fechaAnterior = fecha;
      const baseDir = path.join(root, `historico-pendiente-${++contadorDirectorios}`);

      try {
        fecha = new Date("2026-11-23T05:00:00.000Z");
        const noviembre = crear(baseDir);
        reservar(noviembre, "openai", 2);

        fecha = new Date("2026-12-01T05:00:00.000Z");
        const diciembre = crear(baseDir);
        const estado = diciembre.estado();

        assert.strictEqual(estado.bloqueado, false);
        assert.strictEqual(estado.gastoUsd, 0);
        assert.strictEqual(estado.pendienteUsd, 0);
        assert.strictEqual(estado.disponibleUsd, 7);

        const nueva = reservar(diciembre, "gemini", 2);
        assert.strictEqual(nueva.periodo, "2026-12");
        assert.strictEqual(diciembre.estado().pendienteUsd, 2);
      } finally {
        fecha = fechaAnterior;
      }
    });

    await prueba("Ledger histórico corrupto bloquea nuevas reservas", async () => {
      const fechaAnterior = fecha;
      const baseDir = path.join(root, `historico-corrupto-${++contadorDirectorios}`);

      try {
        fecha = new Date("2026-11-23T05:00:00.000Z");
        const noviembre = crear(baseDir);
        reservar(noviembre, "openai", 1);

        fs.writeFileSync(
          path.join(baseDir, "presupuesto-2026-11.json"),
          "{ JSON CORRUPTO",
          { mode: 0o600 }
        );

        fecha = new Date("2026-12-01T05:00:00.000Z");
        const diciembre = crear(baseDir);

        assert.throws(
          () => diciembre.estado(),
          esperarCodigo("LEDGER_LECTURA_FALLIDA")
        );

        assert.throws(
          () => reservar(diciembre),
          esperarCodigo("LEDGER_LECTURA_FALLIDA")
        );
      } finally {
        fecha = fechaAnterior;
      }
    });

    await prueba("Cancelar libera el importe y no permite reutilizar la clave", async () => {
      const p = crear();
      const operacion = clave();
      const r = reservar(p, "gemini", 3, operacion);

      p.cancelar(r.id);

      assert.strictEqual(p.estado().pendienteUsd, 0);
      assert.strictEqual(p.estado().disponibleUsd, 7);

      assert.throws(
        () => reservar(p, "gemini", 3, operacion),
        esperarCodigo("CLAVE_OPERACION_CANCELADA")
      );
    });

    await prueba("Conserva reservas pendientes al recrear el módulo", async () => {
      const baseDir = path.join(root, "persistencia");
      const p1 = crear(baseDir);
      reservar(p1, "openai", 2);

      const p2 = crear(baseDir);

      assert.strictEqual(p2.estado().pendienteUsd, 2);
      assert.strictEqual(p2.estado().disponibleUsd, 5);
    });

    await prueba("Reconoce una clave del mes anterior sin crear otra reserva", async () => {
      const baseDir = path.join(root, "entre-meses");
      const p = crear(baseDir);
      const operacion = clave();
      const original = reservar(p, "openai", 2, operacion);

      fecha = new Date("2026-12-01T05:00:00.000Z");

      const repetida = reservar(p, "openai", 2, operacion);

      assert.strictEqual(repetida.id, original.id);
      assert.strictEqual(repetida.periodo, "2026-11");
      assert.strictEqual(repetida.estado, "PENDIENTE");
      assert.strictEqual(repetida.repetida, true);
      assert.strictEqual(p.estado().periodo, "2026-12");
      assert.strictEqual(p.estado().pendienteUsd, 0);
    });

    await prueba("Reconoce liquidación anterior al cambiar de mes", async () => {
      const baseDir = path.join(root, "liquidacion-mes");
      const p = crear(baseDir);
      const operacion = clave();
      const r = reservar(p, "openai", 1, operacion);

      p.liquidar({
        id: r.id,
        costoRealUsd: 0.40,
        tokensEntrada: 100,
        tokensSalida: 100
      });

      fecha = new Date("2026-12-01T05:00:00.000Z");

      const repetida = reservar(p, "openai", 1, operacion);

      assert.strictEqual(repetida.id, r.id);
      assert.strictEqual(repetida.estado, "LIQUIDADA");
      assert.strictEqual(repetida.repetida, true);
    });

    await prueba("Rechaza JSON corrupto sin reiniciarlo", async () => {
      const baseDir = path.join(root, "corrupcion");
      const p = crear(baseDir);

      fs.mkdirSync(baseDir, { recursive: true });
      fs.writeFileSync(
        path.join(baseDir, "presupuesto-2026-12.json"),
        "{JSON_CORRUPTO",
        { mode: 0o600 }
      );

      assert.throws(
        () => p.estado(),
        esperarCodigo("LEDGER_LECTURA_FALLIDA")
      );
    });

    fecha = new Date("2026-11-23T05:00:00.000Z");

    await prueba("Detecta gasto acumulado alterado", async () => {
      const baseDir = path.join(root, "gasto-alterado");
      const p = crear(baseDir);
      const r = reservar(p);

      p.liquidar({
        id: r.id,
        costoRealUsd: 0.25,
        tokensEntrada: 10,
        tokensSalida: 5
      });

      const archivo = path.join(baseDir, "presupuesto-2026-11.json");
      const datos = JSON.parse(fs.readFileSync(archivo, "utf8"));
      datos.gastoMicros += 1000;
      fs.writeFileSync(archivo, JSON.stringify(datos));

      assert.throws(
        () => p.estado(),
        esperarCodigo("LEDGER_GASTO_INCONSISTENTE")
      );
    });

    await prueba("Detecta secuencia contable alterada", async () => {
      const baseDir = path.join(root, "secuencia-alterada");
      const p = crear(baseDir);
      const r = reservar(p);

      p.liquidar({
        id: r.id,
        costoRealUsd: 0.25,
        tokensEntrada: 10,
        tokensSalida: 5
      });

      const archivo = path.join(baseDir, "presupuesto-2026-11.json");
      const datos = JSON.parse(fs.readFileSync(archivo, "utf8"));
      const reserva = Object.values(datos.reservas)[0];
      reserva.gastoTotalTrasLiquidacionMicros += 1;
      fs.writeFileSync(archivo, JSON.stringify(datos));

      assert.throws(
        () => p.estado(),
        error =>
          error instanceof ErrorPresupuestoIA &&
          [
            "LEDGER_SECUENCIA_CONTABLE_INVALIDA",
            "LEDGER_GASTO_INCONSISTENTE"
          ].includes(error.codigo)
      );
    });

    await prueba("Detecta claves duplicadas entre periodos", async () => {
      const baseDir = path.join(root, "duplicado-historico");
      const p = crear(baseDir);
      const operacion = clave();
      const r = reservar(p, "openai", 1, operacion);

      const noviembre = path.join(baseDir, "presupuesto-2026-11.json");
      const diciembre = path.join(baseDir, "presupuesto-2026-12.json");
      const datosNoviembre = JSON.parse(fs.readFileSync(noviembre, "utf8"));

      const copia = JSON.parse(JSON.stringify(datosNoviembre));
      const reservaOriginal = Object.values(copia.reservas)[0];
      const idNuevo = `2026-12_${"a".repeat(8)}-${"b".repeat(4)}-${"c".repeat(4)}-${"d".repeat(4)}-${"e".repeat(12)}`;

      copia.periodo = "2026-12";
      copia.reservas = { [idNuevo]: reservaOriginal };

      fs.writeFileSync(diciembre, JSON.stringify(copia));

      assert.throws(
        () => reservar(p, "openai", 1, clave()),
        esperarCodigo("LEDGER_CLAVE_DUPLICADA")
      );

      assert.ok(r.id.startsWith("2026-11_"));
    });

    await prueba("Rechaza una clave de operación inválida", async () => {
      const p = crear();

      assert.throws(
        () => p.reservar({
          proveedor: "openai",
          importeMaximoUsd: 1,
          claveOperacion: "corta"
        }),
        esperarCodigo("CLAVE_OPERACION_INVALIDA")
      );
    });

    await prueba("Rechaza proveedor e importe inválidos", async () => {
      const p = crear();

      assert.throws(
        () => p.reservar({
          proveedor: "desconocido",
          importeMaximoUsd: 1,
          claveOperacion: clave()
        }),
        esperarCodigo("PROVEEDOR_INVALIDO")
      );

      assert.throws(
        () => p.reservar({
          proveedor: "openai",
          importeMaximoUsd: 0,
          claveOperacion: clave()
        }),
        esperarCodigo("IMPORTE_INVALIDO")
      );
    });

    await prueba("Un fallo antes del rename no publica una reserva", async () => {
      const baseDir = path.join(root, "fallo-rename");
      const adaptador = {
        openSync: (...args) => fs.openSync(...args),
        writeFileSync: (...args) => fs.writeFileSync(...args),
        fsyncSync: (...args) => fs.fsyncSync(...args),
        closeSync: (...args) => fs.closeSync(...args),
        renameSync: () => {
          const error = new Error("Fallo simulado de rename");
          error.code = "EIO";
          throw error;
        },
        existsSync: (...args) => fs.existsSync(...args),
        unlinkSync: (...args) => fs.unlinkSync(...args)
      };

      const p = crear(baseDir, { fsEscritura: adaptador });
      const operacion = clave();

      assert.throws(
        () => reservar(p, "openai", 1, operacion),
        esperarCodigo("LEDGER_ESCRITURA_FALLIDA")
      );

      assert.strictEqual(p.estado().pendienteUsd, 0);
    });

    await prueba("Un fallo de fsync del directorio permite reintentar con la misma clave", async () => {
      const baseDir = path.join(root, "fsync-directorio");
      let falloPendiente = true;

      const adaptador = {
        openSync: (...args) => fs.openSync(...args),
        writeFileSync: (...args) => fs.writeFileSync(...args),
        fsyncSync: fd => {
          if (falloPendiente && fs.fstatSync(fd).isDirectory()) {
            falloPendiente = false;
            throw new Error("Fallo simulado de fsync del directorio");
          }
          return fs.fsyncSync(fd);
        },
        closeSync: (...args) => fs.closeSync(...args),
        renameSync: (...args) => fs.renameSync(...args),
        existsSync: (...args) => fs.existsSync(...args),
        unlinkSync: (...args) => fs.unlinkSync(...args)
      };

      const p = crear(baseDir, { fsEscritura: adaptador });
      const operacion = clave();

      assert.throws(
        () => reservar(p, "openai", 1, operacion),
        esperarCodigo("LEDGER_DURABILIDAD_INCIERTA")
      );

      const repetida = reservar(p, "openai", 1, operacion);

      assert.strictEqual(repetida.repetida, true);
      assert.strictEqual(p.estado().pendienteUsd, 1);
    });

    await prueba("Limpia el bloqueo si falla la escritura del propietario", async () => {
      const baseDir = path.join(root, "fallo-owner");
      const propietarios = new Set();

      const adaptador = {
        mkdirSync: (...args) => fs.mkdirSync(...args),
        openSync: (archivo, ...args) => {
          const fd = fs.openSync(archivo, ...args);
          if (String(archivo).endsWith("owner.json")) propietarios.add(fd);
          return fd;
        },
        writeFileSync: (fd, ...args) => {
          if (propietarios.has(fd)) {
            throw new Error("Fallo simulado al escribir propietario");
          }
          return fs.writeFileSync(fd, ...args);
        },
        fsyncSync: (...args) => fs.fsyncSync(...args),
        closeSync: fd => {
          propietarios.delete(fd);
          return fs.closeSync(fd);
        },
        readFileSync: (...args) => fs.readFileSync(...args),
        unlinkSync: (...args) => fs.unlinkSync(...args),
        rmdirSync: (...args) => fs.rmdirSync(...args)
      };

      const p = crear(baseDir, { fsBloqueo: adaptador });

      assert.throws(
        () => p.estado(),
        esperarCodigo("BLOQUEO_FALLIDO")
      );

      assert.strictEqual(
        fs.existsSync(path.join(baseDir, ".presupuesto.lock")),
        false
      );

      const recuperado = crear(baseDir);
      assert.strictEqual(recuperado.estado().pendienteUsd, 0);
    });

    await prueba("Conserva el error original si también falla la liberación", async () => {
      const baseDir = path.join(root, "fallo-liberacion");

      const adaptador = {
        mkdirSync: (...args) => fs.mkdirSync(...args),
        openSync: (...args) => fs.openSync(...args),
        writeFileSync: (...args) => fs.writeFileSync(...args),
        fsyncSync: (...args) => fs.fsyncSync(...args),
        closeSync: (...args) => fs.closeSync(...args),
        readFileSync: (...args) => fs.readFileSync(...args),
        unlinkSync: archivo => {
          if (String(archivo).endsWith("owner.json")) {
            throw new Error("Fallo simulado de liberación");
          }
          return fs.unlinkSync(archivo);
        },
        rmdirSync: (...args) => fs.rmdirSync(...args)
      };

      const p = crear(baseDir, {
        fsBloqueo: adaptador,
        reloj: () => new Date(NaN)
      });

      let capturado;

      try {
        p.estado();
      } catch (error) {
        capturado = error;
      }

      assert.ok(capturado);
      assert.strictEqual(capturado.codigo, "RELOJ_INVALIDO");
      assert.strictEqual(
        capturado.errorLiberacion.codigo,
        "BLOQUEO_LIBERACION_FALLIDA"
      );
    });

    console.log("");
    console.log(`RESULTADO: ${aprobadas}/31 PRUEBAS APROBADAS`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

ejecutar().catch(error => {
  console.error("ERROR EN PRUEBAS:", error.stack || error);
  process.exitCode = 1;
});
