// La lista de «Compartido conmigo» (FLUJO §16): proyectos y tareas de todos los workspaces donde quien
// mira es guest, con lo que puede hacer en cada uno. Un proyecto archivado, solo leer.
import type { SharedWithMe } from "@foco/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { projectPath, taskPath } from "./paths";

const rowClass =
  "border-border bg-card hover:border-primary flex min-h-12 flex-col gap-1 rounded-surface border p-3";

export function SharedList({ shared }: { shared: SharedWithMe }) {
  const t = useTranslations("shared");
  const { projects, tasks } = shared;
  if (projects.length === 0 && tasks.length === 0) {
    return <p className="text-muted-foreground">{t("empty")}</p>;
  }
  const can = (one: { archived: boolean; level: "view" | "comment" | "edit" }) => (
    <span className="text-muted-foreground text-sm">
      {one.archived ? t("archived") : t(`can.${one.level}`)}
    </span>
  );
  return (
    <>
      {projects.length === 0 ? null : (
        <section aria-labelledby="compartido-proyectos" className="flex flex-col gap-2">
          <h2 id="compartido-proyectos" className="text-lg font-semibold">
            {t("projects")}
          </h2>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((project) => (
              <li key={project.projectId}>
                <Link
                  href={projectPath(project.workspaceSlug, project.slug)}
                  prefetch={false}
                  className={rowClass}
                >
                  <span className="font-semibold wrap-anywhere" data-user-content>
                    {project.name}
                  </span>
                  <span className="text-sm wrap-anywhere" data-user-content>
                    {project.workspace}
                  </span>
                  {can(project)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {tasks.length === 0 ? null : (
        <section aria-labelledby="compartido-tareas" className="flex flex-col gap-2">
          <h2 id="compartido-tareas" className="text-lg font-semibold">
            {t("tasks")}
          </h2>
          <ul className="flex flex-col gap-2">
            {tasks.map((task) => (
              <li key={task.taskId}>
                <Link href={taskPath(task.key)} prefetch={false} className={rowClass}>
                  <span className="wrap-anywhere" data-user-content>
                    <span className="text-muted-foreground font-mono text-xs">{task.key}</span>{" "}
                    <bdi className="font-semibold">{task.title}</bdi>
                  </span>
                  <span className="text-sm wrap-anywhere" data-user-content>
                    {task.workspace}
                  </span>
                  {can(task)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
