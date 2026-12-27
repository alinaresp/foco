// La bitácora del workspace (FLUJO §21): owner, admin y member. Para un guest no existe.
import { wsChannel } from "@foco/core/realtime-protocol";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ActivityList } from "../../../../../components/activity/activity-list";
import { loadShell } from "../../../../../server/shell";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("activity");
  return { title: t("title") };
}

export default async function ActivityPage({ params }: { params: Promise<{ slug: string }> }) {
  const { structure } = await loadShell((await params).slug);
  if (structure.role === "guest") notFound();
  const { workspaceId } = structure;
  const t = await getTranslations("activity");
  return (
    <>
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <ActivityList key={workspaceId} of={{ workspaceId }} channels={[wsChannel(workspaceId)]} />
    </>
  );
}
