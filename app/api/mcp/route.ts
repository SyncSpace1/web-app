// The SyncSpace MCP server: https://<site>/api/mcp (Streamable HTTP, stateless).
// Every request carries an access token from /oauth/token; the token holds the user's Firebase
// ID token, so everything the tools do runs as that user under the Firestore security rules.
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { MCP_PATH, publicOrigin, SCOPE } from "@/lib/mcp/config";
import { CORS, preflight, resourceMetadataUrl } from "@/lib/mcp/http";
import { unseal } from "@/lib/mcp/tokens";
import { UserFirestore } from "@/lib/mcp/firestore";
import { Calendar, validTimeZone } from "@/lib/mcp/calendar";
import { createServer } from "@/lib/mcp/tools";
import { AgentCalendar, agentSettingsFromDoc } from "@/lib/mcp/agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function unauthorized(req: Request, description: string): Response {
  return new Response(JSON.stringify({ error: "invalid_token", error_description: description }), {
    status: 401,
    headers: {
      "Content-Type": "application/json",
      // Points the client at /.well-known/oauth-protected-resource, which starts the sign-in flow.
      "WWW-Authenticate": `Bearer error="invalid_token", error_description="${description}", resource_metadata="${resourceMetadataUrl(req)}"`,
      ...CORS,
    },
  });
}

async function handle(req: Request): Promise<Response> {
  const header = req.headers.get("authorization") ?? "";
  const token = /^Bearer\s+(.+)$/i.exec(header)?.[1];
  if (!token) return unauthorized(req, "Sign in to SyncSpace to use this server.");
  const session = await unseal("access", token);
  if (!session) return unauthorized(req, "The access token is invalid or has expired.");

  const tz = validTimeZone(session.tz);
  const cal = new Calendar(new UserFirestore(session.idt), session.uid, tz);
  // The assistant calendar's tools exist only while the user has it switched on in Settings.
  const userDoc = await cal.fs.get(`users/${session.uid}`).catch(() => null);
  const server = createServer(cal, new AgentCalendar(cal, agentSettingsFromDoc(userDoc?.data)));
  // Stateless: a fresh server and transport per request, JSON responses instead of SSE streams.
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  const res = await transport.handleRequest(req, {
    authInfo: {
      token,
      clientId: session.cid,
      scopes: [SCOPE],
      expiresAt: session.exp,
      resource: new URL(`${publicOrigin(req)}${MCP_PATH}`),
      extra: { uid: session.uid },
    },
  });
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
export const OPTIONS = preflight;
