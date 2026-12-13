// Called by the consent page (/oauth/authorize) once the user is signed in and clicks Allow.
// The browser sends its Firebase refresh token; trading it with Google proves who the user is.
// Answers with the URL to send the browser back to, carrying the authorization code.
import { publicOrigin } from "@/lib/mcp/config";
import { json } from "@/lib/mcp/http";
import { redirectUriMatches, readClientId, seal } from "@/lib/mcp/tokens";
import { refreshFirebaseSession } from "@/lib/mcp/firestore";
import { validTimeZone } from "@/lib/mcp/calendar";

export const dynamic = "force-dynamic";

const CODE_TTL = 5 * 60;

export async function POST(req: Request) {
  // Only the consent page on this site may call this.
  const origin = req.headers.get("origin");
  if (origin && origin !== publicOrigin(req) && origin !== new URL(req.url).origin) return json({ error: "Wrong origin." }, 403);

  let b: Record<string, string>;
  try {
    b = (await req.json()) as Record<string, string>;
  } catch {
    return json({ error: "Bad request." }, 400);
  }
  const client = b.client_id ? await readClientId(b.client_id) : null;
  if (!client) return json({ error: "Unknown app. Start connecting again from your AI app." }, 400);
  if (!b.redirect_uri || !redirectUriMatches(client.redirectUris, b.redirect_uri)) return json({ error: "This app's return address doesn't match what it registered." }, 400);
  if (!b.code_challenge) return json({ error: "Missing PKCE code challenge." }, 400);

  const back = new URL(b.redirect_uri);
  if (b.state) back.searchParams.set("state", b.state);

  if (b.decision !== "allow") {
    back.searchParams.set("error", "access_denied");
    back.searchParams.set("error_description", "The user declined.");
    return json({ redirect: back.toString() });
  }

  if (!b.refresh_token) return json({ error: "Sign in first." }, 400);
  let s;
  try {
    s = await refreshFirebaseSession(b.refresh_token, publicOrigin(req));
  } catch (e) {
    console.error("[SyncSpace MCP] approve: Firebase refresh failed", e);
    return json({ error: "Couldn't confirm your SyncSpace sign-in. Sign out, sign in again and retry." }, 401);
  }

  const code = await seal(
    "code",
    { uid: s.uid, idt: s.idToken, idtExp: s.expiresAt, frt: s.refreshToken, tz: validTimeZone(b.time_zone), cid: b.client_id, ruri: b.redirect_uri, cc: b.code_challenge },
    Math.floor(Date.now() / 1000) + CODE_TTL,
  );
  back.searchParams.set("code", code);
  return json({ redirect: back.toString() });
}
