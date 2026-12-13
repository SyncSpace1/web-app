// OAuth token endpoint: trades an authorization code (with its PKCE verifier) or a refresh token
// for an access token. Access tokens live as long as the Firebase ID token inside them (~1 hour).
import { publicOrigin, SCOPE } from "@/lib/mcp/config";
import { json, oauthError, preflight, readParams } from "@/lib/mcp/http";
import { pkceS256, redirectUriMatches, readClientId, seal, unseal } from "@/lib/mcp/tokens";
import { refreshFirebaseSession, type FirebaseSession } from "@/lib/mcp/firestore";

export const dynamic = "force-dynamic";

const REFRESH_TTL = 90 * 86_400; // seconds; each refresh hands out a new one

async function issue(s: Pick<FirebaseSession, "uid" | "idToken" | "refreshToken" | "expiresAt">, tz: string, cid: string): Promise<Response> {
  const now = Math.floor(Date.now() / 1000);
  const accessExp = s.expiresAt - 60; // stop a minute before Firebase does
  const access = await seal("access", { uid: s.uid, idt: s.idToken, tz, cid }, accessExp);
  const refresh = await seal("refresh", { uid: s.uid, frt: s.refreshToken, tz, cid }, now + REFRESH_TTL);
  return json({ access_token: access, token_type: "Bearer", expires_in: Math.max(accessExp - now, 60), refresh_token: refresh, scope: SCOPE });
}

export async function POST(req: Request) {
  const p = await readParams(req);

  if (p.grant_type === "authorization_code") {
    if (!p.code || !p.code_verifier) return oauthError("invalid_request", "code and code_verifier are required.");
    const code = await unseal("code", p.code);
    if (!code) return oauthError("invalid_grant", "The authorization code is invalid or has expired.");
    if (p.client_id && p.client_id !== code.cid) return oauthError("invalid_grant", "The code was issued to another client.");
    const client = await readClientId(code.cid);
    if (!client) return oauthError("invalid_client", "Unknown client.");
    if (p.redirect_uri && (p.redirect_uri !== code.ruri || !redirectUriMatches(client.redirectUris, p.redirect_uri))) return oauthError("invalid_grant", "redirect_uri doesn't match.");
    if ((await pkceS256(p.code_verifier)) !== code.cc) return oauthError("invalid_grant", "PKCE verification failed.");
    return issue({ uid: code.uid, idToken: code.idt, refreshToken: code.frt, expiresAt: code.idtExp }, code.tz, code.cid);
  }

  if (p.grant_type === "refresh_token") {
    if (!p.refresh_token) return oauthError("invalid_request", "refresh_token is required.");
    const r = await unseal("refresh", p.refresh_token);
    if (!r) return oauthError("invalid_grant", "The refresh token is invalid or has expired. Connect SyncSpace again.");
    if (p.client_id && p.client_id !== r.cid) return oauthError("invalid_grant", "The refresh token was issued to another client.");
    let s: FirebaseSession;
    try {
      s = await refreshFirebaseSession(r.frt, publicOrigin(req));
    } catch {
      return oauthError("invalid_grant", "SyncSpace sign-in was revoked or has expired. Connect SyncSpace again.");
    }
    if (s.uid !== r.uid) return oauthError("invalid_grant", "Account mismatch.");
    return issue(s, r.tz, r.cid);
  }

  return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
}
export const OPTIONS = preflight;
