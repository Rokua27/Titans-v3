"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ARCHIVO_PREDETERMINADO = path.join(
  __dirname,
  "conocimiento-privado",
  "fuentes",
  "titans-aprobado.json"
);

const FUENTE = "conocimiento_titans_aprobado";
const MAX_PREGUNTA = 1000;
const MAX_DOCUMENTOS = 500;
const MAX_CONTENIDO = 4000;

const STOPWORDS = new Set([
  "que", "como", "cuando", "donde", "cual", "cuales", "cuanto",
  "cuantos", "cuanta", "cuantas", "por", "para", "con", "sin",
  "del", "las", "los", "una", "uno", "unos", "unas", "de", "la",
  "el", "en", "es", "son", "se", "me", "mi", "tu", "su", "y",
  "o", "al", "un", "hay", "tiene", "tienen", "puedo", "puede",
  "quiero", "saber", "dime", "explica", "sobre", "titans", "titansb"
]);

const TEMAS_TITANS = [
  "moneda", "economia", "caja", "experiencia", "xp", "nivel",
  "mision", "raid", "jefe", "premio", "torneo", "inventario",
  "material", "racha", "daily", "temporada", "ranking", "precio",
  "fabricacion", "venta", "diamantes", "casino", "ruleta", "dado",
  "tragamonedas", "coinflip", "legendaria", "escaped"
];

function normalizar(texto) {
  return String(texto)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const EQUIVALENCIAS = Object.freeze({
  cajas: "caja",
  precios: "precio",
  monedas: "moneda",
  misiones: "mision",
  niveles: "nivel",
  materiales: "material",
  ventas: "venta",
  temporadas: "temporada",
  premios: "premio",
  jefes: "jefe",
  bosses: "jefe",
  boss: "jefe",
  mochila: "inventario",
  mochilas: "inventario",
  ampliar: "ampliacion",
  fabricar: "fabricacion",
  fabricaciones: "fabricacion",
  legendario: "legendaria",
  legendarios: "legendaria",
  escapa: "escaped",
  escapar: "escaped",
  escapado: "escaped",
  recibo: "entrega",
  recibir: "entrega",
  recibimos: "entrega",
  gano: "ganador",
  gana: "ganador",
  ganadores: "ganador",
  dados: "dado",
  slots: "tragamonedas",
  tiempos: "tiempo"
});

function tokens(texto) {
  return [...new Set(
    normalizar(texto)
      .split(/\s+/)
      .filter(t => t.length >= 2 && !STOPWORDS.has(t))
      .map(t => EQUIVALENCIAS[t] || t)
  )];
}

function detectarTemaTitans(pregunta) {
  const consulta = ` ${normalizar(pregunta)} `;
  if (consulta.includes(" titans ") || consulta.includes(" titansb ")) {
    return true;
  }

  const palabras = new Set(tokens(pregunta));
  return TEMAS_TITANS.some(tema => palabras.has(tema));
}

function validarDocumento(datos) {
  if (
    !datos ||
    typeof datos !== "object" ||
    datos.version !== 1 ||
    datos.dominio !== "titans" ||
    datos.estado !== "aprobado" ||
    !Array.isArray(datos.documentos) ||
    datos.documentos.length < 1 ||
    datos.documentos.length > MAX_DOCUMENTOS
  ) return false;

  const ids = new Set();

  for (const doc of datos.documentos) {
    if (
      !doc ||
      typeof doc !== "object" ||
      typeof doc.id !== "string" ||
      !/^[a-z0-9-]{3,100}$/.test(doc.id) ||
      ids.has(doc.id) ||
      typeof doc.categoria !== "string" ||
      !doc.categoria.trim() ||
      typeof doc.titulo !== "string" ||
      !doc.titulo.trim() ||
      typeof doc.contenido !== "string" ||
      !doc.contenido.trim() ||
      doc.contenido.length > MAX_CONTENIDO ||
      doc.fuente !== "reglas_aprobadas_titans" ||
      doc.version !== 1
    ) return false;

    ids.add(doc.id);
  }

  return true;
}

function crearConsultorConocimientoLocalPrivado(opciones = {}) {
  const archivo = opciones.archivo || ARCHIVO_PREDETERMINADO;

  if (typeof archivo !== "string" || !path.isAbsolute(archivo)) {
    throw new TypeError("La ruta del conocimiento debe ser absoluta.");
  }

  function cargar() {
    let datos;

    try {
      const stat = fs.lstatSync(archivo);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2_000_000) {
        return null;
      }
      datos = JSON.parse(fs.readFileSync(archivo, "utf8"));
    } catch {
      return null;
    }

    return validarDocumento(datos) ? datos : null;
  }

  function seleccionar(pregunta, documentos) {
    const consulta = tokens(pregunta);
    if (!consulta.length) return null;

    const consultaSet = new Set(consulta);

    // El casino no tiene documentos aprobados en esta fuente.
    // Evita que una pregunta sobre sus premios use el documento
    // de entrega de premios reales.
    const temasCasino = new Set([
      "casino", "ruleta", "dado", "tragamonedas", "coinflip"
    ]);

    if (consulta.some(palabra => temasCasino.has(palabra))) {
      return null;
    }

    // Precio de cajas: evita competir con límites y otros documentos
    // de economía cuando la pregunta expresa una intención de compra.
    if (
      consultaSet.has("caja") &&
      ["precio", "cuesta", "comprar"].some(p => consultaSet.has(p))
    ) {
      return documentos.find(
        doc => doc.id === "titans-precios-cajas"
      ) || null;
    }

    // Raid: separar intención horaria/duración de intención de cierre.
    if (consultaSet.has("jefe")) {
      const preguntaPorDuracion = [
        "hora", "horario", "horarios", "tiempo", "dura", "duracion"
      ].some(p => consultaSet.has(p));

      if (preguntaPorDuracion) {
        return documentos.find(
          doc => doc.id === "titans-raid-horarios"
        ) || null;
      }

      if (consultaSet.has("escaped")) {
        return documentos.find(
          doc => doc.id === "titans-raid-cierre"
        ) || null;
      }

      // No inferir horarios ni cierre si la intención no está clara.
      return null;
    }

    // Una intención explícita limita la búsqueda a su categoría.
    // Así "entrega" no desplaza una pregunta que trata de misiones.
    const prioridades = [
      { categoria: "misiones", palabras: ["mision", "misiones"] },
      { categoria: "progresion", palabras: ["xp", "experiencia", "nivel", "niveles", "racha", "daily"] },
      { categoria: "raid", palabras: ["raid", "jefe", "escaped"] },
      { categoria: "premios", palabras: ["entrega", "ganador", "diamantes"] },
      { categoria: "temporadas", palabras: ["temporada"] },
      { categoria: "seguridad", palabras: ["seguridad", "proteccion", "fraude"] },
      { categoria: "economia", palabras: ["moneda", "economia", "precio", "comprar", "compra", "vender", "venta", "caja", "inventario", "material", "fabricacion", "ampliacion"] }
    ];

    const prioridad = prioridades.find(grupo =>
      grupo.palabras.some(palabra => consultaSet.has(palabra))
    );

    const universo = prioridad
      ? documentos.filter(doc => doc.categoria === prioridad.categoria)
      : documentos;

    if (!universo.length) return null;

    const candidatos = [];

    for (const doc of universo) {
      const titulo = tokens(doc.titulo);
      const id = tokens(doc.id);
      const contenido = tokens(doc.contenido);
      const categoria = tokens(doc.categoria);

      const aciertosTitulo = titulo.filter(t => consultaSet.has(t)).length;
      const aciertosId = id.filter(t => consultaSet.has(t)).length;
      const aciertosContenido = contenido.filter(t => consultaSet.has(t)).length;
      const aciertosCategoria = categoria.filter(t => consultaSet.has(t)).length;

      const puntuacion =
        aciertosTitulo * 5 +
        aciertosId * 2 +
        aciertosCategoria * 2 +
        aciertosContenido;

      if (
        puntuacion >= 2 &&
        (aciertosTitulo >= 1 || aciertosContenido >= 2)
      ) {
        candidatos.push({ doc, puntuacion });
      }
    }

    candidatos.sort((a, b) => b.puntuacion - a.puntuacion);

    if (!candidatos.length) return null;
    if (
      candidatos.length > 1 &&
      candidatos[0].puntuacion === candidatos[1].puntuacion
    ) return null;

    return candidatos[0].doc;
  }

  function construirRespuesta(doc) {
    return `${doc.titulo}: ${doc.contenido}`;
  }

  function construirEvidencia(doc) {
    return [{
      fuente: FUENTE,
      archivo: "titans-aprobado.json",
      campo: `documentos.${doc.id}`,
      fragmento: JSON.stringify({
        id: doc.id,
        categoria: doc.categoria,
        titulo: doc.titulo,
        contenido: doc.contenido,
        fuente: doc.fuente,
        version: doc.version
      })
    }];
  }

  function consultar(pregunta) {
    if (
      typeof pregunta !== "string" ||
      !pregunta.trim() ||
      pregunta.length > MAX_PREGUNTA
    ) {
      return {
        oficial: false,
        motivo: "PREGUNTA_INVALIDA",
        temasDetectados: [],
        respuesta: "",
        evidencias: []
      };
    }

    const datos = cargar();

    if (!datos) {
      return {
        oficial: false,
        motivo: "FUENTE_LOCAL_NO_DISPONIBLE",
        temasDetectados: detectarTemaTitans(pregunta) ? ["titans"] : [],
        respuesta: "",
        evidencias: []
      };
    }

    const doc = seleccionar(pregunta, datos.documentos);

    if (!doc) {
      return {
        oficial: false,
        motivo: "SIN_COINCIDENCIA_UNIVOCA",
        temasDetectados: detectarTemaTitans(pregunta) ? ["titans"] : [],
        respuesta: "",
        evidencias: []
      };
    }

    return {
      oficial: true,
      fuente: FUENTE,
      respuesta: construirRespuesta(doc),
      evidencias: construirEvidencia(doc),
      temasDetectados: ["titans"]
    };
  }

  function verificarEvidencias(datos = {}) {
    const { pregunta, respuesta, evidencias } = datos;

    if (
      typeof pregunta !== "string" ||
      !pregunta.trim() ||
      pregunta.length > MAX_PREGUNTA ||
      typeof respuesta !== "string" ||
      !Array.isArray(evidencias) ||
      evidencias.length !== 1
    ) return false;

    const actuales = cargar();
    if (!actuales) return false;

    const doc = seleccionar(pregunta, actuales.documentos);
    if (!doc) return false;

    const esperadas = construirEvidencia(doc);
    const recibida = evidencias[0];
    const esperada = esperadas[0];

    return Boolean(
      recibida &&
      recibida.fuente === esperada.fuente &&
      recibida.archivo === esperada.archivo &&
      recibida.campo === esperada.campo &&
      recibida.fragmento === esperada.fragmento &&
      respuesta.trim() === construirRespuesta(doc)
    );
  }

  function diagnosticar() {
    const datos = cargar();
    return {
      disponible: Boolean(datos),
      documentos: datos ? datos.documentos.length : 0,
      dominio: datos?.dominio || null,
      version: datos?.version || null
    };
  }

  return Object.freeze({
    consultar,
    verificarEvidencias,
    diagnosticar
  });
}

module.exports = {
  crearConsultorConocimientoLocalPrivado,
  FUENTE
};
