"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function canonico(valor) {
    if (
        valor === null ||
        typeof valor === "string" ||
        typeof valor === "boolean"
    ) {
        return JSON.stringify(valor);
    }

    if (typeof valor === "number") {
        if (!Number.isFinite(valor)) {
            throw new Error("VALOR_NUMERICO_NO_VALIDO");
        }
        return JSON.stringify(valor);
    }

    if (Array.isArray(valor)) {
        return `[${valor.map(canonico).join(",")}]`;
    }

    if (valor && typeof valor === "object") {
        const prototipo = Object.getPrototypeOf(valor);
        if (prototipo !== Object.prototype && prototipo !== null) {
            throw new Error("OBJETO_NO_JSON_PERMITIDO");
        }

        return `{${Object.keys(valor).sort().map(clave => {
            const dato = valor[clave];
            if (dato === undefined) {
                throw new Error("VALOR_UNDEFINED_NO_PERMITIDO");
            }
            return `${JSON.stringify(clave)}:${canonico(dato)}`;
        }).join(",")}}`;
    }

    throw new Error("TIPO_DE_DATO_NO_PERMITIDO");
}

function validarEvento(evento) {
    if (
        !evento ||
        typeof evento !== "object" ||
        Array.isArray(evento)
    ) {
        throw new Error("EVENTO_COMMAND_CENTER_INVALIDO");
    }

    // También comprueba que sea serializable y canónico.
    canonico(evento);
    JSON.stringify(evento);
}

function crearAuditoria({ directorio } = {}) {
    if (!directorio) {
        throw new Error("DIRECTORIO_AUDITORIA_REQUERIDO");
    }

    const raiz = path.resolve(directorio);
    fs.mkdirSync(raiz, { recursive: true });

    const archivo = path.join(
        raiz,
        "eventos-command-center.jsonl"
    );

    const bloqueo = path.join(
        raiz,
        "eventos-command-center.lock"
    );

    function leerVerificado() {
        if (!fs.existsSync(archivo)) return [];

        const contenido = fs.readFileSync(archivo, "utf8");

        if (
            contenido.length === 0 ||
            !contenido.endsWith("\n")
        ) {
            throw new Error("AUDITORIA_INCOMPLETA");
        }

        const lineas = contenido.slice(0, -1).split("\n");

        if (lineas.some(linea => linea.length === 0)) {
            throw new Error("AUDITORIA_CON_LINEA_VACIA");
        }

        const eventos = [];
        let anterior = "GENESIS";

        for (let i = 0; i < lineas.length; i++) {
            let registro;

            try {
                registro = JSON.parse(lineas[i]);
            } catch {
                throw new Error(
                    `AUDITORIA_CORRUPTA_LINEA_${i + 1}`
                );
            }

            if (
                !registro ||
                registro.version !== 1 ||
                registro.secuencia !== i + 1 ||
                registro.anterior !== anterior ||
                typeof registro.hash !== "string" ||
                !/^[a-f0-9]{64}$/.test(registro.hash)
            ) {
                throw new Error(
                    `CADENA_AUDITORIA_INVALIDA_LINEA_${i + 1}`
                );
            }

            validarEvento(registro.evento);

            const base = {
                version: registro.version,
                secuencia: registro.secuencia,
                anterior: registro.anterior,
                evento: registro.evento
            };

            const esperado = crypto
                .createHash("sha256")
                .update(canonico(base))
                .digest("hex");

            if (esperado !== registro.hash) {
                throw new Error(
                    `HASH_AUDITORIA_INVALIDO_LINEA_${i + 1}`
                );
            }

            anterior = registro.hash;
            eventos.push(registro.evento);
        }

        return eventos;
    }

    function obtenerUltimoHash() {
        if (!fs.existsSync(archivo)) return "GENESIS";

        const contenido = fs.readFileSync(archivo, "utf8");
        const ultimaLinea = contenido.slice(0, -1).split("\n").pop();
        const registro = JSON.parse(ultimaLinea);

        return registro.hash;
    }

    function transaccion(prepararEvento) {
        if (typeof prepararEvento !== "function") {
            throw new Error("PREPARADOR_DE_EVENTO_INVALIDO");
        }

        let fdBloqueo;

        try {
            fdBloqueo = fs.openSync(bloqueo, "wx", 0o600);
        } catch {
            throw new Error(
                "COMMAND_CENTER_OCUPADO_O_BLOQUEO_EXISTENTE"
            );
        }

        let bloqueoSeguro = false;

        try {
            const eventos = leerVerificado();
            const evento = prepararEvento(eventos);

            if (evento === null || evento === undefined) {
                bloqueoSeguro = true;
                return { eventos, registrado: false };
            }

            validarEvento(evento);

            const anterior = eventos.length
                ? obtenerUltimoHash()
                : "GENESIS";

            const base = {
                version: 1,
                secuencia: eventos.length + 1,
                anterior,
                evento
            };

            const hash = crypto
                .createHash("sha256")
                .update(canonico(base))
                .digest("hex");

            const linea =
                JSON.stringify({ ...base, hash }) + "\n";

            const fdLog = fs.openSync(archivo, "a", 0o600);

            try {
                const bytes = Buffer.from(linea, "utf8");
                const escritos = fs.writeSync(fdLog, bytes);

                if (escritos !== bytes.length) {
                    throw new Error(
                        "ESCRITURA_AUDITORIA_INCOMPLETA"
                    );
                }

                fs.fsyncSync(fdLog);
            } finally {
                fs.closeSync(fdLog);
            }

            bloqueoSeguro = true;

            return {
                eventos: [...eventos, evento],
                registrado: true
            };
        } finally {
            fs.closeSync(fdBloqueo);

            // Si ocurrió un fallo, se conserva el bloqueo.
            // La recuperación debe ser manual y auditada.
            if (bloqueoSeguro) {
                fs.unlinkSync(bloqueo);
            }
        }
    }

    return Object.freeze({
        leerEventos: leerVerificado,
        transaccion,
        obtenerArchivo: () => archivo
    });
}

module.exports = {
    crearAuditoria,
    canonico
};
