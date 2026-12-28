// adv.url-filters-tampering: la URL de la lista es de cualquiera. Lo que no se entiende se ignora,
// los ids que quien mira no puede elegir también, y lo que sale vale siempre para la API.
import { describe, expect, test } from "bun:test";
import { DUE_GROUPS, TASK_SORTS, taskListQuery } from "@foco/core/task-list";
import { createSerializer } from "nuqs/server";
import {
  type BoardParams,
  boardParams,
  calendarQuery,
  CHOICES,
  loadBoardParams,
  listQuery,
  MAX_IDS,
} from "./params";

const PERSON = "0190b5a0-0000-7000-8000-000000000001";
const TAG = "0190b5a0-0000-7000-8000-000000000002";
const FOREIGN = "0190b5a0-0000-7000-8000-0000000000ff";
const options = { people: [{ userId: PERSON }], tags: [{ tagId: TAG }], fields: [] };
const read = (search: string) => listQuery(loadBoardParams(search), options);

describe("adv.url-filters-tampering", () => {
  test("una URL compartida se entiende entera", () => {
    const search =
      `?vista=lista&asignado=${PERSON}&tag=${TAG}&prioridad=urgente,alta&categoria=en-curso` +
      "&vence=vencidas,hoy&subtareas=si&orden=vencimiento&sentido=desc";
    expect(loadBoardParams(search).vista).toBe("list");
    expect(read(search)).toEqual({
      assigneeIds: [PERSON],
      tagIds: [TAG],
      priorities: ["urgent", "high"],
      categories: ["active"],
      due: ["overdue", "today"],
      includeSubtasks: true,
      sort: "due",
      direction: "desc",
    });
  });

  test("tipos erróneos, nombres internos y claves del prototipo se ignoran", () => {
    for (const bad of [
      "constructor",
      "__proto__",
      "toString",
      "urgent",
      "due",
      "",
      ",,,",
      "%00",
      "1 OR 1=1",
      "' UNION SELECT 1--",
      "<script>",
      "[object Object]",
      "%E0%A4%A",
    ]) {
      const search = ["vista", ...Object.keys(boardParams)].map((k) => `${k}=${bad}`).join("&");
      expect(read(`?${search}`), bad).toEqual({});
      expect(loadBoardParams(`?${search}`).vista, bad).toBeNull();
    }
  });

  test("de una lista con valores buenos y malos quedan los buenos, sin repetir", () => {
    expect(read("?prioridad=alta,peor,alta,__proto__,baja").priorities).toEqual(["high", "low"]);
  });

  test("un id ajeno, inventado o mal formado no filtra nada", () => {
    expect(read(`?asignado=${FOREIGN}&tag=${FOREIGN}`)).toEqual({});
    expect(read(`?asignado=${FOREIGN},${PERSON},no-es-un-uuid`)).toEqual({ assigneeIds: [PERSON] });
    // Una persona no vale como tag, ni al revés.
    expect(read(`?asignado=${TAG}&tag=${PERSON}`)).toEqual({});
    expect(read(`?asignado=${PERSON.toUpperCase()}`)).toEqual({ assigneeIds: [PERSON] });
  });

  test("con 10 KB o parámetros repetidos, lo que sale sigue valiendo para la API", () => {
    const many = Array.from({ length: 400 }, () => crypto.randomUUID());
    const everyone = {
      people: many.map((userId) => ({ userId })),
      tags: many.map((tagId) => ({ tagId })),
      fields: many.map((fieldId) => ({ fieldId })),
    };
    for (const search of [
      `?asignado=${many.join(",")}&tag=${many.join(",")}`,
      `?prioridad=${"x".repeat(10_000)}`,
      `?prioridad=${"alta,".repeat(2_000)}`,
      `?${"orden=titulo&".repeat(800)}`,
      `?asignado=${",".repeat(10_000)}`,
      `?campos=${many.join(",")}`,
    ]) {
      const query = listQuery(loadBoardParams(search), everyone);
      expect(taskListQuery.safeParse(query).success).toBe(true);
      expect(query.assigneeIds?.length ?? 0).toBeLessThanOrEqual(MAX_IDS);
    }
    expect(
      loadBoardParams({ orden: ["titulo", "prioridad"], vista: ["lista", "x"] }),
    ).toMatchObject({ orden: "title", vista: "list" });
  });

  test("las columnas de campos: las primeras, las elegidas que existan, o ninguna", () => {
    const own = ["1", "2", "3", "4"].map((n) => `0190b5a0-0000-7000-8000-00000000010${n}`);
    const shown = (search: string) =>
      listQuery(loadBoardParams(search), {
        ...options,
        fields: own.map((fieldId) => ({ fieldId })),
      }).fieldIds;
    expect(shown("")).toEqual(own.slice(0, 3));
    expect(shown("?campos=constructor")).toEqual(own.slice(0, 3));
    expect(shown(`?campos=${own[3]},${FOREIGN},${own[0]}`)).toEqual([own[0]!, own[3]!]);
    // Los que ya no existen no ocupan el sitio de uno que sí.
    const gone = own.map((id) => id.replace("0190", "0191"));
    expect(shown(`?campos=${[...gone, own[2]].join(",")}`)).toEqual([own[2]!]);
    expect(shown(`?campos=${FOREIGN}`)).toBeUndefined();
    expect(shown("?campos=ninguno")).toBeUndefined();
    const serialize = createSerializer(boardParams);
    expect(loadBoardParams(serialize({ campos: [] })).campos).toEqual([]);
  });

  test("un día que no existe o de otro siglo no mueve el calendario, y lo que sale vale para la API", () => {
    for (const bad of ["2026-02-30", "9999-12-31", "-000001-01-01", "2026-01-01T00:00", "hoy"]) {
      expect(loadBoardParams(`?dia=${bad}`).dia, bad).toBeNull();
    }
    for (const day of ["1970-01-01", "2026-12-28", "2199-12-31"]) {
      expect(loadBoardParams(`?dia=${day}`).dia).toBe(day);
      for (const scale of ["month", "week"] as const) {
        expect(taskListQuery.safeParse(calendarQuery(scale, day)).success).toBe(true);
      }
    }
  });

  test("cada valor de la API tiene su nombre en la URL, y se lee como se escribe", () => {
    expect(Object.values(CHOICES.orden).sort()).toEqual([...TASK_SORTS].sort());
    expect(Object.values(CHOICES.vence).sort()).toEqual([...DUE_GROUPS].sort());
    const serialize = createSerializer(boardParams);
    const all = {
      vista: "calendar",
      dia: "2028-02-29",
      escala: "week",
      asignado: [PERSON],
      tag: [TAG],
      prioridad: Object.values(CHOICES.prioridad),
      categoria: Object.values(CHOICES.categoria),
      vence: Object.values(CHOICES.vence),
      subtareas: true,
      campos: [TAG],
      orden: "created",
      sentido: "desc",
    } satisfies BoardParams;
    expect(loadBoardParams(serialize(all))).toEqual(all);
  });
});
