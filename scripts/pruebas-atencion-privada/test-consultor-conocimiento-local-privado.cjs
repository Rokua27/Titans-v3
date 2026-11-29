"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  crearConsultorConocimientoLocalPrivado
} = require("../../community/consultor-conocimiento-local-privado.cjs");

const original = path.resolve(
  "community/conocimiento-privado/fuentes/titans-aprobado.json"
);

const temporal = fs.mkdtempSync(path.join(os.tmpdir(), "titans-conocimiento-"));
const archivo = path.join(temporal, "titans-aprobado.json");

function copiarOriginal() {
  fs.copyFileSync(original, archivo);
}

function prueba(nombre, fn) {
  fn();
  console.log("OK:", nombre);
}

try {
  copiarOriginal();
  const consultor = crearConsultorConocimientoLocalPrivado({ archivo });

  prueba("Carga los 15 documentos aprobados", () => {
    assert.deepEqual(consultor.diagnosticar(), {
      disponible: true,
      documentos: 15,
      dominio: "titans",
      version: 1
    });
  });

  prueba("Responde sobre XP con evidencia exacta", () => {
    const r = consultor.consultar("¿Cuánta XP da cada mensaje?");
    assert.equal(r.oficial, true);
    assert.match(r.respuesta, /5 XP/);
    assert.equal(consultor.verificarEvidencias({
      pregunta: "¿Cuánta XP da cada mensaje?",
      respuesta: r.respuesta,
      evidencias: r.evidencias
    }), true);
  });

  prueba("Responde con caja rara para la misión semanal", () => {
    const r = consultor.consultar("¿Qué caja entrega la misión semanal?");
    assert.equal(r.oficial, true);
    assert.match(r.respuesta, /caja rara/i);
    assert.doesNotMatch(r.respuesta, /caja común por completar la misión semanal/i);
    assert.equal(consultor.verificarEvidencias({
      pregunta: "¿Qué caja entrega la misión semanal?",
      respuesta: r.respuesta,
      evidencias: r.evidencias
    }), true);
  });

  prueba("Rechaza evidencia manipulada", () => {
    const r = consultor.consultar("¿Cuánta XP da cada mensaje?");
    const evidencia = { ...r.evidencias[0], fragmento: "dato inventado" };
    assert.equal(consultor.verificarEvidencias({
      pregunta: "¿Cuánta XP da cada mensaje?",
      respuesta: r.respuesta,
      evidencias: [evidencia]
    }), false);
  });

  prueba("Rechaza respuesta alterada", () => {
    const r = consultor.consultar("¿Cuánta XP da cada mensaje?");
    assert.equal(consultor.verificarEvidencias({
      pregunta: "¿Cuánta XP da cada mensaje?",
      respuesta: r.respuesta + " dato falso",
      evidencias: r.evidencias
    }), false);
  });

  prueba("Rechaza evidencia desactualizada", () => {
    const r = consultor.consultar("¿Cuánta XP da cada mensaje?");
    const datos = JSON.parse(fs.readFileSync(archivo, "utf8"));
    datos.documentos.find(d => d.id === "titans-progresion-xp")
      .contenido += " Cambio de prueba.";
    fs.writeFileSync(archivo, JSON.stringify(datos));
    assert.equal(consultor.verificarEvidencias({
      pregunta: "¿Cuánta XP da cada mensaje?",
      respuesta: r.respuesta,
      evidencias: r.evidencias
    }), false);
  });

  prueba("Permanece en silencio ante pregunta desconocida de Titans", () => {
    copiarOriginal();
    const r = consultor.consultar("¿Cuál es el color favorito de Titans?");
    assert.equal(r.oficial, false);
    assert.deepEqual(r.temasDetectados, ["titans"]);
  });

  prueba("Rechaza documento con identificadores duplicados", () => {
    const datos = JSON.parse(fs.readFileSync(original, "utf8"));
    datos.documentos.push({ ...datos.documentos[0] });
    fs.writeFileSync(archivo, JSON.stringify(datos));
    assert.equal(consultor.diagnosticar().disponible, false);
  });

  prueba("Rechaza JSON corrupto", () => {
    fs.writeFileSync(archivo, "{corrupto");
    assert.equal(consultor.diagnosticar().disponible, false);
  });

  console.log("RESULTADO: 9/9 pruebas aprobadas.");
} finally {
  fs.rmSync(temporal, { recursive: true, force: true });
}
