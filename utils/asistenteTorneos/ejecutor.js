"use strict";

const {
    actualizarJSONConBloqueo
} = require("../database");

const {
    validarPlanTorneo
} = require("./validador");

const CAMPOS_PERMITIDOS = [
    "nombre",
    "premio",
    "proximaFecha",
    "horaInicio",
    "maxEquipos",
    "formato"
];

function compararBaseEsperada(actual, esperada) {
    if (
        !esperada ||
        typeof esperada !== "object" ||
        Array.isArray(esperada)
    ) {
        return false;
    }

    for (const campo of Object.keys(esperada)) {
        if (
            JSON.stringify(actual[campo]) !==
            JSON.stringify(esperada[campo])
        ) {
            return false;
        }
    }

    return true;
}

function ejecutarPlanTorneo(plan, opciones = {}) {
    if (!plan || plan.accion !== "crear_torneo") {
        return {
            ejecutado: false,
            cambiosAplicados: [],
            errores: ["PLAN_NO_VALIDO"]
        };
    }

    if (plan.requiereConfirmacion !== false) {
        return {
            ejecutado: false,
            cambiosAplicados: [],
            errores: ["CONFIRMACION_REQUERIDA"]
        };
    }

    const cambios = plan.cambios || {};

    if (
        typeof cambios !== "object" ||
        Array.isArray(cambios)
    ) {
        return {
            ejecutado: false,
            cambiosAplicados: [],
            errores: ["CAMBIOS_INVALIDOS"]
        };
    }

    const camposNoPermitidos = Object.keys(cambios).filter(
        campo => !CAMPOS_PERMITIDOS.includes(campo)
    );

    if (camposNoPermitidos.length > 0) {
        return {
            ejecutado: false,
            cambiosAplicados: [],
            errores: [
                "CAMPOS_NO_PERMITIDOS: " +
                camposNoPermitidos.join(", ")
            ]
        };
    }

    if (Object.keys(cambios).length === 0) {
        return {
            ejecutado: false,
            cambiosAplicados: [],
            errores: ["SIN_CAMBIOS"]
        };
    }

    const operacionId = opciones.operacionId;

    if (operacionId !== undefined &&
        (typeof operacionId !== "string" || !/^[a-f0-9]{32}$/.test(operacionId))) {
        return { ejecutado: false, cambiosAplicados: [], errores: ["OPERACION_ID_INVALIDO"] };
    }
    try {
        const resultado = actualizarJSONConBloqueo(
            "torneo.json",
            torneoOriginal => {
                const torneo = torneoOriginal || {};

                if (
                    opciones.torneoEsperado !== undefined &&
                    !compararBaseEsperada(
                        torneo,
                        opciones.torneoEsperado
                    )
                ) {
                    throw new Error("ESTADO_TORNEO_CAMBIO");
                }

                const validacion = validarPlanTorneo(
                    plan,
                    torneo
                );

                if (!validacion.valido) {
                    throw new Error(
                        "PLAN_RECHAZADO: " +
                        validacion.errores.join(" | ")
                    );
                }

                const actualizado = { ...torneo };
                const cambiosAplicados = [];

                for (const campo of CAMPOS_PERMITIDOS) {
                    if (
                        Object.prototype.hasOwnProperty.call(
                            cambios,
                            campo
                        )
                    ) {
                        actualizado[campo] = cambios[campo];

                        cambiosAplicados.push({
                            campo,
                            valor: cambios[campo]
                        });
                    }
                }

                if (operacionId !== undefined) {
                    const metadataAnterior = actualizado._titansCommandCenter;
                    const metadata = metadataAnterior && typeof metadataAnterior === "object" && !Array.isArray(metadataAnterior)
                        ? { ...metadataAnterior }
                        : {};
                    actualizado._titansCommandCenter = { ...metadata, operacionId };
                }
                return {
                    datos: actualizado,
                    resultado: cambiosAplicados
                };
            }
        );

        return {
            ejecutado: true,
            cambiosAplicados: resultado,
            errores: []
        };
    } catch (error) {
        return {
            ejecutado: false,
            cambiosAplicados: [],
            errores: [
                error?.message || "ERROR_EJECUCION_TORNEO"
            ]
        };
    }
}

module.exports = {
    ejecutarPlanTorneo,
    CAMPOS_PERMITIDOS
};
