// La búsqueda nunca enseña lo que `can()` niega (search.no-leak-property), trata lo escrito como texto
// (search.query-injection) y no conoce la papelera (search.trash-hidden).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq, inArray, sql } from "drizzle-orm";
import * as fc from "fast-check";
import { addComment } from "../../../test/comments";
import { createTestDb, type TestDb } from "../../../test/db";
import { createWorld, type World, type WorldPerson } from "../../../test/fixtures/world";
import { session } from "../../../test/invitations";
import { addBoard, addProject, addTask } from "../../../test/work";
import { can } from "../../auth/can";
import { grants } from "../../db/schema/grants";
import { comments } from "../../db/schema/comments";
import { projects, tasks } from "../../db/schema/work";
import { Invalid, NotFound } from "../../errors";
import { SEARCH_LIMIT } from "../../schemas/search";
import { addDependency } from "../dependencies/add";
import { trashTask } from "../tasks/trash";
import { find } from "./find";

let db: TestDb;
let world: World;
beforeAll(async () => {
  db = await createTestDb();
  world = await createWorld(db);
});
afterAll(() => db.close());

const search = (query: string, who: WorldPerson = "owner", workspaceId = world.workspaces.foc) =>
  find(db, { actor: session(world.people[who]), workspaceId, text: query });
const titles = async (query: string, who?: WorldPerson) =>
  (await search(query, who)).tasks.map((task) => task.title);

/** Una tarea en «Tablero», de «Producto», salvo que se diga otro sitio. */
async function written(
  title: string,
  options: {
    descriptionMd?: string;
    parentId?: string;
    board?: World["work"]["boards"]["tablero"];
  } = {},
) {
  const board = options.board ?? world.work.boards.tablero;
  const task = await addTask(db, {
    workspaceId: world.workspaces.foc,
    boardId: board.boardId,
    columnId: board.columns.not_started,
    title,
    ...(options.parentId === undefined ? {} : { parentId: options.parentId }),
  });
  if (options.descriptionMd !== undefined) {
    const { descriptionMd } = options;
    await db.update(tasks).set({ descriptionMd }).where(eq(tasks.id, task.id));
  }
  return task;
}

describe("qué encuentra", () => {
  test("por el principio, la raíz, sin tildes ni mayúsculas, y todas las palabras", async () => {
    await written("Diseñar las Canciones", { descriptionMd: "Con **tambores** y foo-bar.js" });
    const [title] = ["Diseñar las Canciones"];
    for (const query of [
      "diseñar",
      "DISENAR",
      "dise",
      "cancion",
      "canción",
      "canciones diseñar",
      "tambor",
      "las",
      "foo bar",
      "bar.js",
      "foo-bar",
      "disen\u0303ar",
    ]) {
      expect([query, await titles(query)]).toEqual([query, [title!]]);
    }
    for (const query of ["señar", "canciones guitarra", "", "   ", "🙂", "?!"]) {
      expect([query, await titles(query)]).toEqual([query, []]);
    }
  });

  test("la raíz, con o sin tildes en los dos lados, y cualquier signo separa palabras", async () => {
    await written("Organización del almacén");
    await written("Documento de paginacion");
    await written("Enviar facturas");
    for (const [query, title] of [
      ["organizaciones", "Organización del almacén"],
      ["organizacion", "Organización del almacén"],
      ["almacenes", "Organización del almacén"],
      ["enviaría", "Enviar facturas"],
      ["ENVIARÍAN facturas", "Enviar facturas"],
      ["paginación", "Documento de paginacion"],
      ["doc—pag", "Documento de paginacion"],
      ["doc：pag", "Documento de paginacion"],
      ["doc→pag", "Documento de paginacion"],
      ["«documento»…", "Documento de paginacion"],
    ] as const) {
      expect([query, await titles(query)]).toEqual([query, [title]]);
    }
    // También los poco comunes, y sin partir una palabra por sus marcas.
    await written("Merma٪trimestral");
    await written("हिन्दी");
    for (const [query, title] of [
      ["trimestral", "Merma٪trimestral"],
      ["trimest٪mer", "Merma٪trimestral"],
      ["trimest᠁mer", "Merma٪trimestral"],
      ["हिन्दी", "हिन्दी"],
    ] as const) {
      expect([query, await titles(query)]).toEqual([query, [title]]);
    }
    await written("Muro—medianero «norte»");
    for (const query of ["medianero", "norte", "muro norte"]) {
      expect([query, await titles(query)]).toEqual([query, ["Muro—medianero «norte»"]]);
    }
  });

  test("el título antes que la descripción; editar cambia lo que se encuentra", async () => {
    const second = await written("Otra cosa", { descriptionMd: "Va del pergamino" });
    await written("Pergamino");
    expect(await titles("pergamino")).toEqual(["Pergamino", "Otra cosa"]);
    await db.update(tasks).set({ descriptionMd: "" }).where(eq(tasks.id, second.id));
    expect(await titles("pergamino")).toEqual(["Pergamino"]);
  });

  test("una clave exacta, la primera; la de otro workspace, no", async () => {
    await written("Repasar FOC-1 mañana");
    for (const query of ["FOC-1", " foc-1 "]) {
      const { tasks: found } = await search(query);
      expect(found[0]).toEqual({
        taskId: world.work.tasks.portada.id,
        key: "FOC-1",
        title: "Portada",
        columnName: "Por hacer",
      });
      expect(found.map((task) => task.title)).toContain("Repasar FOC-1 mañana");
    }
    expect((await search("OTR-1")).tasks).toEqual([]);
    expect((await search("FOC-99999999")).tasks).toEqual([]);
  });

  test("comentarios, con su tarea, quién y un trozo; borrado, no", async () => {
    const { member, owner } = world.people;
    const { portada } = world.work.tasks;
    const root = await addComment(db, {
      taskId: portada.id,
      authorId: member,
      bodyMd: "El **zafiro** va\naquí",
    });
    await addComment(db, { taskId: portada.id, authorId: owner, bodyMd: "Sí", parentId: root });
    expect(await search("zafiros")).toEqual({
      tasks: [],
      comments: [
        {
          commentId: root,
          key: "FOC-1",
          title: "Portada",
          authorName: "member",
          automated: false,
          excerpt: "El **zafiro** va aquí",
        },
      ],
      more: { tasks: false, comments: false },
    });
    await db
      .update(comments)
      .set({ bodyMd: "", deletedAt: sql`now()` })
      .where(eq(comments.id, root));
    expect((await search("zafiro")).comments).toEqual([]);
  });

  test("el trozo se centra en la palabra que tiene la raíz, no en la que más se parece", async () => {
    const filler = Array.from({ length: 60 }, () => "relleno").join(" ");
    await addComment(db, {
      taskId: world.work.tasks.portada.id,
      authorId: world.people.member,
      bodyMd: `Un pagano llegó. ${filler} Ayer lo pagó todo ${filler}`,
    });
    const { comments: found } = await search("pagar");
    expect(found).toHaveLength(1);
    expect(found[0]!.excerpt).toContain("lo pagó todo");
  });

  test("search.crafted-roots-stay-cheap: muchas palabras parecidas no disparan el trabajo", async () => {
    const letters = [..."abcdefghijklmnopqrstuvwxyz"];
    for (let n = 0; n < SEARCH_LIMIT; n += 1) {
      const near = letters.flatMap((a) => letters.map((b) => `ma${a}${b}${letters[n]}`));
      await addComment(db, {
        taskId: world.work.tasks.portada.id,
        authorId: world.people.member,
        bodyMd: `martillando ${near.join(" ")}`,
      });
    }
    const { comments: one } = await search("martillar");
    expect(one).toHaveLength(SEARCH_LIMIT);
    const started = performance.now();
    await search("martillar martillaba ".repeat(9).trim());
    expect(performance.now() - started).toBeLessThan(500);
  });

  test("como mucho un número de cada tipo, y dice si hay más", async () => {
    for (let n = 0; n <= SEARCH_LIMIT; n += 1) await written(`Multitud ${n}`);
    const found = await search("multitud");
    expect(found.tasks).toHaveLength(SEARCH_LIMIT);
    expect(found.more).toEqual({ tasks: true, comments: false });
  });

  test("un texto enorme se guarda y se encuentra por su principio", async () => {
    // Cada palabra distinta y cada letra de varios bytes: lo que más ocupa.
    const long = Array.from(
      { length: 90_000 },
      (_, n) =>
        String.fromCodePoint(0x20000 + (n % 40_000)) + String.fromCodePoint(0x4e00 + (n % 20_000)),
    ).join(" ");
    await written("Enorme", { descriptionMd: `caracola ${long}` });
    expect(await titles("caracola")).toEqual(["Enorme"]);
  });
});

describe("search.query-injection", () => {
  test("los operadores de tsquery y el SQL son texto", async () => {
    await written("Lince ibérico");
    for (const query of [
      "lince & !ibérico",
      "lince | nadaquever",
      "!lince",
      "lince <-> ibérico",
      "lince:*",
      "'lince'",
      "lince:A",
      "(lince",
      "lince\\",
      "' || 'a':* || '",
      "'; DROP TABLE tasks; --",
      "%lince%",
      "\\'",
      "$x $$ {}",
      "<b>lince</b>",
    ]) {
      const { tasks: found } = await search(query);
      // Con todas las palabras: «|» no es «o», ni «!» es «no».
      const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
      const all =
        words.length > 0 &&
        words.every((word) => ["lince", "ibérico"].some((w) => w.startsWith(word)));
      const expected = all ? ["Lince ibérico"] : [];
      expect([query, found.map((task) => task.title)]).toEqual([query, expected]);
    }
    expect((await db.select({ id: tasks.id }).from(tasks).limit(1)).length).toBe(1);
  });

  test("cualquier texto da una respuesta o un motivo, nunca un error de la base", async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ unit: "binary", maxLength: 220 }), async (query) => {
        await search(query).catch((error: unknown) => expect(error).toBeInstanceOf(Invalid));
      }),
      { numRuns: 200 },
    );
    for (const query of ["a\u0000b", "\ud800", "a".repeat(201)]) {
      await expect(search(query)).rejects.toBeInstanceOf(Invalid);
    }
  });
});

test("search.trash-hidden: ni la de la papelera, ni sus subtareas, ni sus comentarios, ni por su clave", async () => {
  const father = await written("Orquídea madre");
  const child = await written("Orquídea hija", { parentId: father.id });
  for (const taskId of [father.id, child.id]) {
    await addComment(db, { taskId, authorId: world.people.owner, bodyMd: "Una orquídea" });
  }
  const before = await search("orquidea");
  expect([before.tasks.length, before.comments.length]).toEqual([2, 2]);
  await trashTask(db, { actor: session(world.people.owner), taskId: father.id });
  for (const query of ["orquidea", `FOC-${father.number}`, `FOC-${child.number}`]) {
    const found = await search(query);
    expect(found.tasks.filter((t) => [father.id, child.id].includes(t.taskId))).toEqual([]);
    expect(found.comments).toEqual([]);
  }
});

test("las de un proyecto archivado, tampoco", async () => {
  const projectId = await addProject(db, { workspaceId: world.workspaces.foc, name: "Viejo" });
  const board = await addBoard(db, { workspaceId: world.workspaces.foc, projectId });
  const old = await written("Fósil", { board });
  await addComment(db, { taskId: old.id, authorId: world.people.owner, bodyMd: "fósil" });
  expect(await titles("fosil")).toEqual(["Fósil"]);
  await db
    .update(projects)
    .set({ archivedAt: sql`now()` })
    .where(eq(projects.id, projectId));
  const found = await search("fosil");
  expect([found.tasks, found.comments]).toEqual([[], []]);
  expect((await search(`FOC-${old.number}`)).tasks).toEqual([]);
});

test("en un workspace ajeno o inexistente no se busca", async () => {
  await expect(search("factura", "owner", world.workspaces.otr)).rejects.toBeInstanceOf(NotFound);
  await expect(search("x", "owner", crypto.randomUUID())).rejects.toBeInstanceOf(NotFound);
});

test("search.no-leak-property: búsquedas al azar con actores al azar, lo mismo que can()", async () => {
  // Palabras que no empiezan unas por otras, ni por su raíz.
  const WORDS = ["rojo", "verde", "azulado", "norte", "queso", "faro"];
  const { foc, otr } = world.workspaces;
  const { tablero, campana, interno, ajeno } = world.work.boards;
  const { focProject, otrProject } = world.spare;
  const { project } = world.resources;
  const places = [
    { board: tablero, projectId: project, workspaceId: foc },
    { board: campana, projectId: project, workspaceId: foc },
    { board: interno, projectId: focProject, workspaceId: foc },
    { board: ajeno, projectId: otrProject, workspaceId: otr },
  ];
  interface Made {
    taskId: string;
    boardId: string;
    parentTaskId: string | null;
    projectId: string;
    workspaceId: string;
    trashed: boolean;
    words: string[];
    commentId: string;
    said: string[];
  }
  const made: Made[] = [];
  const at = (n: number, step: number) => WORDS.filter((_, i) => ((n * step) >> i) % 2 === 1);
  for (let n = 1; n <= 24; n += 1) {
    const place = places[n % places.length]!;
    const words = at(n, 7);
    const said = at(n, 11);
    const trashed = n % 5 === 0;
    // Una de cada tres cuelga de otra de su tablero.
    const above = made.find(
      (one) => one.boardId === place.board.boardId && one.parentTaskId === null && !one.trashed,
    );
    const parentId = n % 3 === 0 ? above?.taskId : undefined;
    const task = await addTask(db, {
      workspaceId: place.workspaceId,
      boardId: place.board.boardId,
      columnId: place.board.columns.not_started,
      title: `Azar ${words.join(" ")}`,
      ...(parentId === undefined ? {} : { parentId }),
    });
    const commentId = await addComment(db, {
      taskId: task.id,
      authorId: world.people.owner,
      bodyMd: `Azar ${said.join(" ")}`,
    });
    if (trashed) {
      await db
        .update(tasks)
        .set({ deletedAt: sql`now()` })
        .where(eq(tasks.id, task.id));
    }
    made.push({
      taskId: task.id,
      boardId: place.board.boardId,
      parentTaskId: parentId ?? null,
      projectId: place.projectId,
      workspaceId: place.workspaceId,
      trashed,
      words,
      commentId,
      said,
    });
  }
  // Grants sueltos: una tarea con hijas y otra del proyecto que nadie más ve.
  const inner = made.find((one) => one.projectId === focProject && !one.trashed)!;
  await db.insert(grants).values({
    userId: world.people.guestComment,
    workspaceId: foc,
    resourceType: "task",
    resourceId: inner.taskId,
    level: "view",
    grantedBy: world.people.owner,
  });

  const people = Object.keys(world.people) as WorldPerson[];
  const readable = new Map<string, Set<string>>();
  for (const who of people) {
    const seen = new Set<string>();
    for (const one of made) {
      const resource = { kind: "task" as const, ...one };
      if (await db.transaction((tx) => can(tx, session(world.people[who]), "task.read", resource)))
        seen.add(one.taskId);
    }
    readable.set(who, seen);
  }
  // El guest de tareas ve algo y no todo: si no, la prueba no probaría nada.
  expect(readable.get("guestComment")!.size).toBeGreaterThan(0);
  expect(readable.get("guestComment")!.size).toBeLessThan(readable.get("owner")!.size);

  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(...people),
      fc.uniqueArray(fc.constantFrom(...WORDS), { minLength: 0, maxLength: 3 }),
      async (who, asked) => {
        const workspaceId = who === "outsider" ? otr : foc;
        const found = await search(["azar", ...asked].join(" "), who, workspaceId);
        const expected = made.filter(
          (one) =>
            one.workspaceId === workspaceId && !one.trashed && readable.get(who)!.has(one.taskId),
        );
        const having = (words: "words" | "said") =>
          expected.filter((one) => asked.every((word) => one[words].includes(word)));
        expect(found.tasks.map((t) => t.taskId).sort()).toEqual(
          having("words")
            .map((one) => one.taskId)
            .sort(),
        );
        expect(found.comments.map((c) => c.commentId).sort()).toEqual(
          having("said")
            .map((one) => one.commentId)
            .sort(),
        );
      },
    ),
    { numRuns: 150 },
  );
  await db.delete(tasks).where(
    inArray(
      tasks.id,
      made.map((one) => one.taskId),
    ),
  );
});

test("para unir una tarea: sin ella ni las ya unidas, aunque llenen la primera página", async () => {
  const actor = session(world.people.owner);
  const own = await written("Zarzamora");
  const free = await written("Zarzamora");
  for (let i = 0; i < SEARCH_LIMIT; i += 1) {
    const other = await written("Zarzamora");
    await addDependency(db, {
      actor,
      taskId: own.id,
      otherTaskId: other.id,
      relation: i % 2 === 0 ? "blocks" : "blocked_by",
    });
  }
  const ask = (linkableTo: string, who: WorldPerson = "owner") =>
    find(db, {
      actor: session(world.people[who]),
      workspaceId: world.workspaces.foc,
      text: "Zarzamora",
      linkableTo,
    });
  expect((await ask(own.id)).tasks.map((task) => task.taskId)).toEqual([free.id]);
  // Lo que falta en la respuesta diría con qué está unida: solo para quien la lee.
  await expect(ask(world.work.tasks.nomina.id, "guestView")).rejects.toBeInstanceOf(NotFound);
});
