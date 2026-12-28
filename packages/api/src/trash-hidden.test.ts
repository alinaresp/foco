// trash.hidden-everywhere (API): es la alarma de los routers. Cuando aparece uno nuevo, falla hasta
// que se revisa si lista o devuelve tareas y se cubre su caso (TESTING-ADVERSARIAL §4.11, el test
// crece con cada cliente). `tasks.get` sí alcanza una tarea en la papelera, para `/t/<clave>`, y la da
// de solo lectura (get.test.ts). Los listados `tasks.list` y `tasks.mine` nunca: los cubren
// work.test.ts por HTTP y list.test.ts y mine.test.ts en el núcleo. Los demás no leen tareas o, al
// escribir, devuelven solo ids y contadores.
// `focus` cuenta sus minutos sin clave ni título (focus/stats.test.ts y focus/status.test.ts).
// `tasks.destinations` da un conflicto con una de la papelera (destinations.test.ts).
// `trash.list` es la vista de papelera, el único listado que la muestra (trash/list.test.ts).
import { expect, test } from "bun:test";
import { appRouter } from "./router";

/** Routers revisados. */
const CHECKED = [
  // Lo que pasó, también con una tarea de la papelera, a quien la puede leer (usecases/activity).
  "activity",
  // Solo quita lo que uno subió y no ha publicado: no devuelve nada.
  "attachments",
  // Reglas y su registro, solo de owner y admin; una regla no toca una tarea en la papelera
  // (automations/run.test.ts).
  "automations",
  "boards",
  "checklists",
  "columns",
  // Los de una tarea en la papelera se leen con ella, y no se escriben (comments/create.test.ts).
  "comments",
  // Con una tarea en la papelera no se cambian ni se ven (dependencies/add.test.ts).
  "dependencies",
  // Los de un proyecto; el valor de una tarea en la papelera no se cambia (fields/set.test.ts).
  "fields",
  "focus",
  "folders",
  // Personas con acceso, y lo compartido conmigo: su caso, en usecases/grants/shared.test.ts.
  "grants",
  "invitations",
  // Los de una tarea en la papelera no salen (notifications/email.test.ts).
  "notifications",
  "people",
  "projects",
  // En la papelera ni se cambia ni crea otra (recurrences/run.test.ts).
  "recurrences",
  // Nunca las encuentra, ni por su clave (search.trash-hidden, search/find.test.ts).
  "search",
  "session",
  "tags",
  "tasks",
  "tokens",
  "trash",
  "workspaces",
];

test("trash.hidden-everywhere: todo router de la API está revisado", () => {
  expect(Object.keys(appRouter._def.record).sort()).toEqual(CHECKED);
});
