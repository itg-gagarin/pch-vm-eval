// GET /api/health: says whether the app and its database are up.
// Returns no business data and no user data, so it is the one endpoint without a role check
// (pending decision in docs/DECISIONS.md). Every other endpoint must check the role (REQ-022).
import { checkDatabase } from "./_lib/db.js";

export async function GET(): Promise<Response> {
  const database = await checkDatabase();
  const ok = database.status === "up";
  return Response.json(
    { ok, app: "pch-vm-supplier-evaluation", database },
    { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
