// Server-side Firestore access for the MCP server, through the Firestore REST API with the
// signed-in user's Firebase ID token. Requests run AS that user, so the same security rules
// that guard the apps guard the MCP server: it can never read or write more than the user can.
import "server-only";
import { firebaseApiKey, firebaseProjectId } from "./config";

export class FirestoreError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type Json = Record<string, unknown>;
type Value = Json;

// ---------- value encoding (JS <-> Firestore REST "Value") ----------

export function encode(v: unknown): Value {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "string") return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encode) } };
  if (typeof v === "object") return { mapValue: { fields: encodeFields(v as Json) } };
  throw new Error(`Can't store a ${typeof v} in Firestore`);
}

export function encodeFields(o: Json): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = encode(v);
  return out;
}

export function decode(v: Value | undefined): unknown {
  if (!v) return undefined;
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("stringValue" in v) return v.stringValue;
  if ("timestampValue" in v) return new Date(v.timestampValue as string);
  if ("arrayValue" in v) return (((v.arrayValue as Json).values as Value[]) ?? []).map(decode);
  if ("mapValue" in v) return decodeFields(((v.mapValue as Json).fields as Record<string, Value>) ?? {});
  if ("referenceValue" in v) return v.referenceValue;
  if ("geoPointValue" in v) return v.geoPointValue;
  if ("bytesValue" in v) return v.bytesValue;
  return undefined;
}

export function decodeFields(fields: Record<string, Value> | undefined): Json {
  const out: Json = {};
  for (const [k, v] of Object.entries(fields ?? {})) out[k] = decode(v);
  return out;
}

export interface Doc {
  id: string;
  path: string;
  data: Json;
}

function toDoc(raw: Json): Doc {
  const name = raw.name as string;
  const path = name.split("/documents/")[1];
  return { id: path.split("/").pop()!, path, data: decodeFields(raw.fields as Record<string, Value>) };
}

// ---------- queries ----------

export type Filter =
  | { field: string; op: "==" | "!=" | "<" | "<=" | ">" | ">=" | "array-contains"; value: unknown }
  | { field: string; op: "is-not-null" };

const OPS = {
  "==": "EQUAL",
  "!=": "NOT_EQUAL",
  "<": "LESS_THAN",
  "<=": "LESS_THAN_OR_EQUAL",
  ">": "GREATER_THAN",
  ">=": "GREATER_THAN_OR_EQUAL",
  "array-contains": "ARRAY_CONTAINS",
} as const;

function filterJson(f: Filter): Json {
  if (f.op === "is-not-null") return { unaryFilter: { op: "IS_NOT_NULL", field: { fieldPath: f.field } } };
  return { fieldFilter: { field: { fieldPath: f.field }, op: OPS[f.op], value: encode(f.value) } };
}

// ---------- client ----------

/** One user's view of Firestore. Every call carries their ID token. */
export class UserFirestore {
  private base: string;
  private root: string;

  constructor(private idToken: string) {
    this.root = `projects/${firebaseProjectId()}/databases/(default)/documents`;
    this.base = `https://firestore.googleapis.com/v1/${this.root}`;
  }

  private async call(method: string, url: string, body?: unknown): Promise<Json | Json[] | null> {
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${this.idToken}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    if (res.status === 404 && method === "GET") return null;
    if (!res.ok) {
      let msg = res.statusText;
      try {
        msg = ((await res.json()) as { error?: { message?: string } }).error?.message ?? msg;
      } catch {
        /* keep statusText */
      }
      if (res.status === 401) msg = "The SyncSpace sign-in has expired. Reconnect SyncSpace in your AI app.";
      if (res.status === 403) msg = `Not allowed: ${msg}`;
      throw new FirestoreError(res.status, msg);
    }
    return res.status === 204 ? null : ((await res.json()) as Json | Json[]);
  }

  /** A doc, or null if it doesn't exist. Throws FirestoreError(403) if the rules refuse it. */
  async get(path: string): Promise<Doc | null> {
    const raw = (await this.call("GET", `${this.base}/${path}`)) as Json | null;
    return raw ? toDoc(raw) : null;
  }

  /** Like get, but a refusal by the rules also counts as "not there". */
  async tryGet(path: string): Promise<Doc | null> {
    try {
      return await this.get(path);
    } catch (e) {
      if (e instanceof FirestoreError && e.status === 403) return null;
      throw e;
    }
  }

  /** Every doc in a collection (pages through it). */
  async list(collectionPath: string): Promise<Doc[]> {
    const out: Doc[] = [];
    let token = "";
    do {
      const raw = (await this.call("GET", `${this.base}/${collectionPath}?pageSize=300${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`)) as Json | null;
      for (const d of ((raw?.documents as Json[]) ?? [])) out.push(toDoc(d));
      token = (raw?.nextPageToken as string) ?? "";
    } while (token);
    return out;
  }

  /** Runs a query on `collectionPath` (e.g. "users/abc/events" or "sharedEvents"). */
  async query(collectionPath: string, filters: Filter[] = []): Promise<Doc[]> {
    const parts = collectionPath.split("/");
    const collectionId = parts.pop()!;
    const parent = parts.length ? `${this.base}/${parts.join("/")}` : this.base;
    const where = filters.length === 0 ? undefined : filters.length === 1 ? filterJson(filters[0]) : { compositeFilter: { op: "AND", filters: filters.map(filterJson) } };
    const rows = (await this.call("POST", `${parent}:runQuery`, { structuredQuery: { from: [{ collectionId }], ...(where ? { where } : {}) } })) as Json[];
    return rows.filter((r) => r.document).map((r) => toDoc(r.document as Json));
  }

  /** New doc with an automatic id. Returns the id. */
  async create(collectionPath: string, data: Json): Promise<string> {
    const raw = (await this.call("POST", `${this.base}/${collectionPath}`, { fields: encodeFields(data) })) as Json;
    return toDoc(raw).id;
  }

  /**
   * Changes the named top-level fields of an existing doc. A field set to `undefined` is
   * removed from the doc (it is in the update mask but not in the body).
   */
  async update(path: string, patch: Json): Promise<void> {
    const mask = Object.keys(patch)
      .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
      .join("&");
    await this.call("PATCH", `${this.base}/${path}?${mask}&currentDocument.exists=true`, { fields: encodeFields(patch) });
  }

  /**
   * Adds `value` to (or takes it out of) the array at `field`, leaving what others change in it at the
   * same moment alone, and sets the top-level fields of `patch`.
   */
  async updateArray(path: string, field: string[], value: unknown, add: boolean, patch: Json): Promise<void> {
    const fieldPath = field.map((k) => (/^[A-Za-z_]\w*$/.test(k) ? k : `\`${k.replace(/[\\`]/g, "\\$&")}\``)).join(".");
    const values = { values: [encode(value)] };
    await this.call("POST", `${this.base}:commit`, {
      writes: [
        {
          update: { name: `${this.root}/${path}`, fields: encodeFields(patch) },
          updateMask: { fieldPaths: Object.keys(patch) },
          updateTransforms: [{ fieldPath, ...(add ? { appendMissingElements: values } : { removeAllFromArray: values }) }],
          currentDocument: { exists: true },
        },
      ],
    });
  }

  async delete(path: string): Promise<void> {
    await this.call("DELETE", `${this.base}/${path}`);
  }

  /** Overwrites several docs in one atomic write. */
  async setAll(docs: { path: string; data: Json }[]): Promise<void> {
    await this.call("POST", `${this.base}:commit`, {
      writes: docs.map((d) => ({ update: { name: `${this.root}/${d.path}`, fields: encodeFields(d.data) } })),
    });
  }
}

// ---------- Firebase Auth tokens ----------

export interface FirebaseSession {
  uid: string;
  idToken: string;
  refreshToken: string;
  /** Seconds since epoch when idToken stops working. */
  expiresAt: number;
}

/**
 * Trades a Firebase refresh token for a fresh ID token. Google answers with the user's uid, so a
 * successful call also proves who the token belongs to.
 */
export async function refreshFirebaseSession(refreshToken: string, referer?: string): Promise<FirebaseSession> {
  const res = await fetch(`https://securetoken.googleapis.com/v1/token?key=${firebaseApiKey()}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      // Browser API keys are often limited to the site's domains; say where we're calling from.
      ...(referer ? { Referer: referer } : {}),
    },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => ({}))) as Json;
  if (!res.ok) {
    const msg = ((body.error as Json)?.message as string) ?? res.statusText;
    throw new FirestoreError(res.status, `Firebase sign-in refresh failed: ${msg}`);
  }
  return {
    uid: body.user_id as string,
    idToken: body.id_token as string,
    refreshToken: body.refresh_token as string,
    expiresAt: Math.floor(Date.now() / 1000) + Number(body.expires_in ?? 3600),
  };
}
