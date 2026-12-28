"use client";

// El dibujo del gantt (FLUJO §24): a la izquierda, la lista de tareas, que es lo que lee un lector de
// pantalla y por donde se va con el teclado; a la derecha, un SVG con las barras y las flechas, solo para
// el puntero. Se pintan solo las filas y los días a la vista. Tirar de una barra la mueve; de un
// extremo, la estira; del punto del final hasta otra barra, hace que la bloquee.
import { defaultRangeExtractor, type Range, useVirtualizer } from "@tanstack/react-virtual";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { taskPath } from "../shell/paths";
import { type Bar, barOf, dragged, type Grip, openingDay, type Span, timeline } from "./bars";
import { type GanttItem, GanttTask, isLate } from "./task-dates";

const DAY = 32;
const ROW = 52;
const HEADER = 56;
const NAMES = 256;
const EDGE = 8;
/** Días que se pintan a cada lado de los que se ven. */
const SPARE = 14;

const format = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("es", { timeZone: "UTC", ...options });
const MONTH = format({ month: "long", year: "numeric" });
const ms = (day: number) => day * 86_400_000;
const weekday = (day: number) => new Date(ms(day)).getUTCDay();
const dateOf = (day: number) => new Date(ms(day)).getUTCDate();

/** Lo que se está arrastrando. `link`: del punto del final, buscando otra barra. */
type Drag = { taskId: string; pointer: number } & (
  { grip: Grip; days: number } | { grip: "link"; x: number; y: number; over: boolean }
);

export interface GanttHandle {
  showToday: () => void;
}

export function GanttChart({
  ref,
  items,
  links,
  today,
  onChange,
  onLink,
}: {
  ref: Ref<GanttHandle>;
  items: readonly GanttItem[];
  links: readonly { fromTaskId: string; toTaskId: string }[];
  /** Hoy, en días desde 1970. */
  today: number;
  /** `null` si quien mira no puede escribir: nada se arrastra. */
  onChange: ((item: GanttItem, after: Span) => void) | null;
  onLink: ((from: GanttItem, to: GanttItem) => void) | null;
}) {
  const t = useTranslations("gantt");
  const router = useRouter();
  const arrow = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  /** Dónde empezó, en el lienzo: se resta al soltar aunque se haya desplazado entretanto. */
  const origin = useRef({ x: 0, y: 0, over: false });

  const bars = useMemo(() => items.map(({ card }) => barOf(card)), [items]);
  const rowOf = useMemo(() => new Map(items.map(({ card }, row) => [card.id, row])), [items]);
  const { from: first, to: last } = useMemo(
    () =>
      timeline(
        bars.filter((bar) => bar !== null),
        today,
      ),
    [bars, today],
  );
  const width = (last - first + 1) * DAY;
  const xOf = (day: number) => (day - first) * DAY;

  // La fila con el foco se queda aunque salga de la vista: quitarla perdería el foco.
  const [focused, setFocused] = useState(-1);
  const rangeExtractor = useCallback(
    (range: Range) => {
      const seen = defaultRangeExtractor(range);
      return focused < 0 || focused >= range.count || seen.includes(focused)
        ? seen
        : [...seen, focused].sort((a, b) => a - b);
    },
    [focused],
  );
  const rows = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    getItemKey: (index) => items[index]?.card.id ?? index,
    scrollMargin: 0,
    paddingStart: 0,
    overscan: 6,
    rangeExtractor,
  }).getVirtualItems();

  /** Los días a la vista, de semana en semana: no se repinta con cada píxel. */
  const [view, setView] = useState({ from: 0, days: 60 });
  const look = useCallback(() => {
    const element = scroller.current;
    if (element === null) return;
    const from = Math.floor(element.scrollLeft / DAY / 7) * 7;
    const days = Math.ceil((element.clientWidth - NAMES) / DAY / 7 + 1) * 7;
    setView((now) => (now.from === from && now.days === days ? now : { from, days }));
  }, []);
  const show = useCallback(
    (day: number) => {
      scroller.current?.scrollTo({ left: Math.max(0, (day - first - 3) * DAY) });
      look();
    },
    [first, look],
  );
  useImperativeHandle(ref, () => ({ showToday: () => show(today) }), [show, today]);
  // Al abrirlo. Si después el lienzo crece por la izquierda, se sigue viendo lo mismo.
  const shownFirst = useRef<number | null>(null);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    if (shownFirst.current === null) {
      const days = Math.floor((element.clientWidth - NAMES) / DAY) - 3;
      show(
        openingDay(
          bars.filter((bar) => bar !== null),
          today,
          days,
        ),
      );
    } else if (shownFirst.current !== first) {
      element.scrollLeft += (shownFirst.current - first) * DAY;
      look();
    }
    shownFirst.current = first;
  }, [bars, first, look, show, today]);
  useEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    const observer = new ResizeObserver(look);
    observer.observe(element);
    return () => observer.disconnect();
  }, [look]);

  /** El punto, medido desde 1970 y no desde el borde del lienzo, que puede crecer a mitad de un arrastre. */
  const at = ({ clientX, clientY }: ReactMouseEvent) => {
    const box = canvas.current!.getBoundingClientRect();
    const { clientLeft, clientTop, clientWidth, clientHeight } = scroller.current!;
    const view = scroller.current!.getBoundingClientRect();
    const [left, top] = [view.left + clientLeft, view.top + clientTop];
    return {
      x: clientX - box.left + first * DAY,
      y: clientY - box.top,
      /** Sobre el dibujo a la vista: no sobre la cabecera, la columna de tareas ni las barras de desplazamiento. */
      over:
        clientX > left + NAMES &&
        clientX < left + clientWidth &&
        clientY > top + HEADER &&
        clientY < top + clientHeight,
    };
  };
  const start = (event: ReactPointerEvent, taskId: string, grip: Drag["grip"]) => {
    if (event.button !== 0 || drag !== null) return;
    event.preventDefault();
    // En el lienzo, que no se quita: la barra puede salir de la vista a mitad del arrastre.
    canvas.current!.setPointerCapture(event.pointerId);
    origin.current = at(event);
    setDrag(
      grip === "link"
        ? { taskId, grip, pointer: event.pointerId, ...origin.current }
        : { taskId, grip, pointer: event.pointerId, days: 0 },
    );
  };
  const follow = (event: ReactPointerEvent) => {
    if (drag === null || event.pointerId !== drag.pointer) return;
    const now = at(event);
    if (drag.grip === "link") setDrag({ ...drag, ...now });
    else {
      const days = Math.round((now.x - origin.current.x) / DAY);
      if (days !== drag.days) setDrag({ ...drag, days });
    }
  };
  /** La tarea cuya barra hay en ese punto, con la fila entera de alto. */
  const barAt = ({ x, y, over }: ReturnType<typeof at>): GanttItem | null => {
    if (!over) return null;
    const row = Math.floor(y / ROW);
    const bar = bars[row] ?? null;
    if (bar === null) return null;
    return x >= bar.from * DAY && x <= (bar.to + 1) * DAY ? (items[row] ?? null) : null;
  };
  const open = ({ card }: GanttItem) => router.push(taskPath(card.key), { scroll: false });
  const drop = (event: ReactPointerEvent) => {
    if (drag === null || event.pointerId !== drag.pointer) return;
    setDrag(null);
    const item = items[rowOf.get(drag.taskId) ?? -1];
    if (item === undefined) return;
    const now = at(event);
    if (drag.grip === "link") {
      const other = barAt(now);
      if (other !== null && other.card.id !== item.card.id) onLink?.(item, other);
      return;
    }
    const days = Math.round((now.x - origin.current.x) / DAY);
    if (days !== 0) onChange?.(item, dragged(item.card, drag.grip, days));
    // Pulsar sin arrastrar la abre.
    else if (Math.abs(now.x - origin.current.x) < 4) {
      open(item);
    }
  };
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setDrag(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dragging]);

  const shownBar = (row: number): Bar | null => {
    const item = items[row];
    if (item === undefined) return null;
    if (drag === null || drag.grip === "link" || drag.taskId !== item.card.id) {
      return bars[row] ?? null;
    }
    return barOf(dragged(item.card, drag.grip, drag.days));
  };

  const from = Math.max(first, first + view.from - SPARE);
  const to = Math.min(last, first + view.from + view.days + SPARE);
  const days = Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
  const months = days.filter((day) => day === from || dateOf(day) === 1);
  const top = rows[0]?.start ?? 0;
  const bottom = rows.at(-1)?.end ?? 0;
  const target = drag?.grip === "link" ? barAt(drag) : null;

  return (
    <div
      ref={scroller}
      onScroll={look}
      className="border-border bg-card relative max-h-[70dvh] min-h-64 overflow-auto overscroll-contain rounded-surface border"
    >
      <div style={{ width: NAMES + width }}>
        <div
          className="bg-card border-border sticky top-0 z-20 flex border-b"
          data-gantt-head=""
          style={{ height: HEADER }}
        >
          <div
            className="bg-card border-border sticky left-0 z-10 flex shrink-0 items-end border-r px-3 py-2 text-sm font-semibold"
            style={{ width: NAMES }}
          >
            {t("tasks")}
          </div>
          <div aria-hidden="true" className="relative text-xs" style={{ width }}>
            {months.map((day, i) => (
              <div
                key={day}
                className="absolute top-1 font-semibold whitespace-nowrap"
                style={{ left: xOf(day), width: ((months[i + 1] ?? to + 1) - day) * DAY }}
              >
                {/* Se queda a la vista mientras se ve algún día de su mes. */}
                <span className="sticky px-2" style={{ left: NAMES }} data-user-content>
                  {MONTH.format(ms(day))}
                </span>
              </div>
            ))}
            {days.map((day) => (
              <span
                key={day}
                className={`absolute bottom-1 inline-flex justify-center rounded-control py-0.5 tabular-nums ${
                  day === today
                    ? "bg-brand-soft text-on-brand-soft font-bold"
                    : "text-muted-foreground"
                }`}
                style={{ left: xOf(day), width: DAY }}
                data-user-content
              >
                {dateOf(day)}
              </span>
            ))}
          </div>
        </div>
        <div className="flex" style={{ height: items.length * ROW }}>
          <ul
            aria-label={t("tasks")}
            className="bg-card border-border sticky left-0 z-10 shrink-0 border-r"
            style={{ width: NAMES }}
          >
            {rows.map(({ index, key, start: y }) => {
              const item = items[index];
              return item === undefined ? null : (
                <li
                  key={key}
                  aria-setsize={items.length}
                  aria-posinset={index + 1}
                  className="border-border absolute w-full border-b px-3"
                  style={{ top: y, height: ROW }}
                >
                  <GanttTask
                    item={item}
                    // Al llegar con el teclado, que no quede bajo la cabecera, que es fija.
                    className="h-full scroll-mt-14"
                    onFocus={() => setFocused(index)}
                    onBlur={() => setFocused(-1)}
                  />
                </li>
              );
            })}
          </ul>
          <svg
            ref={canvas}
            aria-hidden="true"
            width={width}
            height={items.length * ROW}
            className="block select-none"
            data-gantt=""
            onPointerMove={follow}
            onPointerUp={drop}
            onLostPointerCapture={() => setDrag(null)}
          >
            <defs>
              <marker
                id={arrow}
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="7"
                markerHeight="7"
                orient="auto"
              >
                <path d="M0 0 8 4 0 8Z" className="fill-muted-foreground" />
              </marker>
            </defs>
            {days.map((day) =>
              day === today || weekday(day) % 6 === 0 ? (
                <rect
                  key={day}
                  x={xOf(day)}
                  y={top}
                  width={DAY}
                  height={bottom - top}
                  className={day === today ? "fill-brand-soft" : "fill-background"}
                />
              ) : null,
            )}
            {rows.map(({ key, end }) => (
              <line
                key={key}
                x1={xOf(from)}
                x2={xOf(to + 1)}
                y1={end - 0.5}
                y2={end - 0.5}
                className="stroke-border"
              />
            ))}
            {links.map(({ fromTaskId, toTaskId }) => {
              const [a, b] = [rowOf.get(fromTaskId), rowOf.get(toTaskId)];
              if (a === undefined || b === undefined) return null;
              // Las dos por encima, o las dos por debajo, de lo que se ve.
              const [high, low] = [Math.min(a, b) * ROW, (Math.max(a, b) + 1) * ROW];
              if (low < top || high > bottom) return null;
              const [one, two] = [shownBar(a), shownBar(b)];
              if (one === null || two === null) return null;
              return (
                <path
                  key={`${fromTaskId}-${toTaskId}`}
                  d={linkPath(xOf(one.to + 1) - 2, a, xOf(two.from) + 2, b)}
                  fill="none"
                  strokeWidth="1.5"
                  className="stroke-muted-foreground"
                  markerEnd={`url(#${arrow})`}
                  data-link={`${fromTaskId} ${toTaskId}`}
                />
              );
            })}
            {rows.map(({ index, key, start: y }) => {
              const item = items[index];
              const bar = shownBar(index);
              if (item === undefined || bar === null || bar.to < from || bar.from > to) return null;
              const { id } = item.card;
              // Una barra enorme no se dibuja entera: solo hasta un poco más allá de lo que se ve.
              const x = xOf(Math.max(bar.from, from - 2)) + 2;
              const end = xOf(Math.min(bar.to, to + 2) + 1) - 2;
              const grab = (grip: Drag["grip"]) =>
                onChange === null
                  ? {
                      // Sin poder cambiarla, pulsar también la abre.
                      onPointerDown: (event: ReactPointerEvent) => {
                        origin.current = at(event);
                      },
                      onClick: (event: ReactMouseEvent) => {
                        if (Math.abs(at(event).x - origin.current.x) < 4) open(item);
                      },
                    }
                  : {
                      onPointerDown: (event: ReactPointerEvent) => start(event, id, grip),
                    };
              const settled = item.category === "done" || item.category === "closed";
              return (
                <g key={key} data-bar={id} className={onChange === null ? "" : "touch-none"}>
                  <rect
                    x={x}
                    y={y + 12}
                    width={end - x}
                    height={ROW - 24}
                    rx={6}
                    strokeWidth={target?.card.id === id || drag?.taskId === id ? 3 : 1.5}
                    className={`${
                      isLate(item)
                        ? "fill-destructive-soft stroke-destructive-text"
                        : settled
                          ? "fill-muted stroke-muted-foreground"
                          : "fill-brand-soft stroke-primary"
                    } ${onChange === null ? "" : "cursor-grab"}`}
                    {...grab("move")}
                  />
                  {onChange === null ? null : (
                    <>
                      <rect
                        x={x}
                        y={y + 12}
                        width={EDGE}
                        height={ROW - 24}
                        fill="transparent"
                        className="cursor-ew-resize"
                        data-grip="start"
                        {...grab("start")}
                      />
                      <rect
                        x={end - EDGE}
                        y={y + 12}
                        width={EDGE}
                        height={ROW - 24}
                        fill="transparent"
                        className="cursor-ew-resize"
                        data-grip="due"
                        {...grab("due")}
                      />
                      <circle
                        cx={end + 10}
                        cy={y + ROW / 2}
                        r={5}
                        strokeWidth={8}
                        stroke="transparent"
                        className="fill-primary cursor-crosshair"
                        data-grip="link"
                        {...grab("link")}
                      />
                    </>
                  )}
                </g>
              );
            })}
            {drag?.grip === "link" ? (
              <line
                x1={origin.current.x - first * DAY}
                y1={origin.current.y}
                x2={drag.x - first * DAY}
                y2={drag.y}
                strokeWidth="2"
                strokeDasharray="4 4"
                className="stroke-primary pointer-events-none"
              />
            ) : null}
          </svg>
        </div>
      </div>
    </div>
  );
}

/** De la punta de una barra al principio de otra: recto y en ángulo, y dando la vuelta si va hacia atrás. */
function linkPath(x1: number, row1: number, x2: number, row2: number): string {
  const [y1, y2] = [row1 * ROW + ROW / 2, row2 * ROW + ROW / 2];
  if (x2 - x1 >= 24) {
    const middle = x2 - 14;
    return `M${x1} ${y1}H${middle}V${y2}H${x2}`;
  }
  const between = y1 + (row2 > row1 ? ROW / 2 : -ROW / 2);
  return `M${x1} ${y1}h12V${between}H${x2 - 14}V${y2}H${x2}`;
}
