"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { canonico } = require("./auditoria-command-center.cjs");

const VERSION = 1;

const TRANSICIONES = Object.freeze({
    BORRADOR: new Set(["ACTIVO", "ARCHIVADO"]),
    ACTIVO: new Set(["FINALIZADO"]),
    FINALIZADO: new Set(["ARCHIVADO"]),
    ARCHIVADO: new Set()
});

function copiar(valor) {
    return JSON.parse(JSON.stringify(valor));
}

    function reglasInscripcionValidas(reglas) {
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

function validarCatalogo(datos) {
    if (
        !datos ||
        typeof datos !== "object" ||
        Array.isArray(datos) ||
        datos.version !== VERSION ||
        !Array.isArray(datos.torneos)
    ) {
        throw new Error("CATALOGO_TORNEOS_INVALIDO");
    }

    if (datos.operaciones !== undefined) {
        if (!Array.isArray(datos.operaciones)) {
            throw new Error("RECIBOS_OPERACION_INVALIDOS");
        }

        const operaciones = new Set();

        for (const recibo of datos.operaciones) {
            if (
                !recibo ||
                typeof recibo !== "object" ||
                !/^[a-f0-9]{32}$/.test(recibo.operacionId || "") ||
                !["CREAR_TORNEO", "CAMBIAR_ESTADO", "MODIFICAR_TORNEO", "ARCHIVAR_TORNEO", "CONFIGURAR_REGLAS_INSCRIPCION"].includes(recibo.tipo) ||
                !/^[a-f0-9]{64}$/.test(recibo.huellaSolicitud || "") ||
                !Number.isFinite(recibo.registradoEn) ||
                !recibo.resultado ||
                recibo.resultado.ok !== true ||
                !recibo.resultado.torneo ||
                typeof recibo.resultado.torneo.id !== "string" ||
                operaciones.has(recibo.operacionId)
            ) {
                throw new Error("RECIBO_OPERACION_INVALIDO");
            }

            operaciones.add(recibo.operacionId);
        }
    }

    const ids = new Set();

    function registroValido(torneo) {
        return Boolean(
            torneo &&
            typeof torneo === "object" &&
            !Array.isArray(torneo) &&
            typeof torneo.id === "string" &&
            /^TOR-[a-f0-9]{32}$/.test(torneo.id) &&
            typeof torneo.nombre === "string" &&
            torneo.nombre.trim() &&
            torneo.nombre.length <= 120 &&
            typeof torneo.juego === "string" &&
            torneo.juego.trim() &&
            torneo.juego.length <= 80 &&
            Object.hasOwn(TRANSICIONES, torneo.estado) &&
            Number.isFinite(torneo.creadoEn) &&
            Number.isFinite(torneo.actualizadoEn) &&
            /^\d{5,20}@lid$/.test(torneo.creadoPor || "")
        );
    }

    for (const torneo of datos.torneos) {
        if (
            torneo &&
            torneo.reglasInscripcion !== undefined &&
            !reglasInscripcionValidas(torneo.reglasInscripcion)
        ) {
            throw new Error("REGLAS_INSCRIPCION_INVALIDAS");
        }
        if (!registroValido(torneo) || ids.has(torneo.id)) {
            throw new Error("REGISTRO_TORNEO_INVALIDO");
        }

        ids.add(torneo.id);
    }

    if (datos.operaciones !== undefined) {
        const operaciones = new Set();

        for (const recibo of datos.operaciones) {
            if (
                !recibo ||
                typeof recibo !== "object" ||
                Array.isArray(recibo) ||
                !/^[a-f0-9]{32}$/.test(recibo.operacionId || "") ||
                !["CREAR_TORNEO", "CAMBIAR_ESTADO", "MODIFICAR_TORNEO", "ARCHIVAR_TORNEO", "CONFIGURAR_REGLAS_INSCRIPCION"].includes(recibo.tipo) ||
                !/^[a-f0-9]{64}$/.test(recibo.huellaSolicitud || "") ||
                !Number.isFinite(recibo.registradoEn) ||
                !recibo.resultado ||
                typeof recibo.resultado !== "object" ||
                Array.isArray(recibo.resultado) ||
                recibo.resultado.ok !== true ||
                !registroValido(recibo.resultado.torneo) ||
                !ids.has(recibo.resultado.torneo.id) ||
                operaciones.has(recibo.operacionId)
            ) {
                throw new Error("RECIBO_OPERACION_INVALIDO");
            }

            operaciones.add(recibo.operacionId);
        }
    }

    if (datos.torneos.filter(t => t.estado === "ACTIVO").length > 1) {
        throw new Error("MULTIPLES_TORNEOS_ACTIVOS");
    }
}

function crearCatalogoTorneosCommandCenter({
    directorio,
    ownerLid,
    reloj = () => Date.now(),
    generarId = () => crypto.randomUUID().replace(/-/g, "")
} = {}) {
    if (typeof directorio !== "string" || !directorio.trim()) {
        throw new Error("DIRECTORIO_CATALOGO_REQUERIDO");
    }

    if (!/^\d{5,20}@lid$/.test(ownerLid || "")) {
        throw new Error("PROPIETARIO_CATALOGO_INVALIDO");
    }

    const raiz = path.resolve(directorio);
    const archivo = path.join(raiz, "catalogo-torneos.json");
    const bloqueo = archivo + ".lock";

    fs.mkdirSync(raiz, { recursive: true });

    function leer() {
        if (!fs.existsSync(archivo)) {
            return { version: VERSION, torneos: [] };
        }

        let datos;
        try {
            datos = JSON.parse(fs.readFileSync(archivo, "utf8"));
        } catch {
            throw new Error("CATALOGO_TORNEOS_CORRUPTO");
        }

        validarCatalogo(datos);
        return datos;
    }

    function guardarAtomico(datos) {
        validarCatalogo(datos);

        const temporal = path.join(
            raiz,
            ".catalogo-torneos-" + crypto.randomUUID() + ".tmp"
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

    function transaccion(identidad, transformar, operacion = null) {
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
                    motivo: "CATALOGO_OCUPADO_O_BLOQUEO_EXISTENTE"
                };
            }
            throw error;
        }

        let liberarBloqueo = false;

        try {
            fs.writeFileSync(fd, JSON.stringify({
                pid: process.pid,
                creadoEn: reloj()
            }));
            fs.fsyncSync(fd);

            const datos = leer();

            if (operacion) {
                const recibos = datos.operaciones || [];
                const existente = recibos.find(
                    r => r.operacionId === operacion.operacionId
                );

                if (existente) {
                    if (
                        existente.tipo !== operacion.tipo ||
                        existente.huellaSolicitud !== operacion.huellaSolicitud
                    ) {
                        liberarBloqueo = true;
                        return {
                            ok: false,
                            motivo: "OPERACION_ID_REUTILIZADO"
                        };
                    }

                    liberarBloqueo = true;
                    return {
                        ...copiar(existente.resultado),
                        duplicada: true
                    };
                }
            }

            const resultado = transformar(datos);

            if (resultado && resultado.modificado === true) {
                if (operacion) {
                    if (!Array.isArray(datos.operaciones)) {
                        datos.operaciones = [];
                    }

                    const resultadoRecibo = copiar(resultado);
                    delete resultadoRecibo.modificado;
                    delete resultadoRecibo.duplicada;

                    datos.operaciones.push({
                        operacionId: operacion.operacionId,
                        tipo: operacion.tipo,
                        huellaSolicitud: operacion.huellaSolicitud,
                        registradoEn: reloj(),
                        resultado: resultadoRecibo
                    });
                }

                guardarAtomico(datos);
            }

            liberarBloqueo = true;
            return resultado;
        } finally {
            fs.closeSync(fd);

            // Si ocurre un fallo inesperado, se conserva el bloqueo
            // para impedir escrituras hasta una revisión manual.
            if (liberarBloqueo) {
                fs.unlinkSync(bloqueo);
            }
        }
    }

    function crear({
        nombre,
        juego,
        identidad,
        operacionId
    } = {}) {
        if (
            typeof nombre !== "string" ||
            !nombre.trim() ||
            nombre.trim().length > 120 ||
            typeof juego !== "string" ||
            !juego.trim() ||
            juego.trim().length > 80
        ) {
            return { ok: false, motivo: "DATOS_TORNEO_INVALIDOS" };
        }

        if (
            operacionId !== undefined &&
            (typeof operacionId !== "string" ||
                !/^[a-f0-9]{32}$/.test(operacionId))
        ) {
            return { ok: false, motivo: "OPERACION_ID_INVALIDO" };
        }

        const solicitud = {
            nombre: nombre.trim(),
            juego: juego.trim()
        };

        const operacion = operacionId === undefined ? null : {
            operacionId,
            tipo: "CREAR_TORNEO",
            huellaSolicitud: crypto.createHash("sha256")
                .update(canonico(solicitud), "utf8")
                .digest("hex")
        };

        return transaccion(identidad, datos => {
            const ahora = reloj();
            const aleatorio = generarId();

            if (
                !Number.isFinite(ahora) ||
                typeof aleatorio !== "string" ||
                !/^[a-f0-9]{32}$/.test(aleatorio)
            ) {
                throw new Error("IDENTIFICADOR_O_RELOJ_INVALIDO");
            }

            const id = "TOR-" + aleatorio;

            if (datos.torneos.some(t => t.id === id)) {
                return { ok: false, motivo: "ID_TORNEO_DUPLICADO" };
            }

            const torneo = {
                id,
                nombre: solicitud.nombre,
                juego: solicitud.juego,
                estado: "BORRADOR",
                creadoEn: ahora,
                actualizadoEn: ahora,
                creadoPor: identidad
            };

            datos.torneos.push(torneo);

            return {
                ok: true,
                modificado: true,
                torneo: copiar(torneo)
            };
        }, operacion);
    }

    function cambiarEstado({
        id,
        estado,
        identidad,
        operacionId,
        huellaEsperada
    } = {}) {
        if (
            typeof id !== "string" ||
            !/^TOR-[a-f0-9]{32}$/.test(id) ||
            !Object.hasOwn(TRANSICIONES, estado)
        ) {
            return { ok: false, motivo: "SOLICITUD_ESTADO_INVALIDA" };
        }

        if (
            operacionId !== undefined &&
            (typeof operacionId !== "string" ||
                !/^[a-f0-9]{32}$/.test(operacionId))
        ) {
            return { ok: false, motivo: "OPERACION_ID_INVALIDO" };
        }

        if (
            huellaEsperada !== undefined &&
            (
                operacionId === undefined ||
                typeof huellaEsperada !== "string" ||
                !/^[a-f0-9]{64}$/.test(huellaEsperada)
            )
        ) {
            return { ok: false, motivo: "HUELLA_ESPERADA_INVALIDA" };
        }

        const solicitud = {
            id,
            estado,
            ...(huellaEsperada !== undefined ? { huellaEsperada } : {})
        };

        const operacion = operacionId === undefined ? null : {
            operacionId,
            tipo: "CAMBIAR_ESTADO",
            huellaSolicitud: crypto.createHash("sha256")
                .update(canonico(solicitud), "utf8")
                .digest("hex")
        };

        return transaccion(identidad, datos => {
            const torneo = datos.torneos.find(t => t.id === id);

            if (!torneo) {
                return { ok: false, motivo: "TORNEO_NO_EXISTE" };
            }

            if (huellaEsperada !== undefined) {
                const huellaActual = crypto.createHash("sha256")
                    .update(canonico(torneo), "utf8")
                    .digest("hex");

                if (huellaActual !== huellaEsperada) {
                    return { ok: false, motivo: "ESTADO_TORNEO_CAMBIO" };
                }
            }

            if (!TRANSICIONES[torneo.estado].has(estado)) {
                return {
                    ok: false,
                    motivo: "TRANSICION_NO_PERMITIDA",
                    estadoActual: torneo.estado
                };
            }

            if (
                estado === "ACTIVO" &&
                datos.torneos.some(t => t.estado === "ACTIVO")
            ) {
                return {
                    ok: false,
                    motivo: "YA_EXISTE_UN_TORNEO_ACTIVO"
                };
            }

            const ahora = reloj();
            if (!Number.isFinite(ahora)) {
                throw new Error("RELOJ_NO_VALIDO");
            }

            torneo.estado = estado;
            torneo.actualizadoEn = ahora;

            return {
                ok: true,
                modificado: true,
                torneo: copiar(torneo)
            };
        }, operacion);
    }

    function modificar({
        id,
        nombre,
        juego,
        identidad,
        operacionId,
        huellaEsperada
    } = {}) {
        if (
            typeof id !== "string" ||
            !/^TOR-[a-f0-9]{32}$/.test(id)
        ) {
            return { ok: false, motivo: "ID_TORNEO_INVALIDO" };
        }

        const cambios = {};
        if (nombre !== undefined) {
            if (
                typeof nombre !== "string" ||
                !nombre.trim() ||
                nombre.trim().length > 120
            ) {
                return { ok: false, motivo: "NOMBRE_TORNEO_INVALIDO" };
            }
            cambios.nombre = nombre.trim();
        }

        if (juego !== undefined) {
            if (
                typeof juego !== "string" ||
                !juego.trim() ||
                juego.trim().length > 80
            ) {
                return { ok: false, motivo: "JUEGO_TORNEO_INVALIDO" };
            }
            cambios.juego = juego.trim();
        }

        if (Object.keys(cambios).length === 0) {
            return { ok: false, motivo: "CAMBIOS_TORNEO_VACIOS" };
        }

        if (
            operacionId !== undefined &&
            (typeof operacionId !== "string" ||
                !/^[a-f0-9]{32}$/.test(operacionId))
        ) {
            return { ok: false, motivo: "OPERACION_ID_INVALIDO" };
        }

        if (
            operacionId !== undefined &&
            !/^[a-f0-9]{64}$/.test(huellaEsperada || "")
        ) {
            return { ok: false, motivo: "HUELLA_ESPERADA_INVALIDA" };
        }

        const solicitud = {
            id,
            cambios,
            ...(operacionId !== undefined ? { huellaEsperada } : {})
        };
        const operacion = operacionId === undefined ? null : {
            operacionId,
            tipo: "MODIFICAR_TORNEO",
            huellaSolicitud: crypto.createHash("sha256")
                .update(canonico(solicitud), "utf8")
                .digest("hex")
        };

        return transaccion(identidad, datos => {
            const torneo = datos.torneos.find(t => t.id === id);

            if (!torneo) {
                return { ok: false, motivo: "TORNEO_NO_EXISTE" };
            }

            if (torneo.estado !== "BORRADOR") {
                return {
                    ok: false,
                    motivo: "TORNEO_NO_MODIFICABLE",
                    estadoActual: torneo.estado
                };
            }

            if (operacionId !== undefined) {
                const huellaActual = crypto
                    .createHash("sha256")
                    .update(canonico(torneo), "utf8")
                    .digest("hex");

                if (huellaActual !== huellaEsperada) {
                    return {
                        ok: false,
                        motivo: "ESTADO_TORNEO_CAMBIO"
                    };
                }
            }

            const ahora = reloj();
            if (!Number.isFinite(ahora)) {
                throw new Error("RELOJ_NO_VALIDO");
            }

            Object.assign(torneo, cambios);
            torneo.actualizadoEn = ahora;

            return {
                ok: true,
                modificado: true,
                torneo: copiar(torneo)
            };
        }, operacion);
    }

    function archivar({
        id,
        identidad,
        operacionId,
        huellaEsperada
    } = {}) {
        if (typeof id !== "string" || !/^TOR-[a-f0-9]{32}$/.test(id)) {
            return { ok: false, motivo: "ID_TORNEO_INVALIDO" };
        }

        if (operacionId !== undefined &&
            (typeof operacionId !== "string" || !/^[a-f0-9]{32}$/.test(operacionId))) {
            return { ok: false, motivo: "OPERACION_ID_INVALIDO" };
        }

        if (operacionId !== undefined && !/^[a-f0-9]{64}$/.test(huellaEsperada || "")) {
            return { ok: false, motivo: "HUELLA_ESPERADA_INVALIDA" };
        }

        const solicitud = {
            id,
            ...(operacionId !== undefined ? { huellaEsperada } : {})
        };
        const operacion = operacionId === undefined ? null : {
            operacionId,
            tipo: "ARCHIVAR_TORNEO",
            huellaSolicitud: crypto.createHash("sha256")
                .update(canonico(solicitud), "utf8")
                .digest("hex")
        };

        return transaccion(identidad, datos => {
            const torneo = datos.torneos.find(t => t.id === id);
            if (!torneo) return { ok: false, motivo: "TORNEO_NO_EXISTE" };

            if (!["BORRADOR", "FINALIZADO"].includes(torneo.estado)) {
                return {
                    ok: false,
                    motivo: torneo.estado === "ACTIVO"
                        ? "TORNEO_ACTIVO_NO_ARCHIVABLE"
                        : "TORNEO_YA_ARCHIVADO",
                    estadoActual: torneo.estado
                };
            }

            if (operacionId !== undefined) {
                const huellaActual = crypto.createHash("sha256")
                    .update(canonico(torneo), "utf8")
                    .digest("hex");
                if (huellaActual !== huellaEsperada) {
                    return { ok: false, motivo: "ESTADO_TORNEO_CAMBIO" };
                }
            }

            const ahora = reloj();
            if (!Number.isFinite(ahora)) throw new Error("RELOJ_NO_VALIDO");

            torneo.estado = "ARCHIVADO";
            torneo.actualizadoEn = ahora;

            return { ok: true, modificado: true, torneo: copiar(torneo) };
        }, operacion);
    }


    function configurarReglasInscripcion({
        id,
        reglas,
        identidad,
        operacionId,
        huellaEsperada
    } = {}) {
        if (typeof id !== "string" || !/^TOR-[a-f0-9]{32}$/.test(id)) {
            return { ok: false, motivo: "ID_TORNEO_INVALIDO" };
        }

        if (!reglasInscripcionValidas(reglas)) {
            return { ok: false, motivo: "REGLAS_INSCRIPCION_INVALIDAS" };
        }

        if (
            typeof operacionId !== "string" ||
            !/^[a-f0-9]{32}$/.test(operacionId)
        ) {
            return { ok: false, motivo: "OPERACION_ID_INVALIDO" };
        }

        if (!/^[a-f0-9]{64}$/.test(huellaEsperada || "")) {
            return { ok: false, motivo: "HUELLA_ESPERADA_INVALIDA" };
        }

        const reglasNormalizadas = {
            maxEquipos: reglas.maxEquipos,
            titularesPorEquipo: reglas.titularesPorEquipo,
            suplentesMaximos: reglas.suplentesMaximos,
            inscripcionesAbiertas: reglas.inscripcionesAbiertas
        };

        const solicitud = {
            id,
            reglas: reglasNormalizadas,
            huellaEsperada
        };

        const operacion = {
            operacionId,
            tipo: "CONFIGURAR_REGLAS_INSCRIPCION",
            huellaSolicitud: crypto.createHash("sha256")
                .update(canonico(solicitud), "utf8")
                .digest("hex")
        };

        return transaccion(identidad, datos => {
            const torneo = datos.torneos.find(t => t.id === id);

            if (!torneo) {
                return { ok: false, motivo: "TORNEO_NO_EXISTE" };
            }

            if (torneo.estado !== "BORRADOR") {
                return {
                    ok: false,
                    motivo: "TORNEO_NO_CONFIGURABLE",
                    estadoActual: torneo.estado
                };
            }

            const huellaActual = crypto.createHash("sha256")
                .update(canonico(torneo), "utf8")
                .digest("hex");

            if (huellaActual !== huellaEsperada) {
                return { ok: false, motivo: "ESTADO_TORNEO_CAMBIO" };
            }

            const ahora = reloj();
            if (!Number.isFinite(ahora)) {
                throw new Error("RELOJ_NO_VALIDO");
            }

            torneo.reglasInscripcion = reglasNormalizadas;
            torneo.actualizadoEn = ahora;

            return {
                ok: true,
                modificado: true,
                torneo: copiar(torneo)
            };
        }, operacion);
    }

    function obtenerHuellaTorneo(id) {
        try {
            if (
                typeof id !== "string" ||
                !/^TOR-[a-f0-9]{32}$/.test(id)
            ) {
                return { disponible: false, motivo: "ID_TORNEO_INVALIDO" };
            }

            const torneo = leer().torneos.find(t => t.id === id);
            if (!torneo) {
                return { disponible: false, motivo: "TORNEO_NO_EXISTE" };
            }

            const huella = crypto
                .createHash("sha256")
                .update(canonico(torneo), "utf8")
                .digest("hex");

            return { disponible: true, huella };
        } catch {
            return {
                disponible: false,
                motivo: "TORNEO_NO_VERIFICABLE"
            };
        }
    }

    function obtener(id) {
        const torneo = leer().torneos.find(t => t.id === id);
        return torneo ? copiar(torneo) : null;
    }

    function listar({ incluirArchivados = true } = {}) {
        return leer().torneos
            .filter(t => incluirArchivados || t.estado !== "ARCHIVADO")
            .map(copiar);
    }

    function obtenerHuella() {
        try {
            const datos = leer();
            const huella = crypto
                .createHash("sha256")
                .update(canonico(datos), "utf8")
                .digest("hex");

            return {
                disponible: true,
                huella
            };
        } catch {
            return {
                disponible: false,
                motivo: "CATALOGO_NO_VERIFICABLE"
            };
        }
    }

    return Object.freeze({
        crear,
        cambiarEstado,
        modificar,
        archivar,
        configurarReglasInscripcion,
        obtener,
        listar,
        obtenerHuella,
        obtenerHuellaTorneo,
        obtenerRuta: () => archivo
    });
}

module.exports = { crearCatalogoTorneosCommandCenter };
