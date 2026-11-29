"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const assert = require("assert");

const {
  crearAlmacenAtencionPrivada,
  ErrorAlmacenPrivado
} = require("../../community/almacen-atencion-privada.cjs");

const root = fs.mkdtempSync(
  path.join(os.tmpdir(), "titans-memorias-atomicas-")
);
const clave = crypto.randomBytes(32).toString("hex");
const identidadA = "573000000001@lid";
const identidadB = "573000000002@lid";

let aprobadas = 0;

function prueba(nombre, fn) {
  fn();
  aprobadas++;
  console.log(`OK ${aprobadas}: ${nombre}`);
}

function crearAlmacen() {
  return crearAlmacenAtencionPrivada({
    baseDir: root,
    obtenerSecreto: () => clave
  });
}

function datos(tipo, contenido) {
  return { tipo, contenido };
}

try {
  const almacen = crearAlmacen();

  const memoria = almacen.guardarMemoria(
    identidadA,
    "Dato original",
    "preferencia"
  );

  prueba("Actualiza contenido y tipo conservando el ID", () => {
    const resultado = almacen.reemplazarMemoriaSiCoincide(
      identidadA,
      memoria.id,
      datos("preferencia", "Dato original"),
      datos("preferencia", "Dato corregido")
    );

    assert.strictEqual(resultado.estado, "ACTUALIZADA");

    const actual = almacen.obtenerMemorias(identidadA)[0];
    assert.strictEqual(actual.id, memoria.id);
    assert.strictEqual(actual.contenido, "Dato corregido");
    assert.strictEqual(actual.tipo, "preferencia");
  });

  prueba("Reconoce un reintento después de aplicar el cambio", () => {
    const resultado = almacen.reemplazarMemoriaSiCoincide(
      identidadA,
      memoria.id,
      datos("preferencia", "Dato original"),
      datos("preferencia", "Dato corregido")
    );

    assert.strictEqual(resultado.estado, "YA_APLICADA");
    assert.strictEqual(
      almacen.obtenerMemorias(identidadA)[0].contenido,
      "Dato corregido"
    );
  });

  prueba("No sobrescribe una memoria que cambió", () => {
    const resultado = almacen.reemplazarMemoriaSiCoincide(
      identidadA,
      memoria.id,
      datos("preferencia", "Contenido obsoleto"),
      datos("preferencia", "Cambio no autorizado")
    );

    assert.strictEqual(resultado.estado, "CONFLICTO");
    assert.strictEqual(
      almacen.obtenerMemorias(identidadA)[0].contenido,
      "Dato corregido"
    );
  });

  prueba("No permite modificar una memoria desde otra identidad", () => {
    const resultado = almacen.reemplazarMemoriaSiCoincide(
      identidadB,
      memoria.id,
      datos("preferencia", "Dato original"),
      datos("preferencia", "Intento cruzado")
    );

    assert.strictEqual(resultado.estado, "CONFLICTO");
    assert.strictEqual(
      almacen.obtenerMemorias(identidadA)[0].contenido,
      "Dato corregido"
    );
    assert.strictEqual(almacen.obtenerMemorias(identidadB).length, 0);
  });

  prueba("Permite revertir mediante comparación del estado esperado", () => {
    const resultado = almacen.reemplazarMemoriaSiCoincide(
      identidadA,
      memoria.id,
      datos("preferencia", "Dato corregido"),
      datos("preferencia", "Dato original")
    );

    assert.strictEqual(resultado.estado, "ACTUALIZADA");
    assert.strictEqual(
      almacen.obtenerMemorias(identidadA)[0].contenido,
      "Dato original"
    );
  });

  prueba("La reversión repetida es idempotente", () => {
    const resultado = almacen.reemplazarMemoriaSiCoincide(
      identidadA,
      memoria.id,
      datos("preferencia", "Dato corregido"),
      datos("preferencia", "Dato original")
    );

    assert.strictEqual(resultado.estado, "YA_APLICADA");
  });

  prueba("Rechaza argumentos inválidos", () => {
    assert.throws(
      () => almacen.reemplazarMemoriaSiCoincide(
        identidadA,
        "id-invalido",
        datos("preferencia", "A"),
        datos("preferencia", "B")
      ),
      error =>
        error instanceof ErrorAlmacenPrivado &&
        error.codigo === "MEMORIA_INVALIDA"
    );

    assert.throws(
      () => almacen.reemplazarMemoriaSiCoincide(
        identidadA,
        memoria.id,
        datos("", "A"),
        datos("preferencia", "B")
      ),
      error =>
        error instanceof ErrorAlmacenPrivado &&
        error.codigo === "MEMORIA_INVALIDA"
    );
  });

  prueba("El cambio persiste al crear otra instancia del almacén", () => {
    const otroAlmacen = crearAlmacen();

    assert.strictEqual(
      otroAlmacen.obtenerMemorias(identidadA)[0].contenido,
      "Dato original"
    );
  });

  console.log("");
  console.log(`RESULTADO: ${aprobadas}/${aprobadas} pruebas aprobadas.`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
