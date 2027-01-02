// ¿Se puede crear una cuenta sin que nadie invite? (PRD §6.1, DP-39) Solo en una instalación que aún no
// tiene ninguna con el email confirmado, para los de la lista permitida. Lo pregunta la web sin sesión,
// para enseñar o no `/registro`; quien decide en el alta es `maySignUp` (auth/better-auth.ts).
import { eq } from "drizzle-orm";
import { user } from "../../db/schema/auth";
import { readUseCase } from "../define";

export const signUpOpen = readUseCase(
  "accounts.signUpOpen",
  async (tx, input: { signupEmails: readonly string[] }): Promise<{ open: boolean }> => {
    if (input.signupEmails.length === 0) return { open: false };
    const [verified] = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.emailVerified, true))
      .limit(1);
    return { open: verified === undefined };
  },
);
