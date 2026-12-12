"use strict";

const assert = require("node:assert/strict");
const SUPER_ADMINS = require("../../config/superadmins");

const propietario = Array.isArray(SUPER_ADMINS)
    ? SUPER_ADMINS.find(id =>
        typeof id === "string" && /^\d{5,20}@lid$/.test(id)
    )
    : null;

assert.ok(propietario, "No existe un LID válido para la prueba aislada.");

process.env.TITANS_COMMAND_CENTER_GROUP_ID = "120363000000000000@g.us";
process.env.TITANS_COMMAND_CENTER_OWNER_LID = propietario;

delete process.env.TITANS_COMMAND_CENTER_OWNER_PN;
delete process.env.TITANS_COMMAND_CENTER_DATA_DIR;
delete process.env.TITANS_COMMAND_CENTER_EXECUTION_ENABLED;
delete process.env.TITANS_COMMAND_CENTER_WRITE_ENABLED;

const {
    crearServicioCommandCenter
} = require("../../community/servicio-command-center.cjs");

let modeloSimulado;
let consultasModelo = 0;
let consultasIA = 0;
const mensajes = [];

const adaptadorModeloTorneo = {
    async obtenerModelo() {
        consultasModelo++;
        return modeloSimulado;
    }
};

const servicio = crearServicioCommandCenter({
    dependencias: {
        adaptadorTorneos: {
            consultarTorneo() {
                throw new Error("El diagnóstico no debe consultar este adaptador.");
            }
        },
        adaptadorModeloTorneo,
        obtenerServicioIA: () => ({
            async consultar() {
                consultasIA++;
                return { texto: "IA no debería intervenir." };
            }
        }),
        buscarWeb: async () => {
            throw new Error("El diagnóstico no debe consultar la web.");
        }
    }
});

const sock = {
    async sendMessage(destino, contenido) {
        mensajes.push({ destino, contenido });
    }
};

const msg = {
    key: {
        participant: propietario,
        participantLid: propietario
    }
};

async function enviar(texto, identidad = propietario, grupo =
    process.env.TITANS_COMMAND_CENTER_GROUP_ID) {
    const mensaje = {
        key: {
            participant: identidad,
            participantLid: identidad
        }
    };

    return servicio.procesarMensaje({
        sock,
        msg: mensaje,
        from: grupo,
        texto
    });
}

async function ejecutar() {
    try {
        modeloSimulado = {
            disponible: true,
            huella: "a".repeat(64),
            datos: {
                torneo: { nombre: "Torneo actual" },
                temporada: { nombre: "Temporada actual" },
                historial: [{
                    temporada: "Titans Pride Cup 5Q",
                    campeon: "Equipo Alfa",
                    subcampeon: "Equipo Beta",
                    tercerLugar: "Equipo Gamma",
                    fecha: "2026-01-15"
                }]
            }
        };

        const encontrado = await enviar(
            "DIAGNOSTICO TORNEO TITANS PRIDE CUP 5Q"
        );

        assert.equal(encontrado.diagnosticoSoloLectura, true);
        assert.equal(encontrado.disponible, true);
        assert.equal(encontrado.coincidenciasHistorial, 1);
        assert.match(mensajes.at(-1).contenido.text, /Equipo Alfa/);
        assert.match(mensajes.at(-1).contenido.text, /Consulta de solo lectura/);
        console.log("OK 1: encuentra Pride Cup y devuelve sus datos históricos.");

        modeloSimulado.datos.historial = [{
            temporada: "Otra temporada",
            campeon: "Equipo Delta"
        }];

        const ausente = await enviar(
            "DIAGNOSTICO TORNEO TITANS PRIDE CUP 5Q"
        );

        assert.equal(ausente.diagnosticoSoloLectura, true);
        assert.equal(ausente.coincidenciasHistorial, 0);
        assert.match(mensajes.at(-1).contenido.text, /SIN COINCIDENCIAS/);
        assert.match(mensajes.at(-1).contenido.text, /no demuestra que el torneo nunca haya existido/i);
        console.log("OK 2: ausencia de coincidencias sin afirmar inexistencia.");

        modeloSimulado = {
            disponible: false,
            motivo: "ARCHIVO_AUSENTE_HISTORIAL",
            datos: null
        };

        const noVerificable = await enviar(
            "DIAGNOSTICO TORNEO TITANS PRIDE CUP 5Q"
        );

        assert.equal(noVerificable.disponible, false);
        assert.match(mensajes.at(-1).contenido.text, /NO VERIFICABLE/);
        assert.match(mensajes.at(-1).contenido.text, /No se realizó ningún cambio/);
        console.log("OK 3: datos no disponibles producen NO VERIFICABLE.");

        const antes = consultasModelo;
        const rechazado = await enviar(
            "DIAGNOSTICO TORNEO TITANS PRIDE CUP 5Q",
            "999999@lid"
        );

        assert.equal(rechazado.autorizado, false);
        assert.equal(consultasModelo, antes);
        console.log("OK 4: identidad no autorizada no consulta el modelo.");

        const otroGrupo = await enviar(
            "DIAGNOSTICO TORNEO TITANS PRIDE CUP 5Q",
            propietario,
            "120363000000000001@g.us"
        );

        assert.equal(otroGrupo.atendido, false);
        assert.equal(consultasModelo, antes);
        console.log("OK 5: otro grupo no activa el diagnóstico.");

        assert.equal(consultasIA, 0);
        assert.equal(consultasModelo, 3);
        console.log("OK 6: cero llamadas a IA; solo tres lecturas simuladas.");

        console.log("PRUEBA DE DIAGNÓSTICO PRIDE SUPERADA.");
    } catch (error) {
        console.error("FALLO EN PRUEBA DE DIAGNÓSTICO:", error);
        process.exitCode = 1;
    }
}

ejecutar();
