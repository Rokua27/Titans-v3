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
    path.join(os.tmpdir(), "cc-modificacion-catalogo-")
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
            crear_torneo_catalogo: async () => catalogo.obtenerHuella(),
            modificar_torneo_catalogo: async propuesta =>
                catalogo.obtenerHuellaTorneo(propuesta.datos.id)
        }
    });

    const mensajes = [];
    let llamadasEjecutorAntiguo = 0;

    const servicio = crearServicioCommandCenter({
        dependencias: {
            catalogoTorneos: catalogo,
            gestorPropuestas: gestor,
            ejecucionCatalogoHabilitada: true,
            escriturasCatalogoHabilitadas: true,

            adaptadorTorneos: {
                consultarTorneo() {
                    throw new Error("No debe consultar torneo global.");
                }
            },
            adaptadorModeloTorneo: {
                async obtenerModelo() {
                    throw new Error("No debe consultar modelo global.");
                }
            },
            ejecutorCommandCenter: {
                estaHabilitado: () => true,
                async ejecutar() {
                    llamadasEjecutorAntiguo++;
                    throw new Error("No debe invocar el ejecutor antiguo.");
                }
            },
            obtenerServicioIA: () => ({
                async consultar() {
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
        llamadasEjecutorAntiguo: () => llamadasEjecutorAntiguo
    };
}

async function crearTorneo(entorno, nombre) {
    const resultado = entorno.catalogo.crear({
        nombre,
        juego: "Mobile Legends",
        identidad: propietario
    });

    assert.equal(resultado.ok, true);
    return resultado.torneo;
}

async function crearPropuestaModificacion(entorno, torneo, cambios) {
    const texto =
        "MODIFICAR TORNEO INDEPENDIENTE\n" +
        `ID: ${torneo.id}\n` +
        (cambios.nombre ? `NOMBRE: ${cambios.nombre}\n` : "") +
        (cambios.juego ? `JUEGO: ${cambios.juego}\n` : "");

    const resultado = await entorno.enviar(texto);

    assert.equal(resultado.propuestaTorneo, true);
    assert.equal(resultado.accion, "modificar_torneo_catalogo");
    return resultado.propuestaId;
}

async function ejecutarPruebas() {
    try {
        // 1. Modificación completa mediante propuesta y aprobación.
        const entorno = crearEntorno("ejecucion");
        const original = await crearTorneo(entorno, "Copa Original");

        const propuestaId = await crearPropuestaModificacion(
            entorno,
            original,
            {
                nombre: "Copa Titans Renovada",
                juego: "Mobile Legends"
            }
        );

        assert.equal(
            entorno.catalogo.obtener(original.id).nombre,
            "Copa Original",
            "La propuesta no debe escribir antes de aprobarse."
        );

        const confirmacion = await entorno.enviar(
            `CONFIRMAR ${propuestaId}`
        );

        const modificado = entorno.catalogo.obtener(original.id);

        assert.equal(confirmacion.propuestaResuelta, true);
        assert.equal(confirmacion.ejecucionAdministrativa, true);
        assert.equal(modificado.nombre, "Copa Titans Renovada");
        assert.equal(modificado.juego, "Mobile Legends");
        assert.equal(modificado.id, original.id);
        assert.equal(modificado.estado, "BORRADOR");
        assert.equal(modificado.creadoEn, original.creadoEn);
        assert.equal(
            entorno.gestor.obtener(propuestaId).estado,
            "EJECUTADA"
        );
        assert.equal(entorno.llamadasEjecutorAntiguo(), 0);

        console.log(
            "OK 1: propuesta, aprobación, modificación y auditoría completadas."
        );

        // 2. Recuperación después de escritura con cierre pendiente.
        const recuperable = crearEntorno("recuperacion");
        const torneoRecuperable = await crearTorneo(
            recuperable,
            "Copa Antes de Recuperar"
        );

        const propuestaRecuperable = await crearPropuestaModificacion(
            recuperable,
            torneoRecuperable,
            { nombre: "Copa Recuperada" }
        );

        const aprobacion = await recuperable.gestor.aprobar({
            id: propuestaRecuperable,
            identidad: propietario
        });

        assert.equal(aprobacion.ok, true);

        const inicio = await recuperable.gestor.iniciarEjecucion({
            id: propuestaRecuperable,
            identidad: propietario
        });

        assert.equal(inicio.ok, true);
        assert.equal(inicio.estado, "EJECUCION_PENDIENTE");

        const escritura = recuperable.catalogo.modificar({
            id: torneoRecuperable.id,
            nombre: "Copa Recuperada",
            identidad: propietario,
            operacionId: inicio.operacionId,
            huellaEsperada: inicio.propuesta.huellaEjecucion
        });

        assert.equal(escritura.ok, true);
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
            recuperable.catalogo.obtener(torneoRecuperable.id).nombre,
            "Copa Recuperada"
        );
        assert.equal(recuperable.catalogo.listar().length, 1);
        assert.match(
            recuperable.mensajes.at(-1).contenido.text,
            /torneo modificado/i
        );

        console.log(
            "OK 2: recuperación idempotente de modificación y cierre de auditoría."
        );

        // 3. Un torneo activo no puede modificarse.
        const protegido = crearEntorno("estado-protegido");
        const torneoActivo = await crearTorneo(
            protegido,
            "Torneo Activo"
        );

        const activacion = protegido.catalogo.cambiarEstado({
            id: torneoActivo.id,
            estado: "ACTIVO",
            identidad: propietario
        });

        assert.equal(activacion.ok, true);

        const rechazo = protegido.catalogo.modificar({
            id: torneoActivo.id,
            nombre: "Cambio No Permitido",
            identidad: propietario
        });

        assert.equal(rechazo.ok, false);
        assert.equal(rechazo.motivo, "TORNEO_NO_MODIFICABLE");
        assert.equal(
            protegido.catalogo.obtener(torneoActivo.id).nombre,
            "Torneo Activo"
        );

        console.log(
            "OK 3: modificación de torneo activo rechazada."
        );

        // 4. Rechazar una escritura si el torneo cambió después
        // de aprobarse la operación y antes de su recuperación.
        const adversarial = crearEntorno("huella-obsoleta");
        const torneoAdversarial = await crearTorneo(
            adversarial,
            "Copa Estado Original"
        );

        const propuestaAdversarial = await crearPropuestaModificacion(
            adversarial,
            torneoAdversarial,
            { nombre: "Nombre Aprobado" }
        );

        const aprobacionAdversarial =
            await adversarial.gestor.aprobar({
                id: propuestaAdversarial,
                identidad: propietario
            });

        assert.equal(aprobacionAdversarial.ok, true);

        const inicioAdversarial =
            await adversarial.gestor.iniciarEjecucion({
                id: propuestaAdversarial,
                identidad: propietario
            });

        assert.equal(inicioAdversarial.ok, true);
        assert.equal(
            inicioAdversarial.estado,
            "EJECUCION_PENDIENTE"
        );

        const huellaAprobada =
            inicioAdversarial.propuesta.huellaEjecucion;

        assert.match(huellaAprobada, /^[a-f0-9]{64}$/);

        // Simula un cambio externo posterior a la aprobación.
        const cambioExterno = adversarial.catalogo.modificar({
            id: torneoAdversarial.id,
            nombre: "Cambio Externo Conservado",
            identidad: propietario
        });

        assert.equal(cambioExterno.ok, true);

        // Intenta ejecutar la operación pendiente con la huella antigua.
        const escrituraObsoleta = adversarial.catalogo.modificar({
            id: torneoAdversarial.id,
            nombre: "Nombre Aprobado",
            identidad: propietario,
            operacionId: inicioAdversarial.operacionId,
            huellaEsperada: huellaAprobada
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
            adversarial.gestor.obtener(propuestaAdversarial).estado,
            "EJECUCION_PENDIENTE"
        );

        console.log(
            "OK 4: escritura con huella obsoleta rechazada; cambio externo conservado."
        );

        console.log(
            "PRUEBAS DE MODIFICACIÓN DEL CATÁLOGO SUPERADAS."
        );
    } finally {
        fs.rmSync(temporal, { recursive: true, force: true });
    }
}

ejecutarPruebas().catch(error => {
    console.error("PRUEBA FALLIDA:", error);
    process.exitCode = 1;
});
