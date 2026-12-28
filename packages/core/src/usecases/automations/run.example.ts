import { addAutomation, lastEvent } from "../../../test/automations";
import type { UseCaseExample } from "../../../test/events";
import { moveTask } from "../tasks/move";
import type { runAutomation } from "./run";

export const example: UseCaseExample<Parameters<typeof runAutomation>[1]> = {
  input: async (world, db) => {
    const { boards, tasks } = world.work;
    const automationId = await addAutomation(db, {
      projectId: world.resources.project,
      createdBy: world.people.admin,
      rule: {
        trigger: { type: "column_changed", to: { category: "active" } },
        conditions: [],
        actions: [{ type: "assign", userIds: [world.people.member] }],
      },
    });
    await moveTask(db, {
      actor: { via: "session", userId: world.people.owner, activeWorkspaceId: null },
      taskId: tasks.portada.id,
      columnId: boards.tablero.columns.active,
    });
    return { automationId, eventId: await lastEvent(db, "task.moved") };
  },
  emits: ["task.assignees_changed", "automation.ran"],
};
