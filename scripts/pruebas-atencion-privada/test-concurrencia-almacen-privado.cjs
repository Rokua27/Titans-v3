"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");

const {
  crearAlmacenAtencionPrivada
} = require("../../community/almacen-atencion-privada.cjs");

const root = fs.mkdtempSync(
  path.join(os.tmpdir(), "titans-concurrencia-")
);

const baseDir = path.join(root, "datos");
const barrera = path.join(root, "barrera");
const identidad = "573001111111@s.whatsapp.net";
const clave = crypto.randomBytes(32).toString("hex");

fs.mkdirSync(barrera);

function crearAlmacen() {
  return crearAlmacenAtencionPrivada({
    baseDir,
    obtenerSecreto: () => clave
  });
}

const codigoHijo = String.raw`
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const marca = path.join(
  process.env.TEST_BARRIER,
  process.env.TEST_WORKER
);

fs.writeFileSync(marca, "listo");

const inicio = Date.now();
const espera = new Int32Array(new SharedArrayBuffer(4));

while (
  !fs.existsSync(path.join(process.env.TEST_BARRIER, "A")) ||
  !fs.existsSync(path.join(process.env.TEST_BARRIER, "B"))
) {
  if (Date.now() - inicio > 15000) {
    throw new Error("Tiempo agotado esperando al otro proceso.");
  }

  Atomics.wait(espera, 0, 0, 10);
}

const almacen = require(
  process.env.TEST_MODULE
).crearAlmacenAtencionPrivada({
  baseDir: process.env.TEST_BASE,
  obtenerSecreto: () => process.env.TEST_KEY
});

almacen.guardarInteraccion(
  process.env.TEST_ID,
  process.env.TEST_MESSAGE
);

process.stdout.write("GUARDADO " + process.env.TEST_WORKER);
`;

function ejecutar(nombre, mensaje) {
  return new Promise((resolve, reject) => {
    const hijo = spawn(
      process.execPath,
      ["-e", codigoHijo],
      {
        env: {
          ...process.env,
          TEST_BASE: baseDir,
          TEST_BARRIER: barrera,
          TEST_WORKER: nombre,
          TEST_ID: identidad,
          TEST_KEY: clave,
          TEST_MESSAGE: mensaje,
          TEST_MODULE: path.resolve(
            __dirname,
            "../../community/almacen-atencion-privada.cjs"
          )
        },
        stdio: ["ignore", "pipe", "pipe"]
      }
    );

    let stdout = "";
    let stderr = "";

    hijo.stdout.on("data", data => stdout += data.toString());
    hijo.stderr.on("data", data => stderr += data.toString());

    hijo.on("error", reject);

    hijo.on("close", codigo => {
      resolve({ nombre, codigo, stdout, stderr });
    });
  });
}

async function main() {
  try {
    const almacen = crearAlmacen();

    almacen.guardarInteraccion(
      identidad,
      "REGISTRO_INICIAL"
    );

    console.log("Registro inicial creado.");

    const resultados = await Promise.all([
      ejecutar("A", "CAMBIO_PROCESO_A"),
      ejecutar("B", "CAMBIO_PROCESO_B")
    ]);

    for (const resultado of resultados) {
      console.log(
        `${resultado.nombre}: salida=${resultado.codigo} ${resultado.stdout.trim()}`
      );

      if (resultado.stderr.trim()) {
        console.log(resultado.stderr.trim());
      }

      if (resultado.codigo !== 0) {
        throw new Error(
          `El proceso ${resultado.nombre} terminó con error.`
        );
      }
    }

    const historial = almacen.obtenerHistorial(identidad);
    const mensajes = historial.map(item => item.mensaje);

    const tieneA = mensajes.includes("CAMBIO_PROCESO_A");
    const tieneB = mensajes.includes("CAMBIO_PROCESO_B");

    console.log("");
    console.log("========== RESULTADO DE CONCURRENCIA ==========");
    console.log("Mensajes finales:", mensajes.join(" | "));
    console.log("Proceso A conservado:", tieneA);
    console.log("Proceso B conservado:", tieneB);

    if (!tieneA || !tieneB) {
      throw new Error(
        "CONCURRENCIA NO SEGURA: se perdió al menos una actualización."
      );
    }

    console.log(
      "RESULTADO: ambos cambios sobrevivieron; no hubo pérdida de actualizaciones."
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error("ERROR:", error.stack || error);
  process.exitCode = 1;
});
