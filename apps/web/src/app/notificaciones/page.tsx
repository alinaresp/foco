// Notificaciones (FLUJO §19): los avisos de la cuenta, de todos sus workspaces.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { NotificationList } from "../../components/notifications/notification-list";
import { AccountFrame, accountHome } from "../../components/shell/account-frame";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("notifications");
  return { title: t("title") };
}

export default async function NotificationsPage() {
  const { slug } = await accountHome();
  const t = await getTranslations("notifications");
  return (
    <AccountFrame slug={slug}>
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <NotificationList />
      <Link
        href="/ajustes/notificaciones"
        className="text-link inline-flex min-h-11 items-center self-start text-sm font-semibold underline"
      >
        {t("settings")}
      </Link>
    </AccountFrame>
  );
}
