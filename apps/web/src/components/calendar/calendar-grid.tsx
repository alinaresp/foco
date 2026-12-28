"use client";

// La rejilla del calendario (FLUJO §24), con FullCalendar y sin ninguno de sus temas: las clases son las
// del sistema de diseño. Cada tarea va el día que vence, aunque tenga hora. Es un enlace, y se arrastra
// a otro día si quien mira puede escribir. Lo que se suelta solo dice qué tarea y qué día.
import type { TaskCard } from "@foco/core";
import FullCalendar, { type EventApi, type EventDisplayInfo } from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import interactionPlugin from "@fullcalendar/react/interaction";
import "@fullcalendar/react/skeleton.css";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useRef } from "react";
import type { Scale } from "./range";
import { CalendarTask } from "./calendar-task";

const PLUGINS = [dayGridPlugin, interactionPlugin];
/** Tareas de un día antes de «y N más». */
const PER_DAY = 3;

export interface CalendarItem {
  card: TaskCard;
  /** Dónde se ve: donde se acaba de soltar, o donde vence. */
  day: string;
  category: string | null;
}

export default function CalendarGrid({
  scale,
  day,
  today,
  items,
  onMove,
}: {
  scale: Scale;
  day: string;
  today: string;
  items: readonly CalendarItem[];
  /** `null` si quien mira no puede escribir: nada se arrastra. */
  onMove: ((card: TaskCard, day: string) => void) | null;
}) {
  const t = useTranslations("calendar");
  const events = useMemo(
    () =>
      items.map((item, order) => ({
        id: item.card.id,
        title: item.card.title,
        start: item.day,
        allDay: true,
        order,
        item,
      })),
    [items],
  );
  /** Soltar no es pulsar: el clic que llega justo después no abre la tarea. */
  const dropped = useRef(false);
  const content = ({ event }: EventDisplayInfo) => (
    <CalendarTask
      item={event.extendedProps["item"] as CalendarItem}
      onClick={(click) => {
        if (dropped.current) click.preventDefault();
      }}
    />
  );
  const drop = ({ event }: { event: EventApi }) => {
    const { card } = event.extendedProps["item"] as CalendarItem;
    onMove?.(card, event.startStr.slice(0, 10));
  };
  return (
    <FullCalendar
      // Otro mes u otra semana es otra rejilla: empieza ya en su sitio.
      key={`${scale}-${day}`}
      plugins={PLUGINS}
      locale="es"
      timeZone="UTC"
      weekNumberCalculation="ISO"
      // El nombre de cada fila para un lector de pantalla: FullCalendar le pone el número detrás.
      weekTextLong={t("weekNumber", { number: "" }).trim()}
      now={today}
      initialDate={day}
      initialView={scale === "month" ? "dayGridMonth" : "dayGridWeek"}
      headerToolbar={false}
      height="auto"
      events={events}
      eventOrder="order"
      eventStartEditable={onMove !== null}
      eventLongPressDelay={400}
      eventInteractive={false}
      eventContent={content}
      eventDragStart={() => {
        dropped.current = true;
      }}
      eventDragStop={() => {
        setTimeout(() => {
          dropped.current = false;
        });
      }}
      eventDrop={drop}
      // Si el tablero se relee a mitad del arrastre, FullCalendar cree que se suelta en otro calendario.
      eventReceive={drop}
      dayMaxEvents={scale === "month" ? PER_DAY : false}
      moreLinkContent={({ num }) => t("more", { count: num })}
      moreLinkHint={(num) => t("more", { count: num })}
      closeHint={t("close")}
      popoverCloseContent={() => <X aria-hidden="true" className="size-5" />}
      dayHeaderContent={({ text }) => <span data-user-content>{text}</span>}
      dayCellTopContent={({ text }) => <span data-user-content>{text}</span>}
      viewClass="rounded-surface border border-border bg-card text-sm"
      dayHeaderClass="border border-border"
      dayHeaderInnerClass="px-2 py-2 text-muted-foreground font-semibold"
      dayHeaderDividerClass="border-t border-border"
      dayRowClass="border border-border"
      dayCellClass={({ isToday, isOther }) =>
        `border border-border ${isToday ? "bg-brand-soft" : isOther ? "bg-background" : ""}`
      }
      dayCellTopInnerClass={({ isToday }) =>
        `px-2 py-1 ${isToday ? "font-bold text-on-brand-soft" : "text-muted-foreground"}`
      }
      dayCellTopClass="min-h-1"
      dayCellBottomClass={scale === "month" ? "min-h-6" : "min-h-40"}
      rowEventClass="mx-1 mb-1"
      rowMoreLinkClass="mx-1 mb-1 rounded-control hover:bg-muted"
      rowMoreLinkInnerClass="inline-flex min-h-7 items-center px-2 text-link pointer-coarse:min-h-11"
      popoverClass="z-30 min-w-64 rounded-surface border border-border bg-card text-sm"
      popoverCloseClass="absolute end-0 top-0 inline-flex size-11 items-center justify-center"
    />
  );
}
