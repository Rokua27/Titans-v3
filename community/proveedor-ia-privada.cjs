'use strict';

class ErrorProveedorIAPrivada extends Error {
    constructor(codigo, mensaje, opciones = {}) {
        super(mensaje);

        this.name = 'ErrorProveedorIAPrivada';
        this.codigo = codigo;

        if (opciones.proveedor) {
            this.proveedor = opciones.proveedor;
        }

        if (opciones.causa) {
            this.cause = opciones.causa;
        }
    }
}

const CODIGOS_RED_ELEGIBLES = new Set([
    'ECONNRESET',
    'ECONNABORTED',
    'ETIMEDOUT',
    'EAI_AGAIN',
    'ENOTFOUND',
    'ECONNREFUSED',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT',
    'UND_ERR_SOCKET'
]);

function obtenerEstadoHTTP(error) {
    const candidatos = [
        error?.status,
        error?.statusCode,
        error?.response?.status,
        error?.response?.statusCode,
        error?.cause?.status,
        error?.cause?.statusCode
    ];

    for (const valor of candidatos) {
        const numero = Number(valor);

        if (Number.isInteger(numero) && numero >= 100 && numero <= 599) {
            return numero;
        }
    }

    return null;
}

function obtenerCodigo(error) {
    const candidatos = [
        error?.code,
        error?.codigo,
        error?.cause?.code,
        error?.cause?.codigo
    ];

    for (const valor of candidatos) {
        if (typeof valor === 'string' && valor.trim()) {
            return valor.trim().toUpperCase();
        }
    }

    return null;
}

function esFalloTecnicoElegible(error) {
    if (!error || typeof error !== 'object') {
        return false;
    }

    if (error.fallbackNoPermitido === true) {
        return false;
    }

    const estado = obtenerEstadoHTTP(error);

    if (estado === 408 || estado === 429) {
        return true;
    }

    if (estado !== null && estado >= 500 && estado <= 599) {
        return true;
    }

    const codigo = obtenerCodigo(error);

    if (codigo && CODIGOS_RED_ELEGIBLES.has(codigo)) {
        return true;
    }

    return error.retryable === true &&
        error.tecnico === true;
}

function validarFuncion(funcion, nombre) {
    if (funcion !== undefined && typeof funcion !== 'function') {
        throw new TypeError(`${nombre} debe ser una función`);
    }
}

function validarModelo(modelo, proveedor) {
    if (typeof modelo !== 'string' || !modelo.trim()) {
        throw new ErrorProveedorIAPrivada(
            `MODELO_${proveedor.toUpperCase()}_NO_CONFIGURADO`,
            `No se configuró un modelo explícito para ${proveedor}.`,
            { proveedor }
        );
    }

    return modelo.trim();
}

function agregarMetadatos(respuesta, proveedor, modelo) {
    if (
        respuesta !== null &&
        typeof respuesta === 'object' &&
        !Array.isArray(respuesta)
    ) {
        return {
            ...respuesta,
            proveedor,
            modelo
        };
    }

    return respuesta;
}

function crearProveedorIAPrivada(opciones = {}) {
    const {
        invocarOpenAI,
        invocarGemini,
        modelos = {}
    } = opciones;

    validarFuncion(invocarOpenAI, 'invocarOpenAI');
    validarFuncion(invocarGemini, 'invocarGemini');

    if (typeof invocarOpenAI !== 'function') {
        throw new ErrorProveedorIAPrivada(
            'OPENAI_NO_CONFIGURADO',
            'El proveedor principal OpenAI no está configurado.'
        );
    }

    const modeloOpenAI = validarModelo(modelos.openai, 'openai');

    const geminiDisponible =
        typeof invocarGemini === 'function' &&
        typeof modelos.gemini === 'string' &&
        modelos.gemini.trim().length > 0;

    async function proveedorIA(contexto) {
        try {
            const respuesta = await invocarOpenAI({
                proveedor: 'openai',
                modelo: modeloOpenAI,
                contexto
            });

            return agregarMetadatos(
                respuesta,
                'openai',
                modeloOpenAI
            );

        } catch (errorOpenAI) {
            if (!esFalloTecnicoElegible(errorOpenAI)) {
                throw new ErrorProveedorIAPrivada(
                    'FALLO_OPENAI_NO_ELEGIBLE',
                    'OpenAI falló por una causa que no permite activar Gemini.',
                    {
                        proveedor: 'openai',
                        causa: errorOpenAI
                    }
                );
            }

            if (!geminiDisponible) {
                throw new ErrorProveedorIAPrivada(
                    'GEMINI_NO_DISPONIBLE',
                    'OpenAI presentó un fallo técnico elegible, pero Gemini no está configurado.',
                    {
                        proveedor: 'openai',
                        causa: errorOpenAI
                    }
                );
            }

            const modeloGemini = validarModelo(
                modelos.gemini,
                'gemini'
            );

            try {
                const respuestaGemini = await invocarGemini({
                    proveedor: 'gemini',
                    modelo: modeloGemini,
                    contexto
                });

                return agregarMetadatos(
                    respuestaGemini,
                    'gemini',
                    modeloGemini
                );

            } catch (errorGemini) {
                throw new ErrorProveedorIAPrivada(
                    'FALLO_GEMINI',
                    'El proveedor principal falló y el respaldo Gemini también presentó un error.',
                    {
                        proveedor: 'gemini',
                        causa: errorGemini
                    }
                );
            }
        }
    }

    return Object.freeze({
        proveedorIA
    });
}

module.exports = {
    crearProveedorIAPrivada,
    ErrorProveedorIAPrivada,
    esFalloTecnicoElegible
};
