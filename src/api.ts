// Calls the app's API and turns errors into plain messages for the screen.
export class ApiError extends Error {
  /** body: the full answer, for errors that still carry a result (a rejected upload's report). */
  constructor(public status: number, message: string, public body: unknown = null) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? "GET",
    headers: init.body === undefined ? {} : { "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    credentials: "same-origin",
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const message = (data as { error?: string } | null)?.error
      ?? (res.status === 413 ? "The file is too large to send. Split it and upload the parts one after another." : `The server answered ${res.status}.`);
    throw new ApiError(res.status, message, data);
  }
  return data as T;
}
