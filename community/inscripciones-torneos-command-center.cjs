"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { canonico } = require("./auditoria-command-center.cjs");

const VERSION = 2;
const MAX_OPERACIONES = 10000;

const ESTADOS = Object.freeze({
    INSCRITO: "INSCRITO",
    RETIRADO: "RETIRADO"
});

function copiar(valor) {
    return JSON.parse(JSON.stringify(valor));
}

function validarTexto(valor, maximo) {
    return typeof valor === "string" &&
        valor.trim().length > 0 &&
        valor.trim().length <= maximo;
}

function hash(valor) {
    return crypto.createHash("sha256")
        .update(canonico(valor), "utf8")
        .digest("hex");
}

function reglasValidas(reglas) {
    return Boolean(
        reglas &&
        typeof reglas === "object" &&
        !Array.isArray(reglas) &&
        Object.keys(reglas).length === 4 &&
        Number.isInteger(reglas.maxEquipos) &&
        reglas.maxEquipos >= 1 &&
        reglas.maxEquipos <= 1000 &&
        Number.isInteger(reglas.titularesPorEquipo) &&
        reglas.titularesPorEquipo >= 1 &&
        reglas.titularesPorEquipo <= 20 &&
        Number.isInteger(reglas.suplentesMaximos) &&
        reglas.suplentesMaximos >= 0 &&
        reglas.suplentesMaximos <= 10 &&
        typeof reglas.inscripcionesAbiertas === "boolean"
    );
}

function validarRegistro(registro) {
    if (
        !registro ||
        typeof registro !== "object" ||
        Array.isArray(registro) ||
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

    const jugadores = [...registro.titulares, ...registro.suplentes];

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
        Array.isArray(datos) ||
        datos.version !== VERSION ||
        !Array.isArray(datos.inscripciones) ||
        !Array.isArray(datos.operaciones)
    ) {
        throw new Error("ALMACEN_INSCRIPCIONES_INVALIDO");
    }

    const ids = new Set();
    const equipos = new Set();
    const jugadoresActivos = new Set();
    const operaciones = new Set();

    for (const registro of datos.inscripciones) {
        validarRegistro(registro);

        if (ids.has(registro.id)) {
            throw new Error("ID_INSCRIPCION_DUPLICADO");
        }
        ids.add(registro.id);

        const claveEquipo = registro.torneoId + ":" + registro.equipoId;
        if (equipos.has(claveEquipo)) {
            throw new Error("EQUIPO_DUPLICADO_EN_TORNEO");
        }
        equipos.add(claveEquipo);

        if (registro.estado === ESTADOS.INSCRITO) {
            for (const jugador of [
                ...registro.titulares,
                ...registro.suplentes
            ]) {
                const clave = registro.torneoId + ":" + jugador;
                if (jugadoresActivos.has(clave)) {
                    throw new Error("JUGADOR_DUPLICADO_EN_TORNEO");
                }
                jugadoresActivos.add(clave);
            }
        }
    }

    if (datos.operaciones.length > MAX_OPERACIONES) {
        throw new Error("LIMITE_RECIBOS_OPERACION_EXCEDIDO");
    }

    for (const recibo of datos.operaciones) {
        if (
            !recibo ||
            typeof recibo !== "object" ||
            Array.isArray(recibo) ||
            !/^[a-f0-9]{32}$/.test(recibo.operacionId || "") ||
            !["INSCRIBIR", "RETIRAR"].includes(recibo.tipo) ||
            !/^[a-f0-9]{64}$/.test(recibo.huellaSolicitud || "") ||
            !Number.isFinite(recibo.registradoEn) ||
            !recibo.resultado ||
            typeof recibo.resultado !== "object" ||
            recibo.resultado.ok !== true ||
            operaciones.has(recibo.operacionId)
        ) {
            throw new Error("RECIBO_OPERACION_INVALIDO");
        }
        operaciones.add(recibo.operacionId);
    }
}

function crearInscripcionesTorneosCommandCenter({
    directorio,
    ownerLid,
    catalogoTorneos,
    reloj = () => Date.now(),
    generarId = () => crypto.randomUUID().replace(/-/g, "")
} = {}) {
    if (typeof directorio !== "string" || !directorio.trim()) {
        throw new Error("DIRECTORIO_INSCRIPCIONES_REQUERIDO");
    }

    if (!/^\d{5,20}@lid$/.test(ownerLid || "")) {
        throw new Error("PROPIETARIO_INSCRIPCIONES_INVALIDO");
    }

    if (
        !catalogoTorneos ||
        typeof catalogoTorneos.obtener !== "function" ||
        typeof catalogoTorneos.obtenerHuellaTorneo !== "function"
    ) {
        throw new Error("CATALOGO_TORNEOS_REQUERIDO");
    }

    const raiz = path.resolve(directorio);
    fs.mkdirSync(raiz, { recursive: true });

    const archivo = path.join(raiz, "inscripciones-torneos.json");
    const bloqueo = archivo + ".lock";

    function leer() {
        if (!fs.existsSync(archivo)) {
            return {
                version: VERSION,
                inscripciones: [],
                operaciones: []
            };
        }

        let datos;
        try {
            datos = JSON.parse(fs.readFileSync(archivo, "utf8"));
        } catch {
            throw new Error("INSCRIPCIONES_CORRUPTAS");
        }

        // Migración compatible y conservadora desde la versión anterior.
        if (
            datos &&
            datos.version === 1 &&
            Array.isArray(datos.inscripciones) &&
            datos.operaciones === undefined
        ) {
            const migrado = {
                version: VERSION,
                inscripciones: datos.inscripciones,
                operaciones: []
            };
            validarAlmacen(migrado);
            return migrado;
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

    function consultarCatalogo(torneoId) {
        let torneo;
        let huella;

        try {
            torneo = catalogoTorneos.obtener(torneoId);
            huella = catalogoTorneos.obtenerHuellaTorneo(torneoId);
        } catch {
            throw new Error("CATALOGO_NO_VERIFICABLE");
        }

        if (!torneo) {
            throw new Error("TORNEO_NO_EXISTE");
        }

        if (
            !huella ||
            huella.disponible !== true ||
            !/^[a-f0-9]{64}$/.test(huella.huella || "")
        ) {
            throw new Error("TORNEO_NO_VERIFICABLE");
        }

        return { torneo, huella: huella.huella };
    }

    function huellaTorneoDesde(datos, torneoId) {
        const consulta = consultarCatalogo(torneoId);
        const inscripciones = datos.inscripciones
            .filter(r => r.torneoId === torneoId)
            .sort((a, b) => a.id.localeCompare(b.id));

        return hash({
            torneoId,
            huellaCatalogo: consulta.huella,
            inscripciones
        });
    }

    function obtenerHuellaTorneo(torneoId) {
        if (!/^TOR-[a-f0-9]{32}$/.test(torneoId || "")) {
            return { disponible: false, motivo: "ID_TORNEO_INVALIDO" };
        }

        try {
            const datos = leer();
            return {
                disponible: true,
                huella: huellaTorneoDesde(datos, torneoId)
            };
        } catch (error) {
            return {
                disponible: false,
                motivo: error.message || "TORNEO_NO_VERIFICABLE"
            };
        }
    }

    function validarTorneoAbierto(torneoId) {
        const { torneo } = consultarCatalogo(torneoId);

        if (torneo.estado !== "ACTIVO") {
            return { ok: false, motivo: "TORNEO_NO_ACTIVO" };
        }

        if (!reglasValidas(torneo.reglasInscripcion)) {
            return { ok: false, motivo: "REGLAS_INSCRIPCION_NO_CONFIGURADAS" };
        }

        if (torneo.reglasInscripcion.inscripcionesAbiertas !== true) {
            return { ok: false, motivo: "INSCRIPCIONES_CERRADAS" };
        }

        return { ok: true, reglas: torneo.reglasInscripcion };
    }

    function transaccion(identidad, transformar) {
        if (identidad !== ownerLid) {
            return { ok: false, motivo: "IDENTIDAD_NO_AUTORIZADA" };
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
            if (liberar) fs.unlinkSync(bloqueo);
        }
    }

    function validarOperacion(operacionId, huellaEsperada) {
        return (
            typeof operacionId === "string" &&
            /^[a-f0-9]{32}$/.test(operacionId) &&
            typeof huellaEsperada === "string" &&
            /^[a-f0-9]{64}$/.test(huellaEsperada)
        );
    }

    function buscarRecibo(datos, operacionId, tipo, huellaSolicitud) {
        const anterior = datos.operaciones.find(
            r => r.operacionId === operacionId
        );

        if (!anterior) return null;

        if (
            anterior.tipo !== tipo ||
            anterior.huellaSolicitud !== huellaSolicitud
        ) {
            return {
                ok: false,
                motivo: "OPERACION_ID_REUTILIZADO"
            };
        }

        return {
            ...copiar(anterior.resultado),
            duplicada: true,
            modificado: false
        };
    }

    function guardarRecibo(datos, operacionId, tipo, huellaSolicitud, resultado) {
        if (datos.operaciones.length >= MAX_OPERACIONES) {
            throw new Error("LIMITE_RECIBOS_OPERACION_EXCEDIDO");
        }

        const ahora = reloj();
        if (!Number.isFinite(ahora)) {
            throw new Error("RELOJ_NO_VALIDO");
        }

        datos.operaciones.push({
            operacionId,
            tipo,
            huellaSolicitud,
            registradoEn: ahora,
            resultado: copiar(resultado)
        });
    }

    function inscribir({
        torneoId,
        equipoId,
        nombreEquipo,
        capitanId,
        titulares,
        suplentes = [],
        operacionId,
        huellaEsperada,
        identidad
    } = {}) {
        if (
            !/^TOR-[a-f0-9]{32}$/.test(torneoId || "") ||
            !validarTexto(equipoId, 120) ||
            !validarTexto(nombreEquipo, 120) ||
            !validarTexto(capitanId, 120) ||
            !Array.isArray(titulares) ||
            !Array.isArray(suplentes) ||
            !titulares.every(j => validarTexto(j, 120)) ||
            !suplentes.every(j => validarTexto(j, 120)) ||
            !titulares.includes(capitanId) ||
            new Set([...titulares, ...suplentes]).size !==
                titulares.length + suplentes.length ||
            !validarOperacion(operacionId, huellaEsperada)
        ) {
            return { ok: false, motivo: "DATOS_INSCRIPCION_INVALIDOS" };
        }

        const solicitud = {
            torneoId,
            equipoId: equipoId.trim(),
            nombreEquipo: nombreEquipo.trim(),
            capitanId: capitanId.trim(),
            titulares: titulares.map(j => j.trim()),
            suplentes: suplentes.map(j => j.trim())
        };
        const huellaSolicitud = hash(solicitud);

        return transaccion(identidad, datos => {
            const recibo = buscarRecibo(
                datos, operacionId, "INSCRIBIR", huellaSolicitud
            );
            if (recibo) return recibo;

            const estado = validarTorneoAbierto(torneoId);
            if (!estado.ok) return estado;

            const reglas = estado.reglas;

            if (
                solicitud.titulares.length !== reglas.titularesPorEquipo ||
                solicitud.suplentes.length > reglas.suplentesMaximos
            ) {
                return {
                    ok: false,
                    motivo: "PLANTILLA_NO_CUMPLE_REGLAS"
                };
            }

            const huellaActual = huellaTorneoDesde(datos, torneoId);
            if (huellaActual !== huellaEsperada) {
                return { ok: false, motivo: "ESTADO_TORNEO_CAMBIO" };
            }

            const existentes = datos.inscripciones.filter(
                r => r.torneoId === torneoId
            );

            if (existentes.some(r => r.equipoId === solicitud.equipoId)) {
                return { ok: false, motivo: "EQUIPO_YA_INSCRITO" };
            }

            const activas = existentes.filter(
                r => r.estado === ESTADOS.INSCRITO
            );

            if (activas.length >= reglas.maxEquipos) {
                return { ok: false, motivo: "CUPO_DE_EQUIPOS_COMPLETO" };
            }

            const jugadores = [...solicitud.titulares, ...solicitud.suplentes];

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

            // Revalidar catálogo antes de persistir.
            const estadoFinal = validarTorneoAbierto(torneoId);
            if (!estadoFinal.ok) return estadoFinal;

            if (
                huellaTorneoDesde(datos, torneoId) !== huellaEsperada
            ) {
                return { ok: false, motivo: "ESTADO_TORNEO_CAMBIO" };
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
                equipoId: solicitud.equipoId,
                nombreEquipo: solicitud.nombreEquipo,
                capitanId: solicitud.capitanId,
                titulares: solicitud.titulares,
                suplentes: solicitud.suplentes,
                estado: ESTADOS.INSCRITO,
                creadoEn: ahora,
                actualizadoEn: ahora,
                creadoPor: identidad
            };

            datos.inscripciones.push(registro);

            const resultado = {
                ok: true,
                inscripcion: copiar(registro)
            };

            guardarRecibo(
                datos, operacionId, "INSCRIBIR", huellaSolicitud, resultado
            );

            return { ...resultado, modificado: true };
        });
    }

    function retirar({
        id,
        operacionId,
        huellaEsperada,
        identidad
    } = {}) {
        if (
            typeof id !== "string" ||
            !/^INS-[a-f0-9]{32}$/.test(id) ||
            !validarOperacion(operacionId, huellaEsperada)
        ) {
            return { ok: false, motivo: "DATOS_RETIRO_INVALIDOS" };
        }

        const solicitud = { id };
        const huellaSolicitud = hash(solicitud);

        return transaccion(identidad, datos => {
            const recibo = buscarRecibo(
                datos, operacionId, "RETIRAR", huellaSolicitud
            );
            if (recibo) return recibo;

            const registro = datos.inscripciones.find(r => r.id === id);
            if (!registro) {
                return { ok: false, motivo: "INSCRIPCION_NO_EXISTE" };
            }

            if (registro.estado !== ESTADOS.INSCRITO) {
                return { ok: false, motivo: "INSCRIPCION_NO_ACTIVA" };
            }

            if (
                huellaTorneoDesde(datos, registro.torneoId) !== huellaEsperada
            ) {
                return { ok: false, motivo: "ESTADO_TORNEO_CAMBIO" };
            }

            const ahora = reloj();
            if (!Number.isFinite(ahora)) {
                throw new Error("RELOJ_NO_VALIDO");
            }

            registro.estado = ESTADOS.RETIRADO;
            registro.actualizadoEn = ahora;

            const resultado = {
                ok: true,
                inscripcion: copiar(registro)
            };

            guardarRecibo(
                datos, operacionId, "RETIRAR", huellaSolicitud, resultado
            );

            return { ...resultado, modificado: true };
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
        obtenerHuellaTorneo,
        obtenerRuta: () => archivo
    });
}

module.exports = {
    crearInscripcionesTorneosCommandCenter,
    ESTADOS_INSCRIPCION: ESTADOS
};
