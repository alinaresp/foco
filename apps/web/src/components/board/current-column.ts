// Qué columna se ve en el móvil, por dónde va el desplazamiento. Lo plegado no ocupa sitio y no cuenta: el
// formulario de «Nueva columna» se queda montado, oculto, si otra sesión archiva el proyecto.
export function currentColumn(view: {
  scrollLeft: number;
  clientWidth: number;
  scrollWidth: number;
  /** Lo que hay en el tablero, en orden. */
  boxes: readonly { left: number; shown: boolean }[];
}): number {
  const { scrollLeft, clientWidth, scrollWidth } = view;
  const shown = view.boxes.filter((box) => box.shown);
  // La última no llega al borde izquierdo: no hay nada más a la derecha.
  if (scrollLeft > 0 && scrollLeft + clientWidth >= scrollWidth - 1) return shown.length - 1;
  const [first, second] = shown;
  const stride = first && second ? second.left - first.left : clientWidth;
  return Math.round(scrollLeft / stride);
}
