// Settings for the MCP server and its OAuth endpoints.
import "server-only";

function need(name: string, value: string | undefined): string {
  if (!value) throw new Error(`${name} is not set. See web-app/README.md → "MCP server".`);
  return value;
}

export const firebaseApiKey = () => need("NEXT_PUBLIC_FIREBASE_API_KEY", process.env.NEXT_PUBLIC_FIREBASE_API_KEY);
export const firebaseProjectId = () => need("NEXT_PUBLIC_FIREBASE_PROJECT_ID", process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID);

/** Encrypts and signs every token the OAuth endpoints hand out. At least 32 characters. */
export function tokenSecret(): string {
  const s = need("MCP_TOKEN_SECRET", process.env.MCP_TOKEN_SECRET);
  if (s.length < 32) throw new Error("MCP_TOKEN_SECRET must be at least 32 characters.");
  return s;
}

/**
 * The site's public origin, e.g. https://syncspace.app. MCP_PUBLIC_URL wins (set it in
 * production, where the server may sit behind a proxy); otherwise it comes from the request.
 */
export function publicOrigin(req: Request): string {
  const fixed = process.env.MCP_PUBLIC_URL;
  if (fixed) return fixed.replace(/\/+$/, "");
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  const proto = req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

export const MCP_PATH = "/api/mcp";
export const SCOPE = "calendar";
