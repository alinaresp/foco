// Los campos personalizados de un proyecto: quien puede leerlo. `manage` dice si puede cambiarlos.
import { type Actor, authorize, can } from "../../auth/can";
import { type FieldDef, fieldsOf } from "../../work/fields";
import { resolveProject } from "../../work/resolve";
import { readUseCase } from "../define";

export interface ProjectFields {
  fields: FieldDef[];
  allowed: { manage: boolean };
}

export const listFields = readUseCase(
  "fields.list",
  async (tx, input: { actor: Actor; projectId: string }): Promise<ProjectFields> => {
    const project = await resolveProject(tx, input.projectId);
    await authorize(tx, input.actor, "project.read", project);
    return {
      fields: await fieldsOf(tx, project.projectId),
      allowed: {
        manage: !project.archived && (await can(tx, input.actor, "structure.manage", project)),
      },
    };
  },
);
