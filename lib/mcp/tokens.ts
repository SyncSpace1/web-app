// Stateless OAuth tokens. Nothing is stored server-side: every code and token is an encrypted
// JWT (only this server can read it), and every client id is a signed JWT of what the client
// registered. The Firebase refresh token inside a refresh token is what keeps a connection alive;
// signing out of SyncSpace everywhere (or a password/account change) revokes it.
import "server-only";
import { EncryptJWT, jwtDecrypt, jwtVerify, SignJWT, type JWTPayload } from "jose";
import { tokenSecret } from "./config";

async function derive(purpose: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(`${purpose}:${tokenSecret()}`);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

type Kind = "code" | "access" | "refresh";

export interface CodePayload {
  uid: string;
  idt: string; // Firebase ID token
  idtExp: number;
  frt: string; // Firebase refresh token
  tz: string;
  cid: string; // client id
  ruri: string; // redirect uri
  cc: string; // PKCE code challenge (S256)
}
export interface AccessPayload {
  uid: string;
  idt: string;
  tz: string;
  cid: string;
}
export interface RefreshPayload {
  uid: string;
  frt: string;
  tz: string;
  cid: string;
}
type PayloadFor<K extends Kind> = K extends "code" ? CodePayload : K extends "access" ? AccessPayload : RefreshPayload;

export async function seal<K extends Kind>(kind: K, payload: PayloadFor<K>, expiresAt: number): Promise<string> {
  return new EncryptJWT({ ...payload, k: kind } as unknown as JWTPayload)
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .encrypt(await derive("seal"));
}

/** The payload, or null if the token is forged, expired or of another kind. */
export async function unseal<K extends Kind>(kind: K, token: string): Promise<(PayloadFor<K> & { exp: number }) | null> {
  try {
    const { payload } = await jwtDecrypt(token, await derive("seal"));
    if (payload.k !== kind) return null;
    return payload as unknown as PayloadFor<K> & { exp: number };
  } catch {
    return null;
  }
}

// ---------- client ids (dynamic client registration) ----------

export interface ClientInfo {
  redirectUris: string[];
  name: string;
}

export async function issueClientId(info: ClientInfo): Promise<string> {
  return new SignJWT({ r: info.redirectUris, n: info.name }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().sign(await derive("client"));
}

export async function readClientId(clientId: string): Promise<ClientInfo | null> {
  try {
    const { payload } = await jwtVerify(clientId, await derive("client"));
    if (!Array.isArray(payload.r)) return null;
    return { redirectUris: payload.r as string[], name: typeof payload.n === "string" ? payload.n : "An AI app" };
  } catch {
    return null;
  }
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** https anywhere, http only on this machine, or an app's own scheme (cursor://, vscode://…). */
export function redirectUriAllowed(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash) return false;
  if (u.protocol === "https:") return true;
  if (u.protocol === "http:") return LOOPBACK.has(u.hostname);
  return /^[a-z][a-z0-9+.-]*:$/.test(u.protocol) && !["javascript:", "data:", "file:", "blob:", "vbscript:", "about:"].includes(u.protocol);
}

/** Exact match, except that a loopback address may use any port (RFC 8252 §7.3). */
export function redirectUriMatches(registered: string[], uri: string): boolean {
  if (registered.includes(uri)) return true;
  try {
    const u = new URL(uri);
    if (u.protocol !== "http:" || !LOOPBACK.has(u.hostname)) return false;
    return registered.some((r) => {
      const v = new URL(r);
      return v.protocol === "http:" && v.hostname === u.hostname && v.pathname === u.pathname && v.search === u.search;
    });
  } catch {
    return false;
  }
}

export async function pkceS256(verifier: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  return Buffer.from(hash).toString("base64url");
}
