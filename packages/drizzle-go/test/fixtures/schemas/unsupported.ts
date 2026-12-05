import { inet, integer, interval, pgTable, point } from "drizzle-orm/pg-core";

export const places = pgTable("places", {
  id: integer().primaryKey(),
  location: point(),
  stay: interval(),
  ip: inet(),
});
