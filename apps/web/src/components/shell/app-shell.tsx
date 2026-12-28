"use client";

// Marco de la app (DESIGN-SYSTEM §5). Desde 1024 px, barra lateral completa de 264 px: selector de
// workspace, «Mis tareas», árbol de proyectos y ajustes. De 768 a 1023 px, barra de iconos de 64 px
// con tooltip y nombre accesible; «Proyectos» abre el árbol en un panel. Por debajo de 768 px, barra
// superior con el selector y el árbol plegable, y la navegación inferior. Un guest tiene «Compartido» en
// lugar de «Mis tareas». «Buscar» abre la paleta; en el móvil es un destino de la navegación inferior.
import type { AccountSummary, WorkspaceStructure } from "@foco/core";
import {
  FolderTree,
  History,
  ListTodo,
  Search,
  Settings,
  Timer,
  Trash2,
  Users,
  Zap,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { SignInAgain } from "../account/sign-in-again";
import { FocusProvider } from "../focus/focus-provider";
import { FocusWidget } from "../focus/focus-widget";
import { ConnectionChip } from "../realtime/connection-chip";
import { NotificationLink } from "../notifications/notification-link";
import { RealtimeProvider } from "../realtime/realtime-provider";
import { useLiveShell } from "../realtime/use-live";
import { searchScope } from "../search/scope";
import { openSearch, SearchPalette } from "../search/search-palette";
import { ToastProvider } from "../ui/toast";
import { usePathname } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { useEscape } from "./use-escape";
import { AccountMenu } from "./account-menu";
import { activityPath, automationsPath, homePath, trashPath } from "./paths";
import { BottomNav, GuestBottomNav } from "./bottom-nav";
import { ProjectTree } from "./project-tree";
import { type WorkspaceOption, WorkspaceSwitcher } from "./workspace-switcher";

const navLinkClass =
  "flex min-h-11 items-center gap-2 rounded-control px-2 text-sm hover:bg-muted " +
  "aria-[current=page]:bg-brand-soft aria-[current=page]:font-semibold";
const railButtonClass =
  "inline-flex size-11 items-center justify-center rounded-control text-muted-foreground " +
  "hover:bg-muted hover:text-foreground aria-[current=page]:bg-brand-soft aria-[current=page]:text-foreground " +
  "aria-expanded:bg-brand-soft aria-expanded:text-foreground";

function LiveShell({
  structure,
  workspaces,
}: {
  structure: WorkspaceStructure;
  workspaces: readonly WorkspaceOption[];
}) {
  useLiveShell(structure, workspaces);
  return null;
}

export function AppShell({
  structure,
  workspaces,
  account,
  wsUrl,
  children,
}: {
  structure: WorkspaceStructure;
  workspaces: readonly WorkspaceOption[];
  account: AccountSummary;
  /** WebSocket de tiempo real (`WS_PUBLIC_URL`). */
  wsUrl: string;
  children: ReactNode;
}) {
  const t = useTranslations("shell");
  const pathname = usePathname();
  const panelId = useId();
  const [panel, setPanel] = useState<"rail" | "mobile" | null>(null);
  // Al navegar, el panel se cierra.
  useEffect(() => setPanel(null), [pathname]);
  // Al cerrar un panel, el foco vuelve a su botón: quien navega con teclado no pierde el sitio.
  const railTrigger = useRef<HTMLButtonElement>(null);
  const mobileTrigger = useRef<HTMLButtonElement>(null);
  const closePanel = useCallback(() => {
    setPanel((open) => {
      (open === "rail" ? railTrigger : mobileTrigger).current?.focus();
      return null;
    });
  }, []);
  useEscape(panel, closePanel);

  const current: WorkspaceOption = {
    workspaceId: structure.workspaceId,
    name: structure.name,
    key: structure.key,
    slug: structure.slug,
    role: structure.role,
  };
  const settingsHref = `/w/${encodeURIComponent(structure.slug)}/ajustes/general`;
  const trashHref = trashPath(structure.slug);
  const activityHref = activityPath(structure.slug);
  const automationsHref = automationsPath(structure.slug);
  const homeHref = homePath(structure.slug);
  const switcher = { current, workspaces, canCreate: account.canCreateWorkspace };
  const guest = structure.role === "guest";
  const showSettings = !guest;
  const showAutomations = structure.role === "owner" || structure.role === "admin";
  // También desde un workspace propio, si en otro es guest.
  const showShared = guest || workspaces.some(({ role }) => role === "guest");
  const here = (href: string) => (pathname === href ? "page" : undefined);

  return (
    <RealtimeProvider url={wsUrl}>
      <LiveShell structure={structure} workspaces={workspaces} />
      <SignInAgain userId={structure.userId} workspaceId={structure.workspaceId} />
      <ConnectionChip className="fixed top-[calc(0.25rem+env(safe-area-inset-top))] right-[calc(1rem+env(safe-area-inset-right))] z-30 hidden md:block" />
      <ToastProvider>
        <FocusProvider userId={structure.userId}>
          <SearchPalette scope={searchScope(structure, workspaces)} />
          {/* En móvil el tablero ocupa justo la pantalla: se desplazan sus columnas, no la página. */}
          <div className="flex min-h-[calc(100dvh-env(safe-area-inset-top))] max-md:has-[[data-board-view]]:h-[calc(100dvh-env(safe-area-inset-top))]">
            <aside className="border-border bg-card hidden w-66 shrink-0 flex-col gap-4 border-r p-3 lg:flex">
              <nav aria-label={t("navLabel")} className="flex flex-1 flex-col gap-4">
                <WorkspaceSwitcher {...switcher} />
                <button
                  type="button"
                  className={`${navLinkClass} text-left`}
                  aria-keyshortcuts="Control+K"
                  onClick={openSearch}
                >
                  <Search aria-hidden="true" className="size-5" />
                  {t("search")}
                  <kbd
                    aria-hidden="true"
                    className="text-muted-foreground ml-auto font-mono text-xs"
                  >
                    {t("searchKeys")}
                  </kbd>
                </button>
                {guest ? null : (
                  <Link href={homeHref} className={navLinkClass} aria-current={here("/me")}>
                    <ListTodo aria-hidden="true" className="size-5" />
                    {t("myTasks")}
                  </Link>
                )}
                {showShared ? (
                  <Link
                    href="/compartido"
                    className={navLinkClass}
                    aria-current={here("/compartido")}
                  >
                    <Users aria-hidden="true" className="size-5" />
                    {t("shared")}
                  </Link>
                ) : null}
                <Link href="/foco" className={navLinkClass} aria-current={here("/foco")}>
                  <Timer aria-hidden="true" className="size-5" />
                  {t("focus")}
                </Link>
                <NotificationLink place="sidebar" className={navLinkClass} />
                <ProjectTree structure={structure} />
                <div className="mt-auto">
                  <FocusWidget />
                </div>
                {guest ? null : (
                  <Link
                    href={activityHref}
                    className={navLinkClass}
                    aria-current={here(activityHref)}
                  >
                    <History aria-hidden="true" className="size-5" />
                    {t("activity")}
                  </Link>
                )}
                {showAutomations ? (
                  <Link
                    href={automationsHref}
                    className={navLinkClass}
                    aria-current={here(automationsHref)}
                  >
                    <Zap aria-hidden="true" className="size-5" />
                    {t("automations")}
                  </Link>
                ) : null}
                <Link href={trashHref} className={navLinkClass} aria-current={here(trashHref)}>
                  <Trash2 aria-hidden="true" className="size-5" />
                  {t("trash")}
                </Link>
                {showSettings ? (
                  <Link href={settingsHref} className={navLinkClass}>
                    <Settings aria-hidden="true" className="size-5" />
                    {t("settings")}
                  </Link>
                ) : null}
                <AccountMenu account={account} place="sidebar" />
              </nav>
            </aside>

            <aside className="border-border bg-card hidden w-16 shrink-0 flex-col items-center gap-2 border-r py-3 md:flex lg:hidden">
              <nav aria-label={t("navLabel")} className="flex flex-1 flex-col items-center gap-2">
                <WorkspaceSwitcher {...switcher} compact />
                <button
                  type="button"
                  className={railButtonClass}
                  aria-label={t("search")}
                  title={t("search")}
                  aria-keyshortcuts="Control+K"
                  onClick={openSearch}
                >
                  <Search aria-hidden="true" className="size-5" />
                </button>
                {guest ? null : (
                  <Link
                    href={homeHref}
                    className={railButtonClass}
                    aria-label={t("myTasks")}
                    title={t("myTasks")}
                    aria-current={here("/me")}
                  >
                    <ListTodo aria-hidden="true" className="size-5" />
                  </Link>
                )}
                {showShared ? (
                  <Link
                    href="/compartido"
                    className={railButtonClass}
                    aria-label={t("shared")}
                    title={t("shared")}
                    aria-current={here("/compartido")}
                  >
                    <Users aria-hidden="true" className="size-5" />
                  </Link>
                ) : null}
                <Link
                  href="/foco"
                  className={railButtonClass}
                  aria-label={t("focus")}
                  title={t("focus")}
                  aria-current={here("/foco")}
                >
                  <Timer aria-hidden="true" className="size-5" />
                </Link>
                <NotificationLink place="icon" className={railButtonClass} />
                <button
                  type="button"
                  className={railButtonClass}
                  aria-label={t("projects")}
                  title={t("projects")}
                  ref={railTrigger}
                  aria-expanded={panel === "rail"}
                  aria-controls={`${panelId}-rail`}
                  onClick={() => setPanel(panel === "rail" ? null : "rail")}
                >
                  <FolderTree aria-hidden="true" className="size-5" />
                </button>
                {guest ? null : (
                  <Link
                    href={activityHref}
                    className={`${railButtonClass} mt-auto`}
                    aria-label={t("activity")}
                    title={t("activity")}
                    aria-current={here(activityHref)}
                  >
                    <History aria-hidden="true" className="size-5" />
                  </Link>
                )}
                {showAutomations ? (
                  <Link
                    href={automationsHref}
                    className={railButtonClass}
                    aria-label={t("automations")}
                    title={t("automations")}
                    aria-current={here(automationsHref)}
                  >
                    <Zap aria-hidden="true" className="size-5" />
                  </Link>
                ) : null}
                <Link
                  href={trashHref}
                  className={`${railButtonClass} ${guest ? "mt-auto" : ""}`}
                  aria-label={t("trash")}
                  title={t("trash")}
                  aria-current={here(trashHref)}
                >
                  <Trash2 aria-hidden="true" className="size-5" />
                </Link>
                {showSettings ? (
                  <Link
                    href={settingsHref}
                    className={railButtonClass}
                    aria-label={t("settings")}
                    title={t("settings")}
                  >
                    <Settings aria-hidden="true" className="size-5" />
                  </Link>
                ) : null}
                <AccountMenu account={account} place="rail" />
              </nav>
            </aside>
            {panel === "rail" ? (
              <div
                id={`${panelId}-rail`}
                className="appear border-border bg-card fixed top-[env(safe-area-inset-top)] bottom-0 left-[calc(4rem+env(safe-area-inset-left))] z-20 hidden w-66 flex-col gap-2 overflow-y-auto border-r p-3 md:flex lg:hidden"
              >
                <button
                  type="button"
                  className={`${railButtonClass} self-end`}
                  aria-label={t("hideProjects")}
                  onClick={closePanel}
                >
                  <X aria-hidden="true" className="size-5" />
                </button>
                <ProjectTree structure={structure} />
              </div>
            ) : null}

            <div className="flex min-w-0 flex-1 flex-col">
              <header className="border-border bg-card flex shrink-0 flex-col gap-2 border-b p-2 md:hidden">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <WorkspaceSwitcher {...switcher} />
                  </div>
                  <ConnectionChip />
                  {/* Un guest las tiene abajo. */}
                  {guest ? null : <NotificationLink place="icon" className={railButtonClass} />}
                  <button
                    type="button"
                    className={railButtonClass}
                    aria-label={panel === "mobile" ? t("hideProjects") : t("showProjects")}
                    ref={mobileTrigger}
                    aria-expanded={panel === "mobile"}
                    aria-controls={`${panelId}-movil`}
                    onClick={() => setPanel(panel === "mobile" ? null : "mobile")}
                  >
                    <FolderTree aria-hidden="true" className="size-5" />
                  </button>
                  <AccountMenu account={account} place="header" />
                </div>
                {panel === "mobile" ? (
                  <nav
                    id={`${panelId}-movil`}
                    aria-label={t("navLabel")}
                    className="appear flex max-h-[60dvh] flex-col gap-2 overflow-y-auto"
                  >
                    {/* El resto lo tiene en la navegación inferior. */}
                    {!guest && showShared ? (
                      <Link
                        href="/compartido"
                        className={navLinkClass}
                        aria-current={here("/compartido")}
                      >
                        <Users aria-hidden="true" className="size-5" />
                        {t("shared")}
                      </Link>
                    ) : null}
                    <ProjectTree structure={structure} />
                    {guest ? null : (
                      <Link
                        href={activityHref}
                        className={navLinkClass}
                        aria-current={here(activityHref)}
                      >
                        <History aria-hidden="true" className="size-5" />
                        {t("activity")}
                      </Link>
                    )}
                    {showAutomations ? (
                      <Link
                        href={automationsHref}
                        className={navLinkClass}
                        aria-current={here(automationsHref)}
                      >
                        <Zap aria-hidden="true" className="size-5" />
                        {t("automations")}
                      </Link>
                    ) : null}
                    <Link href={trashHref} className={navLinkClass} aria-current={here(trashHref)}>
                      <Trash2 aria-hidden="true" className="size-5" />
                      {t("trash")}
                    </Link>
                    {showSettings ? (
                      <Link href={settingsHref} className={navLinkClass}>
                        <Settings aria-hidden="true" className="size-5" />
                        {t("settings")}
                      </Link>
                    ) : null}
                  </nav>
                ) : null}
              </header>
              <main className="mx-auto flex w-full max-w-[1600px] min-w-0 flex-1 flex-col gap-4 p-4 max-md:has-[[data-board-view]]:min-h-0 max-md:has-[[data-board-view]]:gap-2 max-md:has-[[data-board-view]]:overflow-y-auto max-md:has-[[data-board-view]]:py-2 md:p-8">
                {children}
              </main>
              {guest ? (
                <GuestBottomNav structure={structure} />
              ) : (
                <BottomNav structure={structure} />
              )}
            </div>
          </div>
        </FocusProvider>
      </ToastProvider>
    </RealtimeProvider>
  );
}
