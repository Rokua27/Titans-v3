"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const VERSION = 1;
const ESTADOS = Object.freeze({
    INSCRITO: "INSCRITO",
    RETIRADO: "RETIRADO"
});

function validarTexto(valor, maximo) {
    return typeof valor === "string" &&
        valor.trim().length > 0 &&
        valor.trim().length <= maximo;
}

function validarRegistro(registro) {
    if (
        !registro ||
        typeof registro !== "object" ||
        typeof registro.id !== "string" ||
        !/^INS-[a-f0-9]{32}$/.test(registro.id) ||
        !/^TOR-[a-f0-9]{32}$/.test(registro.torneoId || "") ||
        !validarTexto(registro.equipoId, 120) ||
        !validarTexto(registro.nombreEquipo, 120) ||
        !validarTexto(registro.capitanId, 120) ||
        !Array.isArray(registro.titulares) ||
        !Array.isArray(registro.suplentes) ||
        registro.titulares.length < 1 ||
        registro.titulares.length > 20 ||
        registro.suplentes.length > 10 ||
        !Number.isFinite(registro.creadoEn) ||
        !Number.isFinite(registro.actualizadoEn) ||
        !Object.hasOwn(ESTADOS, registro.estado) ||
        !/^\d{5,20}@lid$/.test(registro.creadoPor || "")
    ) {
        throw new Error("INSCRIPCION_INVALIDA");
    }

    const jugadores = [
        ...registro.titulares,
        ...registro.suplentes
    ];

    if (
        jugadores.some(j => !validarTexto(j, 120)) ||
        new Set(jugadores).size !== jugadores.length ||
        !jugadores.includes(registro.capitanId)
    ) {
        throw new Error("PLANTILLA_O_CAPITAN_INVALIDO");
    }
}

function validarAlmacen(datos) {
    if (
        !datos ||
        typeof datos !== "object" ||
        datos.version !== VERSION ||
        !Array.isArray(datos.inscripciones)
    ) {
        throw new Error("ALMACEN_INSCRIPCIONES_INVALIDO");
    }

    const ids = new Set();
    const equipos = new Set();
    const jugadoresActivos = new Set();

    for (const registro of datos.inscripciones) {
        validarRegistro(registro);

        if (ids.has(registro.id)) {
            throw new Error("ID_INSCRIPCION_DUPLICADO");
        }
        ids.add(registro.id);

        const claveEquipo =
            registro.torneoId + ":" + registro.equipoId;

        if (equipos.has(claveEquipo)) {
            throw new Error("EQUIPO_DUPLICADO_EN_TORNEO");
        }
        equipos.add(claveEquipo);

        if (registro.estado === ESTADOS.INSCRITO) {
            for (const jugador of [
                ...registro.titulares,
                ...registro.suplentes
            ]) {
                const claveJugador =
                    registro.torneoId + ":" + jugador;

                if (jugadoresActivos.has(claveJugador)) {
                    throw new Error("JUGADOR_DUPLICADO_EN_TORNEO");
                }
                jugadoresActivos.add(claveJugador);
            }
        }
    }
}

function copiar(valor) {
    return JSON.parse(JSON.stringify(valor));
}

function crearInscripcionesTorneosCommandCenter({
    directorio,
    ownerLid,
    reloj = () => Date.now(),
    generarId = () => crypto.randomUUID().replace(/-/g, "")
} = {}) {
    if (typeof directorio !== "string" || !directorio.trim()) {
        throw new Error("DIRECTORIO_INSCRIPCIONES_REQUERIDO");
    }

    if (!/^\d{5,20}@lid$/.test(ownerLid || "")) {
        throw new Error("PROPIETARIO_INSCRIPCIONES_INVALIDO");
    }

    const raiz = path.resolve(directorio);
    fs.mkdirSync(raiz, { recursive: true });

    const archivo = path.join(raiz, "inscripciones-torneos.json");
    const bloqueo = archivo + ".lock";

    function leer() {
        if (!fs.existsSync(archivo)) {
            return { version: VERSION, inscripciones: [] };
        }

        let datos;
        try {
            datos = JSON.parse(fs.readFileSync(archivo, "utf8"));
        } catch {
            throw new Error("INSCRIPCIONES_CORRUPTAS");
        }

        validarAlmacen(datos);
        return datos;
    }

    function guardar(datos) {
        validarAlmacen(datos);

        const temporal = path.join(
            raiz,
            ".inscripciones-" + crypto.randomUUID() + ".tmp"
        );

        let fd = null;

        try {
            fd = fs.openSync(temporal, "wx", 0o600);
            fs.writeFileSync(fd, JSON.stringify(datos, null, 2), "utf8");
            fs.fsyncSync(fd);
            fs.closeSync(fd);
            fd = null;

            JSON.parse(fs.readFileSync(temporal, "utf8"));
            fs.renameSync(temporal, archivo);

            const fdDir = fs.openSync(raiz, "r");
            try {
                fs.fsyncSync(fdDir);
            } finally {
                fs.closeSync(fdDir);
            }
        } catch (error) {
            if (fd !== null) {
                try { fs.closeSync(fd); } catch {}
            }
            try {
                if (fs.existsSync(temporal)) fs.unlinkSync(temporal);
            } catch {}
            throw error;
        }
    }

    function transaccion(identidad, transformar) {
        if (identidad !== ownerLid) {
            return {
                ok: false,
                motivo: "IDENTIDAD_NO_AUTORIZADA"
            };
        }

        let fd;

        try {
            fd = fs.openSync(bloqueo, "wx", 0o600);
        } catch (error) {
            if (error.code === "EEXIST") {
                return {
                    ok: false,
                    motivo: "INSCRIPCIONES_OCUPADAS_O_BLOQUEADAS"
                };
            }
            throw error;
        }

        let liberar = false;

        try {
            fs.writeFileSync(fd, JSON.stringify({
                pid: process.pid,
                creadoEn: reloj()
            }));
            fs.fsyncSync(fd);

            const datos = leer();
            const resultado = transformar(datos);

            if (resultado && resultado.modificado === true) {
                guardar(datos);
            }

            liberar = true;
            return resultado;
        } finally {
            fs.closeSync(fd);

            if (liberar) {
                fs.unlinkSync(bloqueo);
            }
        }
    }

    function inscribir({
        torneoId,
        equipoId,
        nombreEquipo,
        capitanId,
        titulares,
        suplentes = [],
        maxEquipos,
        identidad
    } = {}) {
        if (
            !/^TOR-[a-f0-9]{32}$/.test(torneoId || "") ||
            !validarTexto(equipoId, 120) ||
            !validarTexto(nombreEquipo, 120) ||
            !validarTexto(capitanId, 120) ||
            !Array.isArray(titulares) ||
            !Array.isArray(suplentes) ||
            titulares.length < 1 ||
            titulares.length > 20 ||
            suplentes.length > 10 ||
            !titulares.includes(capitanId) ||
            [...titulares, ...suplentes].some(
                jugador => !validarTexto(jugador, 120)
            ) ||
            new Set([...titulares, ...suplentes]).size !==
                titulares.length + suplentes.length ||
            (
                maxEquipos !== undefined &&
                (!Number.isInteger(maxEquipos) || maxEquipos < 1)
            )
        ) {
            return {
                ok: false,
                motivo: "DATOS_INSCRIPCION_INVALIDOS"
            };
        }

        return transaccion(identidad, datos => {
            const existentes = datos.inscripciones.filter(
                r => r.torneoId === torneoId
            );

            if (existentes.some(r => r.equipoId === equipoId)) {
                return {
                    ok: false,
                    motivo: "EQUIPO_YA_INSCRITO"
                };
            }

            const activas = existentes.filter(
                r => r.estado === ESTADOS.INSCRITO
            );

            if (
                maxEquipos !== undefined &&
                activas.length >= maxEquipos
            ) {
                return {
                    ok: false,
                    motivo: "CUPO_DE_EQUIPOS_COMPLETO"
                };
            }

            const jugadores = [
                ...titulares,
                ...suplentes
            ];

            for (const jugador of jugadores) {
                if (activas.some(r =>
                    r.titulares.includes(jugador) ||
                    r.suplentes.includes(jugador)
                )) {
                    return {
                        ok: false,
                        motivo: "JUGADOR_YA_INSCRITO_EN_TORNEO"
                    };
                }
            }

            const ahora = reloj();
            const aleatorio = generarId();

            if (
                !Number.isFinite(ahora) ||
                typeof aleatorio !== "string" ||
                !/^[a-f0-9]{32}$/.test(aleatorio)
            ) {
                throw new Error("IDENTIFICADOR_O_RELOJ_INVALIDO");
            }

            const registro = {
                id: "INS-" + aleatorio,
                torneoId,
                equipoId: equipoId.trim(),
                nombreEquipo: nombreEquipo.trim(),
                capitanId: capitanId.trim(),
                titulares: titulares.map(j => j.trim()),
                suplentes: suplentes.map(j => j.trim()),
                estado: ESTADOS.INSCRITO,
                creadoEn: ahora,
                actualizadoEn: ahora,
                creadoPor: identidad
            };

            datos.inscripciones.push(registro);

            return {
                ok: true,
                modificado: true,
                inscripcion: copiar(registro)
            };
        });
    }

    function retirar({ id, identidad } = {}) {
        if (
            typeof id !== "string" ||
            !/^INS-[a-f0-9]{32}$/.test(id)
        ) {
            return {
                ok: false,
                motivo: "ID_INSCRIPCION_INVALIDO"
            };
        }

        return transaccion(identidad, datos => {
            const registro = datos.inscripciones.find(r => r.id === id);

            if (!registro) {
                return {
                    ok: false,
                    motivo: "INSCRIPCION_NO_EXISTE"
                };
            }

            if (registro.estado !== ESTADOS.INSCRITO) {
                return {
                    ok: false,
                    motivo: "INSCRIPCION_NO_ACTIVA"
                };
            }

            const ahora = reloj();
            if (!Number.isFinite(ahora)) {
                throw new Error("RELOJ_NO_VALIDO");
            }

            registro.estado = ESTADOS.RETIRADO;
            registro.actualizadoEn = ahora;

            return {
                ok: true,
                modificado: true,
                inscripcion: copiar(registro)
            };
        });
    }

    function listar({ torneoId, incluirRetirados = true } = {}) {
        if (!/^TOR-[a-f0-9]{32}$/.test(torneoId || "")) {
            throw new Error("TORNEO_ID_INVALIDO");
        }

        return leer().inscripciones
            .filter(r =>
                r.torneoId === torneoId &&
                (incluirRetirados || r.estado === ESTADOS.INSCRITO)
            )
            .map(copiar);
    }

    function obtener(id) {
        const registro = leer().inscripciones.find(r => r.id === id);
        return registro ? copiar(registro) : null;
    }

    return Object.freeze({
        inscribir,
        retirar,
        listar,
        obtener,
        obtenerRuta: () => archivo
    });
}

module.exports = {
    crearInscripcionesTorneosCommandCenter,
    ESTADOS_INSCRIPCION: ESTADOS
};
