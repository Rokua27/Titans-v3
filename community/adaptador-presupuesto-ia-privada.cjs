'use strict';

const crypto = require('node:crypto');
const {
  crearProveedorIAPrivada
} = require('./proveedor-ia-privada.cjs');

class ErrorAdaptadorPresupuestoIA extends Error {
  constructor(codigo, mensaje, opciones = {}) {
    super(mensaje);
    this.name = 'ErrorAdaptadorPresupuestoIA';
    this.codigo = codigo;

    if (opciones.causa) {
      this.cause = opciones.causa;
    }
  }
}

function validarFuncion(valor, nombre) {
  if (typeof valor !== 'function') {
    throw new ErrorAdaptadorPresupuestoIA(
      'DEPENDENCIA_INVALIDA',
      `${nombre} debe ser una función.`
    );
  }
}

function validarImporte(valor, nombre) {
  if (
    typeof valor !== 'number' ||
    !Number.isFinite(valor) ||
    valor <= 0
  ) {
    throw new ErrorAdaptadorPresupuestoIA(
      'IMPORTE_RESERVA_INVALIDO',
      `${nombre} debe ser un importe positivo.`
    );
  }

  return valor;
}

function validarTarifa(tarifa, proveedor) {
  if (
    !tarifa ||
    typeof tarifa !== 'object' ||
    !Number.isFinite(tarifa.entradaUsdPorMillon) ||
    tarifa.entradaUsdPorMillon < 0 ||
    !Number.isFinite(tarifa.salidaUsdPorMillon) ||
    tarifa.salidaUsdPorMillon < 0 ||
    typeof tarifa.version !== 'string' ||
    !tarifa.version.trim()
  ) {
    throw new ErrorAdaptadorPresupuestoIA(
      'TARIFA_INVALIDA',
      `La tarifa de ${proveedor} debe incluir precios válidos y una versión explícita.`
    );
  }

  return Object.freeze({
    entradaUsdPorMillon: tarifa.entradaUsdPorMillon,
    salidaUsdPorMillon: tarifa.salidaUsdPorMillon,
    version: tarifa.version.trim()
  });
}

function calcularCosto(tokensEntrada, tokensSalida, tarifa) {
  if (
    !Number.isSafeInteger(tokensEntrada) ||
    tokensEntrada < 0 ||
    !Number.isSafeInteger(tokensSalida) ||
    tokensSalida < 0
  ) {
    throw new ErrorAdaptadorPresupuestoIA(
      'USO_TOKENS_INVALIDO',
      'El proveedor no entregó contadores de tokens válidos.'
    );
  }

  const costo =
    (
      tokensEntrada * tarifa.entradaUsdPorMillon +
      tokensSalida * tarifa.salidaUsdPorMillon
    ) / 1_000_000;

  if (!Number.isFinite(costo) || costo < 0) {
    throw new ErrorAdaptadorPresupuestoIA(
      'COSTO_INVALIDO',
      'No se pudo calcular un coste válido.'
    );
  }

  // Redondeo hacia arriba al microusd para evitar infravalorar el gasto.
  return Math.ceil(costo * 1_000_000) / 1_000_000;
}

function crearAdaptadorPresupuestoIAPrivada(opciones = {}) {
  const {
    presupuesto,
    invocarOpenAI,
    invocarGemini,
    modelos = {},
    tarifas = {},
    reservasMaximasUsd = {},
    crearClaveOperacion = () => crypto.randomUUID()
  } = opciones;

  if (
    !presupuesto ||
    typeof presupuesto !== 'object'
  ) {
    throw new ErrorAdaptadorPresupuestoIA(
      'PRESUPUESTO_INVALIDO',
      'Se requiere el módulo de presupuesto.'
    );
  }

  for (const metodo of [
    'reservar',
    'liquidar',
    'marcarIncierta',
    'cancelar',
    'estado'
  ]) {
    validarFuncion(presupuesto[metodo], `presupuesto.${metodo}`);
  }

  validarFuncion(invocarOpenAI, 'invocarOpenAI');
  validarFuncion(crearClaveOperacion, 'crearClaveOperacion');

  const tarifaOpenAI = validarTarifa(tarifas.openai, 'OpenAI');

  const reservaOpenAI = validarImporte(
    reservasMaximasUsd.openai,
    'reservasMaximasUsd.openai'
  );

  const geminiConfigurado =
    typeof invocarGemini === 'function' &&
    typeof modelos.gemini === 'string' &&
    modelos.gemini.trim().length > 0;

  let tarifaGemini = null;
  let reservaGemini = null;

  if (geminiConfigurado) {
    tarifaGemini = validarTarifa(tarifas.gemini, 'Gemini');
    reservaGemini = validarImporte(
      reservasMaximasUsd.gemini,
      'reservasMaximasUsd.gemini'
    );
  }

  // Un estado ambiguo bloquea nuevas operaciones durante esta instancia.
  let bloqueadoLocal = false;
  let operacionEnCurso = false;

  function comprobarDisponibilidad() {
    if (bloqueadoLocal) {
      throw new ErrorAdaptadorPresupuestoIA(
        'ADAPTADOR_BLOQUEADO',
        'El adaptador tiene una incidencia pendiente de conciliación.'
      );
    }

    if (operacionEnCurso) {
      throw new ErrorAdaptadorPresupuestoIA(
        'OPERACION_EN_CURSO',
        'Ya existe una operación privada en ejecución.'
      );
    }

    const estado = presupuesto.estado();

    if (
      !estado ||
      estado.bloqueado === true ||
      estado.incidenciaCritica === true ||
      Number(estado.reservasInciertas) > 0 ||
      Number(estado.pendienteUsd) > 0
    ) {
      throw new ErrorAdaptadorPresupuestoIA(
        'PRESUPUESTO_NO_DISPONIBLE',
        'El presupuesto tiene operaciones pendientes o incidencias que requieren conciliación.'
      );
    }
  }

  function crearClave(proveedor, claveBase) {
    const clave = `${claveBase}:${proveedor}`;

    if (
      clave.length < 8 ||
      clave.length > 128 ||
      !/^[A-Za-z0-9._:-]+$/.test(clave)
    ) {
      throw new ErrorAdaptadorPresupuestoIA(
        'CLAVE_OPERACION_INVALIDA',
        'No se pudo generar una clave de operación válida.'
      );
    }

    return clave;
  }

  function convertirReserva(resultado, proveedor) {
    if (
      !resultado ||
      typeof resultado !== 'object' ||
      typeof resultado.id !== 'string' ||
      resultado.id.length === 0 ||
      resultado.proveedor !== proveedor ||
      resultado.estado !== 'PENDIENTE' ||
      resultado.repetida !== false
    ) {
      // Una reserva repetida o ambigua nunca se reutiliza ni se cancela
      // automáticamente: puede pertenecer a una operación anterior.
      bloqueadoLocal = true;

      throw new ErrorAdaptadorPresupuestoIA(
        'RESERVA_NO_UTILIZABLE',
        `La reserva de ${proveedor} no es nueva o no tiene un estado verificable.`
      );
    }

    // El presupuesto devuelve objetos congelados. El adaptador conserva
    // únicamente una referencia local mutable para controlar su ciclo.
    return {
      id: resultado.id,
      estado: 'PENDIENTE'
    };
  }

  function marcarReservaIncierta(reserva) {
    if (reserva.estado !== 'PENDIENTE') return;

    try {
      presupuesto.marcarIncierta(reserva.id);
      reserva.estado = 'INCIERTA';
    } catch (error) {
      bloqueadoLocal = true;

      throw new ErrorAdaptadorPresupuestoIA(
        'NO_SE_PUDO_MARCAR_INCIERTA',
        'No se pudo registrar la incertidumbre contable. El adaptador queda bloqueado.',
        { causa: error }
      );
    }
  }

  function cancelarReserva(reserva) {
    if (reserva.estado !== 'PENDIENTE') return;

    try {
      presupuesto.cancelar(reserva.id);
      reserva.estado = 'CANCELADA';
    } catch (error) {
      bloqueadoLocal = true;

      throw new ErrorAdaptadorPresupuestoIA(
        'NO_SE_PUDO_CANCELAR_RESERVA',
        'No se pudo cancelar una reserva no utilizada. El adaptador queda bloqueado.',
        { causa: error }
      );
    }
  }

  async function invocarConReserva({
    proveedor,
    modelo,
    contexto,
    invocador,
    tarifa,
    reserva
  }) {
    if (!reserva || reserva.estado !== 'PENDIENTE') {
      throw new ErrorAdaptadorPresupuestoIA(
        'RESERVA_NO_DISPONIBLE',
        `No existe una reserva disponible para ${proveedor}.`
      );
    }

    let resultado;

    try {
      resultado = await invocador({
        proveedor,
        modelo,
        contexto
      });
    } catch (error) {
      // Solo se cancela cuando el invocador confirma explícitamente
      // que la petición no llegó a consumir recursos facturables.
      if (error?.consumoConfirmadoCero === true) {
        cancelarReserva(reserva);
      } else {
        marcarReservaIncierta(reserva);
      }

      if (proveedor === 'openai' && reserva.estado === 'INCIERTA') {
        const errorBloqueo = new ErrorAdaptadorPresupuestoIA(
          'CONSUMO_OPENAI_INCIERTO',
          'No se permite activar Gemini porque el consumo de OpenAI es incierto.',
          { causa: error }
        );
        errorBloqueo.fallbackNoPermitido = true;
        throw errorBloqueo;
      }

      throw error;
    }

    try {
      if (
        !resultado ||
        typeof resultado !== 'object' ||
        Array.isArray(resultado) ||
        !resultado.uso ||
        typeof resultado.uso !== 'object'
      ) {
        throw new ErrorAdaptadorPresupuestoIA(
          'USO_NO_DISPONIBLE',
          `La respuesta de ${proveedor} no contiene datos de uso verificables.`
        );
      }

      const tokensEntrada = resultado.uso.tokensEntrada;
      const tokensSalida = resultado.uso.tokensSalida;

      const costoRealUsd = calcularCosto(
        tokensEntrada,
        tokensSalida,
        tarifa
      );

      const liquidacion = presupuesto.liquidar({
        id: reserva.id,
        costoRealUsd,
        tokensEntrada,
        tokensSalida
      });

      reserva.estado = 'LIQUIDADA';

      if (
        !liquidacion ||
        liquidacion.incidenciaCritica === true ||
        liquidacion.excedioReserva === true ||
        liquidacion.excedioLimiteOperativo === true ||
        liquidacion.excedioLimiteAbsoluto === true
      ) {
        bloqueadoLocal = true;

        throw new ErrorAdaptadorPresupuestoIA(
          'INCIDENCIA_CONTABLE',
          'La liquidación registró una incidencia crítica. La respuesta no será entregada.'
        );
      }

      // Los datos contables nunca se devuelven al servicio conversacional.
      const { uso, ...respuesta } = resultado;

      return respuesta;
    } catch (error) {
      // Si la liquidación o la lectura de uso no se pueden confirmar,
      // nunca se supone que el coste fue cero.
      if (reserva.estado === 'PENDIENTE') {
        marcarReservaIncierta(reserva);
      } else {
        bloqueadoLocal = true;
      }

      throw error;
    }
  }

  async function proveedorIA(contexto) {
    comprobarDisponibilidad();
    operacionEnCurso = true;

    const reservas = {
      openai: null,
      gemini: null
    };

    try {
      const claveBase = crearClaveBase();

      // Solo se reserva el proveedor principal al inicio. Gemini se reserva
      // de forma diferida, únicamente si OpenAI falla con consumo confirmado cero.
      const resultadoReservaOpenAI = presupuesto.reservar({
        proveedor: 'openai',
        importeMaximoUsd: reservaOpenAI,
        claveOperacion: crearClave('openai', claveBase)
      });

      reservas.openai = convertirReserva(resultadoReservaOpenAI, 'openai');

      function reservarGeminiSiHaceFalta() {
        if (!geminiConfigurado) {
          throw new ErrorAdaptadorPresupuestoIA(
            'GEMINI_NO_CONFIGURADO',
            'Gemini no está configurado.'
          );
        }

        if (reservas.gemini) {
          throw new ErrorAdaptadorPresupuestoIA(
            'RESERVA_GEMINI_REPETIDA',
            'La reserva Gemini ya fue creada para esta operación.'
          );
        }

        const resultadoReservaGemini = presupuesto.reservar({
          proveedor: 'gemini',
          importeMaximoUsd: reservaGemini,
          claveOperacion: crearClave('gemini', claveBase)
        });

        reservas.gemini = convertirReserva(
          resultadoReservaGemini,
          'gemini'
        );

        return reservas.gemini;
      }

      const proveedor = crearProveedorIAPrivada({
        modelos,
        invocarOpenAI: datos => invocarConReserva({
          proveedor: 'openai',
          modelo: datos.modelo,
          contexto: datos.contexto,
          invocador: invocarOpenAI,
          tarifa: tarifaOpenAI,
          reserva: reservas.openai
        }),
        ...(geminiConfigurado
          ? {
              invocarGemini: datos => invocarConReserva({
                proveedor: 'gemini',
                modelo: datos.modelo,
                contexto: datos.contexto,
                invocador: invocarGemini,
                tarifa: tarifaGemini,
                reserva: reservarGeminiSiHaceFalta()
              })
            }
          : {})
      });

      const respuesta = await proveedor.proveedorIA(contexto);

      return respuesta;
    } finally {
      // Solo se cancelan reservas que siguen pendientes.
      // Las inciertas jamás se cancelan.
      try {
        if (reservas.gemini?.estado === 'PENDIENTE') {
          cancelarReserva(reservas.gemini);
        }

        if (reservas.openai?.estado === 'PENDIENTE') {
          cancelarReserva(reservas.openai);
        }
      } catch (error) {
        bloqueadoLocal = true;
        throw error;
      } finally {
        operacionEnCurso = false;
      }
    }
  }

  function crearClaveBase() {
    const valor = crearClaveOperacion();

    if (
      typeof valor !== 'string' ||
      !/^[A-Za-z0-9._:-]{8,100}$/.test(valor)
    ) {
      throw new ErrorAdaptadorPresupuestoIA(
        'CLAVE_OPERACION_INVALIDA',
        'El generador de claves devolvió un identificador inválido.'
      );
    }

    return valor;
  }

  return Object.freeze({
    proveedorIA
  });
}

module.exports = {
  crearAdaptadorPresupuestoIAPrivada,
  ErrorAdaptadorPresupuestoIA,
  calcularCosto
};
