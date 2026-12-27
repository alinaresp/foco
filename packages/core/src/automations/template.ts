// El comentario de una regla con sus variables sustituidas (automations.template-injection). Lo que
// escribió otra persona, un título o un nombre, entra como texto: su Markdown se escapa, y lo que
// parezca una variable dentro de un valor se queda como está, porque se sustituye en una sola pasada.
// Una dirección escrita entera se enlaza sola, como en cualquier comentario: lleva a lo que se lee.
import { type TemplateVariable, templateVariable } from "../schemas/automation";

/** Lo que en Markdown abre un formato, un enlace, una lista, HTML o un enlace automático. */
const MARKUP = /[\\`*_{}[\]<>()#+\-.!|~:=@&$^]/g;

export const asPlainText = (value: string): string =>
  value.replace(/\s+/g, " ").replace(MARKUP, "\\$&");

export const renderTemplate = (
  template: string,
  values: Record<TemplateVariable, string>,
): string =>
  template.replace(templateVariable(), (_, name: string) =>
    asPlainText(values[name as TemplateVariable]),
  );
