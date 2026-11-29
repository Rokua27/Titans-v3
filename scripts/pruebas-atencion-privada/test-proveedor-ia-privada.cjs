'use strict';

const assert = require('node:assert/strict');

const {
    crearProveedorIAPrivada,
    ErrorProveedorIAPrivada,
    esFalloTecnicoElegible
} = require('../../community/proveedor-ia-privada.cjs');

const MODELOS = {
    openai: 'modelo-openai-de-prueba',
    gemini: 'modelo-gemini-de-prueba'
};

let pruebasEjecutadas = 0;

async function prueba(nombre, funcion) {
    try {
        await funcion();
        pruebasEjecutadas++;
        console.log(`OK ${pruebasEjecutadas}/10 - ${nombre}`);
    } catch (error) {
        console.error(`FALLO - ${nombre}`);
        throw error;
    }
}

function crearErrorHTTP(status) {
    const error = new Error(`HTTP ${status}`);
    error.status = status;
    return error;
}

async function ejecutar() {
    console.log('========== PRUEBAS ADAPTADOR IA PRIVADA ==========');

    await prueba(
        'OpenAI es el proveedor principal',
        async () => {
            let llamadasOpenAI = 0;
            let llamadasGemini = 0;

            const servicio = crearProveedorIAPrivada({
                modelos: MODELOS,

                invocarOpenAI: async ({ proveedor, modelo, contexto }) => {
                    llamadasOpenAI++;

                    assert.equal(proveedor, 'openai');
                    assert.equal(modelo, MODELOS.openai);
                    assert.equal(contexto.mensaje, 'Hola');

                    return {
                        respuesta: 'Respuesta principal',
                        evidencias: [{ fuente: 'prueba' }]
                    };
                },

                invocarGemini: async () => {
                    llamadasGemini++;
                    throw new Error('Gemini no debía ejecutarse');
                }
            });

            const resultado = await servicio.proveedorIA({
                mensaje: 'Hola'
            });

            assert.equal(resultado.proveedor, 'openai');
            assert.equal(resultado.modelo, MODELOS.openai);
            assert.equal(llamadasOpenAI, 1);
            assert.equal(llamadasGemini, 0);
        }
    );

    await prueba(
        'Gemini se activa ante HTTP 429',
        async () => {
            let llamadasGemini = 0;

            const servicio = crearProveedorIAPrivada({
                modelos: MODELOS,

                invocarOpenAI: async () => {
                    throw crearErrorHTTP(429);
                },

                invocarGemini: async ({ modelo }) => {
                    llamadasGemini++;
                    assert.equal(modelo, MODELOS.gemini);

                    return {
                        respuesta: 'Respuesta de respaldo',
                        evidencias: [{ fuente: 'prueba' }]
                    };
                }
            });

            const resultado = await servicio.proveedorIA({
                mensaje: 'Consulta'
            });

            assert.equal(resultado.proveedor, 'gemini');
            assert.equal(resultado.modelo, MODELOS.gemini);
            assert.equal(llamadasGemini, 1);
        }
    );

    await prueba(
        'Gemini se activa ante ECONNRESET',
        async () => {
            const errorRed = new Error('Conexión interrumpida');
            errorRed.code = 'ECONNRESET';

            const servicio = crearProveedorIAPrivada({
                modelos: MODELOS,

                invocarOpenAI: async () => {
                    throw errorRed;
                },

                invocarGemini: async () => ({
                    respuesta: 'Respaldo por fallo de red',
                    evidencias: [{ fuente: 'prueba' }]
                })
            });

            const resultado = await servicio.proveedorIA({
                mensaje: 'Consulta'
            });

            assert.equal(resultado.proveedor, 'gemini');
        }
    );

    await prueba(
        'HTTP 401 no activa Gemini',
        async () => {
            let llamadasGemini = 0;

            const servicio = crearProveedorIAPrivada({
                modelos: MODELOS,

                invocarOpenAI: async () => {
                    throw crearErrorHTTP(401);
                },

                invocarGemini: async () => {
                    llamadasGemini++;
                    return {};
                }
            });

            await assert.rejects(
                () => servicio.proveedorIA({ mensaje: 'Hola' }),
                error =>
                    error instanceof ErrorProveedorIAPrivada &&
                    error.codigo === 'FALLO_OPENAI_NO_ELEGIBLE'
            );

            assert.equal(llamadasGemini, 0);
        }
    );

    await prueba(
        'Respuesta null de OpenAI no activa Gemini',
        async () => {
            let llamadasGemini = 0;

            const servicio = crearProveedorIAPrivada({
                modelos: MODELOS,

                invocarOpenAI: async () => null,

                invocarGemini: async () => {
                    llamadasGemini++;
                    return { respuesta: 'No debía ejecutarse' };
                }
            });

            const resultado = await servicio.proveedorIA({
                mensaje: 'Hola'
            });

            assert.equal(resultado, null);
            assert.equal(llamadasGemini, 0);
        }
    );

    await prueba(
        'Respuesta string malformada no activa Gemini',
        async () => {
            let llamadasGemini = 0;

            const servicio = crearProveedorIAPrivada({
                modelos: MODELOS,

                invocarOpenAI: async () => 'respuesta no estructurada',

                invocarGemini: async () => {
                    llamadasGemini++;
                    return {};
                }
            });

            const resultado = await servicio.proveedorIA({
                mensaje: 'Hola'
            });

            assert.equal(resultado, 'respuesta no estructurada');
            assert.equal(llamadasGemini, 0);
        }
    );

    await prueba(
        'OpenAI sin respaldo conserva el error técnico',
        async () => {
            const errorRed = new Error('Tiempo de espera');
            errorRed.code = 'ETIMEDOUT';

            const servicio = crearProveedorIAPrivada({
                modelos: {
                    openai: MODELOS.openai
                },

                invocarOpenAI: async () => {
                    throw errorRed;
                }
            });

            await assert.rejects(
                () => servicio.proveedorIA({ mensaje: 'Hola' }),
                error =>
                    error instanceof ErrorProveedorIAPrivada &&
                    error.codigo === 'GEMINI_NO_DISPONIBLE'
            );
        }
    );

    await prueba(
        'Gemini no disponible no se invoca',
        async () => {
            let llamadasGemini = 0;

            const servicio = crearProveedorIAPrivada({
                modelos: {
                    openai: MODELOS.openai,
                    gemini: MODELOS.gemini
                },

                invocarOpenAI: async () => {
                    throw crearErrorHTTP(503);
                }
            });

            await assert.rejects(
                () => servicio.proveedorIA({ mensaje: 'Hola' }),
                error =>
                    error instanceof ErrorProveedorIAPrivada &&
                    error.codigo === 'GEMINI_NO_DISPONIBLE'
            );

            assert.equal(llamadasGemini, 0);
        }
    );

    await prueba(
        'El modelo OpenAI debe estar configurado explícitamente',
        async () => {
            let llamadasOpenAI = 0;

            assert.throws(
                () => crearProveedorIAPrivada({
                    modelos: {},

                    invocarOpenAI: async () => {
                        llamadasOpenAI++;
                        return {};
                    }
                }),
                error =>
                    error instanceof ErrorProveedorIAPrivada &&
                    error.codigo === 'MODELO_OPENAI_NO_CONFIGURADO'
            );

            assert.equal(llamadasOpenAI, 0);
        }
    );

    await prueba(
        'Clasificación de fallos técnicos elegibles',
        async () => {
            assert.equal(esFalloTecnicoElegible(crearErrorHTTP(408)), true);
            assert.equal(esFalloTecnicoElegible(crearErrorHTTP(429)), true);
            assert.equal(esFalloTecnicoElegible(crearErrorHTTP(500)), true);
            assert.equal(esFalloTecnicoElegible(crearErrorHTTP(503)), true);
            assert.equal(esFalloTecnicoElegible(crearErrorHTTP(401)), false);
            assert.equal(esFalloTecnicoElegible(crearErrorHTTP(400)), false);

            const errorRed = new Error('Error de red');
            errorRed.code = 'ECONNRESET';

            assert.equal(esFalloTecnicoElegible(errorRed), true);
            assert.equal(esFalloTecnicoElegible(new Error('Error normal')), false);
            assert.equal(esFalloTecnicoElegible(null), false);
        }
    );

    assert.equal(pruebasEjecutadas, 10);

    console.log('');
    console.log(`RESULTADO: ${pruebasEjecutadas}/10 pruebas aprobadas.`);
}

ejecutar().catch(error => {
    console.error('');
    console.error('PRUEBAS INTERRUMPIDAS:');
    console.error(error);
    process.exitCode = 1;
});
