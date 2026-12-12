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
let consultasWeb = 0;
let llamadasConsultas = [];
const mensajes = [];

const adaptadorModeloTorneo = {
    async obtenerModelo() {
        consultasModelo++;
        return modeloSimulado;
    }
};

const datosConsultas = {
    estado: {
        torneo: { nombre: "Titans Pride Cup 5Q", estado: "activo" },
        temporada: { nombre: "Titans Pride Cup 5Q", estado: "en curso" },
        inscritos: 2,
        totalEquipos: 2,
        partidosJugados: 1,
        partidosTotales: 2,
        progreso: 50,
        lider: "Equipo Alfa",
        campeonActual: "Campeón anterior"
    },
    equipos: {
        total: 2,
        equipos: [
            { nombre: "Equipo Alfa", tag: "ALFA", region: "Colombia" },
            { nombre: "Equipo Beta", tag: "BETA", region: "Colombia" }
        ]
    },
    tabla: {
        total: 2,
        equipos: [
            { nombre: "Equipo Alfa", puntos: 3, pj: 1, victorias: 1, derrotas: 0, empates: 0, diferencia: 2 },
            { nombre: "Equipo Beta", puntos: 0, pj: 1, victorias: 0, derrotas: 1, empates: 0, diferencia: -2 }
        ]
    },
    fixture: {
        total: 2,
        jugados: 1,
        pendientes: 1,
        partidos: [
            { equipo1: "Equipo Alfa", equipo2: "Equipo Beta", ganador: "Equipo Alfa", fecha: "2026-12-01", jornada: "1", marcador: "2-0" },
            { equipo1: "Equipo Beta", equipo2: "Equipo Alfa", fecha: "2026-12-02", jornada: "2" }
        ]
    },
    resultados: {
        total: 1,
        resultados: [
            { partidoNumero: 1, equipo1: "Equipo Alfa", equipo2: "Equipo Beta", ganador: "Equipo Alfa", marcador: "2-0", fecha: "2026-12-01" }
        ]
    },
    jornadas: {
        total: 1,
        jornadas: [
            { numero: "1", fecha: "2026-12-01", partidos: ["Partido 1"] }
        ]
    }
};

const adaptadorTorneos = {
    consultarTorneo(tipo) {
        llamadasConsultas.push(tipo);

        if (tipo === "estado" && adaptadorTorneos.estadoNoDisponible) {
            return { valido: false, error: "DATOS_NO_DISPONIBLES" };
        }

        if (tipo === "estado" && adaptadorTorneos.otroTorneo) {
            return {
                valido: true,
                tipo,
                datos: {
                    ...datosConsultas.estado,
                    torneo: { nombre: "Otro torneo" }
                }
            };
        }

        return {
            valido: true,
            tipo,
            estadoDatos: "consultado",
            datos: datosConsultas[tipo]
        };
    },
    estadoNoDisponible: false,
    otroTorneo: false
};

const servicio = crearServicioCommandCenter({
    dependencias: {
        adaptadorTorneos,
        adaptadorModeloTorneo,
        obtenerServicioIA: () => ({
            async consultar() {
                consultasIA++;
                return { texto: "La IA no debe intervenir." };
            }
        }),
        buscarWeb: async () => {
            consultasWeb++;
            throw new Error("El buscador no debe intervenir.");
        }
    }
});

const sock = {
    async sendMessage(destino, contenido) {
        mensajes.push({ destino, contenido });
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

function textoEnviado(desde = 0) {
    return mensajes.slice(desde).map(m => m.contenido.text).join("\n");
}

async function ejecutar() {
    try {
        modeloSimulado = {
            disponible: true,
            huella: "a".repeat(64),
            datos: {
                torneo: { nombre: "Titans Pride Cup 5Q" },
                temporada: { nombre: "Titans Pride Cup 5Q" },
                historial: [{
                    temporada: "Titans Pride Cup 5Q",
                    campeon: "Equipo Alfa\nINYECCION_CONTROL",
                    subcampeon: "Equipo Beta",
                    tercerLugar: "Equipo Gamma",
                    fecha: "2026-01-15"
                }]
            }
        };

        let desde = mensajes.length;
        let resultado = await enviar("DIAGNOSTICO TORNEO TITANS PRIDE CUP 5Q");

        assert.equal(resultado.diagnosticoSoloLectura, true);
        assert.equal(resultado.disponible, true);
        assert.equal(resultado.coincidenciasHistorial, 1);
        assert.deepEqual(llamadasConsultas, [
            "estado", "equipos", "tabla", "fixture", "resultados", "jornadas"
        ]);

        let salida = textoEnviado(desde);
        for (const seccion of [
            "ESTADO DEL TORNEO",
            "EQUIPOS INSCRITOS",
            "TABLA DE POSICIONES",
            "FIXTURE",
            "RESULTADOS REGISTRADOS",
            "JORNADAS",
            "Equipo Alfa"
        ]) {
            assert.match(salida, new RegExp(seccion));
        }

        assert.match(salida, /Consulta de solo lectura/);
        assert.match(salida, /Campeón: Equipo Alfa INYECCION_CONTROL/);
        assert.doesNotMatch(salida, /\\nINYECCION_CONTROL/);
        console.log("OK 1: diagnóstico completo y seis consultas en orden.");

        desde = mensajes.length;
        llamadasConsultas = [];
        adaptadorTorneos.otroTorneo = true;

        resultado = await enviar("DIAGNOSTICO TORNEO TITANS PRIDE CUP 5Q");

        assert.equal(resultado.disponible, false);
        assert.deepEqual(llamadasConsultas, ["estado"]);
        assert.match(textoEnviado(desde), /NO VERIFICABLE/);
        assert.doesNotMatch(textoEnviado(desde), /Equipo Alfa/);
        console.log("OK 2: otro torneo impide consultar las demás categorías.");

        adaptadorTorneos.otroTorneo = false;
        adaptadorTorneos.estadoNoDisponible = true;
        llamadasConsultas = [];
        desde = mensajes.length;

        resultado = await enviar("DIAGNOSTICO TORNEO TITANS PRIDE CUP 5Q");

        assert.equal(resultado.disponible, false);
        assert.deepEqual(llamadasConsultas, ["estado"]);
        assert.match(textoEnviado(desde), /NO VERIFICABLE/);
        console.log("OK 3: estado no disponible detiene el diagnóstico.");

        adaptadorTorneos.estadoNoDisponible = false;
        modeloSimulado = {
            disponible: false,
            motivo: "ARCHIVO_AUSENTE_HISTORIAL",
            datos: null
        };
        llamadasConsultas = [];
        desde = mensajes.length;

        resultado = await enviar("DIAGNOSTICO TORNEO TITANS PRIDE CUP 5Q");

        assert.equal(resultado.disponible, false);
        assert.equal(llamadasConsultas.length, 0);
        assert.match(textoEnviado(desde), /NO VERIFICABLE/);
        console.log("OK 4: modelo no disponible no consulta el adaptador.");

        modeloSimulado = {
            disponible: true,
            huella: "b".repeat(64),
            datos: {
                torneo: { nombre: "Otro torneo" },
                temporada: { nombre: "Otra temporada" },
                historial: [{ temporada: "Otra temporada" }]
            }
        };
        desde = mensajes.length;
        resultado = await enviar("DIAGNOSTICO TORNEO TITANS PRIDE CUP 5Q");

        assert.equal(resultado.coincidenciasActuales, 0);
        assert.equal(resultado.coincidenciasHistorial, 0);
        assert.match(textoEnviado(desde), /SIN COINCIDENCIAS/);
        console.log("OK 5: no inventa coincidencias históricas.");

        const antesModelo = consultasModelo;
        const antesConsultas = llamadasConsultas.length;

        resultado = await enviar(
            "DIAGNOSTICO TORNEO TITANS PRIDE CUP 5Q",
            "999999@lid"
        );

        assert.equal(resultado.autorizado, false);
        assert.equal(consultasModelo, antesModelo);
        assert.equal(llamadasConsultas.length, antesConsultas);
        console.log("OK 6: identidad no autorizada no consulta datos.");

        resultado = await enviar(
            "DIAGNOSTICO TORNEO TITANS PRIDE CUP 5Q",
            propietario,
            "120363000000000001@g.us"
        );

        assert.equal(resultado.atendido, false);
        console.log("OK 7: otro grupo no activa el diagnóstico.");

        assert.equal(consultasIA, 0);
        assert.equal(consultasWeb, 0);
        console.log("OK 8: cero llamadas a IA y buscador web.");

        console.log("PRUEBA DE DIAGNÓSTICO PRIDE SUPERADA.");
    } catch (error) {
        console.error("FALLO EN PRUEBA DE DIAGNÓSTICO:", error);
        process.exitCode = 1;
    }
}

ejecutar();
