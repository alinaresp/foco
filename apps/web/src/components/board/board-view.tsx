"use client";

// Vista de tablero (FLUJO §7, DESIGN-SYSTEM §5–§6). Hace scroll horizontal dentro de su contenedor,
// nunca la página. Lo que se ofrece sale de `allowed`, que decide `core`; cada acción se vuelve a
// comprobar allí. Aquí se decide qué hay abierto; mover, arrastrar, los atajos y los formularios
// tienen su archivo.
import { boardChannel } from "@foco/core/realtime-protocol";
import type { TaskList } from "@foco/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { FormMessage } from "../account/account-shell";
import { useTRPC } from "../api/trpc";
import { useServerData } from "../api/use-server-data";
import { useLiveTasks } from "../realtime/use-live";
import { taskPath } from "../shell/paths";
import { useEscape } from "../shell/use-escape";
import { Button } from "../ui/button";
import { focusAfterClose } from "../ui/focus-soon";
import { useToasts } from "../ui/toast";
import { VIEW_REGION_ID } from "./board-place";
import { BoardCard, type CardActions } from "./board-card";
import { BoardColumn } from "./board-column";
import { boardIds } from "./board-ids";
import { ColumnDots } from "./column-dots";
import { ColumnEditor } from "./column-editor";
import { MoveDialog } from "./move-dialog";
import { choicePlan, heirOf } from "./move-plan";
import { Relocation } from "./relocation";
import type { CardPerson } from "./task-meta";
import { TransferDialog } from "./transfer-dialog";
import { useBoardDrag } from "./use-board-drag";
import { useBoardMoves } from "./use-board-moves";
import { useBoardShortcuts } from "./use-board-shortcuts";
import { type Editing, useColumnEditor } from "./use-column-editor";
import { useTrash } from "./use-trash";

export function BoardView({ boardId, initial }: { boardId: string; initial: TaskList }) {
  const t = useTranslations("board");
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const router = useRouter();
  const { toast } = useToasts();
  const prefix = useId();
  const ids = useMemo(() => boardIds(prefix), [prefix]);
  // Estable: de ella dependen el arrastre, los atajos y lo que evita repintar cada tarjeta.
  const listOptions = useMemo(() => trpc.tasks.list.queryOptions({ boardId }), [boardId, trpc]);
  const { queryKey } = listOptions;
  const { data } = useQuery({ ...listOptions, initialData: initial });
  useServerData(queryKey, initial);
  useLiveTasks([boardChannel(boardId)]);
  const board = data ?? initial;
  const { write, manageColumns } = board.allowed;
  // Identidad de este tablero montado: un destino solo acepta tarjetas suyas.
  const [instance] = useState(() => Symbol("tablero"));
  const scroller = useRef<HTMLElement>(null);

  const moves = useBoardMoves({ queryKey, tasks: board.tasks, ids });
  const { moveCard, send, focusNext } = moves;
  useBoardDrag({ scroller, instance, enabled: write, moveCard });
  const editor = useColumnEditor({ boardId, columns: board.columns, queryKey, ids });

  const people = useMemo(
    () => new Map<string, CardPerson>(board.people.map((person) => [person.userId, person])),
    [board.people],
  );
  // Sin `Map.groupBy`: falta en Safari anterior a 17.4.
  const byColumn = useMemo(() => {
    const map = new Map<string | null, TaskList["tasks"]>();
    for (const card of board.tasks) {
      const cards = map.get(card.columnId);
      if (cards === undefined) map.set(card.columnId, [card]);
      else cards.push(card);
    }
    return map;
  }, [board.tasks]);

  /** La columna con el menú abierto. */
  const [menu, setMenu] = useState<string | null>(null);
  useEscape(menu, () => {
    if (menu !== null) document.getElementById(ids.columnMenu(menu))?.focus();
    setMenu(null);
  });
  // Menú `⋯` de una tarjeta y sus diálogos (FLUJO §8). Al cerrarlos, el foco vuelve a ese botón.
  const [cardMenu, setCardMenu] = useState<string | null>(null);
  const [moveFor, setMoveFor] = useState<string | null>(null);
  const [transferFor, setTransferFor] = useState<string | null>(null);
  useEscape(cardMenu, () => {
    if (cardMenu !== null) document.getElementById(ids.card(cardMenu))?.focus();
    setCardMenu(null);
  });
  const closeMove = useCallback(() => {
    if (moveFor !== null) focusAfterClose(ids.card(moveFor));
    setMoveFor(null);
  }, [ids, moveFor]);
  const closeTransfer = useCallback(() => {
    if (transferFor !== null) focusAfterClose(ids.card(transferFor));
    setTransferFor(null);
  }, [ids, transferFor]);

  /** El foco, a quien lo hereda cuando la tarjeta deja el tablero; sin tarjetas, a «+ Tarea». */
  const focusHeir = useCallback(
    (from: TaskList, taskId: string) => {
      const { next, columnId } = heirOf(from, taskId);
      focusNext(next === undefined ? ids.newTask(columnId) : ids.card(next));
    },
    [focusNext, ids],
  );

  const { send: sendToTrash, trashed, failed: trashFailed } = useTrash();
  const trashCard = useCallback(
    async (taskId: string) => {
      const card = queryClient
        .getQueryData<TaskList>(queryKey)
        ?.tasks.find((task) => task.id === taskId);
      if (card === undefined) return;
      let trashedAt: string | null = null;
      const reason = await send(taskId, async () => {
        ({ trashedAt } = await sendToTrash({ taskId }));
      });
      if (reason === null) {
        const now = queryClient.getQueryData<TaskList>(queryKey);
        if (now !== undefined) focusHeir(now, taskId);
        trashed(card, trashedAt, ids.card(taskId));
      } else {
        trashFailed(card, () => void trashAgain.current(taskId));
      }
      await queryClient.invalidateQueries(trpc.tasks.pathFilter());
    },
    [focusHeir, ids, queryClient, queryKey, send, sendToTrash, trashFailed, trashed, trpc],
  );
  const trashAgain = useRef(trashCard);
  useEffect(() => {
    trashAgain.current = trashCard;
  }, [trashCard]);

  const cardActions = useMemo<CardActions>(
    () => ({
      openMenu: setCardMenu,
      moveTo: setMoveFor,
      transfer: setTransferFor,
      trash: (taskId) => void trashCard(taskId),
    }),
    [trashCard],
  );
  const openMove = useCallback((taskId: string) => {
    setCardMenu(null);
    setMoveFor(taskId);
  }, []);
  const openTask = useCallback(
    (taskId: string) => {
      const card = queryClient
        .getQueryData<TaskList>(queryKey)
        ?.tasks.find((task) => task.id === taskId);
      if (card === undefined) return;
      setCardMenu(null);
      router.push(taskPath(card.key), { scroll: false });
    },
    [queryClient, queryKey, router],
  );
  const trashFocused = useCallback(
    (taskId: string) => {
      setCardMenu(null);
      void trashCard(taskId);
    },
    [trashCard],
  );
  useBoardShortcuts({
    scroller,
    enabled: write,
    ids,
    moveCard,
    onMenu: setCardMenu,
    onMoveTo: openMove,
    onEdit: openTask,
    onTrash: trashFocused,
  });

  function edit(next: Editing) {
    if (editor.open(next)) setMenu(null);
  }
  /** El formulario abierto, si es de esa columna (`null`, la nueva). */
  function editorIn(columnId: string | null) {
    const { editing } = editor;
    if (editing === null) return null;
    if ((editing.kind === "new-column" ? null : editing.columnId) !== columnId) return null;
    return (
      <ColumnEditor
        key={editor.opened}
        editing={editing}
        allowed={editing.kind === "task" ? write : manageColumns}
        editor={editor}
        columns={board.columns}
        ids={ids}
      />
    );
  }

  const newColumn = editorIn(null);

  const cardOf = (taskId: string | null) =>
    write ? board.tasks.find((task) => task.id === taskId) : undefined;
  const moving = cardOf(moveFor);
  const transferring = cardOf(transferFor);

  return (
    <div data-board-view="" className="flex min-h-0 flex-1 flex-col gap-3 max-md:min-h-40">
      {board.board.archived ? <p className="text-muted-foreground">{t("archived")}</p> : null}
      {board.truncated ? <FormMessage kind="info">{t("truncated")}</FormMessage> : null}
      {/* Un fallo sin editor abierto (reordenar columnas) se explica aquí. */}
      {editor.editing === null && editor.problem !== null ? (
        <FormMessage kind="error">{t(editor.problem)}</FormMessage>
      ) : null}
      {/* La región desplazable recibe el foco para poder moverla con el teclado aunque no tenga
          controles (un guest con view): WCAG 2.1.1 y la regla scrollable-region-focusable de axe. */}
      <section
        ref={scroller}
        id={VIEW_REGION_ID}
        aria-label={t("columns")}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- región desplazable
        tabIndex={0}
        // `relative`: los textos `sr-only` de dentro son absolutos y, sin él, ensanchan la página.
        className="relative flex min-h-0 flex-1 items-start gap-4 overflow-x-auto overscroll-x-contain max-md:-mx-4 max-md:snap-x max-md:snap-mandatory max-md:scroll-px-4 max-md:px-4 max-md:data-dragging:snap-none md:pb-4"
      >
        <Relocation container={scroller} version={board.tasks} own={moves.ownMove}>
          {board.columns.map((column, index) => (
            <BoardColumn
              key={column.id}
              column={column}
              index={index}
              count={board.columns.length}
              cards={byColumn.get(column.id) ?? []}
              allowed={board.allowed}
              instance={instance}
              ids={ids}
              menuOpen={manageColumns && menu === column.id}
              onMenu={(open) => setMenu(open ? column.id : null)}
              onEdit={edit}
              onShift={(direction) => {
                setMenu(null);
                editor.move(column.id, direction);
              }}
              editor={editorIn(column.id)}
              renderCard={(card) => (
                <BoardCard
                  key={card.id}
                  card={card}
                  people={people}
                  instance={instance}
                  ids={ids}
                  write={write}
                  menuOpen={cardMenu === card.id}
                  actions={cardActions}
                />
              )}
            />
          ))}
        </Relocation>
        {manageColumns || newColumn !== null ? (
          <div
            className={
              manageColumns
                ? "flex shrink-0 flex-col gap-2 max-md:w-[calc(100%-28px)] max-md:snap-start md:w-72"
                : "hidden"
            }
          >
            {newColumn ?? (
              <Button
                id={ids.newColumn}
                variant="secondary"
                onClick={() => edit({ kind: "new-column" })}
              >
                <Plus aria-hidden="true" className="size-5" />
                {t("newColumn")}
              </Button>
            )}
          </div>
        ) : null}
      </section>
      <ColumnDots scroller={scroller} count={board.columns.length} />
      {moves.dialog}
      {moving === undefined ? null : (
        <MoveDialog
          card={moving}
          columns={board.columns}
          onClose={closeMove}
          // La tarjeta conserva el foco en su botón `⋯`.
          onMove={(choice) => void moveCard(moving.id, choicePlan(choice), ids.card(moving.id))}
          onTransfer={() => {
            setMoveFor(null);
            setTransferFor(moving.id);
          }}
        />
      )}
      {transferring === undefined ? null : (
        <TransferDialog
          key={transferring.id}
          task={transferring}
          save={(change) => send(transferring.id, change)}
          onClose={closeTransfer}
          onDone={(name) => {
            focusHeir(board, transferring.id);
            toast({ message: t("transferred", { key: transferring.key, board: name }) });
          }}
        />
      )}
    </div>
  );
}
