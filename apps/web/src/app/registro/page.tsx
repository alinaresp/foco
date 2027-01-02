// Crear la primera cuenta de la instalación (FLUJO §1, DP-39). Con cuentas, 404: se entra por
// invitación, con este mismo formulario en /invitacion/<id>.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { loadFromApi } from "../../server/api";
import { SignUpForm } from "./sign-up-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("signUp");
  return { title: t("title") };
}

export default async function SignUpPage() {
  // Gastado el cupo de su red no se sabe si está cerrada: sale «Demasiadas peticiones», no una 404 que
  // engañaría a quien viene a crear la primera.
  const { open } = await loadFromApi((api) => api.session.signUpOpen());
  if (!open) notFound();
  return <SignUpForm />;
}
