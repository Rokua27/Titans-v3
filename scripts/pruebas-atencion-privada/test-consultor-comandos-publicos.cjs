"use strict";

const assert = require("assert");
const {
  crearConsultorComandosPublicos
} = require("../../community/consultor-comandos-publicos.cjs");

const comandos = [
  {
    nombre: "perfil",
    alias: ["mi perfil"],
    categoria: "utilidades",
    descripcion: "Consulta tu perfil.",
    permisos: ["usuario"],
    permisosDeclarados: true,
    uso: "!perfil"
  },
  {
    nombre: "daily",
    alias: [],
    categoria: "economia",
    descripcion: "Reclama tu recompensa diaria.",
    permisos: ["usuario"],
    permisosDeclarados: true,
    uso: "!daily"
  },
  {
    nombre: "torneo",
    alias: [],
    categoria: "torneos",
    descripcion: "Consulta información del torneo.",
    permisos: ["usuario"],
    permisosDeclarados: true,
    uso: "!torneo"
  },
  {
    nombre: "setfundador",
    alias: [],
    categoria: "moderacion",
    descripcion: "Inicializa el fundador.",
    permisos: ["usuario"],
    permisosDeclarados: true,
    uso: "!setfundador"
  },
  {
    nombre: "fundador",
    alias: [],
    categoria: "moderacion",
    descripcion: "Asigna el fundador.",
    permisos: ["superadmin"],
    permisosDeclarados: true,
    uso: "!fundador"
  },
  {
    nombre: "comando_sin_permiso",
    alias: [],
    categoria: "otros",
    descripcion: "No debe divulgarse.",
    permisos: ["usuario"],
    permisosDeclarados: false,
    uso: "!comando_sin_permiso"
  },
  {
    nombre: "comando_lider",
    alias: [],
    categoria: "equipos",
    descripcion: "Solo para líderes.",
    permisos: ["lider"],
    permisosDeclarados: true,
    uso: "!comando_lider"
  }
];

let aprobadas = 0;

function prueba(nombre, fn) {
  fn();
  aprobadas++;
  console.log(`OK ${aprobadas}: ${nombre}`);
}

const consultor = crearConsultorComandosPublicos({
  obtenerTodosLosComandos: () => comandos
});

prueba("Consulta un comando público por nombre", () => {
  const r = consultor.consultar("¿Cómo uso perfil?");
  assert.strictEqual(r.oficial, true);
  assert.match(r.respuesta, /!perfil/);
  assert.strictEqual(consultor.verificarEvidencias({
    pregunta: "¿Cómo uso perfil?",
    respuesta: r.respuesta,
    evidencias: r.evidencias
  }), true);
});

prueba("Consulta un comando público por alias", () => {
  const r = consultor.consultar("Ayuda con mi perfil");
  assert.strictEqual(r.oficial, true);
  assert.match(r.respuesta, /perfil/);
});

prueba("Reconoce una pregunta explícita sobre el uso de torneo", () => {
  const r = consultor.consultar("¿Cómo uso torneo?");
  assert.strictEqual(r.oficial, true);
  assert.match(r.respuesta, /!torneo/);
});

prueba("No confunde estado del torneo con el comando torneo", () => {
  const r = consultor.consultar("estado del torneo");
  assert.strictEqual(r.oficial, false);
  assert.strictEqual(r.respuesta, "");
});

prueba("Excluye setfundador aunque declare usuario", () => {
  const r = consultor.consultar("¿Cómo uso setfundador?");
  assert.strictEqual(r.oficial, false);
});

prueba("Excluye comandos sin declaración explícita", () => {
  const r = consultor.consultar("comando_sin_permiso");
  assert.strictEqual(r.oficial, false);
});

prueba("Excluye permisos especiales", () => {
  const r = consultor.consultar("comando_lider");
  assert.strictEqual(r.oficial, false);
});

prueba("Rechaza evidencias manipuladas", () => {
  const r = consultor.consultar("perfil");
  const alteradas = r.evidencias.map(e => ({
    ...e,
    fragmento: e.fragmento + " alterado"
  }));
  assert.strictEqual(consultor.verificarEvidencias({
    pregunta: "perfil",
    respuesta: r.respuesta,
    evidencias: alteradas
  }), false);
});

prueba("Rechaza respuestas desactualizadas", () => {
  const r = consultor.consultar("perfil");
  comandos[0].descripcion = "Descripción modificada.";
  assert.strictEqual(consultor.verificarEvidencias({
    pregunta: "perfil",
    respuesta: r.respuesta,
    evidencias: r.evidencias
  }), false);
});

prueba("Permanece en silencio ante consulta desconocida", () => {
  const r = consultor.consultar("comando inexistente");
  assert.strictEqual(r.oficial, false);
  assert.strictEqual(r.respuesta, "");
});

prueba("Falla cerrado si el registro no está disponible", () => {
  const roto = crearConsultorComandosPublicos({
    obtenerTodosLosComandos: () => { throw new Error("fallo"); }
  });
  assert.strictEqual(roto.consultar("perfil").oficial, false);
});

console.log("");
console.log(`RESULTADO: ${aprobadas}/11 PRUEBAS APROBADAS`);
