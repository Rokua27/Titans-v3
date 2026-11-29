"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const VERSION = 1;
const ALGORITMO = "aes-256-gcm";
const LIMITE_HISTORIAL = 8;
const LIMITE_MEMORIAS = 100;
const MAX_TEXTO = 12000;
const MAX_MEMORIA = 2000;
const TIEMPO_ESPERA_BLOQUEO_MS = 15000;
const INTERVALO_ESPERA_BLOQUEO_MS = 25;

class ErrorAlmacenPrivado extends Error {
  constructor(codigo, mensaje) {
    super(mensaje);
    this.name = "ErrorAlmacenPrivado";
    this.codigo = codigo;
  }
}

function validarIdentidad(identidad) {
  return (
    typeof identidad === "string" &&
    identidad === identidad.trim() &&
    /^[^@\s]+@(?:lid|s\.whatsapp\.net)$/.test(identidad)
  );
}

function obtenerClave(valor) {
  if (
    typeof valor !== "string" ||
    !/^[a-fA-F0-9]{64}$/.test(valor)
  ) {
    throw new ErrorAlmacenPrivado(
      "CLAVE_NO_CONFIGURADA",
      "La clave privada debe contener exactamente 64 caracteres hexadecimales."
    );
  }

  return Buffer.from(valor, "hex");
}

function crearRegistroVacio(identidad) {
  const ahora = new Date().toISOString();

  return {
    version: VERSION,
    identidad,
    historial: [],
    memorias: [],
    creado: ahora,
    actualizado: ahora
  };
}

function validarFecha(valor) {
  return (
    typeof valor === "string" &&
    !Number.isNaN(Date.parse(valor)) &&
    new Date(valor).toISOString() === valor
  );
}

function esObjetoPlano(valor) {
  return (
    valor !== null &&
    typeof valor === "object" &&
    !Array.isArray(valor)
  );
}

function validarRegistro(registro, identidad) {
  const invalido = () => {
    throw new ErrorAlmacenPrivado(
      "DATOS_INVALIDOS",
      "El contenido privado no supera la validación de integridad."
    );
  };

  if (
    !esObjetoPlano(registro) ||
    registro.version !== VERSION ||
    registro.identidad !== identidad ||
    !validarFecha(registro.creado) ||
    !validarFecha(registro.actualizado) ||
    !Array.isArray(registro.historial) ||
    !Array.isArray(registro.memorias) ||
    registro.historial.length > LIMITE_HISTORIAL ||
    registro.memorias.length > LIMITE_MEMORIAS
  ) {
    invalido();
  }

  for (const item of registro.historial) {
    if (
      !esObjetoPlano(item) ||
      typeof item.mensaje !== "string" ||
      !item.mensaje.trim() ||
      item.mensaje.length > MAX_TEXTO ||
      typeof item.respuesta !== "string" ||
      item.respuesta.length > MAX_TEXTO ||
      !validarFecha(item.fecha)
    ) {
      invalido();
    }
  }

  for (const item of registro.memorias) {
    if (
      !esObjetoPlano(item) ||
      typeof item.id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.id) ||
      typeof item.tipo !== "string" ||
      !item.tipo.trim() ||
      item.tipo.length > 60 ||
      typeof item.contenido !== "string" ||
      !item.contenido.trim() ||
      item.contenido.length > MAX_MEMORIA ||
      !validarFecha(item.fecha)
    ) {
      invalido();
    }
  }

  return registro;
}

function crearAlmacenAtencionPrivada(opciones = {}) {
  const baseDir = path.resolve(
    opciones.baseDir ||
    path.join(process.cwd(), "database", "atencion_privada")
  );

  const obtenerSecreto =
    opciones.obtenerSecreto ||
    (() => process.env.TITANS_PRIVATE_DATA_KEY);

  function obtenerRuta(identidad) {
    if (!validarIdentidad(identidad)) {
      throw new ErrorAlmacenPrivado(
        "IDENTIDAD_INVALIDA",
        "La identidad privada no está admitida."
      );
    }

    const idHash = crypto
      .createHash("sha256")
      .update(identidad, "utf8")
      .digest("hex");

    return {
      idHash,
      archivo: path.join(baseDir, `${idHash}.json`)
    };
  }

  function asegurarDirectorio() {
    fs.mkdirSync(baseDir, {
      recursive: true,
      mode: 0o700
    });

    const stat = fs.lstatSync(baseDir);

    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new ErrorAlmacenPrivado(
        "DIRECTORIO_INSEGURO",
        "El directorio privado no es un directorio físico seguro."
      );
    }

    try {
      fs.chmodSync(baseDir, 0o700);
    } catch {
      throw new ErrorAlmacenPrivado(
        "PERMISOS_DIRECTORIO",
        "No se pudieron asegurar los permisos del directorio privado."
      );
    }
  }

  function adquirirBloqueo(identidad) {
    const { idHash } = obtenerRuta(identidad);
    asegurarDirectorio();

    const lockDir = path.join(baseDir, `${idHash}.lock`);
    const ownerFile = path.join(lockDir, "owner.json");
    const token = crypto.randomUUID();
    const inicio = Date.now();

    while (true) {
      try {
        fs.mkdirSync(lockDir, { mode: 0o700 });

        let fd;

        try {
          fd = fs.openSync(
            ownerFile,
            fs.constants.O_CREAT |
            fs.constants.O_EXCL |
            fs.constants.O_WRONLY,
            0o600
          );

          const owner = {
            pid: process.pid,
            token,
            creado: new Date().toISOString()
          };

          fs.writeFileSync(fd, JSON.stringify(owner), "utf8");
          fs.fsyncSync(fd);
          fs.closeSync(fd);
          fd = undefined;

          return function liberarBloqueo() {
            try {
              const dirStat = fs.lstatSync(lockDir);
              const ownerStat = fs.lstatSync(ownerFile);

              if (
                !dirStat.isDirectory() ||
                dirStat.isSymbolicLink() ||
                !ownerStat.isFile() ||
                ownerStat.isSymbolicLink()
              ) {
                throw new Error("La estructura del bloqueo cambió.");
              }

              const actual = JSON.parse(
                fs.readFileSync(ownerFile, "utf8")
              );

              if (
                actual.token !== token ||
                actual.pid !== process.pid
              ) {
                throw new Error("El propietario del bloqueo no coincide.");
              }

              fs.unlinkSync(ownerFile);
              fs.rmdirSync(lockDir);
            } catch {
              throw new ErrorAlmacenPrivado(
                "BLOQUEO_LIBERACION_FALLIDA",
                "No se pudo liberar de forma segura el bloqueo privado."
              );
            }
          };
        } catch (error) {
          if (fd !== undefined) {
            try {
              fs.closeSync(fd);
            } catch {}
          }

          // Solo retirar el directorio si sigue vacío.
          try {
            fs.rmdirSync(lockDir);
          } catch {}

          if (error instanceof ErrorAlmacenPrivado) {
            throw error;
          }

          throw new ErrorAlmacenPrivado(
            "BLOQUEO_CREACION_FALLIDA",
            "No se pudo crear el bloqueo privado."
          );
        }
      } catch (error) {
        if (error.code !== "EEXIST") {
          if (error instanceof ErrorAlmacenPrivado) {
            throw error;
          }

          throw new ErrorAlmacenPrivado(
            "BLOQUEO_CREACION_FALLIDA",
            "No se pudo adquirir el bloqueo privado."
          );
        }

        try {
          const stat = fs.lstatSync(lockDir);

          if (!stat.isDirectory() || stat.isSymbolicLink()) {
            throw new ErrorAlmacenPrivado(
              "BLOQUEO_INSEGURO",
              "La ruta de bloqueo no es un directorio físico seguro."
            );
          }
        } catch (inspeccion) {
          if (inspeccion instanceof ErrorAlmacenPrivado) {
            throw inspeccion;
          }

          if (inspeccion.code !== "ENOENT") {
            throw new ErrorAlmacenPrivado(
              "BLOQUEO_INSEGURO",
              "No se pudo verificar el bloqueo existente."
            );
          }
        }

        if (Date.now() - inicio >= TIEMPO_ESPERA_BLOQUEO_MS) {
          throw new ErrorAlmacenPrivado(
            "BLOQUEO_OCUPADO",
            "La identidad tiene otra operación en curso o un bloqueo pendiente de recuperación manual."
          );
        }

        Atomics.wait(
          new Int32Array(new SharedArrayBuffer(4)),
          0,
          0,
          INTERVALO_ESPERA_BLOQUEO_MS
        );
      }
    }
  }

  function obtenerMaterialClave() {
    let secreto;

    try {
      secreto = obtenerSecreto();
    } catch {
      throw new ErrorAlmacenPrivado(
        "CLAVE_NO_DISPONIBLE",
        "No se pudo obtener la clave privada."
      );
    }

    return obtenerClave(secreto);
  }

  function cifrar(registro, idHash) {
    const clave = obtenerMaterialClave();
    const iv = crypto.randomBytes(12);
    const aad = Buffer.from(
      `titans-private-v${VERSION}:${idHash}`,
      "utf8"
    );

    const cipher = crypto.createCipheriv(
      ALGORITMO,
      clave,
      iv
    );

    cipher.setAAD(aad);

    const contenido = Buffer.from(
      JSON.stringify(registro),
      "utf8"
    );

    const cifrado = Buffer.concat([
      cipher.update(contenido),
      cipher.final()
    ]);

    return {
      version: VERSION,
      algoritmo: ALGORITMO,
      iv: iv.toString("hex"),
      tag: cipher.getAuthTag().toString("hex"),
      contenido: cifrado.toString("base64")
    };
  }

  function descifrar(envelope, identidad, idHash) {
    if (
      !envelope ||
      envelope.version !== VERSION ||
      envelope.algoritmo !== ALGORITMO ||
      typeof envelope.iv !== "string" ||
      typeof envelope.tag !== "string" ||
      typeof envelope.contenido !== "string" ||
      !/^[a-fA-F0-9]{24}$/.test(envelope.iv) ||
      !/^[a-fA-F0-9]{32}$/.test(envelope.tag)
    ) {
      throw new ErrorAlmacenPrivado(
        "FORMATO_INVALIDO",
        "El archivo privado tiene un formato inválido."
      );
    }

    const clave = obtenerMaterialClave();
    const aad = Buffer.from(
      `titans-private-v${VERSION}:${idHash}`,
      "utf8"
    );

    try {
      const decipher = crypto.createDecipheriv(
        ALGORITMO,
        clave,
        Buffer.from(envelope.iv, "hex")
      );

      decipher.setAAD(aad);
      decipher.setAuthTag(Buffer.from(envelope.tag, "hex"));

      const plano = Buffer.concat([
        decipher.update(Buffer.from(envelope.contenido, "base64")),
        decipher.final()
      ]);

      const registro = JSON.parse(plano.toString("utf8"));

      return validarRegistro(registro, identidad);
    } catch (error) {
      if (error instanceof ErrorAlmacenPrivado) {
        throw error;
      }

      throw new ErrorAlmacenPrivado(
        "DESCIFRADO_FALLIDO",
        "No se pudo verificar o descifrar el archivo privado."
      );
    }
  }

  function cargar(identidad) {
    const { idHash, archivo } = obtenerRuta(identidad);

    asegurarDirectorio();

    if (!fs.existsSync(archivo)) {
      return crearRegistroVacio(identidad);
    }

    let envelope;

    try {
      const stat = fs.lstatSync(archivo);

      if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new Error("El archivo no es regular.");
      }

      if (stat.size > 5 * 1024 * 1024) {
        throw new Error("El archivo supera el tamaño permitido.");
      }

      envelope = JSON.parse(fs.readFileSync(archivo, "utf8"));
    } catch {
      throw new ErrorAlmacenPrivado(
        "LECTURA_FALLIDA",
        "No se pudo leer el archivo privado. No será reemplazado."
      );
    }

    return descifrar(envelope, identidad, idHash);
  }

  function guardar(identidad, registro) {
    const { idHash, archivo } = obtenerRuta(identidad);

    asegurarDirectorio();
    validarRegistro(registro, identidad);

    const envelope = cifrar(registro, idHash);
    const temporal =
      `${archivo}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`;

    let fd;
    let publicado = false;

    try {
      fd = fs.openSync(
        temporal,
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        fs.constants.O_WRONLY,
        0o600
      );

      fs.writeFileSync(fd, JSON.stringify(envelope), "utf8");
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;

      // Los permisos se fijan antes de publicar el archivo.
      fs.chmodSync(temporal, 0o600);

      // A partir de este punto el archivo nuevo puede ser visible.
      fs.renameSync(temporal, archivo);
      publicado = true;

      const dirFd = fs.openSync(baseDir, "r");

      try {
        fs.fsyncSync(dirFd);
      } finally {
        fs.closeSync(dirFd);
      }

      return true;
    } catch {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch {}
      }

      if (!publicado) {
        try {
          if (fs.existsSync(temporal)) {
            fs.unlinkSync(temporal);
          }
        } catch {}

        throw new ErrorAlmacenPrivado(
          "ESCRITURA_FALLIDA",
          "No se pudo publicar el contenido privado."
        );
      }

      // No afirmar que falló: rename ya publicó el archivo.
      throw new ErrorAlmacenPrivado(
        "ESCRITURA_CONFIRMACION_INCIERTA",
        "El archivo fue publicado, pero no se pudo confirmar su persistencia en el directorio."
      );
    }
  }

  function modificar(identidad, operacion) {
    const liberarBloqueo = adquirirBloqueo(identidad);

    try {
      // La lectura también queda protegida: evita actualizaciones perdidas.
      const registro = cargar(identidad);
      const resultado = operacion(registro);

      registro.actualizado = new Date().toISOString();
      guardar(identidad, registro);

      return resultado;
    } finally {
      liberarBloqueo();
    }
  }

  function obtenerHistorial(identidad) {
    return cargar(identidad).historial.slice();
  }

  function guardarInteraccion(identidad, mensaje, respuesta = "") {
    if (
      typeof mensaje !== "string" ||
      !mensaje.trim() ||
      mensaje.length > MAX_TEXTO ||
      typeof respuesta !== "string" ||
      respuesta.length > MAX_TEXTO
    ) {
      throw new ErrorAlmacenPrivado(
        "INTERACCION_INVALIDA",
        "La interacción no cumple los límites permitidos."
      );
    }

    return modificar(identidad, registro => {
      const item = {
        mensaje: mensaje.trim(),
        respuesta: respuesta.trim(),
        fecha: new Date().toISOString()
      };

      registro.historial.push(item);

      if (registro.historial.length > LIMITE_HISTORIAL) {
        registro.historial.splice(
          0,
          registro.historial.length - LIMITE_HISTORIAL
        );
      }

      return { ...item };
    });
  }

  function obtenerMemorias(identidad) {
    return cargar(identidad).memorias.slice();
  }

  function guardarMemoria(identidad, contenido, tipo = "general") {
    if (
      typeof contenido !== "string" ||
      !contenido.trim() ||
      contenido.length > MAX_MEMORIA ||
      typeof tipo !== "string" ||
      !tipo.trim() ||
      tipo.length > 60
    ) {
      throw new ErrorAlmacenPrivado(
        "MEMORIA_INVALIDA",
        "La memoria no cumple los límites permitidos."
      );
    }

    return modificar(identidad, registro => {
      const texto = contenido.trim();

      const duplicada = registro.memorias.find(
        item =>
          item.contenido.toLowerCase() === texto.toLowerCase() &&
          item.tipo === tipo.trim()
      );

      if (duplicada) {
        return {
          ...duplicada,
          duplicada: true
        };
      }

      const memoria = {
        id: crypto.randomUUID(),
        tipo: tipo.trim(),
        contenido: texto,
        fecha: new Date().toISOString()
      };

      registro.memorias.push(memoria);

      if (registro.memorias.length > LIMITE_MEMORIAS) {
        registro.memorias.shift();
      }

      return { ...memoria };
    });
  }

  function reemplazarMemoriaSiCoincide(identidad, id, esperado, nuevo) {
    const uuidValido =
      typeof id === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);

    const validarContenido = valor =>
      esObjetoPlano(valor) &&
      typeof valor.tipo === "string" &&
      !!valor.tipo.trim() &&
      valor.tipo.trim().length <= 60 &&
      typeof valor.contenido === "string" &&
      !!valor.contenido.trim() &&
      valor.contenido.trim().length <= MAX_MEMORIA;

    if (!uuidValido || !validarContenido(esperado) || !validarContenido(nuevo)) {
      throw new ErrorAlmacenPrivado(
        "MEMORIA_INVALIDA",
        "La identidad, el ID o el contenido de la memoria no son válidos."
      );
    }

    const anterior = {
      tipo: esperado.tipo.trim(),
      contenido: esperado.contenido.trim()
    };
    const destino = {
      tipo: nuevo.tipo.trim(),
      contenido: nuevo.contenido.trim()
    };

    return modificar(identidad, registro => {
      const memoria = registro.memorias.find(item => item.id === id);

      if (!memoria) {
        return { estado: "CONFLICTO" };
      }

      const actual = {
        tipo: memoria.tipo,
        contenido: memoria.contenido
      };

      if (
        actual.tipo === destino.tipo &&
        actual.contenido === destino.contenido
      ) {
        return { estado: "YA_APLICADA" };
      }

      if (
        actual.tipo !== anterior.tipo ||
        actual.contenido !== anterior.contenido
      ) {
        return { estado: "CONFLICTO" };
      }

      memoria.tipo = destino.tipo;
      memoria.contenido = destino.contenido;
      memoria.fecha = new Date().toISOString();

      return { estado: "ACTUALIZADA" };
    });
  }

  function eliminarMemoria(identidad, id) {
    if (typeof id !== "string" || !id.trim()) {
      return false;
    }

    return modificar(identidad, registro => {
      const indice = registro.memorias.findIndex(
        item => item.id === id
      );

      if (indice === -1) {
        return false;
      }

      registro.memorias.splice(indice, 1);
      return true;
    });
  }

  function limpiarMemorias(identidad) {
    return modificar(identidad, registro => {
      const cantidad = registro.memorias.length;
      registro.memorias = [];
      return cantidad;
    });
  }

  function limpiarHistorial(identidad) {
    return modificar(identidad, registro => {
      const cantidad = registro.historial.length;
      registro.historial = [];
      return cantidad;
    });
  }

  return Object.freeze({
    obtenerHistorial,
    guardarInteraccion,
    obtenerMemorias,
    guardarMemoria,
    reemplazarMemoriaSiCoincide,
    eliminarMemoria,
    limpiarMemorias,
    limpiarHistorial
  });
}

module.exports = {
  crearAlmacenAtencionPrivada,
  ErrorAlmacenPrivado,
  validarIdentidad
};
