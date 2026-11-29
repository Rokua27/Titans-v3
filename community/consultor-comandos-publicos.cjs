"use strict";

const FUENTE = "registro_comandos_publicos";
const ARCHIVO = "utils/commandHandler.js";
const MAX_PREGUNTA = 1000;
const MAX_EVIDENCIAS = 8;

function normalizar(valor) {
  return String(valor)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function texto(valor, maximo) {
  if (typeof valor !== "string") return null;
  const limpio = valor.trim();
  return limpio && limpio.length <= maximo ? limpio : null;
}

function crearConsultorComandosPublicos(opciones = {}) {
  const obtenerTodosLosComandos = opciones.obtenerTodosLosComandos;

  if (typeof obtenerTodosLosComandos !== "function") {
    throw new TypeError("Se requiere obtenerTodosLosComandos.");
  }

  function obtenerListaPublica() {
    const lista = obtenerTodosLosComandos();
    if (!Array.isArray(lista)) return null;

    const resultado = [];
    const vistos = new Set();

    for (const comando of lista) {
      if (!comando || typeof comando !== "object") continue;

      const nombre = texto(comando.nombre, 80);
      const categoria = texto(comando.categoria, 80);
      const descripcion = texto(comando.descripcion, 300);
      const uso = texto(comando.uso, 160);
      const permisos = comando.permisos;
      const alias = comando.alias;

      // Requiere declaración explícita y exclusivamente pública.
      if (
        comando.permisosDeclarados !== true ||
        !Array.isArray(permisos) ||
        permisos.length !== 1 ||
        permisos[0] !== "usuario" ||
        !nombre ||
        !categoria ||
        !descripcion ||
        !uso ||
        !Array.isArray(alias) ||
        normalizar(categoria) === "moderacion"
      ) {
        continue;
      }

      const nombreNormalizado = normalizar(nombre);
      if (!nombreNormalizado || vistos.has(nombreNormalizado)) continue;

      const aliasLimpios = [];
      let aliasInvalidos = false;

      for (const elemento of alias) {
        const valor = texto(elemento, 80);
        if (!valor) {
          aliasInvalidos = true;
          break;
        }
        aliasLimpios.push(valor);
      }

      if (aliasInvalidos) continue;

      vistos.add(nombreNormalizado);
      resultado.push({
        nombre,
        alias: aliasLimpios,
        categoria,
        descripcion,
        uso
      });
    }

    return resultado;
  }

  function seleccionar(pregunta, lista) {
    const consulta = normalizar(pregunta);
    if (!consulta) return null;

    const intencionAyuda =
      /\b(como|uso|usar|comando|comandos|ayuda|sirve|funciona|ejecutar|ejecuto|alias|sintaxis)\b/
        .test(consulta);

    const coincidencias = lista.filter(comando => {
      const identificadores = [comando.nombre, ...comando.alias]
        .map(normalizar)
        .filter(Boolean);

      return identificadores.some(id =>
        consulta === id ||
        (
          intencionAyuda &&
          (` ${consulta} `).includes(` ${id} `)
        )
      );
    });

    if (coincidencias.length === 1) {
      return { tipo: "comando", comandos: coincidencias };
    }

    if (coincidencias.length > 1) return null;

    const categorias = [...new Set(
      lista
        .map(c => c.categoria)
        .filter(c => normalizar(c) === consulta)
    )];

    if (categorias.length !== 1) return null;

    const comandos = lista
      .filter(c => normalizar(c.categoria) === consulta)
      .slice(0, MAX_EVIDENCIAS);

    return comandos.length
      ? { tipo: "categoria", comandos }
      : null;
  }

  function construirRespuesta(seleccion) {
    return seleccion.comandos.map(comando =>
      `📘 ${comando.nombre}\n` +
      `Descripción: ${comando.descripcion}\n` +
      `Uso: ${comando.uso}\n` +
      `Categoría: ${comando.categoria}` +
      (comando.alias.length
        ? `\nAlias: ${comando.alias.join(", ")}`
        : "")
    ).join("\n\n");
  }

  function construirEvidencias(seleccion) {
    return seleccion.comandos.map(comando => ({
      fuente: FUENTE,
      archivo: ARCHIVO,
      campo: `comandos.${comando.nombre}`,
      fragmento: JSON.stringify(comando)
    }));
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

    let lista;
    try {
      lista = obtenerListaPublica();
    } catch {
      return {
        oficial: false,
        motivo: "REGISTRO_NO_DISPONIBLE",
        temasDetectados: [],
        respuesta: "",
        evidencias: []
      };
    }

    if (!lista) {
      return {
        oficial: false,
        motivo: "REGISTRO_NO_DISPONIBLE",
        temasDetectados: [],
        respuesta: "",
        evidencias: []
      };
    }

    const seleccion = seleccionar(pregunta, lista);

    if (!seleccion) {
      return {
        oficial: false,
        motivo: "CONSULTA_AMBIGUA_O_SIN_CAMPO",
        temasDetectados: [],
        respuesta: "",
        evidencias: []
      };
    }

    return {
      oficial: true,
      fuente: FUENTE,
      respuesta: construirRespuesta(seleccion),
      evidencias: construirEvidencias(seleccion)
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
      evidencias.length < 1 ||
      evidencias.length > MAX_EVIDENCIAS
    ) {
      return false;
    }

    let lista;
    try {
      lista = obtenerListaPublica();
    } catch {
      return false;
    }

    if (!lista) return false;

    const seleccion = seleccionar(pregunta, lista);
    if (!seleccion) return false;

    const respuestaActual = construirRespuesta(seleccion);
    const evidenciasActuales = construirEvidencias(seleccion);

    return (
      respuesta.trim() === respuestaActual &&
      JSON.stringify(evidencias) === JSON.stringify(evidenciasActuales)
    );
  }

  return Object.freeze({ consultar, verificarEvidencias });
}

module.exports = { crearConsultorComandosPublicos };
