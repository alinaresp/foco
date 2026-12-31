"use client";

// Elegir varios de una lista (asignados, tags): un botón que despliega casillas, con un filtro
// cuando son muchas. Cada casilla se guarda al marcarla.
import { ChevronDown, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { TextField } from "../ui/text-field";
import { useFocusReturn } from "../ui/use-focus-return";
import { EditableLine, smallIconButton } from "./line-form";

const FILTER_FROM = 8;

export interface PickOption {
  id: string;
  name: string;
  hint?: string;
  /** El nombre sale del catálogo, no de un usuario. */
  fixed?: boolean;
}

/** Sin tildes ni mayúsculas, para buscar. */
export const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** Lo que necesita la pregunta antes de borrar una. */
export interface PickRemoval {
  option: PickOption;
  busy: boolean;
  /** `uses`: en cuántos sitios se dijo que está. */
  onYes: (uses: number) => void;
  onNo: () => void;
}

export function CheckPicker({
  trigger,
  legend,
  empty,
  options,
  selected,
  onToggle,
  max = Number.POSITIVE_INFINITY,
  rename,
  remove,
  children = null,
}: {
  trigger: string;
  legend: string;
  empty: string;
  options: readonly PickOption[];
  selected: ReadonlySet<string>;
  onToggle: (id: string, on: boolean) => void;
  /** Cuántos se pueden elegir a la vez. */
  max?: number;
  /** Si las opciones se pueden renombrar aquí mismo, cada una lleva su botón. */
  rename?: {
    label: string;
    editLabel: (name: string) => string;
    invalid: string;
    onSave: (id: string, name: string) => Promise<string | null>;
  };
  /** Si además se pueden borrar del todo, cada una lleva su papelera, que pregunta antes. */
  remove?: {
    label: (name: string) => string;
    question: (props: PickRemoval) => ReactNode;
    /** Lo que se dice si le cambian el nombre con la pregunta abierta. */
    renamed: string;
    /** El texto de por qué no se ha borrado, o `null`. */
    onRemove: (id: string, name: string, uses: number) => Promise<string | null>;
  };
  children?: ReactNode;
}) {
  const t = useTranslations("task");
  const id = useId();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const full = selected.size >= max;
  // Si dejan de ser muchas, el filtro se va, y lo escrito en él ya no puede esconder nada.
  const many = options.length > FILTER_FROM;
  const wanted = many ? plain(filter.trim()) : "";
  const fits = (option: Pick<PickOption, "name" | "hint">) =>
    wanted === "" ||
    plain(option.name).includes(wanted) ||
    plain(option.hint ?? "").includes(wanted);
  const shown = options.filter(fits);
  const filterId = `${id}-filtro`;
  /** La que se renombró a algo que no encaja en el filtro: su fila se irá al releer, que puede tardar o
   * fallar la primera vez. */
  const leaving = useRef<string | null>(null);
  useEffect(() => {
    if (leaving.current === null || shown.some((option) => option.id === leaving.current)) return;
    leaving.current = null;
    if (document.activeElement === document.body) document.getElementById(filterId)?.focus();
  });

  /** La que se pregunta si se borra, con el nombre que se enseñó. */
  const [asking, setAsking] = useState<PickOption | null>(null);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const focus = useFocusReturn(options);
  const triggerId = `${id}-abrir`;
  // Si entretanto cambia de nombre, deja de estar o ya no se puede borrar, lo que se preguntaba ya no es eso.
  const nowNamed = options.find((option) => option.id === asking?.id)?.name;
  const stale = asking !== null && !removing && (remove === undefined || nowNamed !== asking.name);
  const renamed = stale && nowNamed !== undefined ? remove?.renamed : undefined;
  useEffect(() => {
    if (!stale) return;
    focus.done(filterId, triggerId);
    setAsking(null);
    if (renamed !== undefined) setError(renamed);
  }, [filterId, focus, renamed, stale, triggerId]);

  async function confirm(option: PickOption, uses: number) {
    if (removing || remove === undefined) return;
    setRemoving(true);
    setError(null);
    focus.done(filterId, triggerId);
    const problem = await remove.onRemove(option.id, option.name, uses);
    // Otra vez: una tecla mientras se borraba cuenta como seguir con otra cosa.
    focus.done(filterId, triggerId);
    setRemoving(false);
    setAsking(null);
    setError(problem);
  }

  async function save(option: PickOption, name: string): Promise<string | null> {
    leaving.current = fits({ ...option, name }) ? null : option.id;
    const problem = (await rename?.onSave(option.id, name)) ?? null;
    if (problem !== null) leaving.current = null;
    return problem;
  }
  return (
    <div className="flex flex-col gap-2">
      <button
        id={triggerId}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen(!open);
          // Al volver a abrirla, no se pregunta sola.
          if (!removing) setAsking(null);
          setError(null);
        }}
        className="text-link hover:bg-muted -ml-2 inline-flex min-h-11 items-center gap-1 self-start rounded-control px-2 text-sm font-semibold"
      >
        {trigger}
        <ChevronDown
          aria-hidden="true"
          className={`size-4 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open ? (
        <div
          id={id}
          className="appear border-border flex flex-col gap-2 rounded-surface border p-3"
        >
          {many ? (
            <TextField
              id={filterId}
              label={t("filter")}
              autoComplete="off"
              value={filter}
              onChange={(event) => {
                leaving.current = null;
                // Ya está con otra cosa: la pregunta no vuelve sola con su fila.
                if (!removing) setAsking(null);
                setFilter(event.target.value);
              }}
            />
          ) : null}
          {remove === undefined ? null : (
            <div aria-live="polite">
              {error === null ? null : <FormMessage kind="error">{error}</FormMessage>}
            </div>
          )}
          {full ? <p className="text-sm">{t("pickLimit", { max })}</p> : null}
          <fieldset className="flex max-h-64 flex-col overflow-y-auto">
            <legend className="sr-only">{legend}</legend>
            {shown.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                {options.length === 0 ? empty : t("noMatches")}
              </p>
            ) : null}
            {shown.map((option) => {
              const choice = (
                <label
                  key={option.id}
                  className="hover:bg-muted flex min-h-11 items-center gap-3 rounded-control px-2"
                >
                  <input
                    type="checkbox"
                    className="size-5 shrink-0"
                    checked={selected.has(option.id)}
                    disabled={full && !selected.has(option.id)}
                    onChange={(event) => onToggle(option.id, event.target.checked)}
                  />
                  <span
                    className="min-w-0 wrap-anywhere"
                    dir="auto"
                    data-user-content={option.fixed === true ? undefined : true}
                  >
                    {option.name}
                  </span>
                  {option.hint === undefined ? null : (
                    <span className="text-muted-foreground truncate text-sm" data-user-content>
                      {option.hint}
                    </span>
                  )}
                </label>
              );
              return rename === undefined ? (
                choice
              ) : (
                <div key={option.id} className="flex flex-col">
                  <EditableLine
                    value={option.name}
                    label={rename.label}
                    editLabel={rename.editLabel(option.name)}
                    invalid={rename.invalid}
                    enabled
                    onSave={(name) => save(option, name)}
                    actions={
                      remove === undefined ? null : (
                        <button
                          id={`${id}-borrar-${option.id}`}
                          type="button"
                          className={smallIconButton}
                          aria-label={remove.label(option.name)}
                          onClick={() => {
                            if (removing) return;
                            setError(null);
                            setAsking(option);
                          }}
                        >
                          <Trash2 aria-hidden="true" className="size-4" />
                        </button>
                      )
                    }
                  >
                    {choice}
                  </EditableLine>
                  {remove !== undefined && asking?.id === option.id && !stale
                    ? remove.question({
                        option: asking,
                        busy: removing,
                        onYes: (uses) => void confirm(asking, uses),
                        onNo: () => {
                          // Mientras se renombra, su botón no está.
                          focus.cancelled(`${id}-borrar-${option.id}`, filterId, triggerId);
                          setAsking(null);
                        },
                      })
                    : null}
                </div>
              );
            })}
          </fieldset>
          {children}
        </div>
      ) : null}
    </div>
  );
}
