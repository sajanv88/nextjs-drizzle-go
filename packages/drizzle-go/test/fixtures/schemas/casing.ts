import { camelCase, integer, pgTable, snakeCase, text } from "drizzle-orm/pg-core";

export const snakeUsers = snakeCase.table("snake_users", {
  userId: integer().primaryKey(),
  firstName: text().notNull(),
  explicitName: text("Explicit_Col"),
});

export const camelUsers = camelCase.table("camel_users", {
  user_id: integer().primaryKey(),
  last_name: text(),
});

export const plainUsers = pgTable("plain_users", {
  displayName: text(),
});
