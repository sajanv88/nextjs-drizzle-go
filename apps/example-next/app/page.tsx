const routes = [
  { href: "/api/users", note: "builder: OrderBy + Limit, optional ?role=editor" },
  { href: "/api/posts", note: "raw SQL join with dbgen.Query[T]" },
];

export default function Home() {
  return (
    <main>
      <h1>drizzle-go example</h1>
      <p>
        These endpoints are <code>route.go</code> handlers that query Postgres with the Go package
        generated from <code>src/db/schema.ts</code>.
      </p>
      <ul>
        {routes.map((route) => (
          <li key={route.href}>
            <a href={route.href}>{route.href}</a>: {route.note}
          </li>
        ))}
        <li>
          <code>/api/users/[id]</code>: One, Count and a filtered list for a single user
        </li>
      </ul>
    </main>
  );
}
