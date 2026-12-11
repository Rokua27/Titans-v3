const { actualizarJSONConBloqueo } = require("../utils/database");
const { esAdmin } = require("../utils/admin");

module.exports = {
  nombre: "settorneo",

  alias: [],

  categoria: "admin",

  descripcion: "Configura la información del torneo.",

  uso: "!settorneo",

  permisos: ["admin"],

  async ejecutar(sock, from, args, msg) {
    const texto = args.join(" ");

       const sender = msg.key.participant || msg.key.remoteJid;

    if (!(await esAdmin(sock, from, sender))) {
      return await sock.sendMessage(from, {
        text: "⛔ Solo los administradores pueden usar este comando."
      });
    }

    if (!texto) {
      return await sock.sendMessage(from, {
        text:
`❌ *Uso correcto:*

!settorneo estado <texto>
!settorneo formato <texto>
!settorneo clasifican <texto>
!settorneo fecha <texto>
!settorneo descripcion <texto>`
      });
    }

    const [campo, ...contenido] = texto.split(" ");
    const valor = contenido.join(" ");

    const camposValidos = {
      estado: "estado",
      formato: "formato",
      clasifican: "clasifican",
      fecha: "proximaFecha",
      descripcion: "descripcion"
    };

    if (!camposValidos[campo]) {
      return await sock.sendMessage(from, {
        text:
`❌ *Campo inválido.*

Campos disponibles:
• estado
• formato
• clasifican
• fecha
• descripcion`
      });
    }

    try {
      actualizarJSONConBloqueo("torneo.json", torneoActual => {
        if (!torneoActual || typeof torneoActual !== "object" || Array.isArray(torneoActual)) {
          throw new Error("DATOS_TORNEO_INVALIDOS");
        }

        const torneo = { ...torneoActual };
        torneo[camposValidos[campo]] = valor;

        return { datos: torneo, resultado: true };
      });
    } catch (error) {
      console.error("[SETTORNEO] No se pudo actualizar el torneo:", error.message);

      return await sock.sendMessage(from, {
        text: "⚠️ No se pudo actualizar el torneo porque hubo un conflicto o un error de escritura. Intenta nuevamente."
      });
    }

    await sock.sendMessage(from, {
      text: `✅ *${campo}* actualizado correctamente.`
    });
  }
};
