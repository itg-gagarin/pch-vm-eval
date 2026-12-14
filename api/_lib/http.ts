// Small helpers for JSON responses and clear error messages.

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

export function error(status: number, message: string): Response {
  return json({ error: message }, status);
}

/** Thrown inside a handler to stop and answer with this status and message. */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/**
 * Reads a JSON body. Changing requests must send JSON: a form on another website
 * cannot send JSON to this app without the browser asking first, which blocks
 * cross-site request forgery together with the SameSite cookie.
 */
export async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) {
    throw new HttpError(415, "Send the request as JSON (content-type: application/json).");
  }
  try {
    const body = await request.json();
    if (body === null || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "The request body is not valid JSON.");
  }
}

/** Wraps a handler so HttpError becomes a clean answer and anything else a generic 500. */
export function handle(fn: (request: Request) => Promise<Response>): (request: Request) => Promise<Response> {
  return async (request) => {
    try {
      return await fn(request);
    } catch (err) {
      if (err instanceof HttpError) return error(err.status, err.message);
      console.error(err);
      return error(500, "Something went wrong on the server. Try again; if it keeps happening, tell the app builder.");
    }
  };
}
