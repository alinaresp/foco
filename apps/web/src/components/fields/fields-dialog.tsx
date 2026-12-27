"use client";

// Los campos personalizados de un proyecto (FLUJO §23): crearlos, cambiarles el nombre o las opciones y
// borrarlos. Se abre desde las acciones del proyecto, solo para quien gestiona su estructura; `core` lo
// vuelve a comprobar. Quitar un campo o una opción borra valores en las tareas: se pregunta antes.
import type { FieldDef, FieldType } from "@foco/core";
import { FIELD_TYPES } from "@foco/core/field-forms";
import { projectChannel } from "@foco/core/realtime-protocol";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { useTRPC } from "../api/trpc";
import { useChannels } from "../realtime/realtime-provider";
import { useEscape } from "../shell/use-escape";
import { AddLine, EditableLine, smallIconButton } from "../task/line-form";
import { useProblemText } from "../task/problems";
import { UnsavedNotice, UnsavedProvider, useLeave, useUnsaved } from "../task/unsaved";
import { reasonOf } from "../task/use-task";
import { Button } from "../ui/button";
import { closeModal } from "../ui/exit";
import { TextField } from "../ui/text-field";
import { useFocusReturn } from "../ui/use-focus-return";
import { sheetClass, useModal } from "../ui/use-modal";

const KEEP_BELOW = () => {};
type Send = () => Promise<unknown>;
type SaveChange = (send: Send) => Promise<string | null>;

export function FieldsDialog(props: { projectId: string; name: string; onClose: () => void }) {
  return (
    <UnsavedProvider>
      <Dialog {...props} />
    </UnsavedProvider>
  );
}

function Dialog({
  projectId,
  name,
  onClose,
}: {
  projectId: string;
  name: string;
  onClose: () => void;
}) {
  const t = useTranslations("fields");
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const id = useId();
  const dialog = useModal(onClose);
  // Escape lo cierra el navegador; aquí solo se evita que cierre también el cajón de debajo.
  useEscape(id, KEEP_BELOW);
  // Con algo escrito y sin guardar, cerrar pregunta antes, también con Escape.
  const guard = useLeave();
  const close = useCallback(() => guard(() => closeModal(dialog.current)), [dialog, guard]);
  useEffect(() => {
    const element = dialog.current;
    if (element === null) return;
    const cancelled = (event: Event) => {
      let closing = true;
      let asking = true;
      guard(() => {
        asking = false;
        // Si no había nada que preguntar, lo cierra el navegador.
        if (!closing) closeModal(element);
      });
      closing = false;
      if (asking) event.preventDefault();
    };
    element.addEventListener("cancel", cancelled);
    return () => element.removeEventListener("cancel", cancelled);
  }, [dialog, guard]);
  const { data, isError, isFetching, refetch } = useQuery({
    ...trpc.fields.list.queryOptions({ projectId }),
    staleTime: 0,
    gcTime: 0,
  });

  // Otra persona puede cambiarlos con esto abierto: no se borra uno con el nombre que tenía antes.
  useChannels([projectChannel(projectId)], {
    event: ({ type }) => {
      if (type.startsWith("field.") || type.startsWith("project.")) void refetch();
    },
    resync: () => void refetch(),
    lost: () => void refetch(),
  });

  const save: SaveChange = async (send) => {
    let reason: string | null = null;
    try {
      await send();
    } catch (error) {
      reason = reasonOf(error);
    }
    // También la lista de detrás, que los muestra como columnas.
    await Promise.all([refetch(), queryClient.invalidateQueries(trpc.tasks.pathFilter())]);
    return reason === "gone" ? "field_gone" : reason;
  };

  return (
    <dialog ref={dialog} aria-labelledby={`${id}-titulo`} className={sheetClass}>
      <div className="flex flex-col gap-4">
        <UnsavedNotice text={t("unsaved")} />
        <h2 id={`${id}-titulo`} className="text-lg font-semibold wrap-anywhere">
          {t("dialogTitle", { name })}
        </h2>
        {data === undefined ? (
          isError && !isFetching ? (
            <>
              <FormMessage kind="error">{t("loadFailed")}</FormMessage>
              <Button className="self-start" onClick={() => void refetch()}>
                {t("retry")}
              </Button>
            </>
          ) : (
            <p className="text-muted-foreground">{t("loading")}</p>
          )
        ) : (
          <>
            <FieldList
              fields={data.fields}
              manage={data.allowed.manage}
              save={save}
              headingId={`${id}-lista`}
            />
            {data.allowed.manage ? <NewField projectId={projectId} save={save} /> : null}
          </>
        )}
        <Button variant="ghost" className="self-start" onClick={close}>
          {t("close")}
        </Button>
      </div>
    </dialog>
  );
}

type Removal = { fieldId: string; optionId: string | null };
/** Lo que se pregunta si se borra, con el nombre que se enseñó. */
type Asked = Removal & { name: string };

function FieldList({
  fields,
  manage,
  save,
  headingId,
}: {
  fields: readonly FieldDef[];
  /** Si no, solo se ven: el proyecto pudo archivarse con esto a punto de abrirse. */
  manage: boolean;
  save: SaveChange;
  headingId: string;
}) {
  const t = useTranslations("fields");
  const trpc = useTRPC();
  const problemText = useProblemText();
  const update = useMutation(trpc.fields.update.mutationOptions());
  const remove = useMutation(trpc.fields.delete.mutationOptions());
  const [asking, setAsking] = useState<Asked | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const focus = useFocusReturn(fields);
  const buttonId = ({ fieldId, optionId }: Removal) => `${headingId}-${optionId ?? fieldId}`;

  // Si entretanto cambia de nombre o deja de estar, lo que se preguntaba ya no es eso.
  const field = fields.find((other) => other.fieldId === asking?.fieldId);
  const named =
    asking === null || asking.optionId === null
      ? field?.name
      : field?.options.find((option) => option.optionId === asking.optionId)?.name;
  const stale = asking !== null && !busy && named !== asking.name;
  useEffect(() => {
    if (!stale) return;
    focus.done(headingId);
    setAsking(null);
  }, [focus, headingId, stale]);

  async function confirm({ fieldId, optionId, name }: Asked) {
    if (busy) return;
    setBusy(true);
    setError(null);
    focus.done(headingId);
    const reason = await save(() =>
      optionId === null
        ? remove.mutateAsync({ fieldId, name })
        : update.mutateAsync({ fieldId, removeOptions: [{ optionId, name }] }),
    );
    setBusy(false);
    setAsking(null);
    if (reason !== null) setError(problemText(reason));
  }

  /** El botón de quitar o, tras pulsarlo, la pregunta. */
  const removal = (target: Removal, name: string) => ({
    button: !manage ? null : (
      <button
        id={buttonId(target)}
        type="button"
        className={smallIconButton}
        aria-label={t(target.optionId === null ? "removeField" : "removeOption", { name })}
        onClick={() => {
          setError(null);
          setAsking({ ...target, name });
        }}
      >
        <Trash2 aria-hidden="true" className="size-4" />
      </button>
    ),
    question:
      manage && asking !== null && !stale && buttonId(asking) === buttonId(target) ? (
        <Confirm
          text={t(target.optionId === null ? "confirmField" : "confirmOption", { name })}
          busy={busy}
          onYes={() => void confirm(asking)}
          onNo={() => {
            focus.cancelled(buttonId(target));
            setAsking(null);
          }}
        />
      ) : null,
  });

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h3 id={headingId} tabIndex={-1} className="font-semibold">
        {t("listTitle")}
      </h3>
      <div aria-live="polite">
        {error === null ? null : <FormMessage kind="error">{error}</FormMessage>}
      </div>
      {fields.length === 0 ? <p className="text-muted-foreground">{t("empty")}</p> : null}
      <ul className="flex flex-col gap-3">
        {fields.map((field) => {
          const { fieldId } = field;
          const own = removal({ fieldId, optionId: null }, field.name);
          return (
            <li key={fieldId} className="border-border flex flex-col gap-1 border-b pb-3">
              <EditableLine
                value={field.name}
                label={t("name")}
                editLabel={t("renameField", { name: field.name })}
                invalid={t("nameInvalid")}
                enabled={manage}
                onSave={(name) => save(() => update.mutateAsync({ fieldId, name }))}
                actions={own.button}
              >
                <p className="font-semibold wrap-anywhere" dir="auto" data-user-content>
                  {field.name}
                </p>
                <p className="text-muted-foreground text-sm">{t(`types.${field.type}`)}</p>
              </EditableLine>
              {own.question}
              {field.type === "select" ? (
                <>
                  <ul
                    aria-label={t("optionsOf", { name: field.name })}
                    className="flex flex-col pl-4"
                  >
                    {field.options.map(({ optionId, name }) => {
                      const option = removal({ fieldId, optionId }, name);
                      return (
                        <li key={optionId} className="flex flex-col gap-1">
                          <EditableLine
                            value={name}
                            label={t("optionName")}
                            editLabel={t("renameOption", { name })}
                            invalid={t("nameInvalid")}
                            enabled={manage}
                            onSave={(next) =>
                              save(() =>
                                update.mutateAsync({
                                  fieldId,
                                  renameOptions: [{ optionId, name: next }],
                                }),
                              )
                            }
                            actions={field.options.length === 1 ? null : option.button}
                          >
                            <p
                              className="py-2.5 text-sm wrap-anywhere"
                              dir="auto"
                              data-user-content
                            >
                              {name}
                            </p>
                          </EditableLine>
                          {option.question}
                        </li>
                      );
                    })}
                  </ul>
                  {manage ? (
                    <div className="flex flex-col pl-4">
                      <AddLine
                        trigger={t("addOption")}
                        triggerLabel={t("addOptionTo", { name: field.name })}
                        label={t("optionName")}
                        invalid={t("nameInvalid")}
                        keepOpen
                        onSave={(name) =>
                          save(() => update.mutateAsync({ fieldId, addOptions: [name] }))
                        }
                      />
                    </div>
                  ) : null}
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Confirm({
  text,
  busy,
  onYes,
  onNo,
}: {
  text: string;
  busy: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  const t = useTranslations("fields");
  const id = useId();
  const keep = useRef<HTMLButtonElement>(null);
  // El foco va a lo que no quita nada.
  useEffect(() => keep.current?.focus(), []);
  return (
    <div className="flex flex-col gap-2 pb-2">
      <p id={id} className="text-sm wrap-anywhere">
        {text}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="destructive" aria-disabled={busy} onClick={onYes}>
          {t("removeYes")}
        </Button>
        <Button ref={keep} variant="secondary" aria-describedby={id} onClick={onNo}>
          {t("keep")}
        </Button>
      </div>
    </div>
  );
}

const PROBLEM_AT: Record<string, "name" | "options"> = {
  name_invalid: "name",
  field_exists: "name",
  option_invalid: "options",
  option_exists: "options",
  options_required: "options",
  options_limit: "options",
};

function NewField({ projectId, save }: { projectId: string; save: SaveChange }) {
  const t = useTranslations("fields");
  const trpc = useTRPC();
  const problemText = useProblemText();
  const id = useId();
  const create = useMutation(trpc.fields.create.mutationOptions());
  const [name, setName] = useState("");
  const [type, setType] = useState<FieldType>("text");
  const [options, setOptions] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useUnsaved(name !== "" || options !== "");
  const at = problem === null ? null : (PROBLEM_AT[problem] ?? "form");
  const text = problem === null ? undefined : problemText(problem, t("nameInvalid"));
  const optionsError = at === "options" ? `${id}-opciones-error` : undefined;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const reason = await save(() =>
      create.mutateAsync({
        projectId,
        name,
        type,
        ...(type === "select"
          ? { options: options.split("\n").filter((line) => line.trim() !== "") }
          : {}),
      }),
    );
    setBusy(false);
    setProblem(reason);
    const wrong = reason === null ? "name" : (PROBLEM_AT[reason] ?? "name");
    document.getElementById(`${id}-${wrong === "options" ? "opciones" : "nombre"}`)?.focus();
    if (reason !== null) return;
    setName("");
    setOptions("");
  }

  return (
    <form
      method="post"
      noValidate
      onSubmit={submit}
      aria-labelledby={`${id}-titulo`}
      className="flex flex-col gap-2"
    >
      <h3 id={`${id}-titulo`} className="font-semibold">
        {t("newTitle")}
      </h3>
      <TextField
        id={`${id}-nombre`}
        label={t("name")}
        autoComplete="off"
        dir="auto"
        readOnly={busy}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          setProblem(null);
        }}
        error={at === "name" ? text : undefined}
      />
      <label htmlFor={`${id}-tipo`} className="text-sm font-semibold">
        {t("type")}
      </label>
      <select
        id={`${id}-tipo`}
        className="border-input bg-card min-h-12 rounded-control border px-3"
        value={type}
        onChange={(event) => {
          setType(FIELD_TYPES.find((one) => one === event.target.value) ?? "text");
          setProblem(null);
        }}
      >
        {FIELD_TYPES.map((one) => (
          <option key={one} value={one}>
            {t(`types.${one}`)}
          </option>
        ))}
      </select>
      {type === "select" ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-opciones`} className="text-sm font-semibold">
            {t("options")}
          </label>
          <textarea
            id={`${id}-opciones`}
            rows={4}
            dir="auto"
            readOnly={busy}
            value={options}
            aria-invalid={optionsError === undefined ? undefined : true}
            aria-describedby={optionsError}
            onChange={(event) => {
              setOptions(event.target.value);
              setProblem(null);
            }}
            className="border-input bg-card aria-invalid:border-destructive rounded-control border px-3 py-2"
          />
          {optionsError === undefined ? null : (
            <div id={optionsError}>
              <FormMessage kind="error">{text}</FormMessage>
            </div>
          )}
        </div>
      ) : null}
      {at === "form" ? <FormMessage kind="error">{text}</FormMessage> : null}
      <Button type="submit" className="self-start" aria-disabled={busy}>
        {t(busy ? "creating" : "create")}
      </Button>
    </form>
  );
}
