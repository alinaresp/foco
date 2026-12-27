"use client";

// Un área de texto que sugiere a quién mencionar al escribir `@` (FLUJO §18): solo quien puede comentar
// en la tarea, que lo dice la API. Con flechas se elige, Intro o Tab la ponen y Escape cierra la lista
// sin cerrar el formulario; con el dedo o el ratón, se toca. La elegida se anuncia.
import { canMentionAt } from "@foco/core/mentioned-handles";
import { typedMention } from "@foco/core/mentions";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTRPC } from "../api/trpc";
import { Avatar } from "../settings/avatar";
import { plain } from "./check-picker";

const MAX_SHOWN = 6;

export function MentionArea({
  taskId,
  id,
  area,
  value,
  readOnly,
  hidden,
  invalid,
  describedBy,
  onChange,
}: {
  taskId: string;
  id: string;
  area: RefObject<HTMLTextAreaElement | null>;
  value: string;
  readOnly: boolean;
  hidden: boolean;
  invalid: boolean;
  describedBy: string | undefined;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("task.comments");
  const trpc = useTRPC();
  /** Lo escrito tras la `@` que hay justo antes del cursor. */
  const [typed, setTyped] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const caret = useRef<number | null>(null);
  const { data: people = [] } = useQuery({
    ...trpc.tasks.people.queryOptions({ taskId }),
    enabled: typed !== null,
  });
  const wanted = plain(typed ?? "");
  const shown =
    typed === null || hidden || readOnly
      ? []
      : people
          .filter(
            (person) =>
              person.mentionable &&
              (person.handle.startsWith(wanted) || plain(person.name).includes(wanted)),
          )
          .slice(0, MAX_SHOWN);
  const chosen = shown[Math.min(active, shown.length - 1)];

  // Al poner una mención, el cursor va detrás de ella y no al final del texto.
  useLayoutEffect(() => {
    if (caret.current === null) return;
    area.current?.focus();
    area.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [area, value]);

  function look() {
    const element = area.current;
    if (element === null) return;
    const { selectionStart: start, selectionEnd: end } = element;
    const before = start === end ? typedMention(element.value.slice(0, start)) : null;
    const next = before !== null && canMentionAt(element.value, start, before) ? before : null;
    if (next !== typed) setActive(0);
    setTyped(next);
  }

  function insert(handle: string) {
    const element = area.current;
    if (element === null || typed === null) return;
    const end = element.selectionStart;
    const before = `${value.slice(0, end - typed.length)}${handle} `;
    caret.current = before.length;
    setTyped(null);
    // El handle entero, aunque el cursor estuviera en medio.
    onChange(before + value.slice(end).replace(/^[a-z0-9_]* ?/i, ""));
  }

  function onKeyDown(event: KeyboardEvent) {
    if (chosen === undefined || event.nativeEvent.isComposing) return;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step !== 0) {
      event.preventDefault();
      setActive((shown.indexOf(chosen) + step + shown.length) % shown.length);
    } else if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
      event.preventDefault();
      insert(chosen.handle);
    }
  }

  // Escape, en el propio campo: el formulario y el panel escuchan más arriba, y React, después de ellos.
  const open = shown.length > 0;
  useEffect(() => {
    const element = area.current;
    if (!open || element === null) return;
    const close = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setTyped(null);
    };
    element.addEventListener("keydown", close);
    return () => element.removeEventListener("keydown", close);
  }, [area, open]);

  return (
    <div className="flex flex-col gap-1">
      <textarea
        ref={area}
        id={id}
        rows={3}
        dir="auto"
        hidden={hidden}
        value={value}
        readOnly={readOnly}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(event) => {
          onChange(event.target.value);
          look();
        }}
        onSelect={look}
        onKeyDown={onKeyDown}
        onBlur={() => setTyped(null)}
        className="border-input bg-card min-h-24 w-full rounded-control border p-3"
      />
      <output className="sr-only">
        {chosen === undefined
          ? null
          : t("suggestion", {
              name: chosen.name,
              position: shown.indexOf(chosen) + 1,
              count: shown.length,
            })}
      </output>
      {shown.length === 0 ? null : (
        <ul
          aria-label={t("mention")}
          className="border-border bg-card flex flex-col rounded-surface border p-1"
        >
          {shown.map((person) => (
            <li key={person.userId}>
              <button
                type="button"
                // El foco sigue en el texto, y desde él se elige: tocar una sugerencia no lo quita.
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => insert(person.handle)}
                data-chosen={person === chosen}
                className="data-[chosen=true]:bg-brand-soft hover:bg-muted flex min-h-11 w-full items-center gap-2 rounded-control px-2 text-left text-sm"
              >
                <Avatar name={person.name} image={person.image} size="small" />
                <span className="min-w-0 truncate font-semibold" dir="auto" data-user-content>
                  {person.name}
                </span>
                <span className="text-muted-foreground truncate" data-user-content>
                  {`@${person.handle}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
