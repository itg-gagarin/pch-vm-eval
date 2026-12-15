// /api/auth (F-10): who am I (GET), sign in with the dummy login (POST), sign out (DELETE).
// This is the only endpoint besides /api/health that answers without a signed-in user,
// because it is how a user signs in. It never returns anyone else's data.
import { DUMMY_USERS, devLoginEnabled, getCurrentUser, showcaseUntil } from "./_lib/auth.js";
import { inTransaction, writeAudit } from "./_lib/audit.js";
import { HttpError, handle, json, readJson } from "./_lib/http.js";
import { clearSessionCookie, createSessionValue, sessionCookie } from "./_lib/session.js";

export const GET = handle(async (request) => {
  const user = await getCurrentUser(request);
  const dev = devLoginEnabled();
  return json({
    user,
    login: { provider: dev ? "dev" : "none", dummyUsers: dev ? DUMMY_USERS : [], showcaseUntil: showcaseUntil() },
  });
});

export const POST = handle(async (request) => {
  if (!devLoginEnabled()) {
    throw new HttpError(403, "Sign-in is not set up for this environment yet (company login: SPEC Q-02).");
  }
  const body = await readJson(request);
  const email = String(body.email ?? "").trim().toLowerCase();
  if (!email) throw new HttpError(400, "Choose a user to sign in as.");

  const userId = await inTransaction(async (client) => {
    // Create the made-up user on first use. A removed user is not brought back.
    const dummy = DUMMY_USERS.find((u) => u.email === email);
    if (dummy) {
      const exists = await client.query("select 1 from app_user where email = $1", [email]);
      if (exists.rowCount === 0) {
        const created = await client.query(
          `insert into app_user (email, name, role, created_by, updated_by)
           values ($1, $2, $3, 'system:dev-login', 'system:dev-login') returning id, email, name, role`,
          [dummy.email, dummy.name, dummy.role],
        );
        await writeAudit(client, { id: null, email: "system:dev-login" }, {
          action: "user.create", entity: "app_user", entityId: created.rows[0].id, after: created.rows[0],
        });
      }
    }
    const r = await client.query("select id, email from app_user where email = $1 and deleted_at is null", [email]);
    if (r.rowCount === 0) throw new HttpError(403, "This user does not exist or was removed.");
    const id = Number(r.rows[0].id);
    await writeAudit(client, { id, email }, { action: "auth.login", entity: "app_user", entityId: id, after: { provider: "dev" } });
    return id;
  });

  return json({ ok: true }, 200, { "set-cookie": sessionCookie(request, createSessionValue(userId)) });
});

export const DELETE = handle(async (request) => {
  return json({ ok: true }, 200, { "set-cookie": clearSessionCookie(request) });
});
