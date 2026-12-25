// Quién no administra los accesos de «Producto» y con qué error (PRD §6.4): quien no ve el recurso no
// sabe que existe.
import { Forbidden, NotFound } from "../src/errors";
import type { World } from "./fixtures/world";
import { session, token } from "./invitations";

export const refusedOnProject = (world: World) =>
  [
    [session(world.people.member), Forbidden],
    [session(world.people.guestView), Forbidden],
    [session(world.people.guestComment), NotFound],
    [session(world.people.outsider), NotFound],
    [token(world.people.owner), Forbidden],
    [{ via: "system" as const }, Forbidden],
  ] as const;
