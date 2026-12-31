"use client";

/** Las acciones de una columna o de una tarjeta, desplegadas bajo su botón `⋯`. */
export function ActionMenu({
  id,
  items,
}: {
  id: string;
  items: readonly { label: string; act: () => void }[];
}) {
  return (
    <ul id={id} className="appear bg-card flex flex-col rounded-control border border-border p-1">
      {items.map((item) => (
        <li key={item.label}>
          <button
            type="button"
            onClick={item.act}
            className="flex min-h-11 w-full items-center rounded-control px-2 text-left text-sm hover:bg-muted"
          >
            {item.label}
          </button>
        </li>
      ))}
    </ul>
  );
}
