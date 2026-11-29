"use strict";

const ARCHIVOS = Object.freeze({
    torneo: "torneo.json",
    equipos: "equipos.json",
    tabla: "tabla.json",
    fixture: "fixture.json",
    resultados: "resultados.json",
    temporada: "temporada.json",
    historial: "historial.json"
});

const CAMPOS_TORNEO = [
    "titulo", "subtitulo", "nombre", "descripcion", "premio",
    "estado", "formato", "clasifican", "region", "hora",
    "horaInicio", "proximaFecha", "maxEquipos"
];

const CAMPOS_EQUIPO = [
    "nombre", "tag", "descripcion", "region", "inscrito",
    "temporada", "nivel", "prestigio", "liga", "victorias",
    "derrotas", "empates", "campeonatos"
];

const CAMPOS_TABLA = [
    "nombre", "puntos", "pj", "victorias", "empates", "derrotas"
];

const CAMPOS_PARTIDO = [
    "numero", "jornada", "equipo1", "equipo2",
    "fecha", "hora", "estado", "ganador"
];

const CAMPOS_RESULTADO = [
    "partidoNumero", "texto", "fecha"
];

const CAMPOS_TEMPORADA = [
    "nombre", "estado", "inscripciones", "fechaInicio", "fechaFin"
];

const CAMPOS_HISTORIAL = [
    "temporada", "campeon", "subcampeon", "tercerLugar", "fecha"
];

const MAX_PREGUNTA = 1000;
const MAX_FRAGMENTO = 1200;
const MAX_EVIDENCIAS = 8;

function esObjeto(valor) {
    return valor !== null &&
        typeof valor === "object" &&
        !Array.isArray(valor);
}

function textoSeguro(valor, max = MAX_FRAGMENTO) {
    if (typeof valor !== "string") return null;
    const limpio = valor.trim();
    if (!limpio || limpio.length > max) return null;
    return limpio;
}

function normalizar(valor) {
    return String(valor)
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

const FUENTES_POR_TEMA = Object.freeze({
    torneo: ["torneo.json"],
    equipos: ["equipos.json"],
    tabla: ["tabla.json"],
    fixture: ["fixture.json"],
    resultados: ["resultados.json"],
    temporada: ["temporada.json"],
    historial: ["historial.json"]
});

function detectarTemas(pregunta) {
    const consulta = ` ${normalizar(pregunta)} `;

    // Esta clasificación solo sirve para impedir que una consulta oficial
    // no verificable se desvíe a IA. No autoriza respuestas oficiales.
    const temas = {
        torneo: [
            "torneo", "liga", "competencia", "competicion",
            "campeonato", "campeonatos"
        ],
        equipos: [
            "equipo", "equipos", "escuadra", "escuadras"
        ],
        tabla: [
            "tabla", "clasificacion", "posiciones", "ranking",
            "puesto", "puestos", "quedo primero", "quedo de primero",
            "quedo en primer lugar", "primer lugar", "primera posicion",
            "lider de la tabla"
        ],
        fixture: [
            "fixture", "partido", "partidos", "jornada",
            "enfrentamiento", "enfrentamientos", "calendario",
            "cronograma", "proximo partido", "proximos partidos"
        ],
        resultados: [
            "resultado", "resultados", "marcador", "marcadores",
            "ganador", "ganadores", "gano", "ganaron",
            "victoria", "victorias", "como quedo", "como quedaron"
        ],
        temporada: [
            "temporada", "temporadas"
        ],
        historial: [
            "historial", "campeon", "campeones",
            "subcampeon", "subcampeones", "palmares"
        ]
    };

    return Object.entries(temas)
        .filter(([tema, expresiones]) =>
            expresiones.some(expresion => {
                const frase = normalizar(expresion);
                return frase && consulta.includes(` ${frase} `);
            })
        )
        .map(([tema]) => tema);
}

function obtenerFuentesRequeridas(temasDetectados) {
    const fuentes = new Set();

    for (const tema of temasDetectados) {
        for (const archivo of FUENTES_POR_TEMA[tema] || []) {
            fuentes.add(archivo);
        }
    }

    return [...fuentes];
}

function contieneCampos(objeto, campos) {
    return esObjeto(objeto) &&
        campos.some(campo =>
            Object.prototype.hasOwnProperty.call(objeto, campo)
        );
}

function validarColeccion(valor, campos, nombre) {
    if (!Array.isArray(valor)) {
        return { valido: false, motivo: `${nombre}_NO_ES_ARREGLO` };
    }

    for (const elemento of valor) {
        if (!esObjeto(elemento) || !contieneCampos(elemento, campos)) {
            return { valido: false, motivo: `${nombre}_ELEMENTO_INVALIDO` };
        }
    }

    return { valido: true };
}

function validarDocumento(tipo, datos) {
    if (!esObjeto(datos)) {
        return { estado: "ESTRUCTURA_INVALIDA", motivo: "NO_ES_OBJETO" };
    }

    switch (tipo) {
        case "torneo":
            if (!contieneCampos(datos, CAMPOS_TORNEO)) {
                return { estado: "ESTRUCTURA_INVALIDA", motivo: "TORNEO_SIN_CAMPOS_RECONOCIDOS" };
            }
            return { estado: "VALIDA" };

        case "equipos": {
            const entradas = Object.entries(datos);
            if (!entradas.length) return { estado: "VACIA" };

            for (const [clave, equipo] of entradas) {
                if (!esObjeto(equipo) || !contieneCampos(equipo, CAMPOS_EQUIPO)) {
                    return { estado: "ESTRUCTURA_INVALIDA", motivo: "EQUIPO_INVALIDO:" + clave };
                }
            }
            return { estado: "VALIDA" };
        }

        case "tabla": {
            const r = validarColeccion(datos.equipos, CAMPOS_TABLA, "TABLA");
            if (!r.valido) {
                return { estado: "ESTRUCTURA_INVALIDA", motivo: r.motivo };
            }
            return { estado: datos.equipos.length ? "VALIDA" : "VACIA" };
        }

        case "fixture": {
            const r = validarColeccion(datos.enfrentamientos, CAMPOS_PARTIDO, "FIXTURE");
            if (!r.valido) {
                return { estado: "ESTRUCTURA_INVALIDA", motivo: r.motivo };
            }
            return { estado: datos.enfrentamientos.length ? "VALIDA" : "VACIA" };
        }

        case "resultados": {
            const r = validarColeccion(datos.resultados, CAMPOS_RESULTADO, "RESULTADOS");
            if (!r.valido) {
                return { estado: "ESTRUCTURA_INVALIDA", motivo: r.motivo };
            }
            return { estado: datos.resultados.length ? "VALIDA" : "VACIA" };
        }

        case "temporada":
            if (!contieneCampos(datos, CAMPOS_TEMPORADA)) {
                return { estado: "ESTRUCTURA_INVALIDA", motivo: "TEMPORADA_SIN_CAMPOS_RECONOCIDOS" };
            }
            return { estado: "VALIDA" };

        case "historial": {
            const r = validarColeccion(datos.temporadas, CAMPOS_HISTORIAL, "HISTORIAL");
            if (!r.valido) {
                return { estado: "ESTRUCTURA_INVALIDA", motivo: r.motivo };
            }
            return { estado: datos.temporadas.length ? "VALIDA" : "VACIA" };
        }

        default:
            return { estado: "ESTRUCTURA_INVALIDA", motivo: "FUENTE_NO_PERMITIDA" };
    }
}

function crearConsultorConocimientoOficial(opciones = {}) {
    const database = opciones.database;

    if (!database || typeof database.leerJSONEstricto !== "function") {
        throw new TypeError("Se requiere database.leerJSONEstricto.");
    }

    function cargarFuentes() {
        const fuentes = {};

        for (const [tipo, archivo] of Object.entries(ARCHIVOS)) {
            let datos;

            try {
                datos = database.leerJSONEstricto(archivo);
            } catch (error) {
                fuentes[tipo] = {
                    estado: "CORRUPTA",
                    motivo: "ERROR_LECTURA_O_JSON",
                    datos: null
                };
                continue;
            }

            if (datos === null) {
                fuentes[tipo] = {
                    estado: "AUSENTE",
                    motivo: "ARCHIVO_NO_EXISTE",
                    datos: null
                };
                continue;
            }

            const validacion = validarDocumento(tipo, datos);
            fuentes[tipo] = {
                estado: validacion.estado,
                motivo: validacion.motivo || null,
                datos: validacion.estado === "VALIDA" ? datos : null
            };
        }

        return fuentes;
    }

    function obtenerRegistros(fuentes) {
        const registros = [];

        function agregar(tipo, archivo, campo, valor, etiqueta) {
            if (typeof valor !== "string" && typeof valor !== "number" &&
                typeof valor !== "boolean") return;

            const fragmento = String(valor).trim();
            if (!fragmento || fragmento.length > MAX_FRAGMENTO) return;

            registros.push({
                fuente: archivo,
                campo,
                fragmento,
                etiqueta: etiqueta || campo
            });
        }

        const torneo = fuentes.torneo;
        if (torneo.estado === "VALIDA") {
            for (const campo of CAMPOS_TORNEO) {
                agregar("torneo", ARCHIVOS.torneo, campo,
                    torneo.datos[campo], "Torneo: " + campo);
            }
        }

        const equipos = fuentes.equipos;
        if (equipos.estado === "VALIDA") {
            for (const [clave, equipo] of Object.entries(equipos.datos)) {
                for (const campo of CAMPOS_EQUIPO) {
                    agregar("equipos", ARCHIVOS.equipos,
                        `${clave}.${campo}`, equipo[campo],
                        `Equipo ${clave}: ${campo}`);
                }
            }

            agregar(
                "equipos",
                ARCHIVOS.equipos,
                "cantidadEquipos",
                Object.keys(equipos.datos).length,
                "Cantidad de equipos registrados"
            );
        }

        const tabla = fuentes.tabla;
        if (tabla.estado === "VALIDA") {
            tabla.datos.equipos.forEach((equipo, indice) => {
                for (const campo of CAMPOS_TABLA) {
                    agregar("tabla", ARCHIVOS.tabla,
                        `equipos[${indice}].${campo}`, equipo[campo],
                        `Clasificación ${equipo.nombre || indice}: ${campo}`);
                }
            });
        }

        const fixture = fuentes.fixture;
        if (fixture.estado === "VALIDA") {
            fixture.datos.enfrentamientos.forEach((partido, indice) => {
                for (const campo of CAMPOS_PARTIDO) {
                    agregar("fixture", ARCHIVOS.fixture,
                        `enfrentamientos[${indice}].${campo}`,
                        partido[campo], `Partido ${indice + 1}: ${campo}`);
                }
            });
        }

        const resultados = fuentes.resultados;
        if (resultados.estado === "VALIDA") {
            resultados.datos.resultados.forEach((resultado, indice) => {
                for (const campo of CAMPOS_RESULTADO) {
                    agregar("resultados", ARCHIVOS.resultados,
                        `resultados[${indice}].${campo}`,
                        resultado[campo], `Resultado ${indice + 1}: ${campo}`);
                }
            });
        }

        const temporada = fuentes.temporada;
        if (temporada.estado === "VALIDA") {
            for (const campo of CAMPOS_TEMPORADA) {
                agregar("temporada", ARCHIVOS.temporada, campo,
                    temporada.datos[campo], "Temporada: " + campo);
            }
        }

        const historial = fuentes.historial;
        if (historial.estado === "VALIDA") {
            historial.datos.temporadas.forEach((item, indice) => {
                for (const campo of CAMPOS_HISTORIAL) {
                    agregar("historial", ARCHIVOS.historial,
                        `temporadas[${indice}].${campo}`,
                        item[campo], `Historial ${indice + 1}: ${campo}`);
                }
            });
        }

        return registros;
    }

    function seleccionarConsulta(pregunta, registros) {
        const consulta = normalizar(pregunta);
        const tokens = consulta.split(" ").filter(Boolean);

        const stop = new Set([
            "cual", "cuales", "como", "cuando", "donde", "quien",
            "que", "del", "desde", "esta", "estan", "tiene", "tienen",
            "hay", "sobre", "para", "por", "con", "una", "uno",
            "los", "las", "el", "la", "de", "en", "un", "es",
            "me", "dime", "indica", "informacion", "dato", "datos"
        ]);

        const utiles = tokens.filter(function (t) {
            return t.length >= 3 && !stop.has(t);
        });

        if (!utiles.length) return null;

        const campos = {
            estado: ["estado"],
            formato: ["formato"],
            region: ["region"],
            nivel: ["nivel"],
            premio: ["premio"],
            hora: ["hora"],
            "hora de inicio": ["horaInicio"],
            "hora inicio": ["horaInicio"],
            fecha: ["fecha"],
            "proxima fecha": ["proximaFecha"],
            "fecha proxima": ["proximaFecha"],
            "fecha de inicio": ["fechaInicio"],
            "fecha inicio": ["fechaInicio"],
            "fecha de finalizacion": ["fechaFin"],
            "fecha final": ["fechaFin"],
            "fecha fin": ["fechaFin"],
            nombre: ["nombre"],
            titulo: ["titulo"],
            descripcion: ["descripcion"],
            clasificacion: ["puntos", "victorias", "empates", "derrotas", "pj"],
            puntos: ["puntos"],
            victorias: ["victorias"],
            derrotas: ["derrotas"],
            empates: ["empates"],
            jornada: ["jornada"],
            ganador: ["ganador"],
            campeon: ["campeon"],
            subcampeon: ["subcampeon"],
            inscripciones: ["inscripciones"],
            "cantidad de equipos": ["cantidadEquipos"],
            "cuantos equipos": ["cantidadEquipos"],
            "cuantas escuadras": ["cantidadEquipos"],
            "numero de equipos": ["cantidadEquipos"],
            "cantidad equipos": ["cantidadEquipos"],
            "equipos registrados": ["cantidadEquipos"],
            equipos: ["maxEquipos"]
        };

        const detectados = new Set();
        const frasesDetectadas = [];
        const tokensConsulta = consulta.split(" ").filter(Boolean);
        const candidatas = [];

        function buscarFrase(frase) {
            const palabras = frase.split(" ").filter(Boolean);
            const posiciones = [];

            for (let i = 0; i <= tokensConsulta.length - palabras.length; i++) {
                if (palabras.every(function (palabra, j) {
                    return tokensConsulta[i + j] === palabra;
                })) {
                    posiciones.push({
                        inicio: i,
                        fin: i + palabras.length
                    });
                }
            }

            return posiciones;
        }

        for (const [frase, aliases] of Object.entries(campos)) {
            for (const posicion of buscarFrase(frase)) {
                candidatas.push({
                    frase: frase,
                    aliases: aliases,
                    inicio: posicion.inicio,
                    fin: posicion.fin,
                    longitud: posicion.fin - posicion.inicio
                });
            }
        }

        candidatas.sort(function (a, b) {
            return b.longitud - a.longitud;
        });

        const ocupadas = new Set();

        for (const candidata of candidatas) {
            let solapada = false;

            for (let i = candidata.inicio; i < candidata.fin; i++) {
                if (ocupadas.has(i)) {
                    solapada = true;
                    break;
                }
            }

            if (solapada) continue;

            for (let i = candidata.inicio; i < candidata.fin; i++) {
                ocupadas.add(i);
            }

            frasesDetectadas.push(candidata.frase);

            for (const alias of candidata.aliases) {
                detectados.add(alias);
            }
        }

        if (frasesDetectadas.length !== 1) return null;
        if (detectados.size !== 1) return null;


        const temasDetectados = detectarTemas(pregunta);

        const nombresEquipo = [];
        for (const registro of registros) {
            if (registro.fuente !== ARCHIVOS.equipos) continue;
            if (!registro.campo.endsWith(".nombre")) continue;
            nombresEquipo.push(normalizar(registro.fragmento));
        }

        function contieneFraseCompleta(texto, frase) {
            const palabras = texto.split(" ").filter(Boolean);
            const buscadas = frase.split(" ").filter(Boolean);

            if (!buscadas.length || buscadas.length > palabras.length) return false;

            for (let i = 0; i <= palabras.length - buscadas.length; i++) {
                if (buscadas.every(function (palabra, j) {
                    return palabras[i + j] === palabra;
                })) return true;
            }

            return false;
        }

        const equiposCoincidentes = nombresEquipo.filter(function (nombre) {
            return nombre && contieneFraseCompleta(consulta, nombre);
        });

        const equiposMencionados = equiposCoincidentes.filter(function (nombre) {
            return !equiposCoincidentes.some(function (otro) {
                return otro.length > nombre.length &&
                    otro.startsWith(nombre + " ");
            });
        });

        if (equiposMencionados.length > 1) return null;

        if (equiposMencionados.length === 1) {
            if (temasDetectados.length && temasDetectados.some(function (t) {
                return t !== "equipos" && t !== "tabla" && t !== "fixture" && t !== "resultados";
            })) return null;

            const nombre = equiposMencionados[0];
            const seleccion = registros.filter(function (registro) {
                const partes = registro.campo.split(".");
                return registro.fuente === ARCHIVOS.equipos &&
                    partes.length === 2 &&
                    normalizar(partes[0]) === nombre &&
                    detectados.has(partes[1]);
            });

            return seleccion.length ? seleccion : null;
        }

        if (temasDetectados.length !== 1) return null;

        const tema = temasDetectados[0];
        const camposPorTema = {
            torneo: ["torneo.json"],
            equipos: ["equipos.json"],
            tabla: ["tabla.json"],
            fixture: ["fixture.json"],
            resultados: ["resultados.json"],
            temporada: ["temporada.json"],
            historial: ["historial.json"]
        };

        const permitidos = camposPorTema[tema];
        const seleccion = registros.filter(function (registro) {
            if (!permitidos.includes(registro.fuente)) return false;

            const campoFinal = registro.campo.split(".").pop();
            return detectados.has(campoFinal);
        });

        return seleccion.length ? seleccion : null;
    }

    function consultar(pregunta) {
        const preguntaValida = typeof pregunta === "string";
        const temasDetectados = preguntaValida && pregunta.trim()
            ? detectarTemas(pregunta)
            : [];

        if (!preguntaValida ||
            !pregunta.trim() ||
            pregunta.length > MAX_PREGUNTA) {
            return {
                oficial: false,
                motivo: "PREGUNTA_INVALIDA",
                temasDetectados,
                fuentesRequeridas: obtenerFuentesRequeridas(temasDetectados),
                respuesta: "",
                evidencias: []
            };
        }

        const fuentes = cargarFuentes();
        const registros = obtenerRegistros(fuentes);
        const seleccion = seleccionarConsulta(pregunta, registros);

        if (!seleccion) {
            return {
                oficial: false,
                motivo: "CONSULTA_AMBIGUA_O_SIN_CAMPO",
                temasDetectados,
                fuentesRequeridas: obtenerFuentesRequeridas(temasDetectados),
                respuesta: "",
                evidencias: [],
                estadoFuentes: Object.fromEntries(
                    Object.entries(fuentes).map(function (entrada) {
                        return [entrada[0], entrada[1].estado];
                    })
                )
            };
        }

        const unicas = [];
        const vistos = new Set();

        for (const registro of seleccion) {
            const llave = registro.fuente + "|" + registro.campo + "|" + registro.fragmento;
            if (vistos.has(llave)) continue;
            vistos.add(llave);
            unicas.push(registro);
            if (unicas.length >= MAX_EVIDENCIAS) break;
        }

        if (!unicas.length) {
            return {
                oficial: false,
                motivo: "SIN_COINCIDENCIA_VERIFICABLE",
                temasDetectados,
                fuentesRequeridas: obtenerFuentesRequeridas(temasDetectados),
                respuesta: "",
                evidencias: []
            };
        }

        return {
            oficial: true,
            fuente: "base_local_titans",
            respuesta: unicas.map(function (e) {
                return e.etiqueta + ": " + e.fragmento;
            }).join("\n"),
            evidencias: unicas.map(function (e) {
                return {
                    fuente: e.fuente,
                    archivo: e.fuente,
                    campo: e.campo,
                    fragmento: e.fragmento
                };
            })
        };
    }

    function verificarEvidencias(datos = {}) {
        const pregunta = datos.pregunta;
        const respuesta = datos.respuesta;
        const evidencias = datos.evidencias;

        if (typeof pregunta !== "string" ||
            !pregunta.trim() ||
            pregunta.length > MAX_PREGUNTA ||
            typeof respuesta !== "string" ||
            !Array.isArray(evidencias) ||
            evidencias.length < 1 ||
            evidencias.length > MAX_EVIDENCIAS) {
            return false;
        }

        const actuales = obtenerRegistros(cargarFuentes());
        const seleccion = seleccionarConsulta(pregunta, actuales);

        if (!seleccion) return false;

        const permitidas = new Set(seleccion.map(function (r) {
            return r.fuente + "|" + r.campo + "|" + r.fragmento;
        }));

        const vistas = new Set();
        const texto = [];

        for (const evidencia of evidencias) {
            if (!esObjeto(evidencia) ||
                typeof evidencia.fuente !== "string" ||
                typeof evidencia.campo !== "string" ||
                typeof evidencia.fragmento !== "string") {
                return false;
            }

            const llave = evidencia.fuente + "|" + evidencia.campo + "|" + evidencia.fragmento;

            if (!permitidas.has(llave) || vistas.has(llave)) return false;
            vistas.add(llave);

            const actual = seleccion.find(function (r) {
                return r.fuente === evidencia.fuente &&
                    r.campo === evidencia.campo &&
                    r.fragmento === evidencia.fragmento;
            });

            if (!actual) return false;
            texto.push(actual.etiqueta + ": " + actual.fragmento);
        }

        if (vistas.size !== evidencias.length) return false;

        return respuesta.trim() === texto.join("\n").trim();
    }

    function diagnosticarFuentes() {
        const fuentes = cargarFuentes();
        return Object.fromEntries(
            Object.entries(fuentes).map(([tipo, fuente]) => [
                tipo,
                { estado: fuente.estado, motivo: fuente.motivo }
            ])
        );
    }

    return Object.freeze({
        consultar,
        verificarEvidencias,
        diagnosticarFuentes
    });
}

module.exports = {
    crearConsultorConocimientoOficial,
    ARCHIVOS
};
