"use client";

// El valor de un campo personalizado, para leerlo.
import type { FieldDef, FieldValue } from "@foco/core";
import { useTranslations } from "next-intl";
import { shownDay, shownNumber } from "./format";

export function FieldText({
  field,
  value,
}: {
  field: Pick<FieldDef, "type" | "options">;
  value: FieldValue;
}) {
  const t = useTranslations("fields");
  if (typeof value === "boolean") return <span>{t(value ? "yes" : "no")}</span>;
  const text =
    typeof value === "number"
      ? shownNumber(value)
      : field.type === "date"
        ? shownDay(value)
        : field.type === "select"
          ? (field.options.find((option) => option.optionId === value)?.name ?? "")
          : value;
  return (
    <span dir="auto" className="wrap-anywhere [unicode-bidi:isolate]" data-user-content>
      {text}
    </span>
  );
}
