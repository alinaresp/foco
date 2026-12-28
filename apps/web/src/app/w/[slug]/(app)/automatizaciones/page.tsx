// Automatizaciones del workspace (FLUJO §22): owner y admin. Para los demás no existe.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { AutomationsView } from "../../../../../components/automations/automations-view";
import { loadShell } from "../../../../../server/shell";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("automations");
  return { title: t("title") };
}

export default async function AutomationsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { structure } = await loadShell((await params).slug);
  if (structure.role !== "owner" && structure.role !== "admin") notFound();
  const projects = structure.projects
    .filter((project) => !project.archived)
    .map(({ projectId, name }) => ({ projectId, name }));
  return (
    <AutomationsView
      key={structure.workspaceId}
      workspaceId={structure.workspaceId}
      projects={projects}
    />
  );
}
