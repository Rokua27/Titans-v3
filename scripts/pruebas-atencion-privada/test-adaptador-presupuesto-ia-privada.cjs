'use strict';

const assert = require('node:assert/strict');

const {
  crearAdaptadorPresupuestoIAPrivada,
  ErrorAdaptadorPresupuestoIA,
  calcularCosto
} = require('../../community/adaptador-presupuesto-ia-privada.cjs');

const MODELOS = {
  openai: 'modelo-openai-prueba',
  gemini: 'modelo-gemini-prueba'
};

const TARIFAS = {
  openai: {
    entradaUsdPorMillon: 1,
    salidaUsdPorMillon: 2,
    version: 'tarifa-openai-prueba-v1'
  },
  gemini: {
    entradaUsdPorMillon: 0.5,
    salidaUsdPorMillon: 1,
    version: 'tarifa-gemini-prueba-v1'
  }
};

const RESERVAS = {
  openai: 0.5,
  gemini: 0.5
};

let ejecutadas = 0;

async function prueba(nombre, funcion) {
  await funcion();
  ejecutadas++;
  console.log(`OK ${ejecutadas} - ${nombre}`);
}

function crearPresupuestoFalso() {
  const reservas = [];
  const liquidaciones = [];
  const cancelaciones = [];
  const inciertas = [];

  let bloqueado = false;

  return {
    reservas,
    liquidaciones,
    cancelaciones,
    inciertas,

    estado() {
      const pendientes = reservas
        .filter(item => item.estado === 'PENDIENTE')
        .reduce((total, item) => total + item.importeMaximoUsd, 0);

      return {
        bloqueado,
        incidenciaCritica: false,
        reservasInciertas: inciertas.length,
        pendienteUsd: pendientes
      };
    },

    reservar(datos) {
      if (bloqueado || inciertas.length) {
        throw new Error('Presupuesto bloqueado');
      }

      const reserva = {
        id: `2026-11_${String(reservas.length + 1).padStart(8, '0')}-0000-4000-8000-000000000000`,
        proveedor: datos.proveedor,
        importeMaximoUsd: datos.importeMaximoUsd,
        claveOperacion: datos.claveOperacion,
        estado: 'PENDIENTE'
      };

      reservas.push(reserva);
      return Object.freeze({
        ...reserva,
        repetida: false
      });
    },

    liquidar(datos) {
      const reserva = reservas.find(item => item.id === datos.id);
      assert.ok(reserva);
      assert.equal(reserva.estado, 'PENDIENTE');

      reserva.estado = 'LIQUIDADA';
      liquidaciones.push(datos);

      return { incidenciaCritica: false };
    },

    cancelar(id) {
      const reserva = reservas.find(item => item.id === id);
      assert.ok(reserva);
      assert.equal(reserva.estado, 'PENDIENTE');

      reserva.estado = 'CANCELADA';
      cancelaciones.push(id);
      return true;
    },

    marcarIncierta(id) {
      const reserva = reservas.find(item => item.id === id);
      assert.ok(reserva);
      assert.equal(reserva.estado, 'PENDIENTE');

      reserva.estado = 'INCIERTA';
      inciertas.push(id);
      return true;
    }
  };
}

function respuestaProveedor(texto, proveedor = 'openai') {
  return {
    respuesta: texto,
    evidencias: [{
      fuente: 'prueba',
      fragmento: 'Evidencia de prueba'
    }],
    uso: {
      tokensEntrada: 1000,
      tokensSalida: 500
    }
  };
}

function crearAdaptador(presupuesto, extras = {}) {
  let secuencia = 0;

  return crearAdaptadorPresupuestoIAPrivada({
    presupuesto,
    modelos: MODELOS,
    tarifas: TARIFAS,
    reservasMaximasUsd: RESERVAS,
    invocarOpenAI: async () => respuestaProveedor('Respuesta OpenAI'),
    invocarGemini: async () => respuestaProveedor('Respuesta Gemini'),
    crearClaveOperacion: () => `operacion-prueba-${++secuencia}`,
    ...extras
  });
}

async function ejecutar() {
  console.log('========== ADAPTADOR DE PRESUPUESTO IA PRIVADA ==========');

  await prueba('Calcula costes con redondeo conservador', async () => {
    assert.equal(
      calcularCosto(1000, 500, TARIFAS.openai),
      0.002
    );
  });

  await prueba('Reserva solo OpenAI antes de invocarlo y difiere Gemini', async () => {
    const presupuesto = crearPresupuestoFalso();
    const orden = [];

    const adaptador = crearAdaptador(presupuesto, {
      invocarOpenAI: async () => {
        orden.push('openai');
        assert.equal(presupuesto.reservas.length, 1);
        assert.equal(presupuesto.reservas[0].proveedor, 'openai');
        return respuestaProveedor('Respuesta principal');
      },
      invocarGemini: async () => {
        orden.push('gemini');
        return respuestaProveedor('Respaldo');
      }
    });

    const resultado = await adaptador.proveedorIA({ pregunta: 'Hola' });

    assert.equal(resultado.respuesta, 'Respuesta principal');
    assert.deepEqual(orden, ['openai']);
    assert.equal(presupuesto.reservas.length, 1);
    assert.equal(presupuesto.liquidaciones.length, 1);
    assert.equal(presupuesto.cancelaciones.length, 0);
    assert.equal(presupuesto.inciertas.length, 0);
  });

  await prueba('Liquida el coste real calculado de OpenAI', async () => {
    const presupuesto = crearPresupuestoFalso();
    const adaptador = crearAdaptador(presupuesto);

    await adaptador.proveedorIA({ pregunta: 'Consulta' });

    assert.equal(presupuesto.liquidaciones[0].tokensEntrada, 1000);
    assert.equal(presupuesto.liquidaciones[0].tokensSalida, 500);
    assert.equal(presupuesto.liquidaciones[0].costoRealUsd, 0.002);
  });

  await prueba('Fallback técnico con coste cero confirmado', async () => {
    const presupuesto = crearPresupuestoFalso();
    let llamadasGemini = 0;

    const adaptador = crearAdaptador(presupuesto, {
      invocarOpenAI: async () => {
        const error = new Error('HTTP 503');
        error.status = 503;
        error.consumoConfirmadoCero = true;
        throw error;
      },
      invocarGemini: async () => {
        llamadasGemini++;
        return respuestaProveedor('Respuesta de respaldo', 'gemini');
      }
    });

    const resultado = await adaptador.proveedorIA({ pregunta: 'Consulta' });

    assert.equal(resultado.proveedor, 'gemini');
    assert.equal(llamadasGemini, 1);
    assert.equal(presupuesto.cancelaciones.length, 1);
    assert.equal(presupuesto.liquidaciones.length, 1);
    assert.equal(presupuesto.inciertas.length, 0);
  });

  await prueba('Bloquea Gemini cuando el consumo de OpenAI queda incierto', async () => {
    const presupuesto = crearPresupuestoFalso();
    let llamadasGemini = 0;

    const adaptador = crearAdaptador(presupuesto, {
      invocarOpenAI: async () => {
        const error = new Error('HTTP 503');
        error.status = 503;
        throw error;
      },
      invocarGemini: async () => {
        llamadasGemini++;
        return respuestaProveedor('Gemini no debía ejecutarse', 'gemini');
      }
    });

    await assert.rejects(
      () => adaptador.proveedorIA({ pregunta: 'Consulta' }),
      error =>
        error?.codigo === 'FALLO_OPENAI_NO_ELEGIBLE' &&
        error?.cause?.fallbackNoPermitido === true
    );

    assert.equal(llamadasGemini, 0);
    assert.equal(presupuesto.inciertas.length, 1);
    assert.equal(presupuesto.liquidaciones.length, 0);
    assert.equal(presupuesto.cancelaciones.length, 0);
    assert.equal(
      presupuesto.reservas.find(r => r.proveedor === 'openai').estado,
      'INCIERTA'
    );
    assert.equal(
      presupuesto.reservas.some(r => r.proveedor === 'gemini'),
      false
    );
  });

  await prueba('Fallo no elegible no activa Gemini y cancela la reserva OpenAI', async () => {
    const presupuesto = crearPresupuestoFalso();
    let llamadasGemini = 0;

    const adaptador = crearAdaptador(presupuesto, {
      invocarOpenAI: async () => {
        const error = new Error('HTTP 401');
        error.status = 401;
        error.consumoConfirmadoCero = true;
        throw error;
      },
      invocarGemini: async () => {
        llamadasGemini++;
        return respuestaProveedor('No debe ejecutarse');
      }
    });

    await assert.rejects(
      () => adaptador.proveedorIA({ pregunta: 'Consulta' })
    );

    assert.equal(llamadasGemini, 0);
    assert.equal(presupuesto.cancelaciones.length, 1);
    assert.equal(presupuesto.reservas.length, 1);
    assert.equal(presupuesto.reservas[0].estado, 'CANCELADA');
  });

  await prueba('Respuesta sin uso verificable queda incierta y no activa Gemini', async () => {
    const presupuesto = crearPresupuestoFalso();
    let llamadasGemini = 0;

    const adaptador = crearAdaptador(presupuesto, {
      invocarOpenAI: async () => ({
        respuesta: 'Respuesta sin contadores',
        evidencias: [{ fuente: 'prueba', fragmento: 'Dato' }]
      }),
      invocarGemini: async () => {
        llamadasGemini++;
        return respuestaProveedor('No debe ejecutarse');
      }
    });

    await assert.rejects(
      () => adaptador.proveedorIA({ pregunta: 'Consulta' }),
      error => error?.codigo === 'FALLO_OPENAI_NO_ELEGIBLE'
    );

    assert.equal(llamadasGemini, 0);
    assert.equal(presupuesto.inciertas.length, 1);
  });

  await prueba('No ejecuta Gemini si falla su reserva diferida', async () => {
    const presupuesto = crearPresupuestoFalso();
    const reservarOriginal = presupuesto.reservar;
    let llamadasOpenAI = 0;
    let llamadasGemini = 0;

    presupuesto.reservar = datos => {
      if (datos.proveedor === 'gemini') {
        throw new Error('Reserva Gemini rechazada');
      }
      return reservarOriginal(datos);
    };

    const adaptador = crearAdaptador(presupuesto, {
      invocarOpenAI: async () => {
        llamadasOpenAI++;
        const error = new Error('HTTP 503');
        error.status = 503;
        error.consumoConfirmadoCero = true;
        throw error;
      },
      invocarGemini: async () => {
        llamadasGemini++;
        return respuestaProveedor('Gemini no debía ejecutarse', 'gemini');
      }
    });

    await assert.rejects(
      () => adaptador.proveedorIA({ pregunta: 'Consulta' })
    );

    assert.equal(llamadasOpenAI, 1);
    assert.equal(llamadasGemini, 0);
    assert.equal(presupuesto.reservas.length, 1);
    assert.equal(presupuesto.reservas[0].proveedor, 'openai');
    assert.equal(presupuesto.reservas[0].estado, 'CANCELADA');
    assert.equal(presupuesto.cancelaciones.length, 1);
    assert.equal(presupuesto.inciertas.length, 0);
  });

  await prueba('Bloquea operaciones con reservas antiguas pendientes', async () => {
    const presupuesto = crearPresupuestoFalso();

    presupuesto.reservas.push({
      id: 'reserva-antigua',
      importeMaximoUsd: 0.1,
      estado: 'PENDIENTE'
    });

    const adaptador = crearAdaptador(presupuesto);

    await assert.rejects(
      () => adaptador.proveedorIA({ pregunta: 'Consulta' }),
      error =>
        error instanceof ErrorAdaptadorPresupuestoIA &&
        error.codigo === 'PRESUPUESTO_NO_DISPONIBLE'
    );
  });

  await prueba('No permite operaciones simultáneas', async () => {
    const presupuesto = crearPresupuestoFalso();
    let liberar;

    const espera = new Promise(resolve => {
      liberar = resolve;
    });

    const adaptador = crearAdaptador(presupuesto, {
      invocarOpenAI: async () => {
        await espera;
        return respuestaProveedor('Respuesta');
      }
    });

    const primera = adaptador.proveedorIA({ pregunta: 'Primera' });

    await new Promise(resolve => setImmediate(resolve));

    await assert.rejects(
      () => adaptador.proveedorIA({ pregunta: 'Segunda' }),
      error =>
        error instanceof ErrorAdaptadorPresupuestoIA &&
        error.codigo === 'OPERACION_EN_CURSO'
    );

    liberar();
    await primera;
  });

  await prueba('No requiere Gemini si no está configurado', async () => {
    const presupuesto = crearPresupuestoFalso();

    const adaptador = crearAdaptador(presupuesto, {
      modelos: { openai: MODELOS.openai },
      invocarGemini: undefined
    });

    await adaptador.proveedorIA({ pregunta: 'Consulta' });

    assert.equal(presupuesto.reservas.length, 1);
    assert.equal(presupuesto.liquidaciones.length, 1);
    assert.equal(presupuesto.cancelaciones.length, 0);
  });

  await prueba('Acepta reservas congeladas sin intentar modificarlas', async () => {
    const presupuesto = crearPresupuestoFalso();
    const reservarOriginal = presupuesto.reservar.bind(presupuesto);

    presupuesto.reservar = datos => {
      const reserva = reservarOriginal(datos);
      assert.equal(Object.isFrozen(reserva), true);
      return reserva;
    };

    const adaptador = crearAdaptador(presupuesto);
    const resultado = await adaptador.proveedorIA({
      pregunta: 'Prueba de reserva inmutable'
    });

    assert.equal(resultado.respuesta, 'Respuesta OpenAI');
    assert.equal(presupuesto.reservas.length, 1);
    assert.equal(presupuesto.reservas[0].proveedor, 'openai');
    assert.equal(presupuesto.liquidaciones.length, 1);
    assert.equal(presupuesto.cancelaciones.length, 0);
  });

  await prueba('Rechaza una reserva repetida sin invocar proveedores', async () => {
    const presupuesto = crearPresupuestoFalso();
    let invocaciones = 0;

    presupuesto.reservar = datos => Object.freeze({
      id: '2026-11_12345678-0000-4000-8000-000000000000',
      proveedor: datos.proveedor,
      periodo: '2026-11',
      importeReservadoUsd: datos.importeMaximoUsd,
      estado: 'PENDIENTE',
      repetida: true
    });

    const adaptador = crearAdaptador(presupuesto, {
      invocarOpenAI: async () => {
        invocaciones++;
        return respuestaProveedor('No debe ejecutarse');
      }
    });

    await assert.rejects(
      () => adaptador.proveedorIA({ pregunta: 'Repetición de reserva' }),
      error =>
        error instanceof ErrorAdaptadorPresupuestoIA &&
        error.codigo === 'RESERVA_NO_UTILIZABLE'
    );

    assert.equal(invocaciones, 0);
    assert.equal(presupuesto.liquidaciones.length, 0);
    assert.equal(presupuesto.cancelaciones.length, 0);
  });

  await prueba('Bloquea la respuesta y operaciones posteriores ante incidencia crítica', async () => {
    const presupuesto = crearPresupuestoFalso();
    const liquidarOriginal = presupuesto.liquidar.bind(presupuesto);

    presupuesto.liquidar = datos => {
      liquidarOriginal(datos);
      return {
        incidenciaCritica: true,
        excedioReserva: true,
        excedioLimiteOperativo: false,
        excedioLimiteAbsoluto: false
      };
    };

    const adaptador = crearAdaptador(presupuesto);

    await assert.rejects(
      () => adaptador.proveedorIA({ pregunta: 'Consulta crítica' })
    );

    await assert.rejects(
      () => adaptador.proveedorIA({ pregunta: 'Segunda consulta' }),
      error =>
        error instanceof ErrorAdaptadorPresupuestoIA &&
        error.codigo === 'ADAPTADOR_BLOQUEADO'
    );

    assert.equal(presupuesto.liquidaciones.length, 1);
    assert.equal(presupuesto.cancelaciones.length, 0);
    assert.equal(presupuesto.inciertas.length, 0);
  });

  console.log('');
  console.log(`RESULTADO: ${ejecutadas}/14 pruebas aprobadas.`);
}

ejecutar().catch(error => {
  console.error('ERROR EN PRUEBAS:', error);
  process.exitCode = 1;
});
