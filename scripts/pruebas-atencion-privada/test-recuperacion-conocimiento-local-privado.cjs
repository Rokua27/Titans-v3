"use strict";

const assert = require("node:assert/strict");

const {
  crearConsultorConocimientoLocalPrivado
} = require("../../community/consultor-conocimiento-local-privado.cjs");

const consultor = crearConsultorConocimientoLocalPrivado();

const CASOS = [
  ["¿Cuánta XP da cada mensaje?", "titans-progresion-xp"],
  ["¿Cuánto me da la experiencia por mensaje?", "titans-progresion-xp"],
  ["¿Cuánto da la misión diaria?", "titans-misiones"],
  ["¿Qué recibo por hacer las misiones?", "titans-misiones"],
  ["¿Cuánto paga la recompensa diaria?", "titans-recompensa-diaria"],
  ["¿Cuántas monedas da el daily?", "titans-recompensa-diaria"],
  ["¿Cuánto cuesta comprar una caja rara?", "titans-precios-cajas"],
  ["¿Cuántas cajas puedo abrir hoy?", "titans-limites-cajas"],
  ["¿Cuánto puedo ganar vendiendo materiales?", "titans-ventas-materiales"],
  ["¿Cuánto cuesta fabricar un objeto legendario?", "titans-fabricacion"],
  ["¿Cómo puedo ampliar mi mochila?", "titans-expansion-inventario"],
  ["¿A qué hora aparece el jefe?", "titans-raid-horarios"],
  ["¿Cuánto tiempo tengo para matar al boss?", "titans-raid-horarios"],
  ["¿Cuánto daño necesito para entrar al ranking Raid?", "titans-raid-progreso"],
  ["¿Qué pasa si el jefe escapa?", "titans-raid-cierre"],
  ["¿Cómo recibo mis diamantes si gano?", "titans-premios-entrega"],
  ["¿Qué se conserva cuando cambia la temporada?", "titans-temporadas"],
  ["¿Qué probabilidades tiene la ruleta especial?", null],
  ["¿Cómo funcionan los dados de Titans?", null],
  ["¿Qué premios tiene el casino?", null]
];

const diagnostico = consultor.diagnosticar();

console.log("========== DIAGNÓSTICO ==========");
console.log(diagnostico);

if (!diagnostico.disponible) {
  console.error("ERROR: el conocimiento local no está disponible.");
  process.exit(1);
}

let aprobados = 0;
const fallos = [];

console.log("\n========== MATRIZ DE 20 PREGUNTAS ==========");

for (let i = 0; i < CASOS.length; i++) {
  const [pregunta, esperado] = CASOS[i];

  try {
    const resultado = consultor.consultar(pregunta);
    const evidencias = Array.isArray(resultado.evidencias)
      ? resultado.evidencias
      : [];

    const campoReal = evidencias[0]?.campo || "sin evidencia";
    const temaDetectado =
      Array.isArray(resultado.temasDetectados) &&
      resultado.temasDetectados.includes("titans");

    assert.equal(
      temaDetectado,
      true,
      "No detectó que la pregunta pertenece al dominio Titans"
    );

    if (esperado) {
      assert.equal(
        resultado.oficial,
        true,
        "Debía responder con conocimiento aprobado"
      );

      assert.equal(
        evidencias.length,
        1,
        "Debía entregar exactamente una evidencia"
      );

      assert.equal(
        campoReal,
        "documentos." + esperado,
        "Seleccionó un documento incorrecto"
      );

      assert.equal(
        consultor.verificarEvidencias({
          pregunta,
          respuesta: resultado.respuesta,
          evidencias
        }),
        true,
        "La evidencia no superó su verificación"
      );
    } else {
      assert.equal(
        resultado.oficial,
        false,
        "Debía permanecer en silencio: no hay conocimiento aprobado"
      );

      assert.equal(
        evidencias.length,
        0,
        "No debía presentar evidencia para una respuesta desconocida"
      );
    }

    aprobados++;
    console.log(
      "OK " + (i + 1) + "/20 | " +
      (esperado || "SILENCIO CORRECTO") +
      " | " + pregunta
    );
  } catch (error) {
    const resultado = consultor.consultar(pregunta);
    const campoReal = resultado.evidencias?.[0]?.campo || "sin evidencia";

    fallos.push({
      numero: i + 1,
      pregunta,
      esperado: esperado || "SILENCIO",
      real: resultado.oficial ? campoReal : "SILENCIO",
      motivo: error.message
    });

    console.log("FALLO " + (i + 1) + "/20 | " + pregunta);
    console.log("  Esperado: " + (esperado || "SILENCIO"));
    console.log("  Obtenido: " + (resultado.oficial ? campoReal : "SILENCIO"));
    console.log("  Motivo: " + error.message);
  }
}

console.log("\n========== RESULTADO ==========");
console.log("Casos aprobados: " + aprobados + "/" + CASOS.length);
console.log("Casos fallidos: " + fallos.length);

if (fallos.length) {
  console.log("\n========== DETALLE DE FALLOS ==========");
  for (const fallo of fallos) {
    console.log(JSON.stringify(fallo, null, 2));
  }
  process.exitCode = 1;
} else {
  console.log("MATRIZ COMPLETA: 20/20.");
}
