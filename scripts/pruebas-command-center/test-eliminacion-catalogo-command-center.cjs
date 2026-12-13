"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const superAdmins = require("../../config/superadmins");
const propietario = Array.isArray(superAdmins)
    ? superAdmins.find(id =>
        typeof id === "string" && /^\d{5,20}@lid$/.test(id)
    )
    : null;

assert.ok(propietario, "No existe LID válido del propietario.");

const grupo = "120363000000000000@g.us";
const temporal = fs.mkdtempSync(
    path.join(os.tmpdir(), "cc-archivado-catalogo-")
);

process.env.TITANS_COMMAND_CENTER_OWNER_LID = propietario;
process.env.TITANS_COMMAND_CENTER_GROUP_ID = grupo;
process.env.TITANS_COMMAND_CENTER_DATA_DIR = temporal;
process.env.TITANS_COMMAND_CENTER_CATALOG_EXECUTION_ENABLED = "true";
process.env.TITANS_COMMAND_CENTER_CATALOG_WRITE_ENABLED = "true";
delete process.env.TITANS_COMMAND_CENTER_OWNER_PN;

const { crearCatalogoTorneosCommandCenter } =
    require("../../community/catalogo-torneos-command-center.cjs");

const { crearGestorPropuestasCommandCenter } =
    require("../../community/gestor-propuestas-command-center.cjs");

const { crearServicioCommandCenter } =
    require("../../community/servicio-command-center.cjs");

function crearEntorno(nombre) {
    const raiz = path.join(temporal, nombre);

    const catalogo = crearCatalogoTorneosCommandCenter({
        directorio: path.join(raiz, "catalogo"),
        ownerLid: propietario
    });

    const gestor = crearGestorPropuestasCommandCenter({
        directorio: path.join(raiz, "auditoria"),
        ownerLid: propietario,
        obtenerHuellaEstadoActual: async () => ({
            disponible: true,
            huella: "a".repeat(64)
        }),
        obtenerHuellaEstadoPorAccion: {
            crear_torneo_catalogo: async () =>
                catalogo.obtenerHuella(),
            modificar_torneo_catalogo: async propuesta =>
                catalogo.obtenerHuellaTorneo(propuesta.datos.id),
            archivar_torneo_catalogo: async propuesta =>
                catalogo.obtenerHuellaTorneo(propuesta.datos.id)
        }
    });

    const mensajes = [];
    let llamadasEjecutorAntiguo = 0;
    let llamadasIA = 0;

    const servicio = crearServicioCommandCenter({
        dependencias: {
            catalogoTorneos: catalogo,
            gestorPropuestas: gestor,
            ejecucionCatalogoHabilitada: true,
            escriturasCatalogoHabilitadas: true,

            adaptadorTorneos: {
                consultarTorneo() {
                    throw new Error("No debe consultar torneos globales.");
                }
            },

            adaptadorModeloTorneo: {
                async obtenerModelo() {
                    throw new Error("No debe consultar el modelo global.");
                }
            },

            ejecutorCommandCenter: {
                estaHabilitado: () => true,
                async ejecutar() {
                    llamadasEjecutorAntiguo++;
                    throw new Error("Ejecutor antiguo invocado indebidamente.");
                }
            },

            obtenerServicioIA: () => ({
                async consultar() {
                    llamadasIA++;
                    throw new Error("No debe llamar a la IA.");
                }
            })
        }
    });

    const sock = {
        async sendMessage(destino, contenido) {
            mensajes.push({ destino, contenido });
        }
    };

    async function enviar(texto) {
        return servicio.procesarMensaje({
            sock,
            msg: {
                key: {
                    participant: propietario,
                    participantLid: propietario
                }
            },
            from: grupo,
            texto
        });
    }

    return {
        catalogo,
        gestor,
        mensajes,
        enviar,
        llamadasEjecutorAntiguo: () => llamadasEjecutorAntiguo,
        llamadasIA: () => llamadasIA
    };
}

function crearTorneo(entorno, nombre) {
    const resultado = entorno.catalogo.crear({
        nombre,
        juego: "Mobile Legends",
        identidad: propietario
    });

    assert.equal(resultado.ok, true);
    return resultado.torneo;
}

async function proponerArchivado(entorno, torneo) {
    const resultado = await entorno.enviar(
        "ARCHIVAR TORNEO INDEPENDIENTE\n" +
        `ID: ${torneo.id}`
    );

    assert.equal(resultado.propuestaTorneo, true);
    assert.equal(resultado.accion, "archivar_torneo_catalogo");

    const propuesta = entorno.gestor.obtener(resultado.propuestaId);

    assert.equal(propuesta.accion, "archivar_torneo_catalogo");
    assert.deepEqual(propuesta.datos, { id: torneo.id });

    assert.match(
        entorno.mensajes.at(-1).contenido.text,
        /archivado lógico; se conserva el historial/i
    );

    return resultado.propuestaId;
}

async function ejecutarPruebas() {
    try {
        // 1. Propuesta y aprobación: no debe escribir antes de confirmar.
        const entorno = crearEntorno("aprobacion");
        const original = crearTorneo(entorno, "Copa para Archivar");

        const propuestaId = await proponerArchivado(entorno, original);

        assert.equal(
            entorno.catalogo.obtener(original.id).estado,
            "BORRADOR"
        );

        const aprobacion = await entorno.gestor.aprobar({
            id: propuestaId,
            identidad: propietario
        });

        assert.equal(aprobacion.ok, true);
        assert.equal(
            entorno.gestor.obtener(propuestaId).estado,
            "APROBADA"
        );
        assert.equal(
            entorno.catalogo.obtener(original.id).estado,
            "BORRADOR",
            "Aprobar no debe escribir en el catálogo."
        );

        console.log("OK 1: propuesta y aprobación no escriben sin confirmación.");

        // 2. Confirmación: archivado lógico y conservación del historial.
        // Usar una propuesta nueva, todavía pendiente de aprobación.
        const torneoConfirmacion = crearTorneo(
            entorno,
            "Copa Confirmación Real"
        );
        const propuestaConfirmacion = await proponerArchivado(
            entorno,
            torneoConfirmacion
        );

        const ejecucion = await entorno.enviar(
            `CONFIRMAR ${propuestaConfirmacion}`
        );

        const archivado = entorno.catalogo.obtener(torneoConfirmacion.id);

        assert.equal(ejecucion.propuestaResuelta, true);
        assert.equal(ejecucion.ejecucionAdministrativa, true);
        assert.equal(archivado.estado, "ARCHIVADO");
        assert.equal(archivado.id, torneoConfirmacion.id);
        assert.equal(archivado.nombre, torneoConfirmacion.nombre);
        assert.equal(archivado.juego, torneoConfirmacion.juego);
        assert.equal(archivado.creadoEn, torneoConfirmacion.creadoEn);
        assert.equal(archivado.creadoPor, torneoConfirmacion.creadoPor);
        assert.equal(
            entorno.gestor.obtener(propuestaConfirmacion).estado,
            "EJECUTADA"
        );
        assert.equal(entorno.catalogo.listar().length, 2);
        assert.equal(
            entorno.catalogo.listar({ incluirArchivados: false }).length,
            1
        );

        assert.equal(entorno.llamadasEjecutorAntiguo(), 0);
        assert.equal(entorno.llamadasIA(), 0);

        console.log("OK 2: archivado lógico ejecutado y datos históricos conservados.");

        // 3. Confirmación repetida: no duplica ni revierte el archivado.
        await entorno.enviar(`CONFIRMAR ${propuestaConfirmacion}`);

        assert.equal(entorno.catalogo.listar().length, 2);
        assert.equal(
            entorno.catalogo.obtener(torneoConfirmacion.id).estado,
            "ARCHIVADO"
        );
        assert.equal(
            entorno.gestor.obtener(propuestaConfirmacion).estado,
            "EJECUTADA"
        );

        console.log("OK 3: confirmación repetida sin duplicar ni alterar el registro.");

        // 4. Un torneo FINALIZADO sí puede archivarse.
        const finalizado = crearEntorno("finalizado");
        const torneoFinalizado = crearTorneo(
            finalizado,
            "Copa Finalizada"
        );

        const activacion = finalizado.catalogo.cambiarEstado({
            id: torneoFinalizado.id,
            estado: "ACTIVO",
            identidad: propietario
        });
        assert.equal(activacion.ok, true);

        const cierre = finalizado.catalogo.cambiarEstado({
            id: torneoFinalizado.id,
            estado: "FINALIZADO",
            identidad: propietario
        });
        assert.equal(cierre.ok, true);

        const propuestaFinalizado = await proponerArchivado(
            finalizado,
            torneoFinalizado
        );

        const ejecucionFinalizado = await finalizado.enviar(
            `CONFIRMAR ${propuestaFinalizado}`
        );

        assert.equal(ejecucionFinalizado.ejecucionAdministrativa, true);
        assert.equal(
            finalizado.catalogo.obtener(torneoFinalizado.id).estado,
            "ARCHIVADO"
        );

        console.log("OK 4: torneo FINALIZADO archivado correctamente.");

        // 5. Un torneo ACTIVO no puede archivarse.
        const activo = crearEntorno("activo");
        const torneoActivo = crearTorneo(activo, "Copa Activa");

        const activacionActiva = activo.catalogo.cambiarEstado({
            id: torneoActivo.id,
            estado: "ACTIVO",
            identidad: propietario
        });
        assert.equal(activacionActiva.ok, true);

        const rechazoActivo = activo.catalogo.archivar({
            id: torneoActivo.id,
            identidad: propietario
        });

        assert.equal(rechazoActivo.ok, false);
        assert.equal(
            rechazoActivo.motivo,
            "TORNEO_ACTIVO_NO_ARCHIVABLE"
        );
        assert.equal(
            activo.catalogo.obtener(torneoActivo.id).estado,
            "ACTIVO"
        );

        const propuestaActiva = await activo.enviar(
            "ARCHIVAR TORNEO INDEPENDIENTE\n" +
            `ID: ${torneoActivo.id}`
        );

        assert.equal(propuestaActiva.propuestaTorneo, false);
        assert.equal(
            activo.catalogo.obtener(torneoActivo.id).estado,
            "ACTIVO"
        );

        console.log("OK 5: torneo ACTIVO rechazado sin propuesta ni escritura.");

        // 6. Un torneo ya ARCHIVADO no admite un segundo archivado.
        const segundo = entorno.catalogo.archivar({
            id: torneoConfirmacion.id,
            identidad: propietario
        });

        assert.equal(segundo.ok, false);
        assert.equal(segundo.motivo, "TORNEO_YA_ARCHIVADO");

        console.log("OK 6: segundo archivado rechazado.");

        // 7. ID ausente y malformado.
        const sinId = await activo.enviar(
            "ARCHIVAR TORNEO INDEPENDIENTE"
        );
        assert.equal(sinId.propuestaTorneo, false);

        const idInvalido = await activo.enviar(
            "ARCHIVAR TORNEO INDEPENDIENTE\nID: TOR-INVALIDO"
        );
        assert.equal(idInvalido.propuestaTorneo, false);

        console.log("OK 7: ID ausente o malformado rechazado.");

        // 8. El gestor rechaza datos adicionales en una acción de archivado.
        const huella = activo.catalogo.obtenerHuellaTorneo(
            torneoActivo.id
        );

        const datosExtra = activo.gestor.crear({
            accion: "archivar_torneo_catalogo",
            datos: {
                id: torneoActivo.id,
                nombre: "Campo no permitido"
            },
            huellaEstado: huella.huella,
            identidad: propietario
        });

        assert.equal(datosExtra.ok, false);

        console.log("OK 8: gestor rechaza campos adicionales.");

        // 9. Huella obsoleta: preservar cambio externo.
        const adversarial = crearEntorno("huella-obsoleta");
        const torneoAdversarial = crearTorneo(
            adversarial,
            "Copa Estado Original"
        );

        const propuestaAdversarial = await proponerArchivado(
            adversarial,
            torneoAdversarial
        );

        const aprobacionAdversarial =
            await adversarial.gestor.aprobar({
                id: propuestaAdversarial,
                identidad: propietario
            });

        assert.equal(aprobacionAdversarial.ok, true);

        const inicio = await adversarial.gestor.iniciarEjecucion({
            id: propuestaAdversarial,
            identidad: propietario
        });

        assert.equal(inicio.ok, true);
        assert.equal(inicio.estado, "EJECUCION_PENDIENTE");

        const cambioExterno = adversarial.catalogo.modificar({
            id: torneoAdversarial.id,
            nombre: "Cambio Externo Conservado",
            identidad: propietario
        });

        assert.equal(cambioExterno.ok, true);

        const escrituraObsoleta = adversarial.catalogo.archivar({
            id: torneoAdversarial.id,
            identidad: propietario,
            operacionId: inicio.operacionId,
            huellaEsperada: inicio.propuesta.huellaEjecucion
        });

        assert.equal(escrituraObsoleta.ok, false);
        assert.equal(
            escrituraObsoleta.motivo,
            "ESTADO_TORNEO_CAMBIO"
        );
        assert.equal(
            adversarial.catalogo.obtener(torneoAdversarial.id).nombre,
            "Cambio Externo Conservado"
        );
        assert.equal(
            adversarial.catalogo.obtener(torneoAdversarial.id).estado,
            "BORRADOR"
        );
        assert.equal(
            adversarial.gestor.obtener(propuestaAdversarial).estado,
            "EJECUCION_PENDIENTE"
        );

        console.log("OK 9: huella obsoleta rechazada y cambio externo preservado.");

        // 10. Recuperación tras escritura realizada y auditoría pendiente.
        const recuperable = crearEntorno("recuperacion");
        const torneoRecuperable = crearTorneo(
            recuperable,
            "Copa Recuperación"
        );

        const propuestaRecuperable = await proponerArchivado(
            recuperable,
            torneoRecuperable
        );

        const aprobacionRecuperable =
            await recuperable.gestor.aprobar({
                id: propuestaRecuperable,
                identidad: propietario
            });

        assert.equal(aprobacionRecuperable.ok, true);

        const inicioRecuperacion =
            await recuperable.gestor.iniciarEjecucion({
                id: propuestaRecuperable,
                identidad: propietario
            });

        assert.equal(inicioRecuperacion.ok, true);

        const escrituraOriginal = recuperable.catalogo.archivar({
            id: torneoRecuperable.id,
            identidad: propietario,
            operacionId: inicioRecuperacion.operacionId,
            huellaEsperada: inicioRecuperacion.propuesta.huellaEjecucion
        });

        assert.equal(escrituraOriginal.ok, true);
        assert.equal(
            recuperable.gestor.obtener(propuestaRecuperable).estado,
            "EJECUCION_PENDIENTE"
        );

        const recuperacion = await recuperable.enviar(
            `RECUPERAR CATALOGO ${propuestaRecuperable}`
        );

        assert.equal(recuperacion.recuperacionCatalogo, true);
        assert.equal(recuperacion.ok, true);
        assert.equal(recuperacion.auditoriaCompleta, true);
        assert.equal(
            recuperable.gestor.obtener(propuestaRecuperable).estado,
            "EJECUTADA"
        );
        assert.equal(
            recuperable.catalogo.obtener(torneoRecuperable.id).estado,
            "ARCHIVADO"
        );
        assert.equal(recuperable.catalogo.listar().length, 1);
        assert.match(
            recuperable.mensajes.at(-1).contenido.text,
            /torneo archivado/i
        );

        console.log("OK 10: recuperación idempotente y cierre de auditoría.");

        // 11. Ninguna ruta debe invocar el ejecutor antiguo o la IA.
        for (const entornoVerificado of [
            entorno,
            finalizado,
            activo,
            adversarial,
            recuperable
        ]) {
            assert.equal(entornoVerificado.llamadasEjecutorAntiguo(), 0);
            assert.equal(entornoVerificado.llamadasIA(), 0);
        }

        console.log("OK 11: ejecutor antiguo e IA nunca invocados.");
        console.log("PRUEBAS DE ARCHIVADO DEL CATÁLOGO COMMAND CENTER SUPERADAS.");
    } finally {
        fs.rmSync(temporal, { recursive: true, force: true });
    }
}

ejecutarPruebas().catch(error => {
    console.error("PRUEBA FALLIDA:", error);
    process.exitCode = 1;
});
