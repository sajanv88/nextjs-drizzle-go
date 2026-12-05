import { drizzle } from "drizzle-orm/node-postgres";
import { posts, users } from "./schema.ts";

const url = process.env["DATABASE_URL"];
if (url === undefined || url === "") {
  throw new Error("Set DATABASE_URL in .env.local (see .env.example)");
}

const db = drizzle(url);

await db.delete(posts);
await db.delete(users);

const [ada, grace, linus] = await db
  .insert(users)
  .values([
    { email: "ada@example.com", displayName: "Ada", role: "admin", bio: "Writes the engines." },
    { email: "grace@example.com", displayName: "Grace", role: "editor" },
    { email: "linus@example.com", displayName: "Linus", role: "reader" },
  ])
  .returning();

if (ada === undefined || grace === undefined || linus === undefined) {
  throw new Error("seed: users were not inserted");
}

await db.insert(posts).values([
  {
    authorId: ada.id,
    title: "Typed Go routes",
    body: "One schema, two languages.",
    tags: ["go", "drizzle"],
    likes: 42,
    publishedAt: new Date("2026-11-01T09:00:00Z"),
  },
  {
    authorId: ada.id,
    title: "Draft: pools",
    body: "Each dev route gets its own pool.",
    tags: ["go"],
  },
  {
    authorId: grace.id,
    title: "Compilers",
    body: "Notes.",
    tags: ["history"],
    likes: 7,
    publishedAt: new Date("2026-11-20T12:30:00Z"),
  },
]);

await db.$client.end();
process.stdout.write("seeded 3 users and 3 posts\n");
