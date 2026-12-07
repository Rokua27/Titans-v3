"use strict";

const assert = require("assert");
const SUPER_ADMINS = require("../../config/superadmins");

const propietario = Array.isArray(SUPER_ADMINS)
    ? SUPER_ADMINS.find(id =>
        typeof id === "string" && /^\d{5,20}@lid$/.test(id)
    )
    : null;

assert.ok(propietario, "Falta un LID válido para la prueba.");

process.env.TITANS_COMMAND_CENTER_OWNER_LID = propietario;
process.env.TITANS_COMMAND_CENTER_GROUP_ID = "120363000000000000@g.us";
delete process.env.TITANS_COMMAND_CENTER_OWNER_PN;

const { crearServicioCommandCenter } =
    require("../../community/servicio-command-center.cjs");

const GRUPO = process.env.TITANS_COMMAND_CENTER_GROUP_ID;

let llamadasBusqueda = 0;
let consultasIA = 0;
let ultimaConsulta = null;
let implementacionBusqueda = async () => [];

const servicio = crearServicioCommandCenter({
    dependencias: {
        adaptadorTorneos: {
            consultarTorneo() {
                throw new Error("No debía consultar torneos en esta prueba.");
            },
            prepararPropuestaTorneo() {
                throw new Error("No debía preparar propuestas en esta prueba.");
            }
        },

        buscarWeb: async consulta => {
            llamadasBusqueda++;
            return implementacionBusqueda(consulta);
        },

        obtenerServicioIA: () => ({
            async consultar(solicitud) {
                consultasIA++;
                ultimaConsulta = solicitud;
                return { texto: "Respuesta IA de prueba." };
            }
        })
    }
});

const mensajesEnviados = [];

const sock = {
    async sendMessage(destino, contenido) {
        mensajesEnviados.push({ destino, contenido });
    }
};

function crearMensaje(lid) {
    return {
        key: {
            participant: lid,
            participantLid: lid
        }
    };
}

async function enviar(
    texto,
    lid = propietario,
    grupo = GRUPO
) {
    return servicio.procesarMensaje({
        sock,
        msg: crearMensaje(lid),
        from: grupo,
        texto
    });
}

function verificarProtecciones(contexto) {
    assert.strictEqual(
        contexto.ejecucionAdministrativaHabilitada,
        false
    );

    assert.strictEqual(
        contexto.contextoOperativo.ejecucionAdministrativaHabilitada,
        false
    );

    assert.strictEqual(
        contexto.contextoOperativo.operacionesDeEscrituraHabilitadas,
        false
    );
}

async function ejecutar() {
    // 1. Un remitente no autorizado no puede activar la búsqueda ni la IA.
    implementacionBusqueda = async () => {
        throw new Error("La búsqueda no debía ejecutarse.");
    };

    let busquedasAntes = llamadasBusqueda;
    let iaAntes = consultasIA;

    const rechazado = await enviar(
        "Busca las últimas noticias de Mobile Legends",
        "999999@lid"
    );

    assert.strictEqual(rechazado.atendido, true);
    assert.strictEqual(rechazado.autorizado, false);
    assert.strictEqual(llamadasBusqueda, busquedasAntes);
    assert.strictEqual(consultasIA, iaAntes);

    console.log("OK 1: remitente no autorizado rechazado antes de búsqueda e IA.");

    // 2. El detector reconoce investigación explícita del ecosistema MLBB.
    const consultasPositivas = [
        "Busca las últimas noticias de Mobile Legends",
        "Investiga novedades de Moonton",
        "Consulta información reciente sobre MLBB"
    ];

    implementacionBusqueda = async () => [];

    for (const texto of consultasPositivas) {
        const antes = llamadasBusqueda;
        await enviar(texto);
        assert.strictEqual(llamadasBusqueda, antes + 1);
    }

    assert.strictEqual(
        consultasIA,
        iaAntes + consultasPositivas.length
    );

    console.log("OK 2: reconoce tres solicitudes explícitas de investigación.");

    // 3. Una consulta genérica no activa la investigación web.
    busquedasAntes = llamadasBusqueda;

    await enviar("¿Qué novedades hay hoy?");

    assert.strictEqual(llamadasBusqueda, busquedasAntes);
    assert.strictEqual(
        ultimaConsulta.contexto.contextoOperativo.investigacionWeb,
        undefined
    );

    console.log("OK 3: una consulta genérica no activa el buscador.");

    // 4. Sanitización, clasificación de fuentes y límite de cinco resultados.
    implementacionBusqueda = async () => [
        {
            titulo: "<b>Noticia oficial</b>",
            enlace: "https://en.moonton.com/news/prueba.html",
            fecha: "2026/12/07",
            resumen: "Resumen oficial",
            fuente: "MOONTON",
            fuenteTipo: "oficial"
        },
        {
            titulo: "Fuente externa",
            enlace: "https://example.com/noticia",
            fecha: "2026/12/06",
            resumen: "Resumen externo",
            fuente: "MOONTON",
            fuenteTipo: "oficial"
        },
        {
            titulo: "Enlace no permitido",
            enlace: "javascript:alert(1)",
            resumen: "No debe entrar"
        },
        {
            titulo: "",
            enlace: "https://example.com/sin-titulo"
        },
        {
            titulo: "Resultado tres",
            enlace: "https://example.com/3"
        },
        {
            titulo: "Resultado cuatro",
            enlace: "https://example.com/4"
        },
        {
            titulo: "Resultado cinco",
            enlace: "https://example.com/5"
        },
        {
            titulo: "Resultado seis",
            enlace: "https://example.com/6"
        }
    ];

    await enviar("Busca noticias recientes de Mobile Legends");

    const investigacion =
        ultimaConsulta.contexto.contextoOperativo.investigacionWeb;

    assert.ok(investigacion);
    assert.strictEqual(investigacion.estado, "resultados_disponibles");
    assert.strictEqual(investigacion.resultados.length, 5);

    assert.strictEqual(
        investigacion.resultados[0].fuente,
        "MOONTON"
    );
    assert.strictEqual(
        investigacion.resultados[0].tipoFuente,
        "oficial"
    );
    assert.strictEqual(
        investigacion.resultados[0].titulo,
        "Noticia oficial"
    );

    assert.strictEqual(
        investigacion.resultados[1].fuente,
        "EXTERNA_NO_VERIFICADA"
    );
    assert.strictEqual(
        investigacion.resultados[1].tipoFuente,
        "externa_no_verificada"
    );

    for (const resultado of investigacion.resultados) {
        assert.ok(
            ["http:", "https:"].includes(
                new URL(resultado.enlace).protocol
            )
        );
        assert.ok(resultado.titulo.length > 0);
        assert.ok(resultado.enlace.length > 0);
        assert.ok(resultado.titulo.length <= 300);
        assert.ok(resultado.resumen.length <= 700);
    }

    assert.ok(investigacion.advertencia.includes("NO CONFIABLE"));

    verificarProtecciones(ultimaConsulta.contexto);

    console.log("OK 4: sanitiza resultados, clasifica fuentes y limita a cinco.");

    // 5. Una lista vacía no se presenta como investigación exitosa.
    implementacionBusqueda = async () => [];

    await enviar("Investiga novedades de Moonton");

    assert.strictEqual(
        ultimaConsulta.contexto.contextoOperativo.investigacionWeb.estado,
        "sin_resultados_o_fuente_no_disponible"
    );
    assert.deepStrictEqual(
        ultimaConsulta.contexto.contextoOperativo.investigacionWeb.resultados,
        []
    );

    verificarProtecciones(ultimaConsulta.contexto);

    console.log("OK 5: resultados vacíos identificados como estado ambiguo.");

    // 6. Un error del proveedor no interrumpe el flujo ni inventa resultados.
    implementacionBusqueda = async () => {
        throw new Error("Fallo simulado del buscador.");
    };

    await enviar("Busca noticias de Mobile Legends");

    assert.strictEqual(
        ultimaConsulta.contexto.contextoOperativo.investigacionWeb.estado,
        "fuente_no_disponible"
    );
    assert.deepStrictEqual(
        ultimaConsulta.contexto.contextoOperativo.investigacionWeb.resultados,
        []
    );

    verificarProtecciones(ultimaConsulta.contexto);

    console.log("OK 6: error del buscador controlado sin resultados inventados.");

    // 7. Los mensajes de otros grupos no activan la búsqueda.
    busquedasAntes = llamadasBusqueda;
    iaAntes = consultasIA;

    const otroGrupo = await enviar(
        "Busca las últimas noticias de Mobile Legends",
        propietario,
        "120363111111111111@g.us"
    );

    assert.strictEqual(otroGrupo.atendido, false);
    assert.strictEqual(llamadasBusqueda, busquedasAntes);
    assert.strictEqual(consultasIA, iaAntes);

    console.log("OK 7: otros grupos permanecen aislados.");

    // 8. Las solicitudes de creación no activan investigación web.
    busquedasAntes = llamadasBusqueda;

    await enviar("Quiero crear un torneo nuevo");

    assert.strictEqual(llamadasBusqueda, busquedasAntes);
    assert.strictEqual(
        ultimaConsulta.contexto.contextoOperativo
            .solicitudCreacionTorneo.detectada,
        true
    );

    verificarProtecciones(ultimaConsulta.contexto);

    console.log("OK 8: solicitudes de creación no activan investigación web.");

    // 9. La investigación nunca habilita escrituras ni ejecución administrativa.
    verificarProtecciones(ultimaConsulta.contexto);

    assert.ok(mensajesEnviados.length > 0);

    console.log("OK 9: protecciones administrativas conservadas.");
    console.log("PRUEBAS DE INVESTIGACIÓN WEB SUPERADAS.");
}

ejecutar().catch(error => {
    console.error("PRUEBA DE INVESTIGACIÓN WEB FALLIDA:");
    console.error(error);
    process.exitCode = 1;
});
