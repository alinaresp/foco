// Dependencias entre tareas (PRD §8.1, punto 9). Sin dependencias del servidor: lo usan los casos de uso,
// la API y la web.
import { z } from "zod";

/** Como se guardan: «la primera bloquea a la segunda», «la primera duplica a la segunda». */
export const DEPENDENCY_TYPES = ["blocks", "relates_to", "duplicates"] as const;
export type DependencyType = (typeof DEPENDENCY_TYPES)[number];

/** Como se piden desde una tarea. `blocked_by` es `blocks` leída al revés. */
export const dependencyKind = z.enum(["blocks", "blocked_by", "relates_to", "duplicates"]);
export type DependencyKind = z.infer<typeof dependencyKind>;

/** Como se ven desde una tarea: de un duplicado, también que otra la duplica. */
export const DEPENDENCY_VIEWS = [...dependencyKind.options, "duplicated_by"] as const;
export type DependencyView = (typeof DEPENDENCY_VIEWS)[number];

/** Por tarea, contando las dos direcciones. */
export const DEPENDENCIES_PER_TASK = 50;
