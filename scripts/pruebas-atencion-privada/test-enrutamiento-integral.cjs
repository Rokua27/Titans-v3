"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const fuente = fs.readFileSync("events/messages.js", "utf8");
const estado = {
  llamadas: [],
  resultadoPremios: { atendido: false },
  resultadoRegistro: { atendido: false },
  resultadoEdicion: { atendido: false },
  resultadoAtencion: {
    atendido: true,
    respuesta: "Respuesta privada de prueba."
  },
  ejecucionesComando: 0,
  mensajesEnviados: [],
  servicioAtencionDisponible: true,
  consultasFuentes: [],
  verificacionesFuentes: [],
  configuracionAtencion: null,
  resultadoConsultorComandos: { oficial: false },
  resultadoConsultorOficial: { oficial: false, temasDetectados: [] },
  resultadoConsultorLocal: { oficial: false, temasDetectados: [] },
  resultadoVerificacionComandos: true,
  resultadoVerificacionOficial: true,
  resultadoVerificacionLocal: true
};

function registrar(nombre) {
  estado.llamadas.push(nombre);
}

const comando = {
  permisos: ["usuario"],
  ejecutar: async () => {
    estado.ejecucionesComando++;
    registrar("comando");
  }
};

const dependencias = {
  "../utils/monitor": {
    registrarEvento: () => {}
  },
  "../utils/comunidadBot/motor": {
    procesarMensaje: async () => registrar("motor")
  },
  "../utils/titansb/motor": {
    obtenerServicioIACompartida: () => ({
      consultar: async () => {
        registrar("ia-compartida");
        return {
          ok: true,
          respuesta: "Respuesta IA simulada."
        };
      }
    })
  },
  "../utils/commandHandler": {
    obtenerComando: () => comando,
    obtenerTodosLosComandos: () => []
  },
  "../utils/filtroModeracion": async () => false,
  "../utils/roles": {
    obtenerRol: async () => ({ nombre: "usuario", titulo: "Usuario" })
  },
  "../utils/permisos": {
    tienePermiso: () => true,
    tienePermisoEquipo: () => false
  },
  "../utils/equipos": {
    obtenerEquipoUsuario: () => null
  },
  "../utils/comunidad": {
    agregarXP: async () => ({ usuario: null }),
    actualizarNombre: async () => {}
  },
  "../utils/colaAnunciosLogros": {
    registrarAnuncioLogro: () => {},
    reconciliarAnunciosLogros: () => {}
  },
  "../utils/logros": {
    desbloquearLogro: () => ({ nuevo: false }),
    obtenerTitulo: () => ""
  },
  "../utils/titansb/filtroAprendizaje": {
    aprenderConProteccion: () => ({ guardado: false })
  },
  "../community/registration-private-handler": {
    manejarRegistroPrivado: async () => {
      registrar("registro");
      return estado.resultadoRegistro;
    },
    esIdentidadAdmitida: id =>
      typeof id === "string" &&
      /^[^@\s]+@(?:lid|s\.whatsapp\.net)$/.test(id)
  },
  "../community/profile-edit-handler": {
    manejarEdicionPrivada: async () => {
      registrar("edicion");
      return estado.resultadoEdicion;
    }
  },
  "../utils/economiaCompartida": {
    entregaPremios: {},
    procesarColaEntregasPremios: async () => {}
  },
  "../community/handler-premios-privado.cjs": {
    crearManejadorPremiosPrivado: () => async () => {
      registrar("premios");
      return estado.resultadoPremios;
    }
  },
  "../community/almacen-atencion-privada.cjs": {
    crearAlmacenAtencionPrivada: () => ({})
  },
  "../community/consultor-conocimiento-oficial.cjs": {
    crearConsultorConocimientoOficial: () => ({
      consultar: async () => {
        estado.consultasFuentes.push("oficial");
        return estado.resultadoConsultorOficial;
      },
      verificarEvidencias: () => {
        estado.verificacionesFuentes.push("oficial");
        return estado.resultadoVerificacionOficial;
      }
    })
  },
  "../community/consultor-comandos-publicos.cjs": {
    crearConsultorComandosPublicos: () => ({
      consultar: () => {
        estado.consultasFuentes.push("comandos");
        return estado.resultadoConsultorComandos;
      },
      verificarEvidencias: () => {
        estado.verificacionesFuentes.push("comandos");
        return estado.resultadoVerificacionComandos;
      }
    })
  },
  "../community/consultor-conocimiento-local-privado.cjs": {
    crearConsultorConocimientoLocalPrivado: () => ({
      consultar: () => {
        estado.consultasFuentes.push("local");
        return estado.resultadoConsultorLocal;
      },
      verificarEvidencias: () => {
        estado.verificacionesFuentes.push("local");
        return estado.resultadoVerificacionLocal;
      }
    })
  },
  "../community/servicio-atencion-privada.cjs": {
    crearServicioAtencionPrivada: configuracion => {
      estado.configuracionAtencion = configuracion;
      return estado.servicioAtencionDisponible
        ? ({
            atender: async () => {
              registrar("atencion");
              return estado.resultadoAtencion;
            }
          })
        : null;
    }
  },
  "../utils/database": {}
};

function requireSimulado(nombre) {
  if (nombre === "node:path") return path;
  if (!Object.prototype.hasOwnProperty.call(dependencias, nombre)) {
    throw new Error("Dependencia no simulada: " + nombre);
  }
  return dependencias[nombre];
}

const modulo = { exports: {} };
const proceso = {
  cwd: () => path.resolve("."),
  env: {
    TITANS_PRIVATE_DATA_KEY: "a".repeat(64)
  }
};

const consolaSilenciosa = {
  log: () => {},
  warn: () => {},
  error: () => {}
};

const ejecutarModulo = vm.runInNewContext(
  `(function(require, module, exports, process, console) {
    ${fuente}
    module.exports.__probarMensajeIndividual = manejarMensajeIndividual;
  })`,
  vm.createContext({})
);

ejecutarModulo(
  requireSimulado,
  modulo,
  modulo.exports,
  proceso,
  consolaSilenciosa
);

const manejar = modulo.exports.__probarMensajeIndividual;

assert.equal(typeof manejar, "function");

function crearManejadorConEntorno(env) {
  const moduloAlternativo = { exports: {} };

  ejecutarModulo(
    requireSimulado,
    moduloAlternativo,
    moduloAlternativo.exports,
    {
      cwd: () => path.resolve("."),
      env
    },
    consolaSilenciosa
  );

  return moduloAlternativo.exports.__probarMensajeIndividual;
}


function reiniciar() {
  estado.llamadas = [];
  estado.ejecucionesComando = 0;
  estado.mensajesEnviados = [];
  estado.servicioAtencionDisponible = true;
  estado.resultadoPremios = { atendido: false };
  estado.resultadoRegistro = { atendido: false };
  estado.resultadoEdicion = { atendido: false };
  estado.resultadoAtencion = {
    atendido: true,
    respuesta: "Respuesta privada de prueba."
  };
  estado.consultasFuentes = [];
  estado.verificacionesFuentes = [];
  estado.resultadoConsultorComandos = { oficial: false };
  estado.resultadoConsultorOficial = { oficial: false, temasDetectados: [] };
  estado.resultadoConsultorLocal = { oficial: false, temasDetectados: [] };
  estado.resultadoVerificacionComandos = true;
  estado.resultadoVerificacionOficial = true;
  estado.resultadoVerificacionLocal = true;
}

function crearMensaje(destino, texto, opciones = {}) {
  const mensaje = {
    key: {
      remoteJid: destino,
      id: opciones.id || "mensaje-prueba",
      fromMe: false
    },
    message: opciones.multimedia
      ? { imageMessage: { mimetype: "image/jpeg" } }
      : { conversation: texto },
    pushName: "Usuario de prueba"
  };

  if (destino.endsWith("@g.us")) {
    mensaje.key.participant = "12345@s.whatsapp.net";
  }

  return mensaje;
}

function crearSocket() {
  return {
    sendMessage: async (destino, contenido) => {
      estado.mensajesEnviados.push({ destino, contenido });
    }
  };
}

async function ejecutar(destino, texto, opciones = {}) {
  await manejar(crearSocket(), {
    messages: [crearMensaje(destino, texto, opciones)]
  });
}

(async () => {
  // 1. Mensaje privado normal: llega a atención y responde.
  reiniciar();
  await ejecutar("12345@s.whatsapp.net", "¿Cómo funciona el torneo?");

  assert.deepEqual(
    estado.llamadas,
    ["premios", "registro", "edicion", "atencion"]
  );
  assert.equal(estado.mensajesEnviados.length, 1);
  assert.equal(estado.ejecucionesComando, 0);
  console.log("OK 1: mensaje privado llega a atención y responde.");

  // 2. Comando privado: los especializados lo ven primero,
  // pero no llega a atención general, motor ni comandos.
  reiniciar();
  await ejecutar("12345@s.whatsapp.net", "!ayuda");

  assert.deepEqual(
    estado.llamadas,
    ["premios", "registro", "edicion"]
  );
  assert.equal(estado.ejecucionesComando, 0);
  assert.equal(estado.mensajesEnviados.length, 0);
  console.log("OK 2: comando privado bloqueado después de manejadores especializados.");

  // 3. Comando grupal: llega al motor y se ejecuta.
  reiniciar();
  await ejecutar("grupo@g.us", "!ping");

  assert.ok(estado.llamadas.includes("motor"));
  assert.ok(estado.llamadas.includes("comando"));
  assert.equal(estado.ejecucionesComando, 1);
  console.log("OK 3: comando grupal conserva su ejecución.");

  // 4. Registro pendiente: puede consumir incluso un comando.
  reiniciar();
  estado.resultadoRegistro = {
    atendido: true,
    motivo: "comando_durante_registro"
  };
  await ejecutar("12345@lid", "!ayuda");

  assert.deepEqual(estado.llamadas, ["premios", "registro"]);
  assert.equal(estado.ejecucionesComando, 0);
  console.log("OK 4: registro pendiente conserva prioridad.");

  // 5. Edición pendiente: puede consumir incluso un comando.
  reiniciar();
  estado.resultadoEdicion = {
    atendido: true,
    motivo: "comando_durante_edicion"
  };
  await ejecutar("12345@lid", "!ayuda");

  assert.deepEqual(
    estado.llamadas,
    ["premios", "registro", "edicion"]
  );
  assert.equal(estado.ejecucionesComando, 0);
  console.log("OK 5: edición pendiente conserva prioridad.");

  // 6. Captura de premio: el manejador especializado puede atender.
  reiniciar();
  estado.resultadoPremios = {
    atendido: true,
    motivo: "datos_recibidos"
  };
  await ejecutar("12345@s.whatsapp.net", "12345678");

  assert.deepEqual(estado.llamadas, ["premios"]);
  assert.equal(estado.ejecucionesComando, 0);
  console.log("OK 6: captura de premio conserva prioridad.");

  // 7. Multimedia sin texto: se descarta antes de los manejadores.
  reiniciar();
  await ejecutar("12345@s.whatsapp.net", "", { multimedia: true });

  assert.deepEqual(estado.llamadas, []);
  assert.equal(estado.llamadas.includes("motor"), false);
  assert.equal(estado.llamadas.includes("atencion"), false);
  assert.equal(estado.ejecucionesComando, 0);
  assert.equal(estado.mensajesEnviados.length, 0);
  console.log("OK 7: multimedia sin texto no activa atención ni comandos.");

  // 8. Clave ausente: mensaje privado normal no activa atención.
  reiniciar();
  const manejarSinClave = crearManejadorConEntorno({});
  await manejarSinClave(crearSocket(), {
    messages: [crearMensaje("12345@s.whatsapp.net", "Hola Titans")]
  });

  assert.deepEqual(
    estado.llamadas,
    ["premios", "registro", "edicion"]
  );
  assert.equal(estado.ejecucionesComando, 0);
  assert.equal(estado.mensajesEnviados.length, 0);
  console.log("OK 8: clave ausente, mensaje privado sin respuesta automática.");

  // 9. Clave ausente: comando privado bloqueado antes del motor.
  reiniciar();
  await manejarSinClave(crearSocket(), {
    messages: [crearMensaje("12345@s.whatsapp.net", "!ayuda")]
  });

  assert.deepEqual(
    estado.llamadas,
    ["premios", "registro", "edicion"]
  );
  assert.equal(estado.ejecucionesComando, 0);
  assert.equal(estado.mensajesEnviados.length, 0);
  console.log("OK 9: clave ausente, comando privado bloqueado.");

  // 10. Clave inválida: mensaje privado normal no activa atención.
  reiniciar();
  const manejarClaveInvalida = crearManejadorConEntorno({
    TITANS_PRIVATE_DATA_KEY: "clave-invalida"
  });
  await manejarClaveInvalida(crearSocket(), {
    messages: [crearMensaje("12345@s.whatsapp.net", "Hola Titans")]
  });

  assert.deepEqual(
    estado.llamadas,
    ["premios", "registro", "edicion"]
  );
  assert.equal(estado.ejecucionesComando, 0);
  assert.equal(estado.mensajesEnviados.length, 0);
  console.log("OK 10: clave inválida, mensaje privado sin respuesta automática.");

  // 11. Clave inválida: comando privado bloqueado antes del motor.
  reiniciar();
  await manejarClaveInvalida(crearSocket(), {
    messages: [crearMensaje("12345@s.whatsapp.net", "!ayuda")]
  });

  assert.deepEqual(
    estado.llamadas,
    ["premios", "registro", "edicion"]
  );
  assert.equal(estado.ejecucionesComando, 0);
  assert.equal(estado.mensajesEnviados.length, 0);
  console.log("OK 11: clave inválida, comando privado bloqueado.");

  // 12. Identidad privada no admitida: nunca llega al motor.
  reiniciar();
  await ejecutar("12345@broadcast", "Hola Titans");

  assert.deepEqual(estado.llamadas, []);
  assert.equal(estado.llamadas.includes("motor"), false);
  assert.equal(estado.mensajesEnviados.length, 0);
  console.log("OK 12: identidad no admitida descartada sin llegar al motor.");

  // 13. Servicio privado no disponible: nunca llega al motor.
  reiniciar();
  const manejarSinServicio = (() => {
    estado.servicioAtencionDisponible = false;
    return crearManejadorConEntorno({
      TITANS_PRIVATE_DATA_KEY: "a".repeat(64)
    });
  })();

  await manejarSinServicio(crearSocket(), {
    messages: [crearMensaje("12345@s.whatsapp.net", "Hola Titans")]
  });

  assert.deepEqual(
    estado.llamadas,
    ["premios", "registro", "edicion"]
  );
  assert.equal(estado.llamadas.includes("atencion"), false);
  assert.equal(estado.llamadas.includes("motor"), false);
  assert.equal(estado.mensajesEnviados.length, 0);
  console.log("OK 13: servicio privado no disponible aislado del motor.");


  // 14. Un comando reconocido tiene prioridad sobre las otras fuentes.
  reiniciar();
  estado.resultadoConsultorComandos = {
    oficial: true,
    fuente: "registro_comandos_publicos",
    respuesta: "Comando oficial",
    evidencias: [{ fuente: "registro_comandos_publicos" }]
  };
  estado.resultadoConsultorOficial = { oficial: true };
  estado.resultadoConsultorLocal = { oficial: true };

  const consultaComando =
    await estado.configuracionAtencion.consultarConocimientoOficial("¿Cómo uso el comando?");

  assert.equal(consultaComando.fuente, "registro_comandos_publicos");
  assert.deepEqual(estado.consultasFuentes, ["comandos"]);
  console.log("OK 14: comandos prevalecen y detienen consultas posteriores.");

  // 15. El conocimiento oficial de comunidad prevalece sobre Titans local.
  reiniciar();
  estado.resultadoConsultorOficial = {
    oficial: true,
    fuente: "conocimiento_oficial_comunidad",
    respuesta: "Dato oficial de torneo",
    evidencias: [{ fuente: "conocimiento_oficial_comunidad" }]
  };
  estado.resultadoConsultorLocal = { oficial: true };

  const consultaOficial =
    await estado.configuracionAtencion.consultarConocimientoOficial("¿Cómo va el torneo?");

  assert.equal(consultaOficial.fuente, "conocimiento_oficial_comunidad");
  assert.deepEqual(estado.consultasFuentes, ["comandos", "oficial"]);
  console.log("OK 15: conocimiento oficial de comunidad tiene prioridad.");

  // 16. Si las fuentes anteriores no reconocen el tema, consulta Titans.
  reiniciar();
  estado.resultadoConsultorLocal = {
    oficial: true,
    fuente: "conocimiento_titans_aprobado",
    respuesta: "Regla aprobada de Titans",
    evidencias: [{ fuente: "conocimiento_titans_aprobado" }]
  };

  const consultaLocal =
    await estado.configuracionAtencion.consultarConocimientoOficial("¿Cuánta XP entrega Titans?");

  assert.equal(consultaLocal.fuente, "conocimiento_titans_aprobado");
  assert.deepEqual(estado.consultasFuentes, ["comandos", "oficial", "local"]);
  console.log("OK 16: conocimiento local responde cuando las fuentes previas no reconocen el tema.");

  // 17. Un tema oficial detectado sin respuesta conserva el silencio.
  reiniciar();
  estado.resultadoConsultorOficial = {
    oficial: false,
    temasDetectados: ["torneos"],
    respuesta: "",
    evidencias: []
  };
  estado.resultadoConsultorLocal = {
    oficial: true,
    fuente: "conocimiento_titans_aprobado",
    respuesta: "No debe utilizarse",
    evidencias: [{ fuente: "conocimiento_titans_aprobado" }]
  };

  const silencio =
    await estado.configuracionAtencion.consultarConocimientoOficial("Pregunta de torneo sin respuesta");

  assert.equal(silencio.oficial, false);
  assert.deepEqual(estado.consultasFuentes, ["comandos", "oficial"]);
  console.log("OK 17: tema oficial sin respuesta bloquea fuentes posteriores.");

  // 18. Cada evidencia se envía exclusivamente a su verificador.
  reiniciar();
  const candidatoComandos = {
    pregunta: "comando",
    respuesta: "respuesta",
    evidencias: [{ fuente: "registro_comandos_publicos" }]
  };
  assert.equal(
    await estado.configuracionAtencion.verificarRespuestaOficial(candidatoComandos),
    true
  );
  assert.deepEqual(estado.verificacionesFuentes, ["comandos"]);

  reiniciar();
  const candidatoOficial = {
    pregunta: "torneo",
    respuesta: "respuesta",
    evidencias: [{ fuente: "conocimiento_oficial_comunidad" }]
  };
  assert.equal(
    await estado.configuracionAtencion.verificarRespuestaOficial(candidatoOficial),
    true
  );
  assert.deepEqual(estado.verificacionesFuentes, ["oficial"]);

  reiniciar();
  const candidatoLocal = {
    pregunta: "xp",
    respuesta: "respuesta",
    evidencias: [{ fuente: "conocimiento_titans_aprobado" }]
  };
  assert.equal(
    await estado.configuracionAtencion.verificarRespuestaOficial(candidatoLocal),
    true
  );
  assert.deepEqual(estado.verificacionesFuentes, ["local"]);
  console.log("OK 18: cada fuente utiliza exclusivamente su verificador.");

  // 19. Evidencias de fuentes mezcladas se rechazan sin delegar.
  reiniciar();
  const candidatoMezclado = {
    pregunta: "mezcla",
    respuesta: "respuesta",
    evidencias: [
      { fuente: "registro_comandos_publicos" },
      { fuente: "conocimiento_titans_aprobado" }
    ]
  };
  assert.equal(
    await estado.configuracionAtencion.verificarRespuestaOficial(candidatoMezclado),
    false
  );
  assert.deepEqual(estado.verificacionesFuentes, []);
  console.log("OK 19: evidencias mezcladas rechazadas.");

  console.log("RESULTADO: 19/19 PRUEBAS INTEGRALES APROBADAS.");

})().catch(error => {
  console.error("FALLO EN PRUEBA INTEGRAL:", error);
  process.exitCode = 1;
});
