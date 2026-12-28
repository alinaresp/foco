// Textos de los emails, en español y con los términos del glosario (CONTEXT). Las plantillas no
// llevan literales: todo lo que lee la persona sale de aquí.

export const PRODUCT_NAME = "Foco";

/** De qué trata un aviso: una tarea con su clave, o un proyecto (`ref` nulo). */
interface What {
  ref: string | null;
  title: string;
}
const named = ({ ref, title }: What) => (ref === null ? title : `${ref} · ${title}`);

export const messages = {
  /** Cuando un dato de persona queda vacío tras limpiarlo (solo controles o espacios). */
  fallback: {
    greeting: "Hola:",
    someone: "Alguien",
    automation: "Automatización",
    workspace: "un workspace",
    project: "un proyecto",
  },
  layout: {
    footer:
      "Recibes este email porque alguien usó esta dirección en Foco. Si no fuiste tú, puedes ignorarlo.",
    linkFallback: "Si el botón no funciona, copia este enlace en tu navegador:",
  },
  verifyEmail: {
    subject: "Confirma tu email en Foco",
    preview: "Confirma tu email para empezar a usar Foco.",
    greeting: (name: string) => (name === "" ? "Hola:" : `Hola, ${name}:`),
    body: "Para terminar de crear tu cuenta, confirma que este email es tuyo. El enlace caduca en 24 horas.",
    action: "Confirmar mi email",
    otherBrowser:
      "Si lo abres en otro navegador, tendrás que elegir una contraseña nueva con «Recuperar contraseña».",
  },
  resetPassword: {
    subject: "Recupera tu contraseña de Foco",
    preview: "Elige una contraseña nueva para tu cuenta de Foco.",
    greeting: (name: string) => (name === "" ? "Hola:" : `Hola, ${name}:`),
    body: "Alguien pidió cambiar la contraseña de tu cuenta. El enlace sirve una sola vez y caduca en una hora; al usarlo se cierran tus otras sesiones.",
    action: "Elegir contraseña nueva",
    ignore: "Si no lo pediste tú, ignora este email: tu contraseña no cambia.",
  },
  invitation: {
    subject: (inviter: string, workspace: string) => `${inviter} te invitó a ${workspace}`,
    preview: (workspace: string) => `Únete a ${workspace} en Foco.`,
    body: (inviter: string, workspace: string) =>
      `${inviter} te invitó a unirte al workspace ${workspace} en Foco.`,
    asRole: {
      admin: "Entrarás con el rol Administrador.",
      member: "Entrarás con el rol Miembro.",
    },
    asGuest: "Entrarás con el rol Invitado: solo verás lo que te compartan.",
    action: "Ver la invitación",
    expires: (days: number) =>
      days === 1 ? "La invitación caduca en 1 día." : `La invitación caduca en ${days} días.`,
  },
  ownershipTransfer: {
    subject: (workspace: string) => `Ahora eres Propietario de ${workspace}`,
    preview: (workspace: string) => `La propiedad de ${workspace} es tuya.`,
    greeting: (name: string) => (name === "" ? "Hola:" : `Hola, ${name}:`),
    body: (previousOwner: string, workspace: string) =>
      `${previousOwner} te transfirió la propiedad del workspace ${workspace}. Ahora tienes el rol Propietario y ${previousOwner} pasa a Administrador.`,
    action: "Abrir el workspace",
  },
  notification: {
    subject: {
      mention: (actor: string, what: What) => `${actor} te mencionó en ${named(what)}`,
      assignment: (actor: string, what: What) => `${actor} te asignó ${named(what)}`,
      reply: (actor: string, what: What) => `${actor} respondió en ${named(what)}`,
      comment: (actor: string, what: What) => `${actor} comentó en ${named(what)}`,
      task_moved: (actor: string, what: What) => `${actor} cambió de columna ${named(what)}`,
      due_soon: (_actor: string, what: What) => `Vence pronto: ${named(what)}`,
      shared: (actor: string, what: What) => `${actor} te compartió ${named(what)}`,
      automation: (actor: string, what: What) => `${actor}: mira ${named(what)}`,
      automation_paused: (actor: string, what: What) =>
        `${actor} pausó una automatización de ${named(what)}`,
    },
    body: {
      mention: (actor: string) => `${actor} te mencionó en un comentario de esta tarea:`,
      assignment: (actor: string) => `${actor} te asignó esta tarea:`,
      reply: (actor: string) =>
        `${actor} respondió en un hilo en el que escribiste, en esta tarea:`,
      comment: (actor: string) => `${actor} comentó en una tarea que observas:`,
      task_moved: (actor: string, column: string) =>
        column === ""
          ? `${actor} cambió de columna una tarea que observas:`
          : `${actor} movió a «${column}» una tarea que observas:`,
      due_soon: () => "Está a punto de vencer una tarea que tienes asignada:",
      shared: (actor: string, _column: string, project: boolean) =>
        `${actor} te compartió ${project ? "este proyecto" : "esta tarea"}:`,
      automation: () => "Una automatización te avisa de esta tarea:",
      automation_paused: () =>
        "Una automatización está en pausa porque quien la creó ya no tiene permiso para lo que hace. Es de este proyecto:",
    },
    resource: named,
    openTask: "Abrir la tarea",
    openProject: "Abrir el proyecto",
    footer: "Recibes este email porque tienes activado este tipo de aviso en Foco.",
    settings: "Elegir qué avisos te llegan por email",
  },
} as const;
