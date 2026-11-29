'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  crearServicioIACompartido
} = require('../../community/servicio-ia-compartido.cjs');

const {
  crearPresupuestoIAPrivada
} = require('../../community/presupuesto-ia-privada.cjs');

const {
  crearServicioAtencionPrivada
} = require('../../community/servicio-atencion-privada.cjs');

async function main() {
  const raizTemporal = fs.mkdtempSync(
    path.join(os.tmpdir(), 'titans-integracion-privada-')
  );

  let llamadasOpenAI = 0;
  let solicitudOpenAI = null;

  try {
    const identidad = '573009876543@s.whatsapp.net';
    const pregunta = '¿Puedes ayudarme a organizar mi equipo?';

    const clienteOpenAI = {
      responses: {
        create: async solicitud => {
          llamadasOpenAI += 1;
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
    };

    const reloj = () => new Date('2026-11-27T15:00:00.000Z');

    const presupuesto = crearPresupuestoIAPrivada({
      baseDir: path.join(raizTemporal, 'presupuesto'),
      reloj
    });

    const servicioCompartido = crearServicioIACompartido({
      baseDir: path.join(raizTemporal, 'compartido'),
      presupuesto,
      reloj,
      modelos: {
        openai: 'gpt-6-luna'
      },
      tarifas: {
        openai: {
          entradaUsdPorMillon: 0.10,
          salidaUsdPorMillon: 0.50,
          version: 'gpt-6-luna-standard-2026-11'
        }
      },
      reservasMaximasUsd: {
        openai: 0.0025
      },
      clienteOpenAI
    });

    const almacen = {
      historial: [],
      memorias: [],

      guardarInteraccion(id, mensaje, respuesta) {
        assert.equal(id, identidad);
        this.historial.push({ mensaje, respuesta });
      },

      obtenerHistorial(id) {
        assert.equal(id, identidad);
        return this.historial.slice();
      },

      obtenerMemorias(id) {
        assert.equal(id, identidad);
        return this.memorias.slice();
      }
    };

    const servicioAtencion = crearServicioAtencionPrivada({
      almacen,

      consultarConocimientoOficial: async texto => {
        assert.equal(texto, pregunta);
        return null;
      },

      proveedorIACompartida: async ({
        pregunta: preguntaRecibida,
        identidad: identidadRecibida,
        historial,
        memorias,
        reglas
      }) => {
        assert.equal(preguntaRecibida, pregunta);
        assert.equal(identidadRecibida, identidad);

        return servicioCompartido.consultar({
          canal: 'privado',
          identidad: identidadRecibida,
          mensaje: preguntaRecibida,
          contexto: {
            historial,
            memorias,
            reglas
          }
        });
      },

      autorizarUsoIA: async contexto => {
        assert.equal(contexto.identidad, identidad);
        assert.equal(contexto.pregunta, pregunta);
        return true;
      }
    });

    const resultado = await servicioAtencion.atender({
      identidad,
      mensaje: pregunta
    });

    assert.equal(resultado.atendido, true);
    assert.equal(resultado.respuesta, 'Respuesta privada simulada.');
    assert.equal(resultado.fuente, 'ia_compartida');
    assert.equal(resultado.tipo, 'inteligencia_artificial');

    assert.equal(llamadasOpenAI, 1);
    assert.ok(solicitudOpenAI);

    assert.equal(solicitudOpenAI.model, 'gpt-6-luna');
    assert.equal(solicitudOpenAI.max_output_tokens, 1000);

    assert.equal(typeof solicitudOpenAI.input, 'string');

    const entradaOpenAI = JSON.parse(solicitudOpenAI.input);

    assert.equal(entradaOpenAI.canal, 'privado');
    assert.equal(entradaOpenAI.mensaje, pregunta);
    assert.ok(
      Object.prototype.hasOwnProperty.call(entradaOpenAI, 'contexto')
    );

    assert.equal(
      Object.prototype.hasOwnProperty.call(entradaOpenAI, 'identidad'),
      false
    );

    assert.equal(
      Object.prototype.hasOwnProperty.call(entradaOpenAI, 'grupoId'),
      false
    );

    assert.equal(
      solicitudOpenAI.input.includes(identidad),
      false
    );

    assert.equal(almacen.historial.length, 1);
    assert.equal(almacen.historial[0].mensaje, pregunta);
    assert.equal(
      almacen.historial[0].respuesta,
      'Respuesta privada simulada.'
    );

    const estado = servicioCompartido.estadoPresupuesto();

    assert.ok(estado);
    assert.equal(typeof estado.gastoUsd, 'number');
    assert.ok(estado.gastoUsd > 0);
    assert.equal(estado.pendienteUsd, 0);
    assert.ok(estado.comprometidoUsd >= estado.gastoUsd);
    assert.ok(estado.disponibleUsd < 7);
    assert.equal(estado.incidenciaCritica, false);
    assert.equal(estado.reservasInciertas, 0);
    assert.equal(estado.bloqueado, false);

    console.log('\n========== INTEGRACIÓN PRIVADA COMPARTIDA ==========');
    console.log('OK: atención privada completada.');
    console.log('OK: autorización de uso de IA.');
    console.log('OK: proveedor compartido ejecutado.');
    console.log('OK: adaptador y presupuesto reales ejecutados.');
    console.log('OK: cliente OpenAI simulado llamado una sola vez.');
    console.log('OK: modelo y límite de salida verificados.');
    console.log('OK: identidad y grupoId excluidos del input de OpenAI.');
    console.log('OK: respuesta guardada en historial privado.');
    console.log('OK: gasto registrado y reserva liquidada.');
    console.log('OK: presupuesto sin incidencias ni bloqueo.');
    console.log('\nGasto USD:', estado.gastoUsd);
    console.log('Pendiente USD:', estado.pendienteUsd);
    console.log('Comprometido USD:', estado.comprometidoUsd);
    console.log('Disponible USD:', estado.disponibleUsd);
    console.log('\nRESULTADO: TODAS LAS COMPROBACIONES APROBADAS.');
  } finally {
    fs.rmSync(raizTemporal, {
      recursive: true,
      force: true
    });
  }
}

main().catch(error => {
  console.error('\nFALLO EN LA INTEGRACIÓN:');
  console.error(error);
  process.exitCode = 1;
});
