import { pgEnum, snakeCase, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", ["admin", "member"]);

export const users = snakeCase.table("users", {
  id: uuid().primaryKey().defaultRandom(),
  email: varchar({ length: 255 }).notNull().unique(),
  displayName: text(),
  role: userRole().notNull().default("member"),
  plan: text().$type<"free" | "pro">().notNull(),
  inviteCode: text().$defaultFn(() => crypto.randomUUID()),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});
