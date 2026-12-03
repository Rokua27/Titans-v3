const fs = require("fs");
const path = require("path");

const PERFILES_PATH = path.join(
    __dirname,
    "../../database/perfiles_miembros.json"
);

const EQUIPOS_PATH = path.join(
    __dirname,
    "../../database/equipos.json"
);

function cargarJSON(ruta, defecto = {}) {
    try {
        if (!fs.existsSync(ruta)) {
            return defecto;
        }

        return JSON.parse(
            fs.readFileSync(ruta, "utf8")
        );
    } catch (error) {
        console.error(
            `❌ TitansB | Error leyendo ${ruta}:`,
            error.message
        );

        return defecto;
    }
}

function guardarJSON(ruta, datos) {
    fs.writeFileSync(
        ruta,
        JSON.stringify(datos, null, 2),
        "utf8"
    );
}


function leerPerfilesOficiales() {
    if (!fs.existsSync(PERFILES_PATH)) {
        throw new Error("La base oficial de perfiles no existe. No se realizó ningún cambio.");
    }

    let perfiles;

    try {
        perfiles = JSON.parse(fs.readFileSync(PERFILES_PATH, "utf8"));
    } catch (error) {
        throw new Error("La base oficial de perfiles no se puede leer: " + error.message);
    }

    if (!perfiles || typeof perfiles !== "object" || Array.isArray(perfiles)) {
        throw new Error("La estructura de la base oficial de perfiles es inválida.");
    }

    return perfiles;
}

function validarIdentidadParaEscritura(usuarioId) {
    if (
        typeof usuarioId !== "string" ||
        usuarioId !== usuarioId.trim() ||
        !/^[^@\s]+@(?:lid|s\.whatsapp\.net)$/.test(usuarioId)
    ) {
        throw new Error("La identidad del miembro no tiene un formato admitido.");
    }
}

function resolverPerfilExistenteSinAmbiguedad(usuarioId, perfiles) {
    const candidatos = [...new Set(obtenerCandidatosPerfil(usuarioId))];

    const encontrados = candidatos.filter(clave =>
        Object.prototype.hasOwnProperty.call(perfiles, clave)
    );

    if (encontrados.length > 1) {
        throw new Error(
            "Hay varias identidades asociadas a este miembro. No se modificó ningún perfil."
        );
    }

    if (!encontrados.length) {
        return null;
    }

    const clave = encontrados[0];
    const perfil = perfiles[clave];

    if (
        !perfil ||
        typeof perfil !== "object" ||
        Array.isArray(perfil)
    ) {
        throw new Error("El perfil existente tiene una estructura inválida.");
    }

    return clave;
}

function ejecutarConBloqueoPerfiles(mutacion) {
    const rutaBloqueo = `${PERFILES_PATH}.registro-lock`;
    let descriptor;
    let temporal;

    try {
        descriptor = fs.openSync(rutaBloqueo, "wx", 0o600);
    } catch (error) {
        if (error.code === "EEXIST") {
            throw new Error(
                "La base de perfiles está siendo modificada por otra operación. Intenta nuevamente."
            );
        }

        throw error;
    }

    try {
        const perfiles = leerPerfilesOficiales();
        const resultado = mutacion(perfiles);

        temporal = `${PERFILES_PATH}.tmp-perfiles-${process.pid}-${Date.now()}`;

        fs.writeFileSync(
            temporal,
            JSON.stringify(perfiles, null, 2),
            {
                encoding: "utf8",
                flag: "wx",
                mode: 0o600
            }
        );

        const comprobacion = JSON.parse(
            fs.readFileSync(temporal, "utf8")
        );

        if (
            !comprobacion ||
            typeof comprobacion !== "object" ||
            Array.isArray(comprobacion)
        ) {
            throw new Error("La verificación del archivo temporal falló.");
        }

        fs.renameSync(temporal, PERFILES_PATH);
        temporal = null;

        return resultado;
    } finally {
        if (temporal && fs.existsSync(temporal)) {
            fs.unlinkSync(temporal);
        }

        if (descriptor !== undefined) {
            fs.closeSync(descriptor);
        }

        try {
            fs.unlinkSync(rutaBloqueo);
        } catch (error) {
            if (error.code !== "ENOENT") {
                throw error;
            }
        }
    }
}

function aplicarCambiosPermitidos(perfil, cambios) {
    const camposPermitidos = [
        "nombre",
        "nombreJuego",
        "pais",
        "rolJuego",
        "rango"
    ];

    for (const campo of camposPermitidos) {
        if (Object.prototype.hasOwnProperty.call(cambios, campo)) {
            perfil[campo] =
                campo === "rolJuego"
                    ? normalizarRol(cambios[campo])
                    : String(cambios[campo] ?? "").trim();
        }
    }

    return perfil;
}

function normalizarId(id) {
    if (!id) return null;

    return String(id)
        .trim()
        .replace(/@s\.whatsapp\.net$/i, "")
        .replace(/@lid$/i, "")
        .replace(/@c\.us$/i, "");
}

function obtenerEquipoDeMiembro(usuarioId) {
    const equiposData = cargarJSON(EQUIPOS_PATH, {});
    const equipos = Array.isArray(equiposData)
        ? equiposData
        : Object.values(equiposData);

    const idNormalizado = normalizarId(usuarioId);

    if (!idNormalizado) {
        return null;
    }

    for (const equipo of equipos) {
        if (!equipo || !Array.isArray(equipo.miembros)) {
            continue;
        }

        const pertenece = equipo.miembros.some(
            miembroId =>
                normalizarId(miembroId) === idNormalizado
        );

        if (pertenece) {
            return equipo;
        }
    }

    return null;
}

function puntajePerfilMiembro(perfil) {
    if (!perfil || typeof perfil !== "object") {
        return -1;
    }

    const camposPerfil = [
        "nombre",
        "nombreJuego",
        "pais",
        "rolJuego",
        "rango"
    ];

    return camposPerfil.filter(campo =>
        typeof perfil[campo] === "string" &&
        perfil[campo].trim() !== ""
    ).length;
}

function obtenerCandidatosPerfil(usuarioId) {
    const baseId = normalizarId(usuarioId);

    if (!baseId) {
        return [];
    }

    return [
        usuarioId,
        `${baseId}@lid`,
        `${baseId}@s.whatsapp.net`,
        `${baseId}@c.us`,
        baseId
    ].filter(Boolean);
}

function resolverClavePerfil(usuarioId, perfiles = null) {

    const datos =
        perfiles || cargarJSON(PERFILES_PATH, {});

    const candidatos =
        obtenerCandidatosPerfil(usuarioId);

    if (!candidatos.length) {
        return null;
    }

    const encontrados = [];

    for (const candidato of candidatos) {

        const perfil = datos[candidato];

        if (!perfil || typeof perfil !== "object") {
            continue;
        }

        encontrados.push({
            clave: candidato,
            perfil,
            puntuacion: puntajePerfilMiembro(perfil)
        });
    }

    if (!encontrados.length) {
        const baseId = normalizarId(usuarioId);

        return baseId
            ? `${baseId}@lid`
            : null;
    }

    encontrados.sort((a, b) => {

        if (b.puntuacion !== a.puntuacion) {
            return b.puntuacion - a.puntuacion;
        }

        // Regla canónica de identidad:
        // en empate, @lid tiene prioridad.
        if (
            a.clave.endsWith("@lid") &&
            !b.clave.endsWith("@lid")
        ) {
            return -1;
        }

        if (
            b.clave.endsWith("@lid") &&
            !a.clave.endsWith("@lid")
        ) {
            return 1;
        }

        return 0;
    });

    return encontrados[0].clave;
}

function obtenerPerfilMiembro(usuarioId) {

    const perfiles =
        cargarJSON(PERFILES_PATH, {});

    const claveCanonica =
        resolverClavePerfil(usuarioId, perfiles);

    if (!claveCanonica) {
        return null;
    }

    const perfil = perfiles[claveCanonica];

    if (!perfil || typeof perfil !== "object") {
        return null;
    }

    const equipo =
        obtenerEquipoDeMiembro(usuarioId);

    return {
        ...perfil,
        equipo: equipo?.nombre || null,
        equipoEntidad: equipo || null,
        tieneEquipo: Boolean(equipo)
    };
}

function obtenerTodosLosPerfiles() {
    const perfiles = cargarJSON(PERFILES_PATH, {});

    return Object.entries(perfiles).map(
        ([usuarioId, perfil]) => {

            const equipo = obtenerEquipoDeMiembro(usuarioId);

            return {
                usuarioId,

                ...perfil,

                equipo: equipo?.nombre || null,

                equipoEntidad: equipo || null,

                tieneEquipo: Boolean(equipo)
            };
        }
    );
}

function normalizarRol(rol) {
    if (!rol) return "";

    // ============================================================
    // 🎯 SOPORTE PARA UNO O VARIOS ROLES
    // ============================================================

    const valores = Array.isArray(rol)
        ? rol
        : String(rol).split(",");

    const equivalencias = {
        "exp": "EXP",
        "exp lane": "EXP",
        "experiencia": "EXP",

        "jungla": "JUNGLA",
        "jungla/jg": "JUNGLA",
        "jg": "JUNGLA",
        "jungle": "JUNGLA",

        "mid": "MID",
        "mid lane": "MID",
        "medio": "MID",

        "gold": "GOLD",
        "gold lane": "GOLD",
        "oro": "GOLD",

        "roam": "ROAM",
        "roamer": "ROAM",
        "roaming": "ROAM",
        "soporte": "ROAM"
    };

    const rolesValidos = [
        "EXP",
        "ROAM",
        "JUNGLA",
        "MID",
        "GOLD"
    ];

    const resultado = [];

    for (const valor of valores) {
        const limpio = String(valor || "")
            .trim()
            .toLowerCase();

        if (!limpio) continue;

        const normalizado =
            equivalencias[limpio] ||
            limpio.toUpperCase();

        if (!rolesValidos.includes(normalizado)) {
            throw new Error(
                `Rol no válido: ${valor}. Roles disponibles: EXP, ROAM, JUNGLA, MID, GOLD`
            );
        }

        if (!resultado.includes(normalizado)) {
            resultado.push(normalizado);
        }
    }

    return resultado.join(",");
}
function obtenerRolesDisponibles() {
    return [
        "EXP",
        "JUNGLA",
        "MID",
        "GOLD",
        "ROAM"
    ];
}

function obtenerRangosDisponibles() {
    return [
        "Guerrero",
        "Élite",
        "Maestro",
        "Gran Maestro",
        "Épico",
        "Leyenda",
        "Mítico",
        "Honor Mítico",
        "Gloria Mítica",
        "Inmortal"
    ];
}

function actualizarPerfilMiembro(usuarioId, cambios = {}) {
    validarIdentidadParaEscritura(usuarioId);

    const validacion = validarPerfilCompetitivo(cambios);

    if (!validacion.valido) {
        throw new Error(validacion.errores.join(" | "));
    }

    ejecutarConBloqueoPerfiles(perfiles => {
        const claveCanonica =
            resolverPerfilExistenteSinAmbiguedad(usuarioId, perfiles);

        if (!claveCanonica) {
            throw new Error(
                "No existe un perfil oficial para esta identidad. Utiliza el registro de miembro."
            );
        }

        const perfil = perfiles[claveCanonica];

        aplicarCambiosPermitidos(perfil, cambios);

        /*
         * El equipo no se escribe aquí.
         * Se resuelve desde equipos.json.
         */
        perfiles[claveCanonica] = perfil;
    });

    return obtenerPerfilMiembro(usuarioId);
}

function validarPerfilCompetitivo(cambios = {}) {
    const errores = [];

    if (
        Object.prototype.hasOwnProperty.call(cambios, "rolJuego") &&
        cambios.rolJuego
    ) {
        try {
            const rolesNormalizados = normalizarRol(cambios.rolJuego)
                .split(",")
                .filter(Boolean);

            const rolesDisponibles = obtenerRolesDisponibles();

            const rolesInvalidos = rolesNormalizados.filter(
                rol => !rolesDisponibles.includes(rol)
            );

            if (rolesInvalidos.length > 0) {
                errores.push(
                    `Rol(es) no válido(s): ${rolesInvalidos.join(", ")}. ` +
                    `Usa: ${rolesDisponibles.join(", ")}`
                );
            }
        } catch (error) {
            errores.push(error.message);
        }
    }

    if (
        Object.prototype.hasOwnProperty.call(cambios, "rango") &&
        cambios.rango
    ) {
        const rango = String(cambios.rango).trim().toLowerCase();

        const rangos = obtenerRangosDisponibles().map(
            x => String(x).toLowerCase()
        );

        if (!rangos.includes(rango)) {
            errores.push(
                `Rango no válido. Usa: ${obtenerRangosDisponibles().join(", ")}`
            );
        }
    }

    return {
        valido: errores.length === 0,
        errores
    };
}

function registrarPerfilMiembro(usuarioId, datos = {}) {
    validarIdentidadParaEscritura(usuarioId);

    const validacion = validarPerfilCompetitivo(datos);

    if (!validacion.valido) {
        throw new Error(validacion.errores.join(" | "));
    }

    ejecutarConBloqueoPerfiles(perfiles => {
        let claveCanonica =
            resolverPerfilExistenteSinAmbiguedad(usuarioId, perfiles);

        /*
         * El registro sí puede crear un perfil nuevo.
         * Se conserva la regla histórica de usar @lid como
         * clave canónica cuando no existe ningún alias previo.
         */
        if (!claveCanonica) {
            const baseId = normalizarId(usuarioId);

            if (!baseId) {
                throw new Error("No se pudo normalizar la identidad del miembro.");
            }

            claveCanonica = `${baseId}@lid`;

            if (Object.prototype.hasOwnProperty.call(perfiles, claveCanonica)) {
                throw new Error("La clave canónica ya existe. No se realizó ningún cambio.");
            }
        }

        let perfil = perfiles[claveCanonica];

        if (!perfil) {
            perfil = {
                nombre: "",
                nombreJuego: "",
                pais: "",
                rolJuego: "",
                rango: "",
                equipo: null
            };
        }

        if (
            typeof perfil !== "object" ||
            Array.isArray(perfil)
        ) {
            throw new Error("El perfil existente tiene una estructura inválida.");
        }

        aplicarCambiosPermitidos(perfil, datos);

        perfiles[claveCanonica] = perfil;
    });

    return obtenerPerfilMiembro(usuarioId);
}

function buscarMiembrosPorRol(rol) {
    if (!rol) return [];

    const objetivo = String(rol)
        .trim()
        .toLowerCase();

    return obtenerTodosLosPerfiles().filter(perfil =>
        String(perfil.rolJuego || "")
            .toLowerCase()
            .includes(objetivo)
    );
}

function obtenerMiembrosSinEquipo() {
    return obtenerTodosLosPerfiles()
        .filter(perfil => !perfil.tieneEquipo);
}

function buscarMiembrosDisponiblesPorRol(rol) {
    return buscarMiembrosPorRol(rol)
        .filter(perfil => !perfil.tieneEquipo);
}

function buscarMiembrosPorPais(pais) {
    if (!pais) return [];

    const objetivo = String(pais)
        .trim()
        .toLowerCase();

    return obtenerTodosLosPerfiles().filter(perfil =>
        String(perfil.pais || "")
            .toLowerCase()
            .includes(objetivo)
    );
}

function tienePerfilIdentidadExacta(usuarioId) {
    if (
        typeof usuarioId !== "string" ||
        usuarioId !== usuarioId.trim() ||
        !/^[^@\s]+@(?:lid|s\.whatsapp\.net)$/.test(usuarioId)
    ) {
        return false;
    }

    const perfiles = cargarJSON(PERFILES_PATH, {});
    if (
        !perfiles ||
        typeof perfiles !== "object" ||
        Array.isArray(perfiles) ||
        !Object.prototype.hasOwnProperty.call(perfiles, usuarioId)
    ) {
        return false;
    }

    const perfil = perfiles[usuarioId];
    return Boolean(
        perfil &&
        typeof perfil === "object" &&
        !Array.isArray(perfil)
    );
}

module.exports = {
    cargarJSON,

    puntajePerfilMiembro,
    obtenerCandidatosPerfil,
    resolverClavePerfil,
    guardarJSON,
    normalizarId,
    obtenerEquipoDeMiembro,
    obtenerPerfilMiembro,
    tienePerfilIdentidadExacta,
    obtenerTodosLosPerfiles,
    actualizarPerfilMiembro,
    registrarPerfilMiembro,
    validarPerfilCompetitivo,
    normalizarRol,
    obtenerRolesDisponibles,
    obtenerRangosDisponibles,
    buscarMiembrosPorRol,
    obtenerMiembrosSinEquipo,
    buscarMiembrosDisponiblesPorRol,
    buscarMiembrosPorPais
};
