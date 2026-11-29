'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  crearServicioIACompartido,
  ErrorServicioIACompartido,
  MODELO
} = require('../../community/servicio-ia-compartido.cjs');

const {
  crearPresupuestoIAPrivada
} = require('../../community/presupuesto-ia-privada.cjs');

const raizTemporal = fs.mkdtempSync(
  path.join(os.tmpdir(), 'titans-ia-compartida-')
);

let pruebas = 0;
let llamadas = 0;
let ahora = new Date('2026-11-26T15:00:00.000Z');

function comprobar(condicion, mensaje) {
  assert.ok(condicion, mensaje);
  pruebas++;
}

function crearServicio(nombre, opciones = {}) {
  const baseDir = path.join(raizTemporal, nombre);

  const invocarOpenAI = async datos => {
    llamadas++;

    if (opciones.retraso) {
      await new Promise(resolve => setTimeout(resolve, opciones.retraso));
    }

    if (opciones.invocarOpenAI) {
      return opciones.invocarOpenAI(datos);
    }

    return {
      texto: 'Respuesta simulada de Titans.',
      uso: {
        tokensEntrada: 100,
        tokensSalida: 50
      },
      controlUso: {
        tokensEntrada: 100,
        tokensSalida: 50
      }
    };
  };

  return crearServicioIACompartido({
    baseDir,
    reloj: () => new Date(ahora),
    presupuesto: crearPresupuestoIAPrivada({
      baseDir: path.join(baseDir, 'presupuesto'),
      reloj: () => new Date(ahora)
    }),
    invocarOpenAI
  });
}

async function esperarCodigo(promesa, codigo) {
  await assert.rejects(
    promesa,
    error => error instanceof ErrorServicioIACompartido &&
      error.codigo === codigo
  );
  pruebas++;
}

async function main() {
  try {
    // 1. Respuesta simulada y modelo configurado.
    const servicio = crearServicio('principal');

    const respuesta = await servicio.consultar({
      canal: 'grupo',
      identidad: 'miembro-001',
      grupoId: 'grupo-001',
      mensaje: '¿Cómo funciona Titans?'
    });

    comprobar(respuesta.texto === 'Respuesta simulada de Titans.', 'Texto de respuesta');
    comprobar(respuesta.modelo === MODELO, 'Modelo configurado');
    comprobar(respuesta.proveedor === 'openai', 'Proveedor configurado');
    comprobar(respuesta.canal === 'grupo', 'Canal de respuesta');

    // 2. Cooldown compartido entre grupo y privado.
    await esperarCodigo(
      servicio.consultar({
        canal: 'privado',
        identidad: 'miembro-001',
        mensaje: 'Consulta privada'
      }),
      'COOLDOWN_ACTIVO'
    );

    // 3. El cooldown no debe bloquear a otro miembro.
    const otra = await servicio.consultar({
      canal: 'grupo',
      identidad: 'miembro-002',
      grupoId: 'grupo-001',
      mensaje: 'Otra consulta'
    });

    comprobar(otra.texto.length > 0, 'Otro miembro puede consultar');

    // 4. Persistencia tras recrear el servicio.
    const servicioReiniciado = crearServicio('principal');

    await esperarCodigo(
      servicioReiniciado.consultar({
        canal: 'privado',
        identidad: 'miembro-001',
        mensaje: 'Consulta tras reinicio'
      }),
      'COOLDOWN_ACTIVO'
    );

    // 5. El cooldown se libera después de 30 segundos.
    ahora = new Date(ahora.getTime() + 30_001);

    const despuesDelCooldown = await servicioReiniciado.consultar({
      canal: 'privado',
      identidad: 'miembro-001',
      mensaje: 'Consulta después de esperar'
    });

    comprobar(
      despuesDelCooldown.canal === 'privado',
      'Consulta privada después del cooldown'
    );

    // 6. Límite de 10 consultas por grupo/minuto.
    const servicioGrupos = crearServicio('limite-grupo');

    for (let i = 1; i <= 10; i++) {
      await servicioGrupos.consultar({
        canal: 'grupo',
        identidad: `persona-${i}`,
        grupoId: 'grupo-limite',
        mensaje: `Consulta ${i}`
      });
      ahora = new Date(ahora.getTime() + 1);
    }

    await esperarCodigo(
      servicioGrupos.consultar({
        canal: 'grupo',
        identidad: 'persona-11',
        grupoId: 'grupo-limite',
        mensaje: 'Consulta número once'
      }),
      'LIMITE_GRUPO'
    );

    // 7. El límite de grupo no afecta al canal privado.
    const privada = await servicioGrupos.consultar({
      canal: 'privado',
      identidad: 'persona-11',
      mensaje: 'Consulta privada independiente'
    });

    comprobar(privada.canal === 'privado', 'Privado independiente del límite grupal');

    // 8. Límite diario de 30 consultas.
    const servicioDiario = crearServicio('limite-diario');

    for (let i = 1; i <= 30; i++) {
      await servicioDiario.consultar({
        canal: 'privado',
        identidad: 'usuario-diario',
        mensaje: `Consulta diaria ${i}`
      });
      ahora = new Date(ahora.getTime() + 30_001);
    }

    await esperarCodigo(
      servicioDiario.consultar({
        canal: 'privado',
        identidad: 'usuario-diario',
        mensaje: 'Consulta diaria 31'
      }),
      'LIMITE_DIARIO'
    );

    // 9. Reinicio no reinicia el límite diario.
    const servicioDiarioReiniciado = crearServicio('limite-diario');

    await esperarCodigo(
      servicioDiarioReiniciado.consultar({
        canal: 'privado',
        identidad: 'usuario-diario',
        mensaje: 'Intento tras reinicio'
      }),
      'LIMITE_DIARIO'
    );

    // 10. El límite diario se reinicia al cambiar el día colombiano.
    ahora = new Date('2026-11-27T05:01:00.000Z');

    const nuevoDia = await servicioDiarioReiniciado.consultar({
      canal: 'privado',
      identidad: 'usuario-diario',
      mensaje: 'Primer mensaje del nuevo día'
    });

    comprobar(nuevoDia.texto.length > 0, 'Reinicio diario Colombia');

    // 11. Entrada excesiva no debe llamar al proveedor.
    const llamadasAntes = llamadas;

    await esperarCodigo(
      servicio.consultar({
        canal: 'privado',
        identidad: 'usuario-grande',
        mensaje: 'x'.repeat(20_000)
      }),
      'ENTRADA_DEMASIADO_GRANDE'
    );

    comprobar(llamadas === llamadasAntes, 'Entrada excesiva no invoca proveedor');

    // 12. Identificador de grupo obligatorio.
    await esperarCodigo(
      servicio.consultar({
        canal: 'grupo',
        identidad: 'usuario-sin-grupo',
        mensaje: 'Mensaje sin grupo'
      }),
      'IDENTIDAD_INVALIDA'
    );

    // 13. Respuesta vacía retenida.
    const servicioVacio = crearServicio('respuesta-vacia', {
      invocarOpenAI: () => ({
        texto: '   ',
        uso: { tokensEntrada: 10, tokensSalida: 0 },
        controlUso: { tokensEntrada: 10, tokensSalida: 0 }
      })
    });

    await esperarCodigo(
      servicioVacio.consultar({
        canal: 'privado',
        identidad: 'usuario-vacio',
        mensaje: 'Genera respuesta'
      }),
      'RESPUESTA_VACIA'
    );

    // 14. Uso real superior al máximo retenido después de liquidar.
    const servicioExceso = crearServicio('uso-excesivo', {
      invocarOpenAI: () => ({
        texto: 'No entregar',
        uso: { tokensEntrada: 20_001, tokensSalida: 10 },
        controlUso: { tokensEntrada: 20_001, tokensSalida: 10 }
      })
    });

    await esperarCodigo(
      servicioExceso.consultar({
        canal: 'privado',
        identidad: 'usuario-exceso',
        mensaje: 'Consulta'
      }),
      'USO_TOKENS_FUERA_DE_LIMITE'
    );

    // 15. Estado contable disponible.
    const estado = servicio.estadoPresupuesto();

    comprobar(
      typeof estado.gastoUsd === 'number' &&
      estado.gastoUsd > 0,
      'Presupuesto registra consumo simulado'
    );

    // 16. Los datos de prueba permanecen dentro del directorio temporal.
    const archivosTemporales = [];

    function recorrerTemporal(directorio) {
      for (const entrada of fs.readdirSync(directorio, {
        withFileTypes: true
      })) {
        const ruta = path.join(directorio, entrada.name);

        if (entrada.isDirectory()) {
          recorrerTemporal(ruta);
        } else {
          archivosTemporales.push(path.resolve(ruta));
        }
      }
    }

    recorrerTemporal(raizTemporal);

    comprobar(
      archivosTemporales.length > 0 &&
      archivosTemporales.every(ruta =>
        ruta.startsWith(path.resolve(raizTemporal) + path.sep)
      ),
      'Los datos de prueba permanecen aislados en el directorio temporal'
    );

          // 17. Identificadores especiales de miembros y grupos.
      const servicioIdentificadores = crearServicio('identificadores-especiales');

      for (const identidad of ['__proto__', 'constructor', 'toString']) {
        const resultado = await servicioIdentificadores.consultar({
          canal: 'privado',
          identidad,
          mensaje: 'Prueba de identificador especial'
        });

        comprobar(
          resultado.texto.length > 0,
          `Identidad especial aceptada: ${identidad}`
        );

        ahora = new Date(ahora.getTime() + 30_001);
      }

      const respuestaGrupoEspecial = await servicioIdentificadores.consultar({
        canal: 'grupo',
        identidad: 'miembro-grupo-especial',
        grupoId: '__proto__',
        mensaje: 'Grupo con identificador especial'
      });

      comprobar(
        respuestaGrupoEspecial.texto.length > 0,
        'Identificador especial de grupo aceptado'
      );

      const archivoIdentificadores = path.join(
        raizTemporal,
        'identificadores-especiales',
        'limites.json'
      );

      const registroIdentificadores = JSON.parse(
        fs.readFileSync(archivoIdentificadores, 'utf8')
      );

      comprobar(
        Object.hasOwn(registroIdentificadores.miembros, '__proto__') &&
        Object.hasOwn(registroIdentificadores.miembros, 'constructor') &&
        Object.hasOwn(registroIdentificadores.miembros, 'toString') &&
        Object.hasOwn(registroIdentificadores.grupos, '__proto__'),
        'Los identificadores especiales se conservan como claves propias'
      );

      // 18. Rechazar registros de miembros corruptos.
      const directorioMiembroInvalido = path.join(
        raizTemporal,
        'estado-miembro-invalido'
      );

      fs.mkdirSync(directorioMiembroInvalido, { recursive: true });

      fs.writeFileSync(
        path.join(directorioMiembroInvalido, 'limites.json'),
        JSON.stringify({
          version: 1,
          miembros: {
            usuario: {
              dia: '2026-11-27',
              consultas: -1,
              ultimaConsulta: 0
            }
          },
          grupos: {}
        })
      );

      const servicioMiembroInvalido = crearServicio('estado-miembro-invalido');
      const llamadasAntesEstadoInvalido = llamadas;

      await esperarCodigo(
        servicioMiembroInvalido.consultar({
          canal: 'privado',
          identidad: 'usuario',
          mensaje: 'No debe invocar proveedor'
        }),
        'ESTADO_INVALIDO'
      );

      // 19. Rechazar registros de grupos corruptos.
      const directorioGrupoInvalido = path.join(
        raizTemporal,
        'estado-grupo-invalido'
      );

      fs.mkdirSync(directorioGrupoInvalido, { recursive: true });

      fs.writeFileSync(
        path.join(directorioGrupoInvalido, 'limites.json'),
        JSON.stringify({
          version: 1,
          miembros: {},
          grupos: {
            grupo: {
              marcas: ['marca-invalida']
            }
          }
        })
      );

      const servicioGrupoInvalido = crearServicio('estado-grupo-invalido');

      await esperarCodigo(
        servicioGrupoInvalido.consultar({
          canal: 'grupo',
          identidad: 'usuario',
          grupoId: 'grupo',
          mensaje: 'No debe invocar proveedor'
        }),
        'ESTADO_INVALIDO'
      );

      comprobar(
        llamadas === llamadasAntesEstadoInvalido,
        'Los estados inválidos no invocan al proveedor'
      );


      // 20. Verificar el contenido real enviado al cliente OpenAI.
      const directorioPrivacidad = path.join(
        raizTemporal,
        'prueba-privacidad-openai'
      );

      let solicitudOpenAI = null;

      const servicioPrivacidad = crearServicioIACompartido({
        baseDir: directorioPrivacidad,
        reloj: () => new Date(ahora),
        presupuesto: crearPresupuestoIAPrivada({
          baseDir: path.join(directorioPrivacidad, 'presupuesto'),
          reloj: () => new Date(ahora)
        }),
        clienteOpenAI: {
          responses: {
            create: async solicitud => {
              solicitudOpenAI = solicitud;

              return {
                output_text: 'Respuesta privada simulada.',
                usage: {
                  input_tokens: 100,
                  output_tokens: 50
                }
              };
            }
          }
        }
      });

      const identidadPrivacidad = '573009999999@s.whatsapp.net';
      const grupoPrivacidad = '120363000000000000@g.us';

      const respuestaPrivacidad = await servicioPrivacidad.consultar({
        canal: 'grupo',
        identidad: identidadPrivacidad,
        grupoId: grupoPrivacidad,
        mensaje: 'Consulta de privacidad',
        contexto: {
          prueba: 'contexto-preservado'
        }
      });

      comprobar(
        respuestaPrivacidad.texto === 'Respuesta privada simulada.',
        'Cliente OpenAI inyectado funciona sin llamadas reales'
      );

      comprobar(
        Boolean(solicitudOpenAI),
        'Se capturó la solicitud real enviada al cliente OpenAI'
      );

      const entradaOpenAI = JSON.parse(solicitudOpenAI.input);

      comprobar(
        !Object.hasOwn(entradaOpenAI, 'identidad') &&
        !solicitudOpenAI.input.includes(identidadPrivacidad),
        'La identidad WhatsApp no se envía a OpenAI'
      );

      comprobar(
        !Object.hasOwn(entradaOpenAI, 'grupoId') &&
        !solicitudOpenAI.input.includes(grupoPrivacidad),
        'El identificador del grupo no se envía a OpenAI'
      );

      comprobar(
        entradaOpenAI.canal === 'grupo' &&
        entradaOpenAI.mensaje === 'Consulta de privacidad' &&
        entradaOpenAI.contexto.prueba === 'contexto-preservado',
        'OpenAI recibe canal, mensaje y contexto permitido'
      );

      const estadoPrivacidad = JSON.parse(
        fs.readFileSync(
          path.join(directorioPrivacidad, 'limites.json'),
          'utf8'
        )
      );

      comprobar(
        Object.hasOwn(estadoPrivacidad.miembros, identidadPrivacidad) &&
        Object.hasOwn(estadoPrivacidad.grupos, grupoPrivacidad),
        'Identidad y grupo permanecen en los controles internos'
      );

console.log(`\nRESULTADO: ${pruebas} comprobaciones aprobadas.`);
    console.log(`Invocaciones simuladas: ${llamadas}`);
    console.log('Llamadas reales a OpenAI: 0');
  } finally {
    fs.rmSync(raizTemporal, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error('\nPRUEBA FALLIDA');
  console.error(error);
  process.exitCode = 1;
});
