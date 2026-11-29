"use strict";

const assert = require("assert");

const {
  crearServicioAtencionPrivada,
  ErrorServicioAtencionPrivada
} = require("../../community/servicio-atencion-privada.cjs");

const A = "573001111111@s.whatsapp.net";
const B = "573002222222@lid";

const datos = new Map();

function registro(id) {
  if (!datos.has(id)) {
    datos.set(id, {
      historial: [],
      memorias: []
    });
  }

  return datos.get(id);
}

const almacen = {
  guardarInteraccion(id, mensaje, respuesta) {
    registro(id).historial.push({ mensaje, respuesta });
  },

  obtenerHistorial(id) {
    return registro(id).historial.slice();
  },

  obtenerMemorias(id) {
    return registro(id).memorias.slice();
  }
};

let aprobadas = 0;

function prueba(nombre, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      aprobadas++;
      console.log(`OK ${aprobadas}: ${nombre}`);
    });
}

async function ejecutar() {
  await prueba("Rechaza identidades no admitidas", async () => {
    const servicio = crearServicioAtencionPrivada({ almacen });

    await assert.rejects(
      servicio.atender({
        identidad: "573001111111@g.us",
        mensaje: "Hola"
      }),
      error =>
        error instanceof ErrorServicioAtencionPrivada &&
        error.codigo === "IDENTIDAD_NO_ADMITIDA"
    );
  });

  await prueba("Prioriza conocimiento oficial y no consulta IA", async () => {
    let llamadasIA = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async pregunta => {
        assert.strictEqual(typeof pregunta, "string");
        return {
          oficial: true,
          fuente: "reglamento_aprobado",
          respuesta: "La regla oficial es esta.",
          evidencias: [{
            fuente: "reglamento_aprobado",
            archivo: "reglamento_aprobado",
            campo: "regla",
            fragmento: "La regla oficial es esta."
          }]
        };
      },
      verificarRespuestaOficial: async candidato => {
        assert.strictEqual(candidato.pregunta, "¿Cuál es la regla?");
        assert.strictEqual(candidato.evidencias.length, 1);
        assert.strictEqual(
          candidato.evidencias[0].campo,
          "regla"
        );
        return true;
      },
      proveedorIA: async () => {
        llamadasIA++;
        return {
          fundamentada: true,
          respuesta: "Respuesta IA"
        };
      },
      autorizarUsoIA: async () => true
    });

    const resultado = await servicio.atender({
      identidad: A,
      mensaje: "¿Cuál es la regla?"
    });

    assert.strictEqual(resultado.atendido, true);
    assert.strictEqual(resultado.respuesta, "La regla oficial es esta.");
    assert.strictEqual(resultado.tipo, "conocimiento_oficial");
    assert.strictEqual(llamadasIA, 0);
  });

  await prueba("Rechaza una respuesta oficial sin evidencias", async () => {
    let llamadasVerificador = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async () => ({
        oficial: true,
        fuente: "fuente_local",
        respuesta: "Respuesta sin respaldo.",
        evidencias: []
      }),
      verificarRespuestaOficial: async () => {
        llamadasVerificador++;
        return true;
      }
    });

    const resultado = await servicio.atender({
      identidad: A,
      mensaje: "Consulta sin evidencias"
    });

    assert.strictEqual(resultado.atendido, false);
    assert.strictEqual(resultado.respuesta, "");
    assert.strictEqual(llamadasVerificador, 0);
  });

  await prueba("No deriva a IA una respuesta declarada oficial pero mal formada", async () => {
    let llamadasAutorizador = 0;
    let llamadasIA = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async () => ({
        oficial: true,
        fuente: "fuente_local",
        respuesta: "Respuesta sin evidencia.",
        evidencias: []
      }),
      autorizarUsoIA: async () => {
        llamadasAutorizador++;
        return true;
      },
      proveedorIA: async () => {
        llamadasIA++;
        return null;
      },
      verificarEvidenciasIA: async () => true
    });

    const resultado = await servicio.atender({
      identidad: A,
      mensaje: "Consulta oficial mal formada"
    });

    assert.strictEqual(resultado.atendido, false);
    assert.strictEqual(resultado.respuesta, "");
    assert.strictEqual(llamadasAutorizador, 0);
    assert.strictEqual(llamadasIA, 0);
  });

  await prueba("No deriva a IA si falta el verificador de una respuesta oficial", async () => {
    let llamadasAutorizador = 0;
    let llamadasIA = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async () => ({
        oficial: true,
        fuente: "fuente_local",
        respuesta: "Respuesta candidata.",
        evidencias: [{
          fuente: "fuente_local",
          archivo: "fuente_local",
          campo: "estado",
          fragmento: "Respuesta candidata."
        }]
      }),
      autorizarUsoIA: async () => {
        llamadasAutorizador++;
        return true;
      },
      proveedorIA: async () => {
        llamadasIA++;
        return null;
      },
      verificarEvidenciasIA: async () => true
    });

    const resultado = await servicio.atender({
      identidad: A,
      mensaje: "Consulta sin verificador oficial"
    });

    assert.strictEqual(resultado.atendido, false);
    assert.strictEqual(resultado.respuesta, "");
    assert.strictEqual(llamadasAutorizador, 0);
    assert.strictEqual(llamadasIA, 0);
  });

  await prueba("Rechaza evidencias oficiales incompletas", async () => {
    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async () => ({
        oficial: true,
        fuente: "fuente_local",
        respuesta: "Respuesta incompleta.",
        evidencias: [{
          fuente: "fuente_local",
          archivo: "fuente_local",
          campo: "estado"
        }]
      }),
      verificarRespuestaOficial: async () => true
    });

    const resultado = await servicio.atender({
      identidad: B,
      mensaje: "Consulta con evidencia incompleta"
    });

    assert.strictEqual(resultado.atendido, false);
    assert.strictEqual(resultado.respuesta, "");
  });

  await prueba("Permanece en silencio cuando no hay información fiable", async () => {
    const servicio = crearServicioAtencionPrivada({ almacen });

    const resultado = await servicio.atender({
      identidad: A,
      mensaje: "Pregunta sin respuesta conocida"
    });

    assert.strictEqual(resultado.atendido, false);
    assert.strictEqual(resultado.respuesta, "");
    assert.strictEqual(
      resultado.motivo,
      "SIN_INFORMACION_FIABLE"
    );

    const historial = almacen.obtenerHistorial(A);
    assert.strictEqual(
      historial.at(-1).respuesta,
      ""
    );
  });

  await prueba("No utiliza IA sin autorización explícita", async () => {
    let llamadasIA = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      proveedorIA: async () => {
        llamadasIA++;
        return {
          fundamentada: true,
          respuesta: "No debería ejecutarse.",
          evidencias: [{
            fuente: "prueba",
            fragmento: "Evidencia de prueba."
          }]
        };
      },
      verificarEvidenciasIA: async () => true
    });

    const resultado = await servicio.atender({
      identidad: A,
      mensaje: "Consulta privada"
    });

    assert.strictEqual(llamadasIA, 0);
    assert.strictEqual(resultado.atendido, false);
  });

  await prueba("Entrega a IA únicamente los datos de la identidad consultada", async () => {
    registro(A).memorias.push({
      id: "memoria-a",
      tipo: "preferencia",
      contenido: "Dato privado A",
      fecha: new Date().toISOString()
    });

    registro(B).memorias.push({
      id: "memoria-b",
      tipo: "preferencia",
      contenido: "Dato privado B",
      fecha: new Date().toISOString()
    });

    let contextoRecibido;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      autorizarUsoIA: async () => true,
      proveedorIA: async contexto => {
        contextoRecibido = contexto;

        return {
          fundamentada: false,
          respuesta: "Respuesta con evidencia.",
          evidencias: [{
            fuente: "documentacion_local",
            archivo: "documentacion.json",
            campo: "contenido",
            fragmento: "Fragmento de prueba verificable."
          }]
        };
      },
      verificarEvidenciasIA: async candidato => {
        assert.strictEqual(candidato.identidad, A);
        assert.strictEqual(candidato.evidencias.length, 1);
        assert.deepStrictEqual(candidato.evidencias[0], {
          fuente: "documentacion_local",
          archivo: "documentacion.json",
          campo: "contenido",
          fragmento: "Fragmento de prueba verificable."
        });
        return true;
      }
    });

    const resultado = await servicio.atender({
      identidad: A,
      mensaje: "Continúa nuestra conversación"
    });

    assert.strictEqual(resultado.atendido, true);
    assert.ok(
      contextoRecibido.memorias.some(
        item => item.contenido === "Dato privado A"
      )
    );
    assert.ok(
      !contextoRecibido.memorias.some(
        item => item.contenido === "Dato privado B"
      )
    );
    assert.strictEqual(
      contextoRecibido.reglas.noInventar,
      true
    );
  });

  await prueba("Rechaza respuestas de IA sin fundamento declarado", async () => {
    const servicio = crearServicioAtencionPrivada({
      almacen,
      autorizarUsoIA: async () => true,
      proveedorIA: async () => ({
        fundamentada: true,
        respuesta: "Una posible invención."
      }),
      verificarEvidenciasIA: async () => true
    });

    const resultado = await servicio.atender({
      identidad: B,
      mensaje: "Pregunta sin respaldo"
    });

    assert.strictEqual(resultado.atendido, false);
    assert.strictEqual(resultado.respuesta, "");
  });

  await prueba("No procesa comandos del bot", async () => {
    let consultas = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async () => {
        consultas++;
        return null;
      }
    });

    const antes = almacen.obtenerHistorial(A).length;

    const resultado = await servicio.atender({
      identidad: A,
      mensaje: "!daily"
    });

    assert.strictEqual(resultado.motivo, "COMANDO");
    assert.strictEqual(consultas, 0);
    assert.strictEqual(
      almacen.obtenerHistorial(A).length,
      antes
    );
  });

  await prueba("No confirma atención si falla la persistencia", async () => {
    const almacenRoto = {
      guardarInteraccion() {
        throw new Error("Fallo simulado");
      },
      obtenerHistorial() {
        return [];
      },
      obtenerMemorias() {
        return [];
      }
    };

    const servicio = crearServicioAtencionPrivada({
      almacen: almacenRoto,
      consultarConocimientoOficial: async pregunta => {
        assert.strictEqual(typeof pregunta, "string");
        return {
          oficial: true,
          fuente: "prueba",
          respuesta: "Respuesta de prueba.",
          evidencias: [{
            fuente: "prueba",
            archivo: "prueba",
            campo: "respuesta",
            fragmento: "Respuesta de prueba."
          }]
        };
      },
      verificarRespuestaOficial: async candidato => {
        assert.strictEqual(candidato.evidencias.length, 1);
        return true;
      }
    });

    await assert.rejects(
      servicio.atender({
        identidad: A,
        mensaje: "Consulta"
      }),
      error =>
        error instanceof ErrorServicioAtencionPrivada &&
        error.codigo === "PERSISTENCIA_FALLIDA"
    );
  });


  await prueba("Detiene el flujo si el verificador oficial rechaza la respuesta", async () => {
    let llamadasIA = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async () => ({
        oficial: true,
        fuente: "fuente_local",
        respuesta: "Candidata no aprobada.",
        evidencias: [{
          fuente: "fuente_local",
          archivo: "fuente_local",
          campo: "estado",
          fragmento: "Candidata no aprobada."
        }]
      }),
      verificarRespuestaOficial: async () => false,
      autorizarUsoIA: async () => true,
      proveedorIA: async () => {
        llamadasIA++;
        return null;
      },
      verificarEvidenciasIA: async () => true
    });

    await assert.rejects(
      servicio.atender({
        identidad: A,
        mensaje: "Consulta oficial"
      }),
      error =>
        error instanceof ErrorServicioAtencionPrivada &&
        error.codigo === "VERIFICACION_OFICIAL_RECHAZADA"
    );

    assert.strictEqual(llamadasIA, 0);
  });

  await prueba("Detiene el flujo si falla el verificador oficial", async () => {
    let llamadasIA = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async () => ({
        oficial: true,
        fuente: "fuente_local",
        respuesta: "Candidata no verificable.",
        evidencias: [{
          fuente: "fuente_local",
          archivo: "fuente_local",
          campo: "estado",
          fragmento: "Candidata no verificable."
        }]
      }),
      verificarRespuestaOficial: async () => {
        throw new Error("Fallo simulado del verificador");
      },
      autorizarUsoIA: async () => true,
      proveedorIA: async () => {
        llamadasIA++;
        return null;
      },
      verificarEvidenciasIA: async () => true
    });

    await assert.rejects(
      servicio.atender({
        identidad: A,
        mensaje: "Consulta oficial"
      }),
      error =>
        error instanceof ErrorServicioAtencionPrivada &&
        error.codigo === "VERIFICACION_OFICIAL_FALLIDA"
    );

    assert.strictEqual(llamadasIA, 0);
  });

  await prueba("No consulta IA si un tema oficial carece de evidencia verificable", async () => {
    let llamadasIA = 0;
    let llamadasAutorizador = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async () => ({
        oficial: false,
        motivo: "CONSULTA_AMBIGUA_O_SIN_CAMPO",
        respuesta: "",
        evidencias: [],
        temasDetectados: ["torneo"],
        fuentesRequeridas: ["torneo.json"],
        estadoFuentes: { torneo: "AUSENTE" }
      }),
      autorizarUsoIA: async () => {
        llamadasAutorizador++;
        return true;
      },
      proveedorIA: async () => {
        llamadasIA++;
        return {
          respuesta: "Respuesta no autorizada.",
          evidencias: [{
            fuente: "memoria",
            fragmento: "Dato sin verificación oficial."
          }]
        };
      },
      verificarEvidenciasIA: async () => true
    });

    const resultado = await servicio.atender({
      identidad: A,
      mensaje: "¿Cuál es el estado del torneo?"
    });

    assert.strictEqual(resultado.atendido, false);
    assert.strictEqual(resultado.respuesta, "");
    assert.strictEqual(resultado.motivo, "SIN_INFORMACION_FIABLE");
    assert.strictEqual(llamadasAutorizador, 0);
    assert.strictEqual(llamadasIA, 0);

    const historial = almacen.obtenerHistorial(A);
    assert.strictEqual(historial.at(-1).respuesta, "");
  });

  await prueba("Bloquea IA cuando el consultor devuelve PREGUNTA_INVALIDA sin metadatos", async () => {
    let llamadasIA = 0;
    let llamadasAutorizador = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async pregunta => {
        assert.ok(pregunta.length > 1000);
        return {
          oficial: false,
          motivo: "PREGUNTA_INVALIDA",
          respuesta: "",
          evidencias: []
        };
      },
      autorizarUsoIA: async () => {
        llamadasAutorizador++;
        return true;
      },
      proveedorIA: async () => {
        llamadasIA++;
        return {
          respuesta: "No debe producirse esta respuesta.",
          evidencias: [{
            fuente: "memoria",
            fragmento: "Evidencia de prueba."
          }]
        };
      },
      verificarEvidenciasIA: async () => true
    });

    const resultado = await servicio.atender({
      identidad: A,
      mensaje: "¿Quién ganó el torneo? " + "x".repeat(1100)
    });

    assert.strictEqual(resultado.atendido, false);
    assert.strictEqual(resultado.respuesta, "");
    assert.strictEqual(resultado.motivo, "SIN_INFORMACION_FIABLE");
    assert.strictEqual(llamadasAutorizador, 0);
    assert.strictEqual(llamadasIA, 0);

    const historial = almacen.obtenerHistorial(A);
    assert.strictEqual(historial.at(-1).respuesta, "");
  });

  await prueba("Permite IA para consultas generales sin tema oficial detectado", async () => {
    let llamadasIA = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async () => ({
        oficial: false,
        motivo: "CONSULTA_AMBIGUA_O_SIN_CAMPO",
        respuesta: "",
        evidencias: [],
        temasDetectados: [],
        fuentesRequeridas: [],
        estadoFuentes: {}
      }),
      autorizarUsoIA: async () => true,
      proveedorIA: async () => {
        llamadasIA++;
        return {
          respuesta: "Respuesta general fundamentada.",
          evidencias: [{
            fuente: "documentacion_local",
            archivo: "documentacion.json",
            campo: "contenido",
            fragmento: "Fragmento local de respaldo."
          }]
        };
      },
      verificarEvidenciasIA: async () => true
    });

    const resultado = await servicio.atender({
      identidad: A,
      mensaje: "Continúa nuestra conversación general"
    });

    assert.strictEqual(llamadasIA, 1);
    assert.strictEqual(resultado.atendido, true);
    assert.strictEqual(resultado.tipo, "inteligencia_artificial");
    assert.strictEqual(
      resultado.respuesta,
      "Respuesta general fundamentada."
    );
  });


  await prueba("Rechaza evidencias IA incompletas antes del verificador", async () => {
    let llamadasVerificador = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      autorizarUsoIA: async () => true,
      proveedorIA: async () => ({
        respuesta: "Respuesta sin campo verificable.",
        evidencias: [{
          fuente: "documentacion_local",
          archivo: "documentacion.json",
          fragmento: "Fragmento sin campo."
        }]
      }),
      verificarEvidenciasIA: async () => {
        llamadasVerificador++;
        return true;
      }
    });

    const resultado = await servicio.atender({
      identidad: B,
      mensaje: "Consulta con evidencia IA incompleta"
    });

    assert.strictEqual(resultado.atendido, false);
    assert.strictEqual(resultado.respuesta, "");
    assert.strictEqual(llamadasVerificador, 0);
  });

  await prueba("Bloquea IA si falla inesperadamente el consultor oficial", async () => {
    let llamadasIA = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async () => {
        throw new Error("Fuente oficial no disponible");
      },
      autorizarUsoIA: async () => true,
      proveedorIA: async () => {
        llamadasIA++;
        return null;
      },
      verificarEvidenciasIA: async () => true
    });

    const resultado = await servicio.atender({
      identidad: A,
      mensaje: "Consulta mientras falla el consultor"
    });

    assert.strictEqual(resultado.atendido, false);
    assert.strictEqual(resultado.respuesta, "");
    assert.strictEqual(llamadasIA, 0);

    const historial = almacen.obtenerHistorial(A);
    assert.strictEqual(historial.at(-1).respuesta, "");
  });


  await prueba("Utiliza el proveedor compartido y conserva el contexto privado", async () => {
    registro(A).memorias.push({
      id: "memoria-compartida",
      tipo: "preferencia",
      contenido: "Memoria exclusiva de integración",
      fecha: new Date().toISOString()
    });

    let contextoRecibido;
    let llamadasAutorizador = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async () => ({
        oficial: false,
        motivo: "CONSULTA_AMBIGUA_O_SIN_CAMPO",
        respuesta: "",
        evidencias: [],
        temasDetectados: [],
        fuentesRequeridas: [],
        estadoFuentes: {}
      }),
      autorizarUsoIA: async contexto => {
        llamadasAutorizador++;
        assert.strictEqual(contexto.identidad, A);
        return true;
      },
      proveedorIACompartida: async contexto => {
        contextoRecibido = contexto;

        return {
          texto: "Respuesta desde IA compartida.",
          canal: "privado",
          proveedor: "openai",
          modelo: "gpt-6-luna"
        };
      }
    });

    const resultado = await servicio.atender({
      identidad: A,
      mensaje: "Consulta general de integración"
    });

    assert.strictEqual(llamadasAutorizador, 1);
    assert.strictEqual(resultado.atendido, true);
    assert.strictEqual(resultado.respuesta, "Respuesta desde IA compartida.");
    assert.strictEqual(resultado.fuente, "ia_compartida");
    assert.strictEqual(resultado.tipo, "inteligencia_artificial");

    assert.strictEqual(contextoRecibido.identidad, A);
    assert.ok(Array.isArray(contextoRecibido.historial));
    assert.ok(Array.isArray(contextoRecibido.memorias));

    assert.ok(
      contextoRecibido.memorias.some(
        item => item.contenido === "Memoria exclusiva de integración"
      )
    );

    assert.strictEqual(contextoRecibido.reglas.noInventar, true);
    assert.strictEqual(
      contextoRecibido.reglas.conocimientoOficialTienePrioridad,
      true
    );
  });

  await prueba("Acepta una respuesta válida de Gemini compartido", async () => {
    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async () => ({
        oficial: false,
        temasDetectados: [],
        evidencias: []
      }),
      autorizarUsoIA: async () => true,
      proveedorIACompartida: async () => ({
        texto: "Respuesta privada desde Gemini.",
        canal: "privado",
        proveedor: "gemini",
        modelo: "gemini-3.8-flash"
      })
    });

    const resultado = await servicio.atender({
      identidad: A,
      mensaje: "Consulta de prueba Gemini"
    });

    assert.strictEqual(resultado.atendido, true);
    assert.strictEqual(
      resultado.respuesta,
      "Respuesta privada desde Gemini."
    );
    assert.strictEqual(resultado.fuente, "ia_compartida");
  });

  await prueba("El proveedor compartido no funciona sin autorización", async () => {
    let llamadasIA = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async () => ({
        oficial: false,
        temasDetectados: [],
        evidencias: []
      }),
      proveedorIACompartida: async () => {
        llamadasIA++;
        return {
          texto: "No debe responder.",
          canal: "privado",
          proveedor: "openai",
          modelo: "gpt-6-luna"
        };
      }
    });

    const resultado = await servicio.atender({
      identidad: B,
      mensaje: "Consulta sin autorización"
    });

    assert.strictEqual(llamadasIA, 0);
    assert.strictEqual(resultado.atendido, false);
    assert.strictEqual(resultado.respuesta, "");
  });

  await prueba("El conocimiento oficial sin evidencia bloquea al proveedor compartido", async () => {
    let llamadasIA = 0;
    let llamadasAutorizador = 0;

    const servicio = crearServicioAtencionPrivada({
      almacen,
      consultarConocimientoOficial: async () => ({
        oficial: false,
        motivo: "CONSULTA_AMBIGUA_O_SIN_CAMPO",
        respuesta: "",
        evidencias: [],
        temasDetectados: ["torneo"],
        fuentesRequeridas: ["torneo.json"],
        estadoFuentes: { torneo: "AUSENTE" }
      }),
      autorizarUsoIA: async () => {
        llamadasAutorizador++;
        return true;
      },
      proveedorIACompartida: async () => {
        llamadasIA++;
        return {
          texto: "Respuesta no permitida.",
          canal: "privado",
          proveedor: "openai",
          modelo: "gpt-6-luna"
        };
      }
    });

    const resultado = await servicio.atender({
      identidad: A,
      mensaje: "¿Cuál es el estado del torneo?"
    });

    assert.strictEqual(resultado.atendido, false);
    assert.strictEqual(resultado.respuesta, "");
    assert.strictEqual(llamadasAutorizador, 0);
    assert.strictEqual(llamadasIA, 0);
  });

  await prueba("Rechaza metadatos o respuestas inválidas del proveedor compartido", async () => {
    const respuestasInvalidas = [
      {
        texto: "Respuesta",
        canal: "grupo",
        proveedor: "openai",
        modelo: "gpt-6-luna"
      },
      {
        texto: "Respuesta",
        canal: "privado",
        proveedor: "gemini",
        modelo: "gpt-6-luna"
      },
      {
        texto: "Respuesta",
        canal: "privado",
        proveedor: "openai",
        modelo: "modelo-desconocido"
      },
      {
        texto: "   ",
        canal: "privado",
        proveedor: "openai",
        modelo: "gpt-6-luna"
      }
    ];

    for (const respuestaCompartida of respuestasInvalidas) {
      const servicio = crearServicioAtencionPrivada({
        almacen,
        consultarConocimientoOficial: async () => ({
          oficial: false,
          temasDetectados: [],
          evidencias: []
        }),
        autorizarUsoIA: async () => true,
        proveedorIACompartida: async () => respuestaCompartida
      });

      const resultado = await servicio.atender({
        identidad: B,
        mensaje: "Prueba de respuesta compartida inválida"
      });

      assert.strictEqual(resultado.atendido, false);
      assert.strictEqual(resultado.respuesta, "");
    }
  });

  console.log("");
  console.log(`RESULTADO: ${aprobadas}/24 PRUEBAS APROBADAS`);
}

ejecutar().catch(error => {
  console.error("ERROR EN PRUEBAS:", error);
  process.exitCode = 1;
});
