import { isPublicError } from "@foco/api";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { safeReturnPath } from "../../components/account/return-path";
import { loadFromApi } from "../../server/api";
import { SignInForm } from "./sign-in-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("signIn");
  return { title: t("title") };
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const volver = params["volver"];
  const { open } = await loadFromApi((api) =>
    api.session.signUpOpen().catch((error: unknown) => {
      // Gastado el cupo de su red, que al menos pueda entrar: lo único que falta es el enlace al alta.
      if (isPublicError(error) && error.code === "TOO_MANY_REQUESTS") return { open: false };
      throw error;
    }),
  );
  return (
    <SignInForm
      returnPath={safeReturnPath(typeof volver === "string" ? volver : null)}
      signUp={open}
    />
  );
}
