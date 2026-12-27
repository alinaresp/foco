// Búsqueda (FLUJO §20) en un workspace: el que venga en `?w=<slug>` o, si no, el activo.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { SearchPage } from "../../components/search/search-page";
import { searchScope } from "../../components/search/scope";
import { AccountFrame, accountHome } from "../../components/shell/account-frame";
import { loadShell } from "../../server/shell";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("search");
  return { title: t("title") };
}

export default async function SearchRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { w } = await searchParams;
  const { slug } = await accountHome(typeof w === "string" ? w : undefined);
  // Sin ningún workspace no hay dónde buscar: su inicio dice qué hacer.
  if (slug === null) redirect("/me");
  const { structure, workspaces } = await loadShell(slug);
  const t = await getTranslations("search");
  return (
    <AccountFrame slug={slug}>
      <p className="text-muted-foreground text-sm font-semibold wrap-anywhere" data-user-content>
        {structure.name}
      </p>
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <SearchPage key={structure.workspaceId} scope={searchScope(structure, workspaces)} />
    </AccountFrame>
  );
}
