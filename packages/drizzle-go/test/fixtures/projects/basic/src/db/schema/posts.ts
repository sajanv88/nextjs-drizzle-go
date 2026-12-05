import { integer, interval, serial, snakeCase, text, uuid } from "drizzle-orm/pg-core";
import { users } from "./users.ts";

export const posts = snakeCase.table("posts", {
  id: serial().primaryKey(),
  authorId: uuid()
    .notNull()
    .references(() => users.id),
  title: text().notNull(),
  readingTime: interval(),
  likes: integer().array(),
});
