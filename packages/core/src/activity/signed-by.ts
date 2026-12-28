// Con qué cuenta se une un evento para decir quién lo hizo: lo de una regla no lo firma quien la creó,
// aunque el evento guarde su cuenta porque actuó con sus permisos (PRD DP-26).
import { and, eq, ne } from "drizzle-orm";
import { user } from "../db/schema/auth";
import { events } from "../db/schema/events";

export const signedBy = and(eq(user.id, events.actorId), ne(events.actorClient, "automation"));
