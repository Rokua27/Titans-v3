"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const assert = require("assert");
const { spawnSync } = require("child_process");

const {
  crearAlmacenAtencionPrivada,
  ErrorAlmacenPrivado,
  validarIdentidad
} = require("../../community/almacen-atencion-privada.cjs");

const baseDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "titans-atencion-privada-")
);

const clave = crypto.randomBytes(32).toString("hex");
const identidadA = "573001111111@s.whatsapp.net";
const identidadB = "573002222222@s.whatsapp.net";

let aprobadas = 0;

function prueba(nombre, fn) {
  try {
    fn();
    aprobadas++;
    console.log(`OK ${aprobadas}: ${nombre}`);
  } catch (error) {
    console.error(`FALLO: ${nombre}`);
    throw error;
  }
}

function esperarCodigo(codigo, fn) {
  assert.throws(
    fn,
    error =>
      error instanceof ErrorAlmacenPrivado &&
      error.codigo === codigo
  );
}

function crearAlmacen(secreto = clave) {
  return crearAlmacenAtencionPrivada({
    baseDir,
    obtenerSecreto: () => secreto
  });
}

try {
  prueba("Rechaza identidades no admitidas", () => {
    assert.strictEqual(validarIdentidad(identidadA), true);
    assert.strictEqual(validarIdentidad("grupo@g.us"), false);
    assert.strictEqual(validarIdentidad("usuario@c.us"), false);
    assert.strictEqual(validarIdentidad(" usuario@s.whatsapp.net"), false);
    assert.strictEqual(validarIdentidad(null), false);
  });

  prueba("Rechaza una clave ausente o inválida", () => {
    const sinClave = crearAlmacenAtencionPrivada({
      baseDir: path.join(baseDir, "sin-clave"),
      obtenerSecreto: () => undefined
    });

    esperarCodigo(
      "CLAVE_NO_CONFIGURADA",
      () => sinClave.guardarInteraccion(
        identidadA,
        "mensaje privado"
      )
    );
  });

  prueba("Guarda y recupera historial cifrado", () => {
    const almacen = crearAlmacen();

    almacen.guardarInteraccion(
      identidadA,
      "MENSAJE_PRIVADO_PRUEBA_91",
      "RESPUESTA_PRIVADA_PRUEBA_91"
    );

    const historial = almacen.obtenerHistorial(identidadA);

    assert.strictEqual(historial.length, 1);
    assert.strictEqual(
      historial[0].mensaje,
      "MENSAJE_PRIVADO_PRUEBA_91"
    );
    assert.strictEqual(
      historial[0].respuesta,
      "RESPUESTA_PRIVADA_PRUEBA_91"
    );
  });

  prueba("El archivo no contiene texto privado legible", () => {
    const archivos = fs.readdirSync(baseDir)
      .filter(nombre => nombre.endsWith(".json"));

    assert.ok(archivos.length > 0);

    const contenido = archivos
      .map(nombre =>
        fs.readFileSync(path.join(baseDir, nombre), "utf8")
      )
      .join("\n");

    assert.ok(!contenido.includes("MENSAJE_PRIVADO_PRUEBA_91"));
    assert.ok(!contenido.includes("RESPUESTA_PRIVADA_PRUEBA_91"));
  });

  prueba("Aísla el historial de dos identidades", () => {
    const almacen = crearAlmacen();

    almacen.guardarInteraccion(
      identidadB,
      "MENSAJE_EXCLUSIVO_B"
    );

    assert.strictEqual(
      almacen.obtenerHistorial(identidadA).length,
      1
    );

    assert.strictEqual(
      almacen.obtenerHistorial(identidadB)[0].mensaje,
      "MENSAJE_EXCLUSIVO_B"
    );
  });

  prueba("Limita el historial a ocho interacciones", () => {
    const almacen = crearAlmacen();

    for (let i = 1; i <= 10; i++) {
      almacen.guardarInteraccion(
        identidadA,
        `HISTORIAL_${i}`
      );
    }

    const historial = almacen.obtenerHistorial(identidadA);

    assert.strictEqual(historial.length, 8);
    assert.strictEqual(historial[0].mensaje, "HISTORIAL_3");
    assert.strictEqual(historial[7].mensaje, "HISTORIAL_10");
  });

  prueba("Guarda recuerdos personales y evita duplicados", () => {
    const almacen = crearAlmacen();

    const memoria = almacen.guardarMemoria(
      identidadA,
      "Prefiere respuestas breves",
      "preferencia"
    );

    const duplicada = almacen.guardarMemoria(
      identidadA,
      "Prefiere respuestas breves",
      "preferencia"
    );

    assert.ok(memoria.id);
    assert.strictEqual(duplicada.duplicada, true);
    assert.strictEqual(almacen.obtenerMemorias(identidadA).length, 1);
  });

  prueba("Eliminar recuerdos de A no afecta a B", () => {
    const almacen = crearAlmacen();

    const memoriaA = almacen.guardarMemoria(
      identidadA,
      "Recuerdo exclusivo A"
    );

    const memoriaB = almacen.guardarMemoria(
      identidadB,
      "Recuerdo exclusivo B"
    );

    assert.strictEqual(
      almacen.eliminarMemoria(identidadA, memoriaA.id),
      true
    );

    assert.strictEqual(almacen.obtenerMemorias(identidadA).length, 1);
    assert.strictEqual(
      almacen.obtenerMemorias(identidadA)[0].contenido,
      "Prefiere respuestas breves"
    );

    assert.strictEqual(almacen.obtenerMemorias(identidadB).length, 1);
    assert.strictEqual(
      almacen.obtenerMemorias(identidadB)[0].id,
      memoriaB.id
    );
  });

  prueba("Recupera datos desde un proceso Node independiente", () => {
    const codigo = `
      const { crearAlmacenAtencionPrivada } =
        require(${JSON.stringify(path.resolve(
          __dirname,
          "../../community/almacen-atencion-privada.cjs"
        ))});

      const almacen = crearAlmacenAtencionPrivada({
        baseDir: process.env.TEST_BASE_DIR,
        obtenerSecreto: () => process.env.TEST_KEY
      });

      const historial = almacen.obtenerHistorial(
        process.env.TEST_ID
      );

      process.stdout.write(JSON.stringify(historial));
    `;

    const proceso = spawnSync(
      process.execPath,
      ["-e", codigo],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          TEST_BASE_DIR: baseDir,
          TEST_KEY: clave,
          TEST_ID: identidadA
        }
      }
    );

    assert.strictEqual(
      proceso.status,
      0,
      proceso.stderr || "El proceso secundario falló."
    );

    const historial = JSON.parse(proceso.stdout);

    assert.strictEqual(historial.length, 8);
    assert.strictEqual(historial[7].mensaje, "HISTORIAL_10");
  });

  prueba("Rechaza una clave incorrecta", () => {
    const almacenIncorrecto = crearAlmacen(
      crypto.randomBytes(32).toString("hex")
    );

    esperarCodigo(
      "DESCIFRADO_FALLIDO",
      () => almacenIncorrecto.obtenerHistorial(identidadA)
    );
  });

  prueba("Detecta manipulación del contenido cifrado", () => {
    const almacen = crearAlmacen();

    const hash = crypto
      .createHash("sha256")
      .update(identidadA)
      .digest("hex");

    const archivo = path.join(baseDir, `${hash}.json`);
    const original = fs.readFileSync(archivo, "utf8");
    const envelope = JSON.parse(original);

    const bytes = Buffer.from(envelope.contenido, "base64");
    bytes[0] ^= 1;
    envelope.contenido = bytes.toString("base64");

    fs.writeFileSync(archivo, JSON.stringify(envelope));

    try {
      esperarCodigo(
        "DESCIFRADO_FALLIDO",
        () => almacen.obtenerHistorial(identidadA)
      );
    } finally {
      fs.writeFileSync(archivo, original);
    }

    assert.strictEqual(
      almacen.obtenerHistorial(identidadA).length,
      8
    );
  });

  prueba("Limpia recuerdos sin eliminar el historial", () => {
    const almacen = crearAlmacen();

    const cantidad = almacen.limpiarMemorias(identidadA);

    assert.strictEqual(cantidad, 1);
    assert.strictEqual(almacen.obtenerMemorias(identidadA).length, 0);
    assert.strictEqual(almacen.obtenerHistorial(identidadA).length, 8);
  });

  prueba("Limpia historial sin eliminar recuerdos de otra identidad", () => {
    const almacen = crearAlmacen();

    const historialPrevio = almacen.obtenerHistorial(identidadB).length;
    const memoriasPrevias = almacen.obtenerMemorias(identidadB).length;

    almacen.guardarInteraccion(identidadB, "HISTORIAL_B");
    almacen.guardarMemoria(identidadB, "MEMORIA_B");

    const cantidad = almacen.limpiarHistorial(identidadB);

    assert.strictEqual(cantidad, historialPrevio + 1);
    assert.strictEqual(almacen.obtenerHistorial(identidadB).length, 0);
    assert.strictEqual(
      almacen.obtenerMemorias(identidadB).length,
      memoriasPrevias + 1
    );
  });

  console.log("");
  console.log(`RESULTADO: ${aprobadas}/13 PRUEBAS APROBADAS`);
} finally {
  fs.rmSync(baseDir, {
    recursive: true,
    force: true
  });
}
