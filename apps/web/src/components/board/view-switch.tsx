// Cambio de vista del tablero (FLUJO §7): tablero, lista, calendario o gantt, en la URL.
import { CalendarDays, ChartGantt, Columns3, List } from "lucide-react";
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
  view: "board" | "list" | "calendar" | "gantt";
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
      <Link
        href={`${href}?vista=gantt`}
        prefetch={false}
        className={linkClass}
        aria-current={view === "gantt" ? "page" : undefined}
      >
        <ChartGantt aria-hidden="true" className="size-5" />
        {t("viewGantt")}
      </Link>
    </nav>
  );
}

/** En móvil, junto al nombre del tablero: las vistas que no caben en la navegación inferior. */
export function MoreViews({ href, view }: { href: string; view: string }) {
  const t = useTranslations("board");
  const views = [
    { id: "calendar", param: "calendario", icon: CalendarDays, label: t("viewCalendar") },
    { id: "gantt", param: "gantt", icon: ChartGantt, label: t("viewGantt") },
  ];
  return (
    <nav aria-label={t("views")} className="flex gap-1 md:hidden">
      {views.map(({ id, param, icon: Icon, label }) => (
        <Link
          key={id}
          href={`${href}?vista=${param}`}
          prefetch={false}
          aria-label={label}
          aria-current={view === id ? "page" : undefined}
          className={`${linkClass} min-w-11 justify-center`}
        >
          <Icon aria-hidden="true" className="size-5" />
        </Link>
      ))}
    </nav>
  );
}
