// /api/uploads (F-01; REQ-001 to REQ-006). The role check is in place now (slice 1);
// the upload itself arrives in slice 2. Buyers have no access to data load; management may read.
import { requirePermission } from "./_lib/auth.js";
import { HttpError, handle } from "./_lib/http.js";

export const GET = handle(async (request) => {
  await requirePermission(request, "data.read");
  throw new HttpError(501, "The upload log arrives in slice 2.");
});

export const POST = handle(async (request) => {
  await requirePermission(request, "data.upload");
  throw new HttpError(501, "Uploads arrive in slice 2.");
});
