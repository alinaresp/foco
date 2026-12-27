import { sql } from "drizzle-orm";
import { addAttachment } from "../../../test/attachments";
import type { UseCaseExample } from "../../../test/events";
import type { expireAttachments } from "./expire";

export const example: UseCaseExample<Parameters<typeof expireAttachments>[1]> = {
  input: async (world, db) => {
    await addAttachment(db, {
      workspaceId: world.workspaces.foc,
      taskId: world.work.tasks.portada.id,
      uploadedBy: world.people.member,
    });
    await db.execute(sql`UPDATE attachments SET created_at = now() - interval '25 hours'`);
    return { olderThanHours: 24, batch: 10 };
  },
  emits: ["attachment.removed"],
};
