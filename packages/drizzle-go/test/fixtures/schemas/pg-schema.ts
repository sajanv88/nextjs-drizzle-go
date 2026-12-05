import { integer, pgSchema, text, uuid } from "drizzle-orm/pg-core";

export const auth = pgSchema("auth");

export const sessionKind = auth.enum("session_kind", ["web", "api"]);

export const sessions = auth.table("sessions", {
  id: uuid().primaryKey(),
  userId: integer("user_id").notNull(),
  kind: sessionKind().notNull(),
  note: text(),
});
