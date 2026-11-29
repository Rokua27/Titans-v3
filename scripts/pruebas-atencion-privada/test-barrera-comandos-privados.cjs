const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const archivo = fs.readFileSync("events/messages.js", "utf8");

const coincidencia = archivo.match(
    /function debeBloquearComandoPrivado\(from, texto\) \{[\s\S]*?\n\}/
);

assert.ok(coincidencia, "La función de protección debe existir.");

const contexto = vm.createContext({});
vm.runInContext(
    `${coincidencia[0]}; globalThis.evaluar = debeBloquearComandoPrivado;`,
    contexto
);

const evaluar = contexto.evaluar;

const casos = [
    ["privado WhatsApp", "12345@s.whatsapp.net", "!ping", true],
    ["privado LID", "12345@lid", "!ayuda", true],
    ["privado con comando administrativo", "12345@lid", "!confirmarentrega X", true],
    ["grupo", "grupo@g.us", "!ping", false],
    ["pregunta privada", "12345@lid", "¿Cómo funciona el torneo?", false],
    ["texto privado vacío", "12345@lid", "", false],
    ["identidad ausente", null, "!ping", false],
    ["texto ausente", "12345@lid", null, false]
];

for (const [nombre, from, texto, esperado] of casos) {
    assert.equal(evaluar(from, texto), esperado, nombre);
    console.log(`OK: ${nombre}`);
}

const inicio = archivo.indexOf("async function manejarMensajeIndividual");
const flujo = archivo.slice(inicio);

const posiciones = [
    flujo.indexOf("if (mensajeBloqueado) return;"),
    flujo.indexOf("await manejarPremiosPrivado"),
    flujo.indexOf("await manejarRegistroPrivado"),
    flujo.indexOf("await manejarEdicionPrivada"),
    flujo.indexOf("if (debeBloquearComandoPrivado(from, texto))"),
    flujo.indexOf("servicioAtencionPrivada.atender"),
    flujo.indexOf("await procesarMensaje(sock, msg, texto)"),
    flujo.indexOf("obtenerComando(nombreComando)"),
    flujo.indexOf("await comando.ejecutar(sock, from, args, msg)")
];

assert.ok(posiciones.every(p => p >= 0), "Falta algún punto del flujo.");
assert.ok(
    posiciones.every((p, i) => i === 0 || posiciones[i - 1] < p),
    "El orden de protección y procesamiento no es correcto."
);

console.log("OK: barrera después de manejadores especializados y antes de atención general y comandos.");
console.log(`RESULTADO: ${casos.length + 1}/${casos.length + 1} PRUEBAS APROBADAS.`);
