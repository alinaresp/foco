"use client";

// «Compartir» un proyecto o una tarea (FLUJO §17): invitar por email con un nivel, y la lista de quién
// tiene acceso como invitado, con sus invitaciones pendientes, para revocarlo. Solo se ofrece a quien
// administra personas; `core` lo vuelve a comprobar. El acceso que llega por el proyecto o por la tarea
// padre se ve, pero se revoca allí.
import type { AccessList } from "@foco/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { apiError } from "../api/errors";
import { useTRPC } from "../api/trpc";
import { Avatar } from "../settings/avatar";
import { useEscape } from "../shell/use-escape";
import { Button } from "../ui/button";
import { closeModal } from "../ui/exit";
import { TextField } from "../ui/text-field";
import { useFocusReturn } from "../ui/use-focus-return";
import { sheetClass, useModal } from "../ui/use-modal";

const LEVELS = ["view", "comment", "edit"] as const;
type Level = (typeof LEVELS)[number];
const KEEP_BELOW = () => {};
type Notice = { kind: "info" | "error"; text: string };

/** Lo que `core` contesta al invitar, con su texto; lo demás es un fallo. */
const REASONS: Record<string, "alreadyTeam" | "alreadyGranted" | "alreadyInvited"> = {
  already_member: "alreadyTeam",
  already_granted: "alreadyGranted",
  invitation_pending: "alreadyInvited",
};

export function ShareDialog({
  resource,
  name,
  onClose,
}: {
  resource: { resourceType: "project" | "task"; resourceId: string };
  /** El nombre del proyecto o la clave de la tarea. */
  name: string;
  onClose: () => void;
}) {
  const t = useTranslations("share");
  const trpc = useTRPC();
  const id = useId();
  const dialog = useModal(onClose);
  // Escape lo cierra el navegador; aquí solo se evita que cierre también el cajón de debajo.
  useEscape(id, KEEP_BELOW);
  const { data, isError, isFetching, refetch } = useQuery({
    ...trpc.grants.list.queryOptions(resource),
    // Los accesos pueden haber cambiado desde la última vez que se abrió.
    staleTime: 0,
    gcTime: 0,
  });
  const invite = useMutation(trpc.invitations.create.mutationOptions());
  const revoke = useMutation(trpc.grants.revoke.mutationOptions());
  const cancel = useMutation(trpc.invitations.cancel.mutationOptions());
  const busy = invite.isPending || revoke.isPending || cancel.isPending;
  const focus = useFocusReturn(data);
  const [email, setEmail] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [level, setLevel] = useState<Level>("view");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const keep = useRef<HTMLButtonElement>(null);
  // Al pedir confirmación, el foco va a lo que no quita nada.
  useEffect(() => {
    if (confirming !== null) keep.current?.focus();
  }, [confirming]);
  // Y al llegar la lista, al email.
  const ready = data !== undefined;
  useEffect(() => {
    if (ready) dialog.current?.querySelector<HTMLElement>("input[type='email']")?.focus();
  }, [dialog, ready]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || data === undefined) return;
    setNotice(null);
    setInvalid(false);
    const sent = email.trim();
    try {
      const result = await invite.mutateAsync({
        workspaceId: data.workspaceId,
        email: sent,
        role: "guest",
        grant: { ...resource, level },
      });
      setNotice(
        result.outcome === "granted"
          ? { kind: "info", text: t("granted", { email: sent }) }
          : result.emailSent
            ? { kind: "info", text: t("invited", { email: sent }) }
            : { kind: "error", text: t("invitedNoEmail", { email: sent }) },
      );
      setEmail("");
    } catch (error) {
      const { reason } = apiError(error);
      const known = reason === undefined ? undefined : REASONS[reason];
      if (reason === "email_invalid") setInvalid(true);
      else if (known !== undefined) setNotice({ kind: "info", text: t(known, { email: sent }) });
      else setNotice({ kind: "error", text: t("failed") });
    }
    void refetch();
  }

  async function take(action: () => Promise<unknown>, done: string) {
    setNotice(null);
    setConfirming(null);
    focus.done(`${id}-accesos`);
    try {
      await action();
      setNotice({ kind: "info", text: done });
    } catch {
      setNotice({ kind: "error", text: t("failed") });
    }
    void refetch();
  }

  return (
    <dialog ref={dialog} aria-labelledby={`${id}-titulo`} className={sheetClass}>
      <div className="flex flex-col gap-4">
        <h2 id={`${id}-titulo`} className="text-lg font-semibold wrap-anywhere">
          {t("title", { name })}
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
            {data.open ? (
              <form method="post" noValidate onSubmit={submit} className="flex flex-col gap-3">
                <TextField
                  id={`${id}-email`}
                  type="email"
                  label={t("email")}
                  autoComplete="off"
                  value={email}
                  readOnly={invite.isPending}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setInvalid(false);
                  }}
                  error={invalid ? t("emailInvalid") : undefined}
                />
                <fieldset className="flex flex-wrap gap-x-4">
                  <legend className="text-sm font-semibold">{t("level")}</legend>
                  {LEVELS.map((option) => (
                    <label key={option} className="flex min-h-11 items-center gap-2">
                      <input
                        type="radio"
                        name="nivel"
                        value={option}
                        checked={level === option}
                        onChange={() => setLevel(option)}
                        className="size-5"
                      />
                      {t(`levels.${option}`)}
                    </label>
                  ))}
                </fieldset>
                <Button type="submit" className="self-start" aria-disabled={busy}>
                  {invite.isPending ? t("sending") : t("submit")}
                </Button>
              </form>
            ) : (
              <p className="text-muted-foreground">{t("closed")}</p>
            )}
            <div aria-live="polite">
              {notice === null ? null : <FormMessage kind={notice.kind}>{notice.text}</FormMessage>}
              {isError && !isFetching ? <FormMessage kind="error">{t("stale")}</FormMessage> : null}
            </div>
            {isError ? (
              <Button className="self-start" onClick={() => void refetch()}>
                {t("retry")}
              </Button>
            ) : null}
            <section aria-labelledby={`${id}-accesos`} className="flex flex-col gap-2">
              <h3 id={`${id}-accesos`} tabIndex={-1} className="font-semibold">
                {t("listTitle")}
              </h3>
              <Accesses
                list={data}
                busy={busy}
                confirming={confirming}
                keep={keep}
                buttonId={(key) => `${id}-revocar-${key}`}
                onAsk={setConfirming}
                onKeep={(key) => {
                  focus.cancelled(`${id}-revocar-${key}`);
                  setConfirming(null);
                }}
                onRevoke={(person) =>
                  void take(
                    () => revoke.mutateAsync({ ...resource, userId: person.userId }),
                    t("revoked", { name: person.name }),
                  )
                }
                onCancel={(invitation) =>
                  void take(
                    () =>
                      cancel.mutateAsync({
                        workspaceId: data.workspaceId,
                        invitationId: invitation.invitationId,
                      }),
                    t("canceled", { email: invitation.email }),
                  )
                }
              />
            </section>
          </>
        )}
        <Button variant="ghost" className="self-start" onClick={() => closeModal(dialog.current)}>
          {t("close")}
        </Button>
      </div>
    </dialog>
  );
}

function Accesses({
  list,
  busy,
  confirming,
  keep,
  buttonId,
  onAsk,
  onKeep,
  onRevoke,
  onCancel,
}: {
  list: AccessList;
  busy: boolean;
  confirming: string | null;
  keep: React.RefObject<HTMLButtonElement | null>;
  buttonId: (key: string) => string;
  onAsk: (key: string) => void;
  onKeep: (key: string) => void;
  onRevoke: (person: AccessList["people"][number]) => void;
  onCancel: (invitation: AccessList["invitations"][number]) => void;
}) {
  const t = useTranslations("share");
  if (list.people.length === 0 && list.invitations.length === 0) {
    return <p className="text-muted-foreground">{t("empty")}</p>;
  }
  const row = "border-border flex flex-wrap items-center gap-2 border-b pb-2";
  return (
    <ul className="flex flex-col gap-2">
      {list.people.map((person) => (
        <li key={`${person.userId}:${person.via}`} className={row}>
          <Avatar name={person.name} image={person.image} />
          <div className="flex min-w-40 flex-1 flex-col">
            <span className="font-semibold wrap-anywhere" data-user-content>
              {person.name}
            </span>
            <span className="text-muted-foreground text-sm wrap-anywhere" data-user-content>
              {person.email}
            </span>
            <span className="text-sm">{t(`access.${person.via}.${person.level}`)}</span>
          </div>
          {person.via !== "direct" ? null : confirming === person.userId ? (
            <div className="flex max-w-full flex-col gap-2">
              <p id={`${buttonId(person.userId)}-aviso`} className="text-sm wrap-anywhere">
                {t("confirm", { name: person.name })}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="destructive" disabled={busy} onClick={() => onRevoke(person)}>
                  {t("revokeYes")}
                </Button>
                <Button
                  ref={keep}
                  variant="secondary"
                  aria-describedby={`${buttonId(person.userId)}-aviso`}
                  onClick={() => onKeep(person.userId)}
                >
                  {t("keep")}
                </Button>
              </div>
            </div>
          ) : (
            <Button
              id={buttonId(person.userId)}
              variant="ghost"
              disabled={busy}
              aria-label={t("revokeOf", { name: person.name })}
              onClick={() => onAsk(person.userId)}
            >
              {t("revoke")}
            </Button>
          )}
        </li>
      ))}
      {list.invitations.map((invitation) => (
        <li key={invitation.invitationId} className={row}>
          <div className="flex min-w-40 flex-1 flex-col">
            <span className="font-semibold break-all" data-user-content>
              {invitation.email}
            </span>
            <span className="text-sm">
              {invitation.expired
                ? t(`expired.${invitation.level}`)
                : t(`pending.${invitation.level}`)}
            </span>
          </div>
          <Button
            variant="ghost"
            disabled={busy}
            aria-label={t("cancelOf", { email: invitation.email })}
            onClick={() => onCancel(invitation)}
          >
            {t("cancelInvitation")}
          </Button>
        </li>
      ))}
    </ul>
  );
}
