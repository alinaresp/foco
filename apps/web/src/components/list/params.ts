// Parámetros de la URL de un tablero (FLUJO, mapa de rutas; TRD §4, `nuqs`): la vista y, en la de
// lista, filtros y orden; en el calendario, qué días. La URL es de cualquiera (adv.url-filters-tampering): lo que no se entiende
// se ignora, valor a valor, y los ids solo valen si quien mira puede elegirlos.
// Desde `nuqs/server`, que no lleva "use client": lo usan la página y el componente.
import type { TaskListQuery } from "@foco/core";
import { createLoader, createParser, type inferParserType } from "nuqs/server";
import { isDay, type Scale, visibleRange } from "../calendar/range";
import { shownFields } from "../fields/columns";

type Allowed<K extends keyof TaskListQuery> =
  NonNullable<TaskListQuery[K]> extends readonly (infer Item)[]
    ? Item
    : NonNullable<TaskListQuery[K]>;

/** Nombre en la URL → valor de la API, en el orden en que se ofrecen. */
export const CHOICES = {
  prioridad: {
    urgente: "urgent",
    alta: "high",
    media: "medium",
    baja: "low",
    ninguna: "none",
  } satisfies Record<string, Allowed<"priorities">>,
  categoria: {
    "sin-empezar": "not_started",
    "en-curso": "active",
    hecho: "done",
    cerrado: "closed",
  } satisfies Record<string, Allowed<"categories">>,
  vence: {
    vencidas: "overdue",
    hoy: "today",
    semana: "week",
    "mas-adelante": "later",
    "sin-fecha": "none",
  } satisfies Record<string, Allowed<"due">>,
  orden: {
    tablero: "position",
    vencimiento: "due",
    prioridad: "priority",
    titulo: "title",
    creacion: "created",
  } satisfies Record<string, Allowed<"sort">>,
} as const;

/** Tope de ids por filtro, el de `taskListQuery`. */
export const MAX_IDS = 50;
/** Trozos de una lista que se miran: el resto de una URL enorme no se procesa. */
const MAX_PARTS = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface Item<T> {
  parse: (text: string) => T | null;
  serialize: (value: T) => string;
}

function named<const Names extends Record<string, string>>(names: Names): Item<Names[keyof Names]> {
  type Value = Names[keyof Names];
  return {
    // `hasOwn`: «constructor» o «__proto__» no son nombres.
    parse: (text) => (Object.hasOwn(names, text) ? (names[text] as Value) : null),
    serialize: (value) => Object.keys(names).find((name) => names[name] === value) ?? "",
  };
}

const uuid: Item<string> = {
  parse: (text) => {
    const id = text.toLowerCase();
    return UUID.test(id) ? id : null;
  },
  serialize: (id) => id,
};

/** Varios valores separados por comas: se quedan los que se entienden, sin repetir. */
function several<T>(item: Item<T>) {
  return createParser<T[]>({
    parse: (text) => {
      const found = new Set<T>();
      for (const part of text.split(",", MAX_PARTS)) {
        const value = item.parse(part);
        if (value !== null) found.add(value);
        if (found.size === MAX_IDS) break;
      }
      return found.size === 0 ? null : [...found];
    },
    serialize: (values) => values.map(item.serialize).join(","),
    eq: (a, b) => a.length === b.length && a.every((value, i) => value === b[i]),
  });
}

/** Qué campos personalizados se ven como columnas; `ninguno` los quita todos. Sin él, los primeros. */
const NO_FIELDS = "ninguno";
const someFields = several(uuid);
const fieldColumns = createParser<string[]>({
  parse: (text) =>
    // El tope se aplica después, a los que existen (fields/columns.ts).
    text === NO_FIELDS ? [] : someFields.parse(text),
  serialize: (ids) => (ids.length === 0 ? NO_FIELDS : someFields.serialize(ids)),
  eq: someFields.eq,
});

export const boardParams = {
  vista: createParser(named({ lista: "list", calendario: "calendar", gantt: "gantt" })),
  /** Del calendario: el mes o la semana de este día; sin él, los de hoy. */
  dia: createParser<string>({ parse: (text) => (isDay(text) ? text : null), serialize: (d) => d }),
  escala: createParser(named({ semana: "week" })),
  asignado: several(uuid),
  tag: several(uuid),
  prioridad: several(named(CHOICES.prioridad)),
  categoria: several(named(CHOICES.categoria)),
  vence: several(named(CHOICES.vence)),
  subtareas: createParser<true>({
    parse: (text) => (text === "si" ? true : null),
    serialize: () => "si",
  }),
  campos: fieldColumns,
  orden: createParser(named(CHOICES.orden)),
  sentido: createParser(named({ asc: "asc", desc: "desc" })),
};
export type BoardParams = inferParserType<typeof boardParams>;

export const loadBoardParams = createLoader(boardParams);

/** Lo que se puede elegir como asignado, como tag y como columna. */
export interface Selectable {
  people: readonly { userId: string }[];
  tags: readonly { tagId: string }[];
  fields: readonly { fieldId: string }[];
}

/** Lo que vence en los días que se ven. */
export function calendarQuery(scale: Scale, day: string) {
  const { from, to } = visibleRange(scale, day);
  return { dueFrom: from, dueTo: to, includeSubtasks: true, sort: "due" } satisfies TaskListQuery;
}

/** Lo que tiene alguna fecha, con las flechas entre ellas. */
export const GANTT_QUERY = {
  dated: true,
  includeSubtasks: true,
  includeLinks: true,
  sort: "due",
} as const satisfies TaskListQuery;

/** La consulta de la API: sin lo que está vacío ni los ids que no se ofrecen a quien mira. */
export function listQuery(params: BoardParams, options: Selectable): TaskListQuery {
  const people = new Set(options.people.map((person) => person.userId));
  const tags = new Set(options.tags.map((tag) => tag.tagId));
  const assigneeIds = (params.asignado ?? []).filter((id) => people.has(id));
  const fieldIds = shownFields(params.campos, options.fields).map((field) => field.fieldId);
  const tagIds = (params.tag ?? []).filter((id) => tags.has(id));
  return {
    ...(assigneeIds.length === 0 ? {} : { assigneeIds }),
    ...(tagIds.length === 0 ? {} : { tagIds }),
    ...(params.prioridad === null ? {} : { priorities: params.prioridad }),
    ...(params.categoria === null ? {} : { categories: params.categoria }),
    ...(params.vence === null ? {} : { due: params.vence }),
    ...(params.subtareas === null ? {} : { includeSubtasks: true }),
    ...(fieldIds.length === 0 ? {} : { fieldIds }),
    ...(params.orden === null ? {} : { sort: params.orden }),
    ...(params.sentido === null ? {} : { direction: params.sentido }),
  };
}
