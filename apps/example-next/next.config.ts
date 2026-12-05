import { withDrizzleGo } from "drizzle-go/next";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {};

// Generates ./dbgen from src/db/schema.ts before the Go routes in app/api compile,
// and regenerates it on schema changes during `next dev`.
export default withDrizzleGo(nextConfig);
