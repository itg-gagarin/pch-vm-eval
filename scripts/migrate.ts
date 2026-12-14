// Command line: `npm run db:migrate` applies new files from db/migrations
// to the database in DATABASE_URL. Use it on your local database or a Neon branch,
// never on production from your own computer (CLAUDE.md section 5).
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { migrate } from "../db/migrate.js";

const url = process.env.DATABASE_URL;
if (!url) {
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
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
