"use client";

// Navegación inferior en móvil (DESIGN-SYSTEM §5): Tablero, Lista, Foco, Buscar y Yo.
// Tablero y Lista llevan al tablero abierto o, fuera de uno, al último que se abrió. Va al final de
// la página y se queda pegada abajo: nada queda detrás de ella. La de un
// guest tiene Compartido, Foco, Buscar y Avisos.
import type { WorkspaceStructure } from "@foco/core";
import { CircleUserRound, Columns3, List, Search, Timer, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useLastBoard } from "../board/last-board";
import { boardLinks } from "./boards";
import { NotificationLink } from "../notifications/notification-link";
import { homePath, searchPath } from "./paths";

const itemClass =
  "flex min-h-14 w-full flex-col items-center justify-center gap-0.5 text-xs text-muted-foreground " +
  "aria-[current=page]:font-semibold aria-[current=page]:text-link";

const barClass =
  "border-border bg-card sticky bottom-0 z-20 shrink-0 border-t pb-[env(safe-area-inset-bottom)] md:hidden";

export function BottomNav({ structure }: { structure: WorkspaceStructure }) {
  const t = useTranslations("shell");
  const pathname = usePathname();
  const view = useSearchParams().get("vista");
  const list = view === "lista";
  const other = view === "calendario" || view === "gantt";
  const last = useLastBoard(structure.slug, boardLinks(structure));
  // El abierto puede ser de un proyecto archivado: también tiene su lista.
  const open = boardLinks(structure, { archived: true }).find((board) => board.path === pathname);
  const board = open ?? last;
  return (
    <nav aria-label={t("sections")} className={barClass}>
      <ul className="flex">
        {board === null ? null : (
          <>
            <li className="flex-1">
              <Link
                href={board.path}
                prefetch={false}
                className={itemClass}
                aria-current={open !== undefined && !list && !other ? "page" : undefined}
              >
                <Columns3 aria-hidden="true" className="size-5" />
                {t("board")}
              </Link>
            </li>
            <li className="flex-1">
              <Link
                href={`${board.path}?vista=lista`}
                prefetch={false}
                className={itemClass}
                aria-current={open !== undefined && list ? "page" : undefined}
              >
                <List aria-hidden="true" className="size-5" />
                {t("list")}
              </Link>
            </li>
          </>
        )}
        <li className="flex-1">
          <Link
            href="/foco"
            className={itemClass}
            aria-current={pathname === "/foco" ? "page" : undefined}
          >
            <Timer aria-hidden="true" className="size-5" />
            {t("focus")}
          </Link>
        </li>
        <li className="flex-1">
          <Link
            href={searchPath(structure.slug)}
            className={itemClass}
            aria-current={pathname === "/buscar" ? "page" : undefined}
          >
            <Search aria-hidden="true" className="size-5" />
            {t("search")}
          </Link>
        </li>
        <li className="flex-1">
          <Link
            href={homePath(structure.slug)}
            className={itemClass}
            aria-current={pathname === "/me" ? "page" : undefined}
          >
            <CircleUserRound aria-hidden="true" className="size-5" />
            {t("me")}
          </Link>
        </li>
      </ul>
    </nav>
  );
}

export function GuestBottomNav({ structure }: { structure: WorkspaceStructure }) {
  const t = useTranslations("shell");
  const pathname = usePathname();
  const items = [
    { path: "/compartido", href: "/compartido", icon: Users, label: t("shared") },
    { path: "/foco", href: "/foco", icon: Timer, label: t("focus") },
    { path: "/buscar", href: searchPath(structure.slug), icon: Search, label: t("search") },
  ];
  return (
    <nav aria-label={t("sections")} className={barClass}>
      <ul className="flex">
        {items.map(({ path, href, icon: Icon, label }) => (
          <li key={path} className="flex-1">
            <Link
              href={href}
              className={itemClass}
              aria-current={pathname === path ? "page" : undefined}
            >
              <Icon aria-hidden="true" className="size-5" />
              {label}
            </Link>
          </li>
        ))}
        <li className="flex-1">
          <NotificationLink place="bottom" className={itemClass} />
        </li>
      </ul>
    </nav>
  );
}
