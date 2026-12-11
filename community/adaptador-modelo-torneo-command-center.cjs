"use strict";

const { crearDatabase } = require("../utils/database");
const { huellaDatos } = require("./validador-aprobacion-command-center.cjs");

const ARCHIVOS = Object.freeze({
  torneo: "torneo.json",
  temporada: "temporada.json",
  fixture: "fixture.json",
  tabla: "tabla.json",
  historial: "historial.json",
  equipos: "equipos.json"
});

const CAMPOS_TORNEO = Object.freeze([
  "nombre", "titulo", "subtitulo", "premio", "proximaFecha",
  "horaInicio", "formato", "maxEquipos", "estado",
  "clasifican", "descripcion", "region"
]);

const CAMPOS_TEMPORADA = Object.freeze([
  "nombre", "estado", "inscripciones", "fechaInicio", "fechaFin"
]);

const CAMPOS_EQUIPO = Object.freeze([
  "nombre", "tag", "region", "inscrito", "temporada",
  "nivel", "xp", "prestigio", "liga",
  "victorias", "derrotas", "empates", "campeonatos"
]);

const CAMPOS_TABLA = Object.freeze([
  "nombre", "puntos", "pj", "jugados", "victorias",
  "derrotas", "empates", "diferencia", "golesFavor",
  "golesContra", "posicion"
]);

const CAMPOS_PARTIDO = Object.freeze([
  "numero", "equipo1", "equipo2", "ganador",
  "fecha", "hora", "jornada", "marcador", "resultado", "estado"
]);

const CAMPOS_HISTORIAL = Object.freeze([
  "temporada", "campeon", "subcampeon", "tercerLugar", "fecha"
]);

function esObjeto(valor) {
  return valor !== null &&
    typeof valor === "object" &&
    !Array.isArray(valor);
}

function validarObjeto(valor, nombre) {
  if (!esObjeto(valor)) {
    throw new Error("ESTRUCTURA_INVALIDA_" + nombre.toUpperCase());
  }
}

function validarLista(valor, nombre) {
  if (!Array.isArray(valor)) {
    throw new Error("ESTRUCTURA_INVALIDA_" + nombre.toUpperCase());
  }

  for (const elemento of valor) {
    if (!esObjeto(elemento)) {
      throw new Error("REGISTRO_INVALIDO_" + nombre.toUpperCase());
    }
  }
}

function valorSeguro(valor) {
  if (typeof valor === "string") return valor.trim().slice(0, 300);
  if (typeof valor === "boolean") return valor;
  if (typeof valor === "number" && Number.isFinite(valor)) return valor;
  return undefined;
}

function proyectarObjeto(origen, campos) {
  const salida = {};

  for (const campo of campos) {
    const valor = valorSeguro(origen[campo]);
    if (valor !== undefined) salida[campo] = valor;
  }

  return salida;
}

function proyectarConstanciaCommandCenter(torneo) {
  const metadata = torneo && torneo._titansCommandCenter;
  const operacionId = metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? metadata.operacionId
    : null;
  return {
    operacionId: typeof operacionId === "string" && /^[a-f0-9]{32}$/.test(operacionId)
      ? operacionId
      : null
  };
}
function crearAdaptadorModeloTorneoCommandCenter({
  directorio,
  leerArchivo
} = {}) {
  if (directorio !== undefined &&
      (typeof directorio !== "string" || !directorio.trim())) {
    throw new Error("DIRECTORIO_DATOS_INVALIDO");
  }

  if (leerArchivo !== undefined && typeof leerArchivo !== "function") {
    throw new Error("LECTOR_DE_ARCHIVOS_INVALIDO");
  }

  const database = leerArchivo
    ? null
    : crearDatabase(directorio ? { directorio } : {});

  function leer(nombre) {
    return leerArchivo
      ? leerArchivo(nombre)
      : database.leerJSONEstricto(nombre);
  }

  function leerDocumentos() {
    const documentos = {};

    for (const [clave, archivo] of Object.entries(ARCHIVOS)) {
      const contenido = leer(archivo);

      if (contenido === null || contenido === undefined) {
        throw new Error("ARCHIVO_AUSENTE_" + clave.toUpperCase());
      }

      documentos[clave] = contenido;
    }

    validarObjeto(documentos.torneo, "torneo");
    validarObjeto(documentos.temporada, "temporada");
    validarObjeto(documentos.fixture, "fixture");
    validarObjeto(documentos.tabla, "tabla");
    validarObjeto(documentos.historial, "historial");
    validarObjeto(documentos.equipos, "equipos");

    validarLista(documentos.fixture.enfrentamientos, "fixture");
    validarLista(documentos.tabla.equipos, "tabla");
    validarLista(documentos.historial.temporadas, "historial");

    for (const [nombre, equipo] of Object.entries(documentos.equipos)) {
      if (!nombre.trim() || !esObjeto(equipo)) {
        throw new Error("REGISTRO_INVALIDO_EQUIPOS");
      }
    }

    return documentos;
  }

  function proyectar(documentos) {
    const partidos = documentos.fixture.enfrentamientos;
    const equipos = Object.entries(documentos.equipos)
      .map(([clave, equipo]) => ({
        ...proyectarObjeto(equipo, CAMPOS_EQUIPO),
        nombre: valorSeguro(equipo.nombre) || clave
      }));

    const inscritos = equipos.filter(equipo => equipo.inscrito === true);
    const partidosJugados = partidos.filter(partido =>
      partido.ganador !== null &&
      partido.ganador !== undefined &&
      partido.ganador !== ""
    ).length;

    const proximo = partidos.find(partido =>
      partido.ganador === null ||
      partido.ganador === undefined ||
      partido.ganador === ""
    );

    const tabla = documentos.tabla.equipos;
    const historial = documentos.historial.temporadas;

    return {
      torneo: proyectarObjeto(documentos.torneo, CAMPOS_TORNEO),
      commandCenter: proyectarConstanciaCommandCenter(documentos.torneo),
      temporada: proyectarObjeto(documentos.temporada, CAMPOS_TEMPORADA),
      inscritos: inscritos.length,
      totalEquipos: equipos.length,
      partidosJugados,
      partidosTotales: partidos.length,
      progreso: partidos.length
        ? Math.round((partidosJugados / partidos.length) * 100)
        : 0,
      proximoPartido: proximo
        ? proyectarObjeto(proximo, CAMPOS_PARTIDO)
        : null,
      lider: tabla.length
        ? valorSeguro(tabla[0].nombre) || null
        : null,
      campeonActual: historial.length
        ? valorSeguro(historial[0].campeon) || null
        : null,
      tabla: tabla.slice(0, 500).map(registro =>
        proyectarObjeto(registro, CAMPOS_TABLA)
      ),
      historial: historial.slice(0, 200).map(registro =>
        proyectarObjeto(registro, CAMPOS_HISTORIAL)
      ),
      equipos: equipos.slice(0, 500)
    };
  }

  async function obtenerModelo() {
    try {
      const documentos = leerDocumentos();

      // La huella incluye los seis documentos originales completos.
      // Solo se devuelve la huella; nunca se exponen los documentos crudos.
      const huella = huellaDatos(documentos);
      const datos = proyectar(documentos);

      return {
        disponible: true,
        datos,
        huella
      };
    } catch (error) {
      const motivo = typeof error?.message === "string" &&
        /^[A-Z0-9_]+$/.test(error.message)
        ? error.message
        : "ERROR_LECTURA_ESTADO_TORNEO";

      return {
        disponible: false,
        motivo,
        datos: null,
        huella: null
      };
    }
  }

  return Object.freeze({ obtenerModelo });
}

module.exports = {
  crearAdaptadorModeloTorneoCommandCenter,
  ARCHIVOS,
  CAMPOS_TORNEO,
  CAMPOS_TEMPORADA,
  CAMPOS_EQUIPO,
  CAMPOS_TABLA,
  CAMPOS_PARTIDO,
  CAMPOS_HISTORIAL
};
