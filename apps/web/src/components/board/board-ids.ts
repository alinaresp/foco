/** Ids de los controles de un tablero: por ellos vuelve el foco al cerrar lo que abrieron. */
export const boardIds = (prefix: string) => ({
  newColumn: `${prefix}-nueva-columna`,
  newTask: (columnId: string | null) => `${prefix}-nueva-${columnId}`,
  columnMenu: (columnId: string) => `${prefix}-menu-${columnId}`,
  columnActions: (columnId: string) => `${prefix}-acciones-${columnId}`,
  card: (taskId: string) => `${prefix}-tarjeta-${taskId}`,
  field: (kind: string, columnId: string | null) => `${prefix}-${kind}-${columnId ?? "nueva"}`,
});

export type BoardIds = ReturnType<typeof boardIds>;
