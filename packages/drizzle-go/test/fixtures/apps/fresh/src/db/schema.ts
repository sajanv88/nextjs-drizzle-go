import { integer, pgEnum, snakeCase, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", ["admin", "member"]);

export const users = snakeCase.table("users", {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique(),
  role: userRole().notNull().default("member"),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const posts = snakeCase.table("posts", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  authorId: uuid()
    .notNull()
    .references(() => users.id),
  title: text().notNull(),
});
