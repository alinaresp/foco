// Cambio de vista del tablero (FLUJO §7): tablero, lista o calendario, en la URL. El gantt, en
// F4-T11.
import { CalendarDays, Columns3, List } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";

const linkClass =
  "inline-flex min-h-11 items-center gap-2 rounded-control px-3 text-sm hover:bg-muted " +
  "aria-[current=page]:bg-brand-soft aria-[current=page]:text-on-brand-soft " +
  "aria-[current=page]:font-semibold";

export function ViewSwitch({
  href,
  view,
  inBottomNav,
}: {
  href: string;
  view: "board" | "list" | "calendar";
  /** En móvil ya ofrece el tablero y la lista la navegación inferior, y lo demás `MoreViews`. */
  inBottomNav: boolean;
}) {
  const t = useTranslations("board");
  return (
    <nav aria-label={t("views")} className={`flex gap-1 ${inBottomNav ? "max-md:hidden" : ""}`}>
      <Link
        href={href}
        prefetch={false}
        className={linkClass}
        aria-current={view === "board" ? "page" : undefined}
      >
        <Columns3 aria-hidden="true" className="size-5" />
        {t("viewBoard")}
      </Link>
      <Link
        href={`${href}?vista=lista`}
        prefetch={false}
        className={linkClass}
        aria-current={view === "list" ? "page" : undefined}
      >
        <List aria-hidden="true" className="size-5" />
        {t("viewList")}
      </Link>
      <Link
        href={`${href}?vista=calendario`}
        prefetch={false}
        className={linkClass}
        aria-current={view === "calendar" ? "page" : undefined}
      >
        <CalendarDays aria-hidden="true" className="size-5" />
        {t("viewCalendar")}
      </Link>
    </nav>
  );
}

/** En móvil, junto al nombre del tablero: las vistas que no caben en la navegación inferior. */
export function MoreViews({ href, current }: { href: string; current: boolean }) {
  const t = useTranslations("board");
  return (
    <nav aria-label={t("views")} className="md:hidden">
      <Link
        href={`${href}?vista=calendario`}
        prefetch={false}
        aria-label={t("viewCalendar")}
        aria-current={current ? "page" : undefined}
        className={`${linkClass} min-w-11 justify-center`}
      >
        <CalendarDays aria-hidden="true" className="size-5" />
      </Link>
    </nav>
  );
}
