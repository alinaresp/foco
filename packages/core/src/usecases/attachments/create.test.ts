// race.concurrent-uploads-quota (Postgres real): dos subidas a la vez no caben las dos en el último
// hueco. Lo demás, con la subida entera: attachments/upload.test.ts.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { session } from "../../../test/invitations";
import { createPgTestDb, waitForBlockedBy } from "../../../test/pg";
import { pgWorkspace } from "../../../test/pg-workspace";
import { addBoard, addTask } from "../../../test/work";
import { lockQuota } from "../../attachments/quota";
import { attachments } from "../../db/schema/attachments";
import { createAttachment } from "./create";

let db: Awaited<ReturnType<typeof createPgTestDb>>;
beforeAll(async () => {
  db = await createPgTestDb({ max: 5 });
});
afterAll(() => db.close());

test("race.concurrent-uploads-quota: la segunda ve lo que ocupó la primera", async () => {
  const { workspaceId, projectId, ownerId } = await pgWorkspace(db, "CUO");
  const { boardId, columns } = await addBoard(db, { workspaceId, projectId });
  const file = { name: "a", contentType: "application/octet-stream", sizeBytes: 60 };
  const upload = async () => {
    const { id } = await addTask(db, { workspaceId, boardId, columnId: columns.active });
    return () =>
      createAttachment(db, {
        actor: session(ownerId),
        taskId: id,
        file: { ...file, storageKey: crypto.randomUUID() },
        quotaBytes: 100,
      });
  };
  // En tareas distintas: solo las ordena el turno de la cuota.
  const both = [await upload(), await upload()];
  let running: Promise<PromiseSettledResult<unknown>[]> | undefined;
  await db.transaction(async (tx) => {
    await lockQuota(tx, workspaceId);
    running = Promise.allSettled(both.map((run) => run()));
    await waitForBlockedBy(db, tx);
  });
  const results = await running!;
  expect(results.map(({ status }) => status).toSorted()).toEqual(["fulfilled", "rejected"]);
  expect(results.find(({ status }) => status === "rejected")).toMatchObject({
    reason: { reason: "attachments_quota" },
  });
  expect(
    await db.select().from(attachments).where(eq(attachments.workspaceId, workspaceId)),
  ).toHaveLength(1);
});
