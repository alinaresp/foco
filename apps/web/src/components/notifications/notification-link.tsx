"use client";

// La campana (FLUJO §19): lleva a `/notificaciones` y dice cuántas hay sin leer. El contador se pone al
// día con los avisos del tiempo real (`useLiveShell`).
import { useQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTRPC } from "../api/trpc";

/** Desde aquí se dice «99+». */
const MANY = 99;

export function NotificationLink({
  place,
  className,
}: {
  /** Con su nombre al lado, solo el icono, o en la barra inferior, con un nombre más corto. */
  place: "sidebar" | "icon" | "bottom";
  className: string;
}) {
  const t = useTranslations("shell");
  const pathname = usePathname();
  const { data: unread = 0 } = useQuery({
    ...useTRPC().notifications.unread.queryOptions(),
    // Lo que oculta un aviso de otro workspace no se oye desde este: se mira al volver a la pestaña.
    refetchOnWindowFocus: "always",
  });
  const name = t(place === "bottom" ? "notices" : "notifications");
  const shown = unread > MANY ? `${MANY}+` : String(unread);
  const label = unread === 0 ? name : t("unread", { name, count: shown });
  const badge =
    unread === 0 ? null : (
      <span
        aria-hidden="true"
        data-user-content
        className={`bg-primary text-on-primary flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-bold ${
          place === "sidebar" ? "ml-auto" : "absolute -top-2 left-3"
        }`}
      >
        {shown}
      </span>
    );
  return (
    <Link
      href="/notificaciones"
      className={className}
      title={place === "icon" ? label : undefined}
      aria-current={pathname === "/notificaciones" ? "page" : undefined}
    >
      {/* Un solo nombre, con el contador dentro: lo que se ve va aparte. */}
      <span className="sr-only">{label}</span>
      <span className="relative">
        <Bell aria-hidden="true" className="size-5" />
        {place === "sidebar" ? null : badge}
      </span>
      {place === "icon" ? null : <span aria-hidden="true">{name}</span>}
      {place === "sidebar" ? badge : null}
    </Link>
  );
}
