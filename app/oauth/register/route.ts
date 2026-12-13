// RFC 7591 dynamic client registration. AI apps register themselves here before sending the user
// to /oauth/authorize. Nothing is stored: the client id is a signed record of what they registered.
import { json, oauthError, preflight } from "@/lib/mcp/http";
import { issueClientId, redirectUriAllowed } from "@/lib/mcp/tokens";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return oauthError("invalid_client_metadata", "Send the client metadata as JSON.");
  }
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u): u is string => typeof u === "string") : [];
  if (!uris.length || uris.length > 10) return oauthError("invalid_redirect_uri", "Give between 1 and 10 redirect_uris.");
  const bad = uris.find((u) => !redirectUriAllowed(u));
  if (bad) return oauthError("invalid_redirect_uri", `Redirect URI not allowed: ${bad}. Use https, http on localhost, or an app scheme.`);
  const authMethod = (body.token_endpoint_auth_method as string) ?? "none";
  if (authMethod !== "none") return oauthError("invalid_client_metadata", 'Only public clients are supported (token_endpoint_auth_method "none", with PKCE).');

  const name = typeof body.client_name === "string" && body.client_name.trim() ? body.client_name.trim().slice(0, 80) : "An AI app";
  const clientId = await issueClientId({ redirectUris: uris, name });
  return json(
    {
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: name,
      redirect_uris: uris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
    201,
  );
}
export const OPTIONS = preflight;
