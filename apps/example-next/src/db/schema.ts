import { integer, pgEnum, snakeCase, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", ["admin", "editor", "reader"]);

export const users = snakeCase.table("users", {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique(),
  displayName: text().notNull(),
  role: userRole().notNull().default("reader"),
  bio: text(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const posts = snakeCase.table("posts", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  authorId: uuid()
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  title: text().notNull(),
  body: text().notNull(),
  tags: text().array().notNull().default([]),
  likes: integer().notNull().default(0),
  publishedAt: timestamp({ withTimezone: true }),
});
