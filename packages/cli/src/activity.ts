// La bitácora de una tarea en la terminal (PRD §15): quién hizo qué, cuándo y desde qué cliente.
import { sizeOf } from "./comments";
import { plain } from "./output";
import type { Outputs, Session } from "./session";
import { forTask, noTask } from "./task-ref";

type Entry = Outputs["activity"]["task"]["entries"][number];

const DID: Partial<Record<Entry["kind"], string>> = {
  "task.created": "creó la tarea",
  "task.updated": "cambió la tarea",
  "task.assigned": "asignó la tarea",
  "task.unassigned": "quitó la asignación",
  "task.assignees_changed": "cambió la asignación",
  "task.tag_added": "puso un tag",
  "task.tag_removed": "quitó un tag",
  "task.field_changed": "cambió un campo",
  "task.dependency_added": "añadió una dependencia",
  "task.dependency_removed": "quitó una dependencia",
  "task.recurrence_set": "cambió cada cuánto se repite",
  "task.recurrence_cleared": "dejó de repetirla",
  "task.recurred": "creó la siguiente tarea",
  "task.watched": "empezó a observar la tarea",
  "task.unwatched": "dejó de observar la tarea",
  "task.moved": "movió la tarea",
  "task.transferred": "pasó la tarea a otro tablero",
  "task.trashed": "envió la tarea a la papelera",
  "task.restored": "restauró la tarea",
  "checklist.created": "creó una checklist",
  "checklist.renamed": "cambió el nombre de una checklist",
  "checklist.deleted": "borró una checklist",
  "checklist.item_added": "añadió un ítem a una checklist",
  "checklist.item_updated": "cambió un ítem de una checklist",
  "checklist.item_checked": "marcó un ítem de una checklist",
  "checklist.item_unchecked": "desmarcó un ítem de una checklist",
  "checklist.item_deleted": "borró un ítem de una checklist",
  "comment.created": "comentó",
  "comment.updated": "editó un comentario",
  "comment.deleted": "borró un comentario",
  "attachment.uploaded": "subió un archivo sin publicar",
  "attachment.removed": "quitó un archivo sin publicar",
};
const FIELD: Record<Entry["fields"][number], string> = {
  title: "título",
  description: "descripción",
  priority: "prioridad",
  start: "inicio",
  due: "vencimiento",
  estimate: "estimación",
};
const CLIENT: Record<Entry["client"], string> = {
  web: "web",
  cli: "terminal",
  mcp: "MCP",
  system: "automático",
  automation: "automático",
};

/** Quién, si no lo firma una cuenta. */
const UNSIGNED: Record<Entry["client"], string> = {
  web: "Alguien",
  cli: "Alguien",
  mcp: "Alguien",
  system: "Foco",
  automation: "Automatización",
};

/** Lo último que pasó en ella, o lo de antes de `before`, de lo más antiguo a lo más reciente. Con `size`,
 * solo lo que cabe en esos caracteres, y siempre algo: el `before` que devuelve sigue desde ahí. */
export async function activityRows(
  opened: Session,
  ref: string,
  { size = Infinity, before }: { size?: number; before?: string | undefined } = {},
) {
  const page = await forTask(opened, ref).read(
    (api) =>
      api.activity.task.query({
        taskId: ref,
        ...(before === undefined ? {} : { cursor: before }),
      }),
    noTask(ref),
  );
  // `task` y `projectName` no van en la de una tarea.
  const rows = page.entries.map(
    ({ kind, actorName, client, clientLabel, createdAt, details, fields }) => ({
      kind,
      actorName,
      client,
      clientLabel,
      createdAt,
      details,
      fields,
    }),
  );
  let left = size;
  const over = rows.findIndex((row, at) => (left -= sizeOf(row)) < 0 && at > 0);
  const fits = over === -1 ? rows : rows.slice(0, over);
  const next = over === -1 ? page.before : page.entries[over - 1]!.eventId;
  return {
    timeZone: page.timeZone,
    list: { entries: fits.toReversed(), truncated: next !== null, before: next },
  };
}
type Listed = Awaited<ReturnType<typeof activityRows>>["list"];

/** Una línea cada una: los nombres pasan por `plain` y ninguno puede empezar otra. */
export function activityLines({ entries }: Listed, timeZone: string): string {
  return entries
    .map((one) => {
      const at = Temporal.Instant.from(one.createdAt)
        .toZonedDateTimeISO(timeZone)
        .toPlainDateTime()
        .toString({ smallestUnit: "minute" })
        .replace("T", " ");
      const who = one.actorName === null ? UNSIGNED[one.client] : plain(one.actorName);
      const label = plain(one.clientLabel ?? "");
      const via = one.client === "mcp" && label !== "" ? `, vía ${label},` : "";
      const details = [...one.fields.map((field) => FIELD[field]), ...one.details.map(plain)];
      const what = `${DID[one.kind] ?? "cambió algo"}${details.length === 0 ? "" : `: ${details.join(", ")}`}`;
      return `${at}  ${who}${via} ${what} (${CLIENT[one.client]})\n`;
    })
    .join("");
}
