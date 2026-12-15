// Command line: `npm run db:migrate` applies new files from db/migrations
// to the database in DATABASE_URL. Use it on your local database or a Neon branch,
// never on production from your own computer (CLAUDE.md section 5).
//
// Vercel runs it on every build (`npm run vercel-build`) with --if-configured:
// a preview build migrates the Neon dev branch, a production build migrates
// production, and a build with no DATABASE_URL skips this step instead of failing.
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { migrate } from "../db/migrate.js";
import { databaseUrl } from "../api/_lib/db.js";

// DATABASE_URL, or DATABASE_URL_DATABASE_URL as Vercel names it for a connected Neon store.
const url = databaseUrl();
if (!url) {
  if (process.argv.includes("--if-configured")) {
    console.log("DATABASE_URL is not set for this environment: migrations skipped.");
    process.exit(0);
  }
  console.error("DATABASE_URL is not set. See README.md, section 'Run it on your computer'.");
  process.exit(1);
}

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "db", "migrations");
const client = new pg.Client({ connectionString: url });
try {
  await client.connect();
  const { applied, skipped } = await migrate(client, dir);
  console.log(`Applied ${applied.length} migration(s)${applied.length ? ": " + applied.join(", ") : ""}.`);
  console.log(`Already applied: ${skipped.length}.`);
} catch (err) {
  // Some connection errors (for example a refused connection) carry only a code, not a message.
  const e = err as Error & { code?: string };
  console.error(`Migrations stopped: ${e.message || e.code || "unknown error"}.`);
  if (e.code === "ECONNREFUSED" || e.code === "ENOTFOUND" || e.code === "ETIMEDOUT") {
    console.error("The database could not be reached. Check DATABASE_URL and that this computer may connect to it.");
  }
  process.exitCode = 1;
} finally {
  await client.end();
}
