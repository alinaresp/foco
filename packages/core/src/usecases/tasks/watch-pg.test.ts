// race.watch-while-transferred (Postgres real): quien empieza a observar mientras la tarea pasa a un
// proyecto que no puede leer se queda sin observarla.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { session } from "../../../test/invitations";
import { createPgTestDb, waitForBlockedBy } from "../../../test/pg";
import { pgWorkspace } from "../../../test/pg-workspace";
import { addBoard, addProject, addTask } from "../../../test/work";
import { member, user } from "../../db/schema/auth";
import { taskWatchers } from "../../db/schema/comments";
import { grants } from "../../db/schema/grants";
import { tasks } from "../../db/schema/work";
import { NotFound } from "../../errors";
import { setWatching } from "./watch";

let db: Awaited<ReturnType<typeof createPgTestDb>>;
beforeAll(async () => {
  db = await createPgTestDb({ max: 5 });
});
afterAll(async () => {
  await db.close();
});

test("race.watch-while-transferred: se decide con el proyecto en el que acaba", async () => {
  const { workspaceId, projectId, ownerId } = await pgWorkspace(db, "OBS");
  const shared = await addBoard(db, { workspaceId, projectId });
  const hidden = await addBoard(db, {
    workspaceId,
    projectId: await addProject(db, { workspaceId }),
  });
  const { id } = await addTask(db, {
    workspaceId,
    boardId: shared.boardId,
    columnId: shared.columns.active,
  });
  const [guest] = await db
    .insert(user)
    .values({ name: "Eva", email: "eva@foco.test", handle: "eva", emailVerified: true })
    .returning({ id: user.id });
  const userId = guest!.id;
  await db.insert(member).values({ organizationId: workspaceId, userId, role: "guest" });
  await db.insert(grants).values({
    userId,
    workspaceId,
    resourceType: "project",
    resourceId: projectId,
    level: "view",
    grantedBy: ownerId,
  });

  let watching: Promise<unknown> | undefined;
  await db.transaction(async (tx) => {
    await tx
      .update(tasks)
      .set({ boardId: hidden.boardId, columnId: hidden.columns.active })
      .where(eq(tasks.id, id));
    watching = setWatching(db, { actor: session(userId), taskId: id, watching: true }).then(
      () => "observada",
      (error: unknown) => error,
    );
    await waitForBlockedBy(db, tx);
  });
  expect(await watching).toBeInstanceOf(NotFound);
  expect(await db.select().from(taskWatchers).where(eq(taskWatchers.taskId, id))).toEqual([]);
});
