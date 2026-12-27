// Qué avisos llegan también por email (FLUJO §19).
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { NotificationSettingsForm } from "../../../components/notifications/notification-settings";
import { AccountNav } from "../../../components/settings/account-nav";
import { AccountFrame, accountHome } from "../../../components/shell/account-frame";
import { loadFromApi } from "../../../server/api";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("notificationSettings");
  return { title: t("title") };
}

export default async function NotificationSettingsPage() {
  const [{ slug }, settings] = await Promise.all([
    accountHome(),
    loadFromApi((api) => api.notifications.settings()),
  ]);
  const t = await getTranslations("notificationSettings");
  return (
    <AccountFrame slug={slug}>
      <AccountNav />
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <NotificationSettingsForm initial={settings} />
    </AccountFrame>
  );
}
