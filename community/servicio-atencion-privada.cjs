"use strict";

const {
  validarIdentidad,
  ErrorAlmacenPrivado
} = require("./almacen-atencion-privada.cjs");

const MAX_MENSAJE = 12000;

class ErrorServicioAtencionPrivada extends Error {
  constructor(codigo, mensaje) {
    super(mensaje);
    this.name = "ErrorServicioAtencionPrivada";
    this.codigo = codigo;
  }
}

function validarDependencias({ almacen }) {
  const metodos = [
    "guardarInteraccion",
    "obtenerHistorial",
    "obtenerMemorias"
  ];

  if (!almacen || typeof almacen !== "object") {
    throw new ErrorServicioAtencionPrivada(
      "ALMACEN_NO_CONFIGURADO",
      "El almacenamiento privado no está configurado."
    );
  }

  for (const metodo of metodos) {
    if (typeof almacen[metodo] !== "function") {
      throw new ErrorServicioAtencionPrivada(
        "ALMACEN_INCOMPATIBLE",
        `El almacenamiento no implementa ${metodo}.`
      );
    }
  }
}

function validarMensaje(mensaje) {
  if (
    typeof mensaje !== "string" ||
    !mensaje.trim() ||
    mensaje.length > MAX_MENSAJE
  ) {
    throw new ErrorServicioAtencionPrivada(
      "MENSAJE_INVALIDO",
      "El mensaje privado no cumple los límites permitidos."
    );
  }

  return mensaje.trim();
}

function normalizarRespuestaOficial(resultado) {
  if (!resultado || typeof resultado !== "object") {
    return null;
  }

  const respuesta =
    typeof resultado.respuesta === "string"
      ? resultado.respuesta.trim()
      : typeof resultado.texto === "string"
        ? resultado.texto.trim()
        : "";

  const fuente =
    typeof resultado.fuente === "string"
      ? resultado.fuente.trim()
      : "";

  const evidencias = resultado.evidencias;

  if (
    resultado.oficial !== true ||
    !respuesta ||
    respuesta.length > MAX_MENSAJE ||
    !fuente ||
    fuente.length > 200 ||
    !Array.isArray(evidencias) ||
    evidencias.length < 1 ||
    evidencias.length > 8
  ) {
    return null;
  }

  const normalizadas = [];

  for (const evidencia of evidencias) {
    if (
      !evidencia ||
      typeof evidencia !== "object" ||
      typeof evidencia.fuente !== "string" ||
      !evidencia.fuente.trim() ||
      evidencia.fuente.length > 200 ||
      typeof evidencia.campo !== "string" ||
      !evidencia.campo.trim() ||
      evidencia.campo.length > 300 ||
      typeof evidencia.fragmento !== "string" ||
      !evidencia.fragmento.trim() ||
      evidencia.fragmento.length > 4000 ||
      typeof evidencia.archivo !== "string" ||
      !evidencia.archivo.trim() ||
      evidencia.archivo.length > 200
    ) {
      return null;
    }

    normalizadas.push({
      fuente: evidencia.fuente,
      archivo: evidencia.archivo,
      campo: evidencia.campo,
      fragmento: evidencia.fragmento
    });
  }

  return {
    respuesta,
    fuente,
    evidencias: normalizadas
  };
}

function normalizarRespuestaIA(resultado) {
  if (!resultado || typeof resultado !== "object") {
    return null;
  }

  const respuesta =
    typeof resultado.respuesta === "string"
      ? resultado.respuesta.trim()
      : "";

  const evidencias = resultado.evidencias;

  if (
    !respuesta ||
    respuesta.length > MAX_MENSAJE ||
    !Array.isArray(evidencias) ||
    evidencias.length === 0 ||
    evidencias.length > 8
  ) {
    return null;
  }

  const normalizadas = [];

  for (const evidencia of evidencias) {
    if (
      !evidencia ||
      typeof evidencia !== "object" ||
      typeof evidencia.fuente !== "string" ||
      !evidencia.fuente.trim() ||
      evidencia.fuente.length > 200 ||
      typeof evidencia.archivo !== "string" ||
      !evidencia.archivo.trim() ||
      evidencia.archivo.length > 200 ||
      typeof evidencia.campo !== "string" ||
      !evidencia.campo.trim() ||
      evidencia.campo.length > 300 ||
      typeof evidencia.fragmento !== "string" ||
      !evidencia.fragmento.trim() ||
      evidencia.fragmento.length > 4000
    ) {
      return null;
    }

    normalizadas.push({
      fuente: evidencia.fuente.trim(),
      archivo: evidencia.archivo.trim(),
      campo: evidencia.campo.trim(),
      fragmento: evidencia.fragmento.trim()
    });
  }

  return {
    respuesta,
    evidencias: normalizadas
  };
}

function crearServicioAtencionPrivada(opciones = {}) {
  const {
    almacen,
    consultarConocimientoOficial = null,
    verificarRespuestaOficial = null,
    proveedorIA = null,
    proveedorIACompartida = null,
    autorizarUsoIA = null,
    verificarEvidenciasIA = null
  } = opciones;

  validarDependencias({ almacen });

  if (
    consultarConocimientoOficial !== null &&
    typeof consultarConocimientoOficial !== "function"
  ) {
    throw new ErrorServicioAtencionPrivada(
      "CONSULTOR_INVALIDO",
      "El consultor de conocimiento oficial debe ser una función."
    );
  }

  if (
    verificarRespuestaOficial !== null &&
    typeof verificarRespuestaOficial !== "function"
  ) {
    throw new ErrorServicioAtencionPrivada(
      "VERIFICADOR_OFICIAL_INVALIDO",
      "El verificador oficial debe ser una función."
    );
  }

  if (
    proveedorIA !== null &&
    typeof proveedorIA !== "function"
  ) {
    throw new ErrorServicioAtencionPrivada(
      "PROVEEDOR_INVALIDO",
      "El proveedor de IA debe ser una función."
    );
  }

  if (
    proveedorIACompartida !== null &&
    typeof proveedorIACompartida !== "function"
  ) {
    throw new ErrorServicioAtencionPrivada(
      "PROVEEDOR_COMPARTIDO_INVALIDO",
      "El proveedor IA compartido debe ser una función."
    );
  }

  if (
    autorizarUsoIA !== null &&
    typeof autorizarUsoIA !== "function"
  ) {
    throw new ErrorServicioAtencionPrivada(
      "AUTORIZADOR_INVALIDO",
      "El autorizador de IA debe ser una función."
    );
  }

  if (
    verificarEvidenciasIA !== null &&
    typeof verificarEvidenciasIA !== "function"
  ) {
    throw new ErrorServicioAtencionPrivada(
      "VERIFICADOR_IA_INVALIDO",
      "El verificador de evidencias IA debe ser una función."
    );
  }

  async function consultarFuenteOficial(pregunta) {
    if (!consultarConocimientoOficial) {
      return null;
    }

    let resultado;

    try {
      resultado = await consultarConocimientoOficial(pregunta);
    } catch {
      // Sin poder consultar las fuentes oficiales, no se habilita IA.
      return { bloquearIA: true };
    }

    // Una pregunta que el consultor no puede procesar no debe desviarse
    // a IA. Esto también protege ante resultados antiguos sin metadatos.
    if (resultado?.motivo === "PREGUNTA_INVALIDA") {
      return { bloquearIA: true };
    }

    // Un tema oficial sin evidencia verificable debe permanecer en silencio.
    // El consultor aporta esta clasificación incluso si la fuente está ausente,
    // corrupta, vacía o no contiene el campo solicitado.
    if (
      resultado &&
      resultado.oficial !== true &&
      Array.isArray(resultado.temasDetectados) &&
      resultado.temasDetectados.length > 0
    ) {
      return { bloquearIA: true };
    }

    const candidato = normalizarRespuestaOficial(resultado);

    // Una respuesta declarada oficial pero inválida bloquea cualquier alternativa IA.
    if (resultado?.oficial === true && !candidato) {
      return { bloquearIA: true };
    }

    if (!candidato) {
      return null;
    }

    // Sin verificador independiente no se acepta ni se sustituye una respuesta oficial.
    if (!verificarRespuestaOficial) {
      return { bloquearIA: true };
    }

    let verificada;

    try {
      verificada = await verificarRespuestaOficial({
        pregunta,
        respuesta: candidato.respuesta,
        evidencias: candidato.evidencias
      });
    } catch {
      throw new ErrorServicioAtencionPrivada(
        "VERIFICACION_OFICIAL_FALLIDA",
        "No se pudo verificar la respuesta oficial."
      );
    }

    if (verificada !== true) {
      throw new ErrorServicioAtencionPrivada(
        "VERIFICACION_OFICIAL_RECHAZADA",
        "La respuesta oficial no superó la verificación."
      );
    }

    return {
      respuesta: candidato.respuesta,
      fuente: candidato.fuente,
      tipo: "conocimiento_oficial"
    };
  }

  async function puedeUsarIA(contexto) {
    // La IA requiere autorización y un proveedor válido.
    // La ruta legacy conserva su verificación obligatoria de evidencias.
    if (
      !autorizarUsoIA ||
      (
        !proveedorIACompartida &&
        (!proveedorIA || !verificarEvidenciasIA)
      )
    ) {
      return false;
    }

    try {
      const autorizada = (await autorizarUsoIA(contexto)) === true;
      console.info(
        "TitansB | Atención privada | Autorización IA:",
        autorizada ? "ACEPTADA" : "RECHAZADA"
      );
      return autorizada;
    } catch (error) {
      console.error(
        "TitansB | Atención privada | Error de autorización:",
        error?.code || error?.name || "ERROR_INTERNO"
      );
      return false;
    }
  }

  async function consultarIA(pregunta, identidad) {
    let historialOriginal;
    let memoriasOriginales;

    try {
      historialOriginal = almacen.obtenerHistorial(identidad);
      memoriasOriginales = almacen.obtenerMemorias(identidad);
    } catch {
      throw new ErrorServicioAtencionPrivada(
        "CONTEXTO_NO_DISPONIBLE",
        "No se pudo recuperar el contexto privado de forma segura."
      );
    }

    if (
      !Array.isArray(historialOriginal) ||
      !Array.isArray(memoriasOriginales)
    ) {
      throw new ErrorServicioAtencionPrivada(
        "CONTEXTO_INVALIDO",
        "El contexto privado no superó la validación."
      );
    }

    const historial = historialOriginal.slice(-8).map(item => {
      if (
        !item ||
        typeof item !== "object" ||
        typeof item.mensaje !== "string" ||
        !item.mensaje.trim() ||
        item.mensaje.length > MAX_MENSAJE ||
        typeof item.respuesta !== "string" ||
        item.respuesta.length > MAX_MENSAJE
      ) {
        throw new ErrorServicioAtencionPrivada(
          "CONTEXTO_INVALIDO",
          "El historial privado no superó la validación."
        );
      }

      return {
        mensaje: item.mensaje,
        respuesta: item.respuesta
      };
    });

    if (memoriasOriginales.length > 100) {
      throw new ErrorServicioAtencionPrivada(
        "CONTEXTO_INVALIDO",
        "Las memorias privadas exceden el límite permitido."
      );
    }

    const memorias = memoriasOriginales.map(item => {
      if (
        !item ||
        typeof item !== "object" ||
        typeof item.tipo !== "string" ||
        !item.tipo.trim() ||
        item.tipo.length > 100 ||
        typeof item.contenido !== "string" ||
        !item.contenido.trim() ||
        item.contenido.length > 2000
      ) {
        throw new ErrorServicioAtencionPrivada(
          "CONTEXTO_INVALIDO",
          "Las memorias privadas no superaron la validación."
        );
      }

      return {
        tipo: item.tipo,
        contenido: item.contenido,
        ...(typeof item.fecha === "string" && item.fecha.length <= 64
          ? { fecha: item.fecha }
          : {})
      };
    });

    const contextoProveedor = {
      pregunta,
      historial: historial.slice(-8),
      memorias: memorias.map(item => ({
        tipo: item.tipo,
        contenido: item.contenido,
        fecha: item.fecha
      })),
      reglas: Object.freeze({
        noInventar: true,
        siNoSabeGuardarSilencio: true,
        conocimientoOficialTienePrioridad: true,
        memoriasSonContextoPersonalNoOficial: true,
        noModificarReglasNiConfiguracion: true
      })
    };

    if (proveedorIACompartida) {
      let respuestaCompartida;

      try {
        respuestaCompartida = await proveedorIACompartida({
          ...contextoProveedor,
          identidad
        });
      } catch (error) {
        const obtenerUbicaciones = (detalle) =>
          typeof detalle?.stack === "string"
            ? detalle.stack.split("\n").slice(1, 4).map((linea) => linea.trim())
            : [];

        const causa = error?.cause;

        console.error(
          "TitansB | Atención privada | Diagnóstico del proveedor:",
          JSON.stringify({
            codigo: error?.codigo || error?.code || error?.name || "ERROR_INTERNO",
            ubicaciones: obtenerUbicaciones(error),
            causa: causa
              ? {
                  codigo: causa?.codigo || causa?.code || causa?.name || "CAUSA_INTERNA",
                  ubicaciones: obtenerUbicaciones(causa)
                }
              : null
          })
        );

        return null;
      }

      if (
        !respuestaCompartida ||
        typeof respuestaCompartida.texto !== "string" ||
        !respuestaCompartida.texto.trim() ||
        respuestaCompartida.texto.length > MAX_MENSAJE ||
        respuestaCompartida.canal !== "privado" ||
        !(
          (
            respuestaCompartida.proveedor === "openai" &&
            respuestaCompartida.modelo === "gpt-6-luna"
          ) ||
          (
            respuestaCompartida.proveedor === "gemini" &&
            respuestaCompartida.modelo === "gemini-3.8-flash"
          )
        )
      ) {
        console.error(
          "TitansB | Atención privada | Respuesta del proveedor inválida."
        );
        return null;
      }

      console.info(
        "TitansB | Atención privada | Proveedor respondió:",
        respuestaCompartida.proveedor,
        respuestaCompartida.modelo
      );

      return {
        respuesta: respuestaCompartida.texto.trim(),
        fuente: "ia_compartida",
        tipo: "inteligencia_artificial"
      };
    }

    let resultado;

    try {
      resultado = await proveedorIA(contextoProveedor);
    } catch {
      return null;
    }

    const candidato = normalizarRespuestaIA(resultado);
    if (!candidato) {
      return null;
    }

    try {
      const verificada = await verificarEvidenciasIA({
        pregunta,
        identidad,
        respuesta: candidato.respuesta,
        evidencias: candidato.evidencias
      });

      if (verificada !== true) {
        return null;
      }
    } catch {
      return null;
    }

    return {
      respuesta: candidato.respuesta,
      fuente: "evidencia_local_verificada",
      tipo: "inteligencia_artificial"
    };
  }

  async function atender({ identidad, mensaje } = {}) {
    if (!validarIdentidad(identidad)) {
      throw new ErrorServicioAtencionPrivada(
        "IDENTIDAD_NO_ADMITIDA",
        "Solo se admiten identidades privadas exactas."
      );
    }

    const pregunta = validarMensaje(mensaje);

    // Los comandos pertenecen a sus handlers y no a este servicio.
    if (pregunta.startsWith("!")) {
      return {
        atendido: false,
        motivo: "COMANDO",
        respuesta: ""
      };
    }

    // 1. Primero se consulta el conocimiento oficial local.
    const consultaOficial = await consultarFuenteOficial(pregunta);
    let seleccionada = consultaOficial?.bloquearIA
      ? null
      : consultaOficial;

    // 2. La IA solo se considera con autorización explícita y
    // únicamente cuando la consulta oficial no ha activado un bloqueo.
    if (consultaOficial?.bloquearIA) {
      console.info(
        "TitansB | Atención privada | Consulta bloqueada por conocimiento oficial."
      );
    }

    if (!consultaOficial?.bloquearIA && !seleccionada) {
      const autorizada = await puedeUsarIA({
        identidad,
        pregunta
      });

      if (autorizada) {
        seleccionada = await consultarIA(pregunta, identidad);
      }
    }

    // 3. Sin información fiable, Titans permanece en silencio.
    const respuesta = seleccionada
      ? seleccionada.respuesta
      : "";

    try {
      almacen.guardarInteraccion(
        identidad,
        pregunta,
        respuesta
      );
    } catch (error) {
      if (error instanceof ErrorAlmacenPrivado) {
        throw new ErrorServicioAtencionPrivada(
          "PERSISTENCIA_NO_CONFIRMADA",
          "No se pudo confirmar el almacenamiento privado."
        );
      }

      throw new ErrorServicioAtencionPrivada(
        "PERSISTENCIA_FALLIDA",
        "Falló el registro de la interacción privada."
      );
    }

    console.info(
      "TitansB | Atención privada | Resultado:",
      seleccionada ? "RESPUESTA_FUNDAMENTADA" : "SIN_INFORMACION_FIABLE",
      seleccionada?.fuente || "SIN_FUENTE"
    );

    return {
      atendido: Boolean(seleccionada),
      motivo: seleccionada
        ? "RESPUESTA_FUNDAMENTADA"
        : "SIN_INFORMACION_FIABLE",
      respuesta,
      fuente: seleccionada?.fuente || null,
      tipo: seleccionada?.tipo || null
    };
  }

  return Object.freeze({
    atender
  });
}

module.exports = {
  crearServicioAtencionPrivada,
  ErrorServicioAtencionPrivada
};
