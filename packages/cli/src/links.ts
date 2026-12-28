// El valor de un campo personalizado y las dependencias de una tarea, desde la terminal y el MCP (TRD §10).
import type { DependencyKind, DependencyView } from "@foco/core/dependency-forms";
import type { FieldValue } from "@foco/core/field-forms";
import { CliError, EXIT } from "./errors";
import { pick, quoted, same } from "./refs";
import type { Session } from "./session";
import { editable, forTask, getTask, type Task } from "./task-ref";

type Field = Task["fields"][number];

const wrong = ({ name }: Field, how: string) =>
  new CliError(EXIT.usage, `${quoted(name)} ${how}`, "field_value_invalid");

/** Lo escrito, como lo guarda ese tipo de campo. Si el valor vale lo dice la API. */
function valueOf(field: Field, typed: string): FieldValue {
  switch (field.type) {
    case "number": {
      const text = typed.trim().replace(",", ".");
      if (!/^-?\d+(\.\d+)?$/.test(text)) throw wrong(field, "es un número: 12 o 12,5.");
      const value = Number(text);
      // Demasiado grande sería infinito, que en JSON es `null`: vaciaría el campo.
      if (!Number.isFinite(value)) throw wrong(field, "no admite un número tan grande.");
      // Y uno minúsculo se quedaría en cero.
      if (value === 0 && /[1-9]/.test(text)) throw wrong(field, "no admite un número tan pequeño.");
      return value;
    }
    case "checkbox": {
      const text = same(typed);
      if (["sí", "si", "true"].includes(text)) return true;
      if (["no", "false"].includes(text)) return false;
      throw wrong(field, "es una casilla: sí o no.");
    }
    case "select":
      return pick(
        field.options,
        typed,
        "la opción",
        ({ optionId, name }) => ({ id: optionId, name }),
        { list: true },
      ).optionId;
    case "date":
      return typed.trim();
    case "text":
      return typed;
  }
}

/** Como se lee: de una lista, el nombre de la opción. */
export const shownValue = ({ type, options }: Field, value: FieldValue | null): string => {
  if (value === null) return "";
  if (type === "checkbox") return value === true ? "sí" : "no";
  if (type === "select") {
    return options.find(({ optionId }) => optionId === value)?.name ?? "";
  }
  return String(value);
};

/** Pone un campo de la tarea, o lo vacía con `null`. */
export async function setTaskField(
  opened: Session,
  ref: string,
  typed: string,
  value: FieldValue | null,
) {
  const { session, found } = await editable(opened, ref);
  const field = pick(
    found.fields,
    typed,
    "el campo",
    ({ fieldId, name }) => ({ id: fieldId, name }),
    { list: true },
  );
  const next = typeof value === "string" ? valueOf(field, value) : value;
  await session.write(
    (api) => api.fields.set.mutate({ taskId: found.taskId, fieldId: field.fieldId, value: next }),
    `Ya no existe el campo ${quoted(field.name)} en esa tarea.`,
  );
  return {
    key: found.key,
    field: field.name,
    value: field.type === "select" && next !== null ? shownValue(field, next) : next,
  };
}

/** `Presupuesto=1200`; nada tras el igual lo vacía. Un nombre puede llevar iguales: manda el más largo que
 * sea el de un campo. */
export async function assignField(opened: Session, ref: string, typed: string) {
  const cuts = [...typed.matchAll(/=/g)].map(({ index }) => index);
  if (cuts.length === 0) {
    throw new CliError(
      EXIT.usage,
      "Se escribe campo=valor, entre comillas si lleva espacios.",
      "field_missing",
    );
  }
  let cut = cuts[0]!;
  if (cuts.length > 1) {
    const { found } = await editable(opened, ref);
    const names = new Set(found.fields.map(({ name }) => same(name)));
    // Un id manda sobre cualquier nombre, como al elegir el campo.
    const byId = cuts.find((at) =>
      found.fields.some(({ fieldId }) => fieldId === typed.slice(0, at).trim()),
    );
    const known =
      byId !== undefined ? [byId] : cuts.filter((at) => names.has(same(typed.slice(0, at))));
    if (known.length > 1) {
      throw new CliError(
        EXIT.usage,
        "Vale para más de un campo: escribe su id en vez de su nombre.",
        "field_ambiguous",
      );
    }
    cut = known[0] ?? cut;
  }
  const value = typed.slice(cut + 1);
  return setTaskField(opened, ref, typed.slice(0, cut), value.trim() === "" ? null : value);
}

/** Las dos tareas. Si la otra se puede unir, lo dice la API: de otro workspace no existe. */
async function pairOf(opened: Session, ref: string, to: string) {
  const { session, found } = await editable(opened, ref);
  const other = await getTask(forTask(session, to), to);
  return { session, found, other };
}

export async function linkTasks(
  opened: Session,
  ref: string,
  to: string,
  relation: DependencyKind,
) {
  const { session, found, other } = await pairOf(opened, ref, to);
  await session.write(
    (api) =>
      api.dependencies.add.mutate({ taskId: found.taskId, otherTaskId: other.taskId, relation }),
    "Solo se unen tareas del mismo workspace.",
  );
  return { key: found.key, type: relation, to: other.key };
}

export async function unlinkTasks(opened: Session, ref: string, to: string) {
  const { session, found, other } = await pairOf(opened, ref, to);
  await session.write(
    (api) => api.dependencies.remove.mutate({ taskId: found.taskId, otherTaskId: other.taskId }),
    `No hay ninguna dependencia entre ${found.key} y ${other.key}.`,
  );
  return { key: found.key, unlinked: other.key };
}

export const RELATIONS: Record<DependencyView, string> = {
  blocks: "bloquea a",
  blocked_by: "bloqueada por",
  relates_to: "relacionada con",
  duplicates: "duplicada de",
  duplicated_by: "tiene como duplicado",
};
