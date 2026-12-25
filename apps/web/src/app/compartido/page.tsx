// Compartido conmigo (FLUJO, mapa de rutas): el inicio de un guest. Va dentro del
// marco de la app, así que siempre hay cómo cambiar de workspace o cerrar la sesión.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AccountFrame, accountHome } from "../../components/shell/account-frame";
import { SharedList } from "../../components/shell/shared-with-me";
import { loadFromApi } from "../../server/api";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("shared");
  return { title: t("title") };
}

export default async function SharedPage() {
  // Sin sesión, a entrar y volver aquí.
  const [{ slug }, shared] = await Promise.all([
    accountHome(),
    loadFromApi((api) => api.grants.shared()),
  ]);
  const t = await getTranslations("shared");
  return (
    <AccountFrame slug={slug}>
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <SharedList shared={shared} />
    </AccountFrame>
  );
}
