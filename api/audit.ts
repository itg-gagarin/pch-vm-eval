// /api/audit (F-10; REQ-022): read the audit trail.
// Admin and Div. Head read every entry; an evaluator reads only their own; buyers and management none.
import { requireUser } from "./_lib/auth.js";
import { getPool } from "./_lib/db.js";
import { HttpError, handle, json } from "./_lib/http.js";
import { can } from "./_lib/permissions.js";

export const GET = handle(async (request) => {
  const user = await requireUser(request);
  const all = can(user.role, "audit.read_all");
  if (!all && !can(user.role, "audit.read_own")) {
    throw new HttpError(403, "Your role does not allow reading the audit trail.");
  }
  const params = new URL(request.url).searchParams;
  const limit = Math.min(Math.max(Number(params.get("limit")) || 100, 1), 500);
  const beforeId = Number(params.get("before")) || null; // for paging: entries older than this id

  const r = await getPool().query(
    `select id, created_at as at, user_email as "user", action, entity, entity_id, run_id, before, after
       from audit_log
      where ($1::boolean or user_id = $2)
        and ($3::bigint is null or id < $3)
      order by id desc
      limit $4`,
    [all, user.id, beforeId, limit],
  );
  return json({ entries: r.rows, scope: all ? "all" : "own" });
});
