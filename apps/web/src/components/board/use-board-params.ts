"use client";

// Los parámetros de la URL de un tablero. Con una tarea abierta en el panel la URL es la suya: la vista
// de detrás conserva los que tenía.
import { useQueryStates } from "nuqs";
import { useState } from "react";
import { type BoardParams, boardParams } from "../list/params";
import { useOnBoard } from "./board-place";

export function useBoardParams() {
  const onBoard = useOnBoard();
  const [current, setParams] = useQueryStates(boardParams);
  const [kept, setKept] = useState<BoardParams>(current);
  if (onBoard && kept !== current) setKept(current);
  return [onBoard ? current : kept, setParams] as const;
}
