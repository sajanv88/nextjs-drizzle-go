import { pgTable, text, timestamp, varchar } from "drizzle-orm/pg-core";

const timestamps = {
  createdAt: timestamp().$type<Date>().notNull().defaultNow(),
};

export const accounts = pgTable("accounts", {
  token: text().$defaultFn(() => "generated"),
  updatedAt: timestamp().$onUpdate(() => new Date()),
  plan: varchar({ length: 10 }).$type<"free" | "pro">().notNull(),
  ...timestamps,
});

export const notes = pgTable("notes", {
  body: text().notNull(),
  ...timestamps,
});
