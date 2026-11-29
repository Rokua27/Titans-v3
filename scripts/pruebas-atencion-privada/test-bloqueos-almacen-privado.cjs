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
  path.join(os.tmpdir(), "titans-bloqueos-")
);
const baseDir = path.join(root, "datos");
const key = crypto.randomBytes(32).toString("hex");

const A = "573001111111@s.whatsapp.net";
const B = "573002222222@s.whatsapp.net";
const C = "573003333333@s.whatsapp.net";

function hash(id) {
  return crypto.createHash("sha256").update(id).digest("hex");
}

function lockPath(id) {
  return path.join(baseDir, `${hash(id)}.lock`);
}

function filePath(id) {
  return path.join(baseDir, `${hash(id)}.json`);
}

function crear() {
  return crearAlmacenAtencionPrivada({
    baseDir,
    obtenerSecreto: () => key
  });
}

function esperarCodigo(codigo, fn) {
  assert.throws(fn, error =>
    error instanceof ErrorAlmacenPrivado &&
    error.codigo === codigo
  );
}

let aprobadas = 0;

function prueba(nombre, fn) {
  fn();
  aprobadas++;
  console.log(`OK ${aprobadas}: ${nombre}`);
}

try {
  const almacen = crear();

  almacen.guardarInteraccion(A, "INICIAL_A");
  almacen.guardarInteraccion(B, "INICIAL_B");

  prueba("Libera el bloqueo después de una operación correcta", () => {
    assert.strictEqual(fs.existsSync(lockPath(A)), false);
    assert.strictEqual(fs.existsSync(lockPath(B)), false);
  });

  prueba("Una identidad puede operar aunque otra tenga bloqueo", () => {
    fs.mkdirSync(lockPath(A), { mode: 0o700 });
    fs.writeFileSync(
      path.join(lockPath(A), "owner.json"),
      JSON.stringify({
        pid: process.pid,
        token: crypto.randomUUID(),
        creado: new Date().toISOString()
      }),
      { mode: 0o600 }
    );

    almacen.guardarInteraccion(B, "B_SIN_ESPERAR_A");

    assert.ok(fs.existsSync(lockPath(A)));
    assert.strictEqual(fs.existsSync(lockPath(B)), false);

    fs.unlinkSync(path.join(lockPath(A), "owner.json"));
    fs.rmdirSync(lockPath(A));
  });

  prueba("Una operación fallida libera su propio bloqueo", () => {
    fs.writeFileSync(filePath(C), "{JSON_CORRUPTO", {
      mode: 0o600
    });

    esperarCodigo(
      "LECTURA_FALLIDA",
      () => almacen.guardarInteraccion(C, "NO_GUARDAR")
    );

    assert.strictEqual(fs.existsSync(lockPath(C)), false);
  });

  prueba("Un bloqueo ocupado no se elimina ni se roba", () => {
    fs.mkdirSync(lockPath(A), { mode: 0o700 });

    const propietario = {
      pid: 99999999,
      token: "BLOQUEO_DE_PRUEBA",
      creado: new Date().toISOString()
    };

    fs.writeFileSync(
      path.join(lockPath(A), "owner.json"),
      JSON.stringify(propietario),
      { mode: 0o600 }
    );

    esperarCodigo(
      "BLOQUEO_OCUPADO",
      () => almacen.guardarInteraccion(A, "NO_DEBE_GUARDARSE")
    );

    assert.strictEqual(fs.existsSync(lockPath(A)), true);

    const conservado = JSON.parse(
      fs.readFileSync(
        path.join(lockPath(A), "owner.json"),
        "utf8"
      )
    );

    assert.strictEqual(conservado.token, "BLOQUEO_DE_PRUEBA");

    fs.unlinkSync(path.join(lockPath(A), "owner.json"));
    fs.rmdirSync(lockPath(A));
  });

  console.log("");
  console.log(`RESULTADO: ${aprobadas}/4 PRUEBAS APROBADAS`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
