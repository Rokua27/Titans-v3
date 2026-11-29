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
  path.join(os.tmpdir(), "titans-seguridad-")
);
const key = crypto.randomBytes(32).toString("hex");
const A = "573001111111@s.whatsapp.net";
const B = "573002222222@s.whatsapp.net";

let aprobadas = 0;
let hallazgos = 0;

function prueba(nombre, fn) {
  fn();
  aprobadas++;
  console.log(`OK ${aprobadas}: ${nombre}`);
}

function codigoEsperado(codigo, fn) {
  assert.throws(fn, error =>
    error instanceof ErrorAlmacenPrivado &&
    error.codigo === codigo
  );
}

function crear(baseDir, secreto = key) {
  return crearAlmacenAtencionPrivada({
    baseDir,
    obtenerSecreto: () => secreto
  });
}

function hash(id) {
  return crypto.createHash("sha256").update(id).digest("hex");
}

function archivo(baseDir, id) {
  return path.join(baseDir, `${hash(id)}.json`);
}

try {
  const dir = path.join(root, "normal");
  const store = crear(dir);

  store.guardarInteraccion(A, "MENSAJE_ORIGINAL");

  prueba("Directorio privado con permisos restrictivos", () => {
    const mode = fs.statSync(dir).mode & 0o777;
    assert.strictEqual(mode, 0o700);
  });

  prueba("Archivo cifrado con permisos restrictivos", () => {
    const mode = fs.statSync(archivo(dir, A)).mode & 0o777;
    assert.strictEqual(mode, 0o600);
  });

  prueba("Rechaza un directorio base que sea enlace simbólico", () => {
    const real = path.join(root, "directorio-real");
    const link = path.join(root, "directorio-enlace");
    fs.mkdirSync(real);
    fs.symlinkSync(real, link);

    codigoEsperado(
      "DIRECTORIO_INSEGURO",
      () => crear(link).obtenerHistorial(A)
    );
  });

  prueba("Rechaza un archivo de identidad que sea enlace simbólico", () => {
    const otro = "573009999999@s.whatsapp.net";
    fs.symlinkSync(
      archivo(dir, A),
      archivo(dir, otro)
    );

    codigoEsperado(
      "LECTURA_FALLIDA",
      () => store.obtenerHistorial(otro)
    );
  });

  prueba("Rechaza un archivo JSON malformado sin reemplazarlo", () => {
    const corrupto = archivo(dir, B);
    const original = "{JSON_CORRUPTO";
    fs.writeFileSync(corrupto, original, { mode: 0o600 });

    codigoEsperado(
      "LECTURA_FALLIDA",
      () => store.guardarInteraccion(B, "NO_DEBE_REEMPLAZAR")
    );

    assert.strictEqual(
      fs.readFileSync(corrupto, "utf8"),
      original
    );
  });

  prueba("Mantiene el máximo de 100 recuerdos", () => {
    const identidad = "573003333333@s.whatsapp.net";

    for (let i = 0; i < 105; i++) {
      store.guardarMemoria(identidad, `RECUERDO_${i}`);
    }

    const memorias = store.obtenerMemorias(identidad);
    assert.strictEqual(memorias.length, 100);
    assert.strictEqual(memorias[0].contenido, "RECUERDO_5");
    assert.strictEqual(memorias[99].contenido, "RECUERDO_104");
  });

  prueba("Un fallo antes del rename conserva el archivo anterior", () => {
    const destino = archivo(dir, A);
    const antes = fs.readFileSync(destino);
    const renameOriginal = fs.renameSync;

    try {
      fs.renameSync = function (origen, final) {
        if (final === destino) {
          const error = new Error("Fallo simulado antes del rename");
          error.code = "EIO";
          throw error;
        }
        return renameOriginal.apply(this, arguments);
      };

      codigoEsperado(
        "ESCRITURA_FALLIDA",
        () => store.guardarInteraccion(A, "NO_DEBE_GUARDARSE")
      );
    } finally {
      fs.renameSync = renameOriginal;
    }

    assert.deepStrictEqual(fs.readFileSync(destino), antes);
    assert.strictEqual(
      store.obtenerHistorial(A)[0].mensaje,
      "MENSAJE_ORIGINAL"
    );
  });

  prueba("Diagnostica el fallo posterior al rename", () => {
    const destino = archivo(dir, A);
    const fsyncOriginal = fs.fsyncSync;
    let errorRecibido = null;
    let falloInyectado = false;

    try {
      fs.fsyncSync = function (fd) {
        if (fs.fstatSync(fd).isDirectory()) {
          falloInyectado = true;
          const error = new Error("Fallo simulado al sincronizar directorio");
          error.code = "EIO";
          throw error;
        }
        return fsyncOriginal.apply(this, arguments);
      };

      try {
        store.guardarInteraccion(A, "CAMBIO_POST_RENAME");
      } catch (error) {
        errorRecibido = error;
      }
    } finally {
      fs.fsyncSync = fsyncOriginal;
    }

    assert.strictEqual(falloInyectado, true);

    assert.ok(errorRecibido);
    assert.strictEqual(errorRecibido.codigo, "ESCRITURA_CONFIRMACION_INCIERTA");

    const historial = store.obtenerHistorial(A);
    assert.strictEqual(
      historial[historial.length - 1].mensaje,
      "CAMBIO_POST_RENAME"
    );

    console.log("CORRECTO: distingue la publicación de la confirmación de persistencia.");
  });

  prueba("Diagnostica la validación superficial de registros", () => {
    const identidad = "573004444444@s.whatsapp.net";
    const idHash = hash(identidad);
    const destino = archivo(dir, identidad);

    const registro = {
      version: 1,
      identidad,
      historial: [{ campoInesperado: true }],
      memorias: [],
      creado: new Date().toISOString(),
      actualizado: new Date().toISOString()
    };

    const iv = crypto.randomBytes(12);
    const aad = Buffer.from(`titans-private-v1:${idHash}`);
    const cipher = crypto.createCipheriv(
      "aes-256-gcm",
      Buffer.from(key, "hex"),
      iv
    );

    cipher.setAAD(aad);

    const cifrado = Buffer.concat([
      cipher.update(Buffer.from(JSON.stringify(registro))),
      cipher.final()
    ]);

    const envelope = {
      version: 1,
      algoritmo: "aes-256-gcm",
      iv: iv.toString("hex"),
      tag: cipher.getAuthTag().toString("hex"),
      contenido: cifrado.toString("base64")
    };

    fs.writeFileSync(destino, JSON.stringify(envelope), {
      mode: 0o600
    });

    codigoEsperado(
      "DATOS_INVALIDOS",
      () => crear(dir).obtenerHistorial(identidad)
    );

    console.log("CORRECTO: rechaza elementos internos malformados.");
  });

  console.log("");
  console.log(`RESULTADO: ${aprobadas}/9 PRUEBAS APROBADAS`);
  console.log(`HALLAZGOS CONFIRMADOS: ${hallazgos}`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
