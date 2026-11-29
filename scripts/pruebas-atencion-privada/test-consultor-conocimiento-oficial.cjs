"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { crearDatabase } = require("../../utils/database");
const {
    crearConsultorConocimientoOficial,
    ARCHIVOS
} = require("../../community/consultor-conocimiento-oficial.cjs");

const temporal = fs.mkdtempSync(
    path.join(os.tmpdir(), "titans-consultor-oficial-")
);

let pruebas = 0;

function comprobar(nombre, fn) {
    fn();
    pruebas++;
    console.log("OK " + pruebas + ": " + nombre);
}

function escribir(nombre, datos) {
    fs.writeFileSync(
        path.join(temporal, nombre),
        JSON.stringify(datos),
        { mode: 0o600 }
    );
}

function limpiar() {
    fs.rmSync(temporal, { recursive: true, force: true });
}

try {
    const database = crearDatabase({ directorio: temporal });
    const consultor = crearConsultorConocimientoOficial({ database });

    comprobar("Archivos ausentes se identifican sin inventar información", () => {
        const estados = consultor.diagnosticarFuentes();

        for (const estado of Object.values(estados)) {
            assert.strictEqual(estado.estado, "AUSENTE");
        }

        assert.strictEqual(
            consultor.consultar("¿Cuál es el estado del torneo?").oficial,
            false
        );
    });

    comprobar("Identifica tema y fuente requerida aunque el archivo esté ausente", () => {
        const resultado = consultor.consultar("¿Cuál es el estado del torneo?");

        assert.deepStrictEqual(resultado.temasDetectados, ["torneo"]);
        assert.deepStrictEqual(resultado.fuentesRequeridas, ["torneo.json"]);
        assert.strictEqual(resultado.estadoFuentes.torneo, "AUSENTE");
    });

    comprobar("Consulta concreta de estado del torneo produce evidencia verificable", () => {
        escribir("torneo.json", {
            titulo: "Liga Titans",
            estado: "Activo",
            formato: "Eliminación directa",
            region: "Colombia"
        });

        const pregunta = "¿Cuál es el estado del torneo?";
        const resultado = consultor.consultar(pregunta);

        assert.strictEqual(resultado.oficial, true);
        assert.ok(resultado.evidencias.length > 0);
        assert.ok(resultado.evidencias.every(e => e.campo === "estado"));

        assert.strictEqual(
            consultor.verificarEvidencias({
                pregunta,
                respuesta: resultado.respuesta,
                evidencias: resultado.evidencias
            }),
            true
        );
    });

    comprobar("Identifica tema oficial aunque la fuente válida no contenga el campo preguntado", () => {
        const resultado = consultor.consultar("¿Cuál es la duración del torneo?");

        assert.strictEqual(resultado.oficial, false);
        assert.strictEqual(resultado.respuesta, "");
        assert.deepStrictEqual(resultado.temasDetectados, ["torneo"]);
        assert.deepStrictEqual(resultado.fuentesRequeridas, ["torneo.json"]);
        assert.strictEqual(resultado.estadoFuentes.torneo, "VALIDA");
    });

    comprobar("Pregunta genérica sobre el torneo permanece en silencio", () => {
        const resultado = consultor.consultar("¿Cuál es el torneo?");

        assert.strictEqual(resultado.oficial, false);
        assert.strictEqual(resultado.respuesta, "");
        assert.deepStrictEqual(resultado.evidencias, []);
    });

    comprobar("Consulta concreta de región devuelve solamente el campo solicitado", () => {
        const resultado = consultor.consultar("¿Cuál es la región del torneo?");

        assert.strictEqual(resultado.oficial, true);
        assert.ok(resultado.evidencias.length > 0);
        assert.ok(resultado.evidencias.every(e => e.campo === "region"));
        assert.ok(resultado.respuesta.includes("Colombia"));
    });

    comprobar("Rechaza evidencia vigente pero ajena al campo preguntado", () => {
        const estado = consultor.consultar("¿Cuál es el estado del torneo?");
        const region = consultor.consultar("¿Cuál es la región del torneo?");

        assert.strictEqual(estado.oficial, true);
        assert.strictEqual(region.oficial, true);

        assert.strictEqual(
            consultor.verificarEvidencias({
                pregunta: "¿Cuál es el estado del torneo?",
                respuesta: region.respuesta,
                evidencias: region.evidencias
            }),
            false
        );
    });

    comprobar("Rechaza evidencia cuando el dato original cambió", () => {
        const pregunta = "¿Cuál es el estado del torneo?";
        const anterior = consultor.consultar(pregunta);

        escribir("torneo.json", {
            titulo: "Liga Titans",
            estado: "Cerrado",
            formato: "Eliminación directa",
            region: "Colombia"
        });

        assert.strictEqual(
            consultor.verificarEvidencias({
                pregunta,
                respuesta: anterior.respuesta,
                evidencias: anterior.evidencias
            }),
            false
        );
    });

    comprobar("Rechaza evidencia de una pregunta diferente", () => {
        const resultado = consultor.consultar("¿Cuál es el estado del torneo?");

        assert.strictEqual(
            consultor.verificarEvidencias({
                pregunta: "¿Cuál es la región del torneo?",
                respuesta: resultado.respuesta,
                evidencias: resultado.evidencias
            }),
            false
        );
    });

    comprobar("Rechaza fragmentos manipulados", () => {
        const pregunta = "¿Cuál es la región del torneo?";
        const resultado = consultor.consultar(pregunta);
        const evidencias = resultado.evidencias.map(e => ({ ...e }));

        evidencias[0].fragmento = "Dato inventado";

        assert.strictEqual(
            consultor.verificarEvidencias({
                pregunta,
                respuesta: resultado.respuesta,
                evidencias
            }),
            false
        );
    });

    comprobar("Consulta región de equipo identificado sin exponer miembros ni IDs", () => {
        escribir("equipos.json", {
            Titans: {
                nombre: "Titans",
                region: "Colombia",
                inscrito: true,
                miembros: ["123456789@s.whatsapp.net"],
                lider: "123456789@s.whatsapp.net"
            }
        });

        const pregunta = "¿En qué región está el equipo Titans?";
        const resultado = consultor.consultar(pregunta);

        assert.strictEqual(resultado.oficial, true);
        assert.ok(resultado.evidencias.length > 0);
        assert.ok(resultado.evidencias.every(e => e.campo === "Titans.region"));
        assert.ok(resultado.respuesta.includes("Colombia"));
        assert.ok(!resultado.respuesta.includes("123456789"));
        assert.ok(!JSON.stringify(resultado.evidencias).includes("miembros"));
        assert.ok(!JSON.stringify(resultado.evidencias).includes("lider"));

        assert.strictEqual(
            consultor.verificarEvidencias({
                pregunta,
                respuesta: resultado.respuesta,
                evidencias: resultado.evidencias
            }),
            true
        );
    });

    comprobar("Consulta nivel del equipo identificado con evidencia verificable", () => {
        escribir("equipos.json", {
            "Starlight E-sport": {
                nombre: "Starlight E-sport",
                region: "Colombia",
                nivel: 5,
                victorias: 12
            }
        });

        const pregunta = "¿Cuál es el nivel del equipo Starlight E-sport?";
        const resultado = consultor.consultar(pregunta);

        assert.strictEqual(resultado.oficial, true);
        assert.ok(resultado.evidencias.every(
            e => e.campo === "Starlight E-sport.nivel"
        ));
        assert.ok(resultado.respuesta.includes("5"));

        assert.strictEqual(
            consultor.verificarEvidencias({
                pregunta,
                respuesta: resultado.respuesta,
                evidencias: resultado.evidencias
            }),
            true
        );
    });

    comprobar("Cuenta equipos registrados sin confundirlos con el cupo máximo y revalida cambios", () => {
        escribir("torneo.json", {
            titulo: "Titans Team",
            maxEquipos: 24
        });

        escribir("equipos.json", {
            "Starlight E-sport": {
                nombre: "Starlight E-sport",
                region: "Colombia",
                nivel: 5
            },
            "Monster Col.": {
                nombre: "Monster Col.",
                region: "Colombia",
                nivel: 3
            }
        });

        const pregunta = "¿Cuántos equipos hay?";
        const resultado = consultor.consultar(pregunta);

        assert.strictEqual(resultado.oficial, true);
        assert.ok(resultado.evidencias.some(
            e => e.campo === "cantidadEquipos" && e.fragmento === "2"
        ));
        assert.ok(resultado.respuesta.includes("2"));
        assert.ok(!resultado.respuesta.includes("24"));

        assert.strictEqual(
            consultor.verificarEvidencias({
                pregunta,
                respuesta: resultado.respuesta,
                evidencias: resultado.evidencias
            }),
            true
        );

        escribir("equipos.json", {
            "Starlight E-sport": {
                nombre: "Starlight E-sport",
                region: "Colombia",
                nivel: 5
            },
            "Monster Col.": {
                nombre: "Monster Col.",
                region: "Colombia",
                nivel: 3
            },
            "Titans B": {
                nombre: "Titans B",
                region: "Colombia",
                nivel: 4
            }
        });

        assert.strictEqual(
            consultor.verificarEvidencias({
                pregunta,
                respuesta: resultado.respuesta,
                evidencias: resultado.evidencias
            }),
            false
        );
    });

    comprobar("Consulta genérica de equipo permanece en silencio", () => {
        const resultado = consultor.consultar("Dime información sobre Titans");

        assert.strictEqual(resultado.oficial, false);
        assert.strictEqual(resultado.respuesta, "");
    });

    comprobar("Reconoce expresiones alternativas de consultas oficiales", () => {
        const casos = [
            ["¿Quién ganó?", "resultados"],
            ["¿Cómo quedó el marcador?", "resultados"],
            ["¿Quién quedó primero?", "tabla"],
            ["¿Quién quedó de primero?", "tabla"],
            ["¿Cuál fue el ganador?", "resultados"],
            ["¿Cuál es el calendario?", "fixture"],
            ["¿Qué escuadras participan?", "equipos"],
            ["¿Quién fue el campeón?", "historial"]
        ];

        for (const [pregunta, tema] of casos) {
            const resultado = consultor.consultar(pregunta);

            assert.ok(
                resultado.temasDetectados.includes(tema),
                `No detectó el tema ${tema} en: ${pregunta}`
            );
            assert.strictEqual(resultado.oficial, false);
            assert.strictEqual(resultado.respuesta, "");
        }
    });

    comprobar("Pregunta oficial demasiado larga conserva temas y bloquea el desvío", () => {
        const pregunta = "¿Quién ganó el torneo? " + "x".repeat(1001);
        const resultado = consultor.consultar(pregunta);

        assert.strictEqual(resultado.oficial, false);
        assert.strictEqual(resultado.motivo, "PREGUNTA_INVALIDA");
        assert.ok(resultado.temasDetectados.includes("resultados"));
        assert.ok(resultado.temasDetectados.includes("torneo"));
        assert.ok(resultado.fuentesRequeridas.includes("resultados.json"));
        assert.ok(resultado.fuentesRequeridas.includes("torneo.json"));
        assert.strictEqual(resultado.respuesta, "");
        assert.deepStrictEqual(resultado.evidencias, []);
    });

    comprobar("Rechaza preguntas que mezclan temas diferentes", () => {
        const resultado = consultor.consultar(
            "¿Cuál es el estado del torneo y de la temporada?"
        );

        assert.strictEqual(resultado.oficial, false);
        assert.strictEqual(resultado.respuesta, "");
    });

    comprobar("Rechaza mezcla de torneo y equipo aunque exista el nombre", () => {
        const resultado = consultor.consultar(
            "¿Cuál es el estado del torneo para el equipo Titans?"
        );

        assert.strictEqual(resultado.oficial, false);
    });

    comprobar("Detecta JSON corrupto", () => {
        fs.writeFileSync(
            path.join(temporal, "temporada.json"),
            "{ JSON dañado "
        );

        assert.strictEqual(
            consultor.diagnosticarFuentes().temporada.estado,
            "CORRUPTA"
        );
    });

    comprobar("Detecta estructura inválida", () => {
        escribir("tabla.json", { equipos: "no-es-arreglo" });

        assert.strictEqual(
            consultor.diagnosticarFuentes().tabla.estado,
            "ESTRUCTURA_INVALIDA"
        );
    });

    comprobar("Distingue colecciones vacías", () => {
        escribir("fixture.json", { enfrentamientos: [] });

        assert.strictEqual(
            consultor.diagnosticarFuentes().fixture.estado,
            "VACIA"
        );
    });

    comprobar("No permite consultar archivos fuera de la lista autorizada", () => {
        assert.deepStrictEqual(
            Object.keys(ARCHIVOS).sort(),
            ["equipos", "fixture", "historial", "resultados", "tabla", "temporada", "torneo"].sort()
        );
    });

    comprobar("Rechaza preguntas vacías o excesivamente largas", () => {
        assert.strictEqual(
            consultor.consultar("").motivo,
            "PREGUNTA_INVALIDA"
        );

        assert.strictEqual(
            consultor.consultar("x".repeat(1001)).motivo,
            "PREGUNTA_INVALIDA"
        );
    });

    comprobar("No acepta resultados con estructura alternativa partidos", () => {
        escribir("resultados.json", { partidos: [] });

        assert.strictEqual(
            consultor.diagnosticarFuentes().resultados.estado,
            "ESTRUCTURA_INVALIDA"
        );
    });


    comprobar("Distingue nombre del título del torneo", () => {
        escribir("torneo.json", {
            nombre: "Titans Championship",
            titulo: "La gran competición",
            estado: "Activo",
            formato: "Eliminación directa",
            region: "Colombia",
            hora: "20:00",
            horaInicio: "21:00",
            proximaFecha: "2026-12-15"
        });

        const nombre = consultor.consultar("¿Cuál es el nombre del torneo?");
        const titulo = consultor.consultar("¿Cuál es el título del torneo?");

        assert.strictEqual(nombre.oficial, true);
        assert.ok(nombre.evidencias.every(e => e.campo === "nombre"));
        assert.ok(nombre.respuesta.includes("Titans Championship"));

        assert.strictEqual(titulo.oficial, true);
        assert.ok(titulo.evidencias.every(e => e.campo === "titulo"));
        assert.ok(titulo.respuesta.includes("La gran competición"));
    });

    comprobar("Próxima fecha del torneo consulta proximaFecha", () => {
        const pregunta = "¿Cuál es la próxima fecha del torneo?";
        const resultado = consultor.consultar(pregunta);

        assert.strictEqual(resultado.oficial, true);
        assert.ok(resultado.evidencias.every(e => e.campo === "proximaFecha"));
        assert.ok(resultado.respuesta.includes("2026-12-15"));
    });

    comprobar("Fecha de inicio consulta la temporada", () => {
        escribir("temporada.json", {
            nombre: "Temporada 2026",
            estado: "Activa",
            inscripciones: true,
            fechaInicio: "2026-12-01",
            fechaFin: "2026-12-31"
        });

        const pregunta = "¿Cuál es la fecha de inicio de la temporada?";
        const resultado = consultor.consultar(pregunta);

        assert.strictEqual(resultado.oficial, true);
        assert.ok(resultado.evidencias.every(e => e.campo === "fechaInicio"));
        assert.ok(resultado.respuesta.includes("2026-12-01"));
    });

    comprobar("Fecha de finalización consulta fechaFin", () => {
        const pregunta = "¿Cuál es la fecha de finalización de la temporada?";
        const resultado = consultor.consultar(pregunta);

        assert.strictEqual(resultado.oficial, true);
        assert.ok(resultado.evidencias.every(e => e.campo === "fechaFin"));
        assert.ok(resultado.respuesta.includes("2026-12-31"));
    });

    comprobar("Hora de inicio no se confunde con hora del torneo", () => {
        const inicio = consultor.consultar("¿Cuál es la hora de inicio del torneo?");
        const hora = consultor.consultar("¿Cuál es la hora del torneo?");

        assert.strictEqual(inicio.oficial, true);
        assert.ok(inicio.evidencias.every(e => e.campo === "horaInicio"));
        assert.ok(inicio.respuesta.includes("21:00"));

        assert.strictEqual(hora.oficial, true);
        assert.ok(hora.evidencias.every(e => e.campo === "hora"));
        assert.ok(hora.respuesta.includes("20:00"));
    });

    comprobar("Preguntas sin contexto sobre fecha u hora permanecen en silencio", () => {
        for (const pregunta of ["¿Qué fecha?", "¿Qué hora?"]) {
            const resultado = consultor.consultar(pregunta);

            assert.strictEqual(resultado.oficial, false);
            assert.strictEqual(resultado.respuesta, "");
            assert.deepStrictEqual(resultado.evidencias, []);
        }
    });

    comprobar("Fecha del partido consulta el fixture", () => {
        escribir("fixture.json", {
            enfrentamientos: [{
                numero: 1,
                jornada: 1,
                equipo1: "Titans",
                equipo2: "Rokua",
                fecha: "2026-12-20",
                hora: "19:00",
                estado: "Programado"
            }]
        });

        const pregunta = "¿Cuál es la fecha del partido?";
        const resultado = consultor.consultar(pregunta);

        assert.strictEqual(resultado.oficial, true);
        assert.ok(resultado.evidencias.every(e => e.campo.endsWith(".fecha")));
        assert.ok(resultado.respuesta.includes("2026-12-20"));
    });

    comprobar("Distingue equipos cuyos nombres comparten prefijo", () => {
        escribir("equipos.json", {
            "Titans": {
                nombre: "Titans",
                region: "Colombia"
            },
            "Titans B": {
                nombre: "Titans B",
                region: "México"
            }
        });

        const titans = consultor.consultar("¿Cuál es la región del equipo Titans?");
        const titansB = consultor.consultar("¿Cuál es la región del equipo Titans B?");

        assert.strictEqual(titans.oficial, true);
        assert.ok(titans.evidencias.every(e => e.campo === "Titans.region"));
        assert.ok(titans.respuesta.includes("Colombia"));

        assert.strictEqual(titansB.oficial, true);
        assert.ok(titansB.evidencias.every(e => e.campo === "Titans B.region"));
        assert.ok(titansB.respuesta.includes("México"));
    });

    comprobar("Rechaza una pregunta que menciona dos equipos", () => {
        const resultado = consultor.consultar(
            "¿Cuál es la región de los equipos Titans y Titans B?"
        );

        assert.strictEqual(resultado.oficial, false);
        assert.strictEqual(resultado.respuesta, "");
    });

    comprobar("No confunde la fecha de temporada con la fecha del torneo", () => {
        const pregunta = "¿Cuál es la fecha de inicio del torneo?";
        const resultado = consultor.consultar(pregunta);

        assert.strictEqual(resultado.oficial, false);
        assert.strictEqual(resultado.respuesta, "");
        assert.deepStrictEqual(resultado.evidencias, []);
    });

    console.log("\nRESULTADO: " + pruebas + "/" + pruebas + " pruebas aprobadas.");
} finally {
    limpiar();
}
