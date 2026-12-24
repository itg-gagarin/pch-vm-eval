// /api/uploads (F-01; REQ-001 to REQ-006): upload a CSV file, preview it, save the clean rows.
//
//   GET                  upload log, newest first (data.read: evaluator, Div. Head, management, Admin)
//   GET ?id=123          one upload with all its row errors (data.read)
//   POST action=preview  check the file, try the save and undo it, keep the result in the log (data.upload)
//   POST action=save     save the clean rows of a previewed file as one batch (data.upload)
//   POST action=discard  close a preview without saving (data.upload)
//   POST action=ncfSync  NCF records from the NCF platform, as JSON (data.upload for now; the daily
//                        sync will use an API key once Q-34 is answered). Not a file upload: there is
//                        no NCF upload screen (SPEC section 2). See api/_lib/ncf/sync.ts.
//   POST action=sourceFetch    fetch a data source and show its fields and first records (Admin)
//   POST action=sourcePreview  fetch, map the fields to one template, then preview as for a file (Admin)
//   POST action=sourceLoad     fetch again and save that preview; refused if the data changed (Admin)
//                              Data sources: migration 0012, api/_lib/sources/.
//
// One endpoint for all of this, to stay under the Vercel Hobby limit on functions (docs/PLAN.md).
import { createHash } from "node:crypto";
import type pg from "pg";
import { requirePermission, type CurrentUser } from "./_lib/auth.js";
import { inTransaction, writeAudit } from "./_lib/audit.js";
import { getPool } from "./_lib/db.js";
import { HttpError, handle, json, readJson } from "./_lib/http.js";
import { MAX_FILE_CHARS, MAX_SOURCE_CHARS, TEMPLATES, isDataType, type DataType } from "./_lib/uploads/templates.js";
import { checkFile, type CheckResult, type RowError } from "./_lib/uploads/validate.js";
import { saveRows, type TableCounts } from "./_lib/uploads/save.js";
import type { NumberFormat } from "./_lib/uploads/parse.js";
import { MAX_NCF_RECORDS, checkNcfRecords, saveNcfRecords } from "./_lib/ncf/sync.js";
import { endShowcase } from "./_lib/uploads/end-showcase.js";
import { removeUploaded } from "./_lib/uploads/remove-uploaded.js";
import { can } from "./_lib/permissions.js";
import { fetchSource, isSapAddress } from "./_lib/sources/fetch.js";
import { checkMapping, guessMapping, toCsv, type MappedFile, type Mapping } from "./_lib/sources/mapping.js";
import { recordFetch, saveMapping, sourceForFetch, type SourceView } from "./_lib/sources/store.js";
import { timingSafeEqual } from "node:crypto";
import { LOAD_ORDER } from "./_lib/uploads/templates.js";
import { fileTotals, groupProblems } from "./_lib/uploads/summary.js";

/** How many row errors one answer carries; the rest are in the log (GET ?id=). */
const ERRORS_SHOWN = 200;
const SAMPLE_ROWS = 10;
const ERRORS_IN_DETAIL = 5000;

export const GET = handle(async (request) => {
  // Nightly fetch of data sources (Vercel Cron, vercel.json). Checked before any sign-in: Vercel
  // sends "Authorization: Bearer <CRON_SECRET>", and without that secret nothing happens.
  if (new URL(request.url).searchParams.get("cron") === "sources") return json(await nightlySources(request));
  await requirePermission(request, "data.read");
  const url = new URL(request.url);
  const db = getPool();
  const id = url.searchParams.get("id");
  if (id !== null) {
    if (!/^\d+$/.test(id)) throw new HttpError(400, "The upload id must be a number.");
    const b = await db.query(`${BATCH_SELECT} where b.id = $1 and b.deleted_at is null`, [id]);
    if (!b.rows[0]) throw new HttpError(404, "This upload does not exist.");
    const e = await db.query(
      "select row_no, column_name, message, severity from import_row_error where import_batch_id = $1 order by row_no, id limit $2",
      [id, ERRORS_IN_DETAIL],
    );
    return json({ upload: b.rows[0], errors: e.rows.map(toError), errorsShown: e.rows.length });
  }
  const r = await db.query(`${BATCH_SELECT} where b.deleted_at is null order by b.started_at desc, b.id desc limit 100`);
  return json({ uploads: r.rows });
});

const BATCH_SELECT = `
  select b.id, b.channel, b.data_type, b.file_name, b.status, b.rows_total, b.rows_ok, b.rows_error,
         b.started_at, b.finished_at, b.created_by, b.updated_by, b.summary
    from import_batch b`;

const toError = (r: { row_no: number; column_name: string | null; message: string; severity?: string }) =>
  ({ rowNo: r.row_no, column: r.column_name, message: r.message, severity: r.severity ?? "error" });

export const POST = handle(async (request) => {
  const user = await requirePermission(request, "data.upload");
  const body = await readJson(request);
  switch (body.action) {
    case "preview": return preview(user, readFile(body));
    case "save": return save(user, readFile(body), readBatchId(body));
    case "discard": return discard(user, readBatchId(body));
    case "ncfSync": return ncfSync(user, body);
    // One-off: removes what is left of the masked showcase copy (Admin only; api/_lib/uploads/end-showcase.ts).
    case "endShowcase": return json(await inTransaction((db) => endShowcase(db, user, body.confirm)));
    // Data loaded from files, now that data sources carry everything (22 Dec 2026; api/_lib/uploads/remove-uploaded.ts).
    case "removeUploaded": return json(await inTransaction((db) => removeUploaded(db, user, body)));
    case "sourceFetch": return sourceFetch(adminOnly(user), body);
    case "sourcePreview": return sourcePreview(adminOnly(user), body);
    case "sourceLoad": return sourceLoad(adminOnly(user), body);
    // The nightly load, started by hand: every mapped kind of data at once, in the Admin's name.
    case "sourceLoadAll": return json(await loadSourcesInOrder([Number(body.sourceId)], adminOnly(user)));
    // Every SAP table source (migration 0021) in one go, in load order across them: suppliers, items, PO, MRReg, GRPO.
    case "sapLoadAll": {
      const admin = adminOnly(user);
      const ids = (await getPool().query("select id from data_source where url like 'sap:%' and deleted_at is null order by id")).rows.map((r) => Number(r.id));
      if (ids.length === 0) throw new HttpError(404, "There is no SAP table data source.");
      return json(await loadSourcesInOrder(ids, admin));
    }
    case "sourcePreviewAll": return sourcePreviewAll(adminOnly(user), body);
    case "sourceSaveAll": return sourceSaveAll(adminOnly(user), body);
    default: throw new HttpError(400, 'Say what to do: action "preview", "save", "discard" or "ncfSync".');
  }
});

interface FileInput {
  dataType: DataType;
  fileName: string;
  content: string;
  numberFormat: NumberFormat | "auto";
  sha256: string;
  /** Set when the rows came from a data source rather than a file. */
  sourceId?: number;
  /** For a data source: the records behind each mapped row, kept as original records (A1). */
  sourceRows?: Record<string, string>[][];
  /** No original-record copy (source_record): the rows come from an SAP table, which is the original (migration 0021). */
  noRaw?: boolean;
}

function readFile(body: Record<string, unknown>): FileInput {
  const { dataType, fileName, content, numberFormat = "auto" } = body;
  if (!isDataType(dataType)) throw new HttpError(400, `Choose what the file holds: ${Object.keys(TEMPLATES).join(", ")}.`);
  if (typeof content !== "string") throw new HttpError(400, "The file content is missing.");
  if (content.length > MAX_FILE_CHARS) {
    throw new HttpError(413, "The file is larger than 4 MB. Split it (for example by month) and upload the parts one after another.");
  }
  if (numberFormat !== "auto" && numberFormat !== "id" && numberFormat !== "en") {
    throw new HttpError(400, 'The number format must be "auto", "id" or "en".');
  }
  const name = typeof fileName === "string" && fileName.trim() ? fileName.trim().slice(0, 200) : "upload.csv";
  // The fingerprint covers everything that changes the result, so save can prove it saves what was previewed.
  const sha256 = createHash("sha256").update(`${dataType}\n${numberFormat}\n${content}`).digest("hex");
  return { dataType, fileName: name, content, numberFormat, sha256 };
}

function readBatchId(body: Record<string, unknown>): number {
  const id = Number(body.batchId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, "Say which preview: batchId is missing.");
  return id;
}

/** What the screen needs to show for a checked file. */
function report(batchId: number, status: string, file: FileInput, check: CheckResult, tables: TableCounts) {
  return {
    batchId,
    status,
    dataType: file.dataType,
    fileName: file.fileName,
    delimiter: check.delimiter,
    numberFormat: check.numberFormat,
    missingColumns: check.missingColumns,
    ignoredColumns: check.ignoredColumns,
    rowsTotal: check.rowsTotal,
    rowsOk: check.rows.length,
    rowsError: check.rowsError,
    tables,
    errors: check.errors.slice(0, ERRORS_SHOWN),
    errorsTotal: check.errors.length,
    warnings: check.warnings.slice(0, ERRORS_SHOWN),
    warningsTotal: check.warnings.length,
    // Slice 19 (D2, D4): every problem grouped by column and message, biggest first.
    errorGroups: groupProblems(check.errors),
    warningGroups: groupProblems(check.warnings),
    // D6: totals of the clean rows, to compare with SAP before saving.
    totals: fileTotals(file.dataType, check.rows),
    // D3: old vs new values of the first changed records (from the original records).
    changes: check.changes ?? [],
    sample: check.rows.slice(0, SAMPLE_ROWS),
  };
}

function summary(check: CheckResult, tables: TableCounts) {
  return {
    delimiter: check.delimiter,
    numberFormat: check.numberFormat,
    missingColumns: check.missingColumns,
    ignoredColumns: check.ignoredColumns,
    warnings: check.warnings.length,
    tables,
  };
}

async function saveErrors(db: pg.ClientBase, batchId: number, errors: RowError[], user: string, severity: "error" | "warning" = "error"): Promise<void> {
  if (errors.length === 0) return;
  await db.query(
    `insert into import_row_error (import_batch_id, row_no, column_name, message, severity, created_by, updated_by)
     select $1, t.row_no, t.col, t.msg, $6, $5, $5 from unnest($2::int[], $3::text[], $4::text[]) as t(row_no, col, msg)`,
    [batchId, errors.map((e) => e.rowNo), errors.map((e) => e.column), errors.map((e) => e.message), user, severity],
  );
}

/** Row errors and warnings of a check, both kept in the upload log. */
async function saveProblems(db: pg.ClientBase, batchId: number, check: CheckResult, user: string): Promise<void> {
  await saveErrors(db, batchId, check.errors, user);
  await saveErrors(db, batchId, check.warnings, user, "warning");
}

/**
 * Preview: check the file, then run the real save and undo it (a savepoint), so the counts of
 * new / changed / unchanged rows are exact and any database rule fires now rather than at save.
 * The batch and its row errors are kept, so every upload shows in the log, saved or not.
 */
async function preview(user: CurrentUser, file: FileInput) {
  const out = await inTransaction(async (db) => {
    const check = await checkFile(db, file.dataType, file.content, file.numberFormat, file.sourceRows);
    if (file.noRaw) check.raw = null;
    const failed = check.missingColumns.length > 0 || check.rows.length === 0;
    const b = await db.query(
      `insert into import_batch (channel, data_type, file_name, status, rows_total, rows_ok, rows_error, file_sha256, finished_at, created_by, updated_by, data_source_id)
       values ($9, $1, $2, $3, $4, $5, $6, $7, case when $3 = 'failed' then now() end, $8, $8, $10) returning id`,
      [file.dataType, file.fileName, failed ? "failed" : "preview", check.rowsTotal, check.rows.length, check.rowsError, file.sha256, user.email,
        file.sourceId ? "data_source" : "upload", file.sourceId ?? null],
    );
    const batchId = Number(b.rows[0].id);
    await saveProblems(db, batchId, check, user.email);

    let tables: TableCounts = {};
    if (!failed) {
      await db.query("savepoint preview");
      try {
        tables = await saveRows(db, check, batchId, user.email, file.sourceId ?? null);
      } catch (err) {
        // A database rule the checks did not foresee: show it now, so the save cannot fail later.
        await db.query("rollback to savepoint preview");
        const message = `The database refused the rows: ${(err as Error).message}. Tell the app builder; nothing was saved.`;
        check.errors.unshift({ rowNo: 1, column: null, message });
        await saveErrors(db, batchId, [check.errors[0]], user.email);
        await db.query("update import_batch set status = 'failed', finished_at = now() where id = $1", [batchId]);
        await db.query("update import_batch set summary = $2 where id = $1", [batchId, JSON.stringify(summary(check, {}))]);
        return report(batchId, "failed", file, check, {});
      }
      await db.query("rollback to savepoint preview");
    }
    await db.query("update import_batch set summary = $2 where id = $1", [batchId, JSON.stringify(summary(check, tables))]);
    if (failed) {
      await writeAudit(db, user, { action: "upload.failed", entity: "import_batch", entityId: batchId, after: { dataType: file.dataType, fileName: file.fileName, missingColumns: check.missingColumns } });
    }
    return report(batchId, failed ? "failed" : "preview", file, check, tables);
  });
  // A file that cannot be saved at all (missing column, no clean rows) answers 422, with the full report.
  return json(out, out.status === "failed" ? 422 : 200);
}

/** Save: the same file again, checked again; its clean rows are written as one batch. */
async function save(user: CurrentUser, file: FileInput, batchId: number) {
  const out = await inTransaction(async (db) => {
    const b = await db.query(
      "select status, data_type, file_sha256, rows_ok, rows_error, created_by, data_source_id from import_batch where id = $1 and deleted_at is null for update",
      [batchId],
    );
    const batch = b.rows[0];
    if (!batch) throw new HttpError(404, "This preview does not exist. Preview the file again.");
    if (batch.status !== "preview") throw new HttpError(409, `This upload is already ${batch.status}. Preview the file again to load it.`);
    if (batch.created_by !== user.email) throw new HttpError(403, "Only the person who previewed this file can save it.");
    if (Number(batch.data_source_id ?? 0) !== (file.sourceId ?? 0)) throw new HttpError(409, "This preview came from another file or data source. Preview it again.");
    if (batch.file_sha256 !== file.sha256 || batch.data_type !== file.dataType) {
      throw new HttpError(409, file.sourceId
        ? "The data source sent different data than at the preview (or the mapping changed). Preview it again."
        : "This is not the file that was previewed (the file, its type or the number format changed). Preview it again.");
    }

    // Check again: the database may have changed since the preview (another upload, a feed).
    const check = await checkFile(db, file.dataType, file.content, file.numberFormat, file.sourceRows);
    if (file.noRaw) check.raw = null;
    if (check.rows.length !== batch.rows_ok || check.rowsError !== batch.rows_error) {
      throw new HttpError(409, "The data in the app changed since this preview, so the result would differ. Preview the file again.");
    }
    const tables = await saveRows(db, check, batchId, user.email, file.sourceId ?? null);
    await db.query(
      "update import_batch set status = 'saved', finished_at = now(), summary = $2, updated_by = $3 where id = $1",
      [batchId, JSON.stringify(summary(check, tables)), user.email],
    );
    await writeAudit(db, user, {
      action: "upload.save", entity: "import_batch", entityId: batchId,
      before: { status: "preview" },
      after: { status: "saved", dataType: file.dataType, fileName: file.fileName, rowsOk: check.rows.length, rowsError: check.rowsError, tables },
    });
    return report(batchId, "saved", file, check, tables);
  });
  return json(out);
}

async function discard(user: CurrentUser, batchId: number) {
  await inTransaction(async (db) => {
    const r = await db.query(
      `update import_batch set status = 'discarded', finished_at = now(), updated_by = $2
        where id = $1 and status = 'preview' and created_by = $2 and deleted_at is null returning id`,
      [batchId, user.email],
    );
    if (!r.rows[0]) throw new HttpError(409, "Only an open preview of your own can be discarded.");
    await writeAudit(db, user, { action: "upload.discard", entity: "import_batch", entityId: batchId, before: { status: "preview" }, after: { status: "discarded" } });
  });
  return json({ batchId, status: "discarded" });
}

/**
 * NCF records from the NCF platform, saved as one batch (channel ncf_api) with its row errors kept
 * in the log. Records that pass are saved even if others are refused, as the sync must not stall on
 * one bad NCF; every refusal is listed.
 */
async function ncfSync(user: CurrentUser, body: Record<string, unknown>) {
  if (Array.isArray(body.records) && body.records.length > MAX_NCF_RECORDS) {
    throw new HttpError(413, `Send at most ${MAX_NCF_RECORDS} NCFs per batch.`);
  }
  const source = typeof body.source === "string" && body.source.trim() ? body.source.trim().slice(0, 200) : "NCF platform";
  const out = await inTransaction(async (db) => {
    const check = checkNcfRecords(body.records);
    const total = Array.isArray(body.records) ? body.records.length : 0;
    const b = await db.query(
      `insert into import_batch (channel, data_type, file_name, status, rows_total, created_by, updated_by)
       values ('ncf_api', 'ncf', $1, 'saved', $2, $3, $3) returning id`,
      [source, total, user.email],
    );
    const batchId = Number(b.rows[0].id);
    const saved = await saveNcfRecords(db, check.records, batchId, user.email, check.voided);
    const errors = [...check.errors, ...saved.errors].sort((a, z) => a.rowNo - z.rowNo);
    await saveErrors(db, batchId, errors, user.email);
    const rowsError = new Set(errors.map((e) => e.rowNo)).size;
    const tables = { ncf: { new: saved.counts.new, changed: saved.counts.changed, unchanged: saved.counts.unchanged, void: saved.counts.void } };
    await db.query(
      `update import_batch set rows_ok = $2, rows_error = $3, status = $4, finished_at = now(), summary = $5 where id = $1`,
      [batchId, total - rowsError, rowsError, total - rowsError > 0 || total === 0 ? "saved" : "failed", JSON.stringify({ tables, items: saved.counts.items })],
    );
    await writeAudit(db, user, { action: "ncf.sync", entity: "import_batch", entityId: batchId, after: { source, rowsTotal: total, rowsError, ...tables.ncf } });
    return { batchId, rowsTotal: total, rowsOk: total - rowsError, rowsError, tables, errors: errors.slice(0, ERRORS_SHOWN), errorsTotal: errors.length };
  });
  return json(out);
}

// ---------- Data sources (migration 0012): fetch, map, then the same preview and save as a file ----------

/** Data sources hold another system's key: only a person signed in as Admin may use them. */
function adminOnly(user: CurrentUser): CurrentUser {
  if (user.apiKeyId !== undefined || !can(user.role, "keys.manage")) throw new HttpError(403, "Only the Admin can use data sources.");
  return user;
}

const FETCH_SAMPLE = 20;

/** Fetches the source and shows what it sent: field names, the first records, and a first guess at the mapping. */
async function sourceFetch(_user: CurrentUser, body: Record<string, unknown>) {
  const { source, key } = await sourceForFetch(body.sourceId);
  const started = Date.now();
  let got;
  try {
    got = await fetchSource(source.url, source.headerName, key);
  } catch (err) {
    await recordFetch(source.id, `Failed: ${(err as Error).message}`);
    throw err;
  }
  await recordFetch(source.id, `${got.httpStatus} OK, ${got.rows.length.toLocaleString("en")} records`);
  const guesses = Object.fromEntries(Object.keys(TEMPLATES).map((t) => [t, guessMapping(t as DataType, got.fields)]));
  return json({
    sourceId: source.id, fields: got.fields, recordsTotal: got.rows.length, seconds: Math.round((Date.now() - started) / 100) / 10,
    sample: got.rows.slice(0, FETCH_SAMPLE), guesses,
  });
}

/** Fetches, maps the records to one template and builds the same input a file upload would give. */
async function mappedFile(sourceId: unknown, dataType: DataType, mappingFrom: "body" | "stored", body: Record<string, unknown>): Promise<{ file: FileInput; mapped: MappedFile }> {
  const { source, key } = await sourceForFetch(sourceId);
  const mapping = mappingFrom === "body" ? checkMapping(dataType, body.mapping) : source.mapping[dataType];
  if (!mapping || Object.keys(mapping).length === 0) throw new HttpError(400, `Map at least one field to ${TEMPLATES[dataType].label} first.`);
  let got;
  try {
    got = await fetchSource(source.url, source.headerName, key);
  } catch (err) {
    await recordFetch(source.id, `Failed: ${(err as Error).message}`);
    throw err;
  }
  await recordFetch(source.id, `${got.httpStatus} OK, ${got.rows.length.toLocaleString("en")} records`);
  const mapped = toCsv(dataType, got.fields, got.rows, mapping, source.numberFormat);
  if (mapped.content.length > MAX_SOURCE_CHARS) {
    throw new HttpError(413, `The mapped ${TEMPLATES[dataType].label} come to more than 24 MB. Ask for a smaller feed (for example one year at a time).`);
  }
  const file: FileInput = {
    dataType, fileName: `${source.name} · ${TEMPLATES[dataType].label}`.slice(0, 200), content: mapped.content,
    numberFormat: source.numberFormat, sha256: mapped.sha256, sourceId: source.id,
    // An SAP table is itself the original record (migration 0021): no second copy in source_record.
    sourceRows: mapped.sourceRows, noRaw: isSapAddress(source.url),
  };
  return { file, mapped };
}

const mappingReport = (m: MappedFile) => ({
  recordsIn: m.recordsIn, repeatsMerged: m.repeatsMerged, emptySkipped: m.emptySkipped, missingFields: m.missingFields,
  unmappedFields: m.unmappedFields, personalFields: m.personalFields,
});

function readDataType(v: unknown): DataType {
  if (!isDataType(v)) throw new HttpError(400, `Choose what to load: ${Object.keys(TEMPLATES).join(", ")}.`);
  return v;
}

async function sourcePreview(user: CurrentUser, body: Record<string, unknown>) {
  const dataType = readDataType(body.dataType);
  const { file, mapped } = await mappedFile(body.sourceId, dataType, "body", body);
  const res = await preview(user, file);
  const out = await res.json();
  // The mapping is kept on the source once its preview passes, so the next fetch starts from it and
  // the load (and the nightly load) uses it. A rejected mapping is not kept.
  if (res.status === 200) await inTransaction((db) => saveMapping(db, user, file.sourceId!, dataType, checkMapping(dataType, body.mapping)));
  return json({ ...out, mapping: mappingReport(mapped) }, res.status);
}

async function sourceLoad(user: CurrentUser, body: Record<string, unknown>) {
  const batchId = readBatchId(body);
  const b = (await getPool().query("select data_type, data_source_id from import_batch where id = $1 and deleted_at is null", [batchId])).rows[0];
  if (!b?.data_source_id) throw new HttpError(404, "This preview does not exist or did not come from a data source.");
  if (Number(b.data_source_id) !== Number(body.sourceId)) throw new HttpError(409, "This preview came from another data source.");
  const { file, mapped } = await mappedFile(b.data_source_id, b.data_type, "stored", body);
  const res = await save(user, file, batchId);
  const out = await res.json();
  return json({ ...out, mapping: mappingReport(mapped) }, res.status);
}

// ---------- Load everything from one fetch (Release 1.1 slice 14; improvement list A5, D5) ----------

type Fetched = Awaited<ReturnType<typeof fetchSource>>;

/** The kinds of data a source loads, in load order: those whose mapping passed a preview. */
const mappedKinds = (source: { mapping: Partial<Record<DataType, Mapping>> }) =>
  LOAD_ORDER.filter((t) => source.mapping[t] && Object.keys(source.mapping[t]!).length > 0);

const sourceFileName = (sourceName: string, t: DataType, suffix = "") => `${sourceName} · ${TEMPLATES[t].label}${suffix}`.slice(0, 200);

/** Fetches a source once, recording the outcome on it. */
async function fetchOnce(source: { id: number; url: string; headerName: string | null }, key: string | null, label: string): Promise<Fetched> {
  try {
    const got = await fetchSource(source.url, source.headerName, key);
    await recordFetch(source.id, `${got.httpStatus} OK, ${got.rows.length.toLocaleString("en")} records`);
    return got;
  } catch (err) {
    await recordFetch(source.id, `${label}: fetch failed: ${(err as Error).message}`);
    throw err;
  }
}

/** One kind of data from a fetched feed, checked as a file would be (inside the caller's transaction). */
async function checkKind(db: pg.ClientBase, source: { url: string; mapping: Partial<Record<DataType, Mapping>>; numberFormat: "en" | "id" }, got: Fetched, t: DataType) {
  const mapped = toCsv(t, got.fields, got.rows, source.mapping[t]!, source.numberFormat);
  const tooBig = mapped.content.length > MAX_SOURCE_CHARS;
  const check = await checkFile(db, t, tooBig ? "" : mapped.content, source.numberFormat, mapped.sourceRows);
  if (isSapAddress(source.url)) check.raw = null; // the SAP table is the original record (migration 0021)
  if (tooBig) check.errors.unshift({ rowNo: 1, column: null, message: "The mapped data is larger than 24 MB; ask for a smaller feed (for example one year at a time)." });
  const failed = check.missingColumns.length > 0 || check.rows.length === 0;
  return { mapped, check, failed };
}

/**
 * Preview all (D5): fetch once and preview every mapped kind together, in load order, as if each were
 * saved in turn, so PO lines of a supplier that is new in the same feed pass. Everything is undone at
 * the end; the previews are then kept as batches (status preview) to be saved together.
 */
async function sourcePreviewAll(user: CurrentUser, body: Record<string, unknown>) {
  const { source, key } = await sourceForFetch(body.sourceId);
  const kinds = mappedKinds(source);
  if (kinds.length === 0) throw new HttpError(400, "No mapping has passed a preview yet: preview at least one kind of data first.");
  const got = await fetchOnce(source, key, "Preview all");
  type Result = { t: DataType; sha: string; check: CheckResult; tables: TableCounts; failed: boolean; mapping: ReturnType<typeof mappingReport> };
  const results: Result[] = [];
  // Pass 1, all undone: check and save each kind in order on one connection, then roll back.
  const client = await getPool().connect();
  try {
    await client.query("begin");
    for (const t of kinds) {
      const { mapped, check, failed } = await checkKind(client, source, got, t);
      let tables: TableCounts = {};
      if (!failed) {
        // A batch row is needed for the foreign keys while saving; it is rolled back with the rest.
        const b = await client.query(
          `insert into import_batch (channel, data_type, file_name, status, created_by, updated_by, data_source_id)
           values ('data_source', $1, 'preview all', 'preview', $2, $2, $3) returning id`, [t, user.email, source.id]);
        tables = await saveRows(client, check, Number(b.rows[0].id), user.email, source.id);
      }
      results.push({ t, sha: mapped.sha256, check, tables, failed, mapping: mappingReport(mapped) });
    }
  } finally {
    await client.query("rollback").catch(() => undefined);
    client.release();
  }
  // Pass 2: keep one preview batch per kind, with its errors and warnings, in the upload log.
  const reports = await inTransaction(async (db) => {
    const out = [];
    for (const r of results) {
      const file: FileInput = { dataType: r.t, fileName: sourceFileName(source.name, r.t), content: "", numberFormat: source.numberFormat, sha256: r.sha, sourceId: source.id };
      const b = await db.query(
        `insert into import_batch (channel, data_type, file_name, status, rows_total, rows_ok, rows_error, file_sha256, finished_at, created_by, updated_by, data_source_id, summary)
         values ('data_source', $1, $2, $3, $4, $5, $6, $7, case when $3 = 'failed' then now() end, $8, $8, $9, $10) returning id`,
        [r.t, file.fileName, r.failed ? "failed" : "preview", r.check.rowsTotal, r.check.rows.length, r.check.rowsError, r.sha, user.email, source.id,
          JSON.stringify(summary(r.check, r.tables))]);
      const batchId = Number(b.rows[0].id);
      await saveProblems(db, batchId, r.check, user.email);
      out.push({ ...report(batchId, r.failed ? "failed" : "preview", file, r.check, r.tables), mapping: r.mapping });
    }
    return out;
  });
  return json({ sourceId: source.id, recordsTotal: got.rows.length, kinds: reports });
}

/**
 * Save all (D5): fetch again, make sure every kind is what was previewed, then save them all in one
 * transaction, in load order. Either everything is saved or nothing.
 */
async function sourceSaveAll(user: CurrentUser, body: Record<string, unknown>) {
  const { source, key } = await sourceForFetch(body.sourceId);
  const ids = Array.isArray(body.batchIds) ? body.batchIds.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  if (ids.length === 0) throw new HttpError(400, "Preview all first, then save.");
  const batches = (await getPool().query(
    `select id, data_type, status, file_sha256, rows_ok, rows_error, created_by, data_source_id from import_batch where id = any($1) and deleted_at is null`, [ids],
  )).rows;
  if (batches.length !== ids.length) throw new HttpError(404, "One of these previews does not exist. Preview all again.");
  for (const b of batches) {
    if (b.status !== "preview") throw new HttpError(409, `The ${TEMPLATES[b.data_type as DataType].label} preview is already ${b.status}. Preview all again.`);
    if (b.created_by !== user.email) throw new HttpError(403, "Only the person who previewed can save.");
    if (Number(b.data_source_id) !== source.id) throw new HttpError(409, "These previews came from another data source.");
  }
  batches.sort((a, z) => LOAD_ORDER.indexOf(a.data_type) - LOAD_ORDER.indexOf(z.data_type));
  const got = await fetchOnce(source, key, "Save all");
  const out = await inTransaction(async (db) => {
    const reports = [];
    for (const b of batches) {
      const t = b.data_type as DataType;
      if (!source.mapping[t]) throw new HttpError(409, `The mapping for ${TEMPLATES[t].label} was removed since the preview. Preview all again.`);
      const { mapped, check } = await checkKind(db, source, got, t);
      if (mapped.sha256 !== b.file_sha256) throw new HttpError(409, `The data source sent different ${TEMPLATES[t].label} than at the preview (or the mapping changed). Preview all again; nothing was saved.`);
      if (check.rows.length !== b.rows_ok || check.rowsError !== b.rows_error) throw new HttpError(409, `The data in the app changed since the preview (${TEMPLATES[t].label}). Preview all again; nothing was saved.`);
      const tables = await saveRows(db, check, Number(b.id), user.email, source.id);
      await db.query("update import_batch set status = 'saved', finished_at = now(), summary = $2, updated_by = $3 where id = $1",
        [b.id, JSON.stringify(summary(check, tables)), user.email]);
      await writeAudit(db, user, {
        action: "upload.save", entity: "import_batch", entityId: Number(b.id), before: { status: "preview" },
        after: { status: "saved", source: source.name, dataType: t, saveAll: true, rowsOk: check.rows.length, rowsError: check.rowsError, tables },
      });
      const file: FileInput = { dataType: t, fileName: sourceFileName(source.name, t), content: "", numberFormat: source.numberFormat, sha256: mapped.sha256, sourceId: source.id };
      reports.push({ ...report(Number(b.id), "saved", file, check, tables), mapping: mappingReport(mapped) });
    }
    return reports;
  });
  await recordFetch(source.id, `Saved all: ${out.map((r) => `${TEMPLATES[r.dataType].label} ${r.rowsOk.toLocaleString("en")}`).join(", ")}`);
  return json({ sourceId: source.id, kinds: out });
}

// ---------- Nightly fetch (user request 16 Dec 2026: "the data will flow in non stop") ----------

/**
 * Time after which no further step is started in one nightly call; what is left goes first next night.
 * The function may run 60 s (vercel.json); a step (one kind from one source) takes a few seconds.
 */
const NIGHTLY_BUDGET_MS = 40_000;

/**
 * One nightly job in a fixed order (A5): every source switched on is fetched once (in parallel),
 * then the kinds are loaded in load order ACROSS sources: all suppliers first, then items, PO lines,
 * MRReg, GRPO, P1, so a PO line never waits a night for a supplier that another source brings.
 */
async function nightlySources(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (!secret || secret.length < 16) throw new HttpError(503, "The nightly fetch is not set up: CRON_SECRET is missing in Vercel.");
  if (given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) throw new HttpError(401, "Not the scheduler.");
  const ids = (await getPool().query(
    "select id from data_source where auto_fetch and deleted_at is null order by last_auto_at nulls first, id",
  )).rows.map((r) => Number(r.id));
  return loadSourcesInOrder(ids);
}

/** Fetches each source once, then loads every mapped kind in load order across them. */
async function loadSourcesInOrder(ids: number[], byHand?: CurrentUser) {
  const started = Date.now();
  const label = byHand ? "Loaded all" : "Nightly";
  const ready: { source: SourceView; user: CurrentUser; got: Fetched }[] = [];
  const problems: { sourceId: number; error: string }[] = [];
  await Promise.all(ids.map(async (id) => {
    try {
      const { source, key } = await sourceForFetch(id);
      const who = byHand ?? (await getPool().query(
        `select u.id, u.email, u.name, u.role from data_source d join app_user u on u.id = d.auto_fetch_by and u.deleted_at is null where d.id = $1`, [id],
      )).rows[0];
      if (!byHand && (!who || who.role !== "admin")) {
        await finishSource(id, "Nightly fetch stopped: the Admin who switched it on is no longer Admin. Switch it on again.", true);
        problems.push({ sourceId: id, error: "no admin" });
        return;
      }
      const got = await fetchOnce(source, key, label);
      ready.push({ source, got, user: { id: Number(who.id), email: String(who.email), name: String(who.name), role: who.role } });
    } catch (err) {
      problems.push({ sourceId: id, error: (err as Error).message });
    }
  }));
  const loaded: { sourceId: number; dataType: DataType; batchId: number; rowsOk: number; rowsError: number }[] = [];
  const left: { sourceId: number; dataType: DataType }[] = [];
  for (const t of LOAD_ORDER) {
    for (const r of ready) {
      if (!r.source.mapping[t] || Object.keys(r.source.mapping[t]!).length === 0) continue;
      // An SAP table n8n has not written yet is skipped, not logged as a failed load.
      if (isSapAddress(r.source.url) && r.got.rows.length === 0) continue;
      if (Date.now() - started > NIGHTLY_BUDGET_MS) { left.push({ sourceId: r.source.id, dataType: t }); continue; }
      loaded.push(await loadKind(r.source, r.user, r.got, t, !byHand));
    }
  }
  for (const r of ready) {
    const mine = loaded.filter((l) => l.sourceId === r.source.id);
    const rest = left.filter((l) => l.sourceId === r.source.id);
    const text = isSapAddress(r.source.url) && r.got.rows.length === 0 ? "nothing: the SAP table is empty (n8n has not written it yet)" : mine.length
      ? mine.map((l) => `${TEMPLATES[l.dataType].label} ${l.rowsOk.toLocaleString("en")}${l.rowsError ? ` (${l.rowsError.toLocaleString("en")} with errors)` : ""}`).join(", ")
      : "nothing mapped yet";
    await finishSource(r.source.id, `${label}: ${r.got.rows.length.toLocaleString("en")} records; saved ${text}${rest.length ? `; not reached in time: ${rest.map((l) => TEMPLATES[l.dataType].label).join(", ")}` : ""}`, !byHand);
  }
  return { sources: ids.length, loaded, problems, leftForTomorrow: left };
}

async function finishSource(id: number, result: string, nightly: boolean) {
  await getPool().query(
    `update data_source set ${nightly ? "last_auto_at = now(), " : ""}last_fetched_at = now(), last_result = $2 where id = $1`, [id, result.slice(0, 300)],
  );
}

/** One kind from one fetched source: clean rows saved, rows with errors listed in the upload log. */
async function loadKind(source: SourceView, user: CurrentUser, got: Fetched, dataType: DataType, nightly: boolean) {
  return inTransaction(async (db) => {
    const { mapped, check, failed } = await checkKind(db, source, got, dataType);
    const b = await db.query(
      `insert into import_batch (channel, data_type, file_name, status, rows_total, rows_ok, rows_error, file_sha256, finished_at, created_by, updated_by, data_source_id)
       values ('data_source', $1, $2, $3, $4, $5, $6, $7, now(), $8, $8, $9) returning id`,
      [dataType, sourceFileName(source.name, dataType, nightly ? " (nightly)" : ""), failed ? "failed" : "saved", check.rowsTotal, check.rows.length, check.rowsError, mapped.sha256, user.email, source.id],
    );
    const batchId = Number(b.rows[0].id);
    await saveProblems(db, batchId, check, user.email);
    const tables = failed ? {} : await saveRows(db, check, batchId, user.email, source.id);
    await db.query("update import_batch set summary = $2 where id = $1", [batchId, JSON.stringify(summary(check, tables))]);
    await writeAudit(db, user, {
      action: failed ? "upload.failed" : "upload.save", entity: "import_batch", entityId: batchId,
      after: { nightly, source: source.name, dataType, rowsOk: check.rows.length, rowsError: check.rowsError, tables },
    });
    return { sourceId: source.id, dataType, batchId, rowsOk: check.rows.length, rowsError: check.rowsError };
  });
}
