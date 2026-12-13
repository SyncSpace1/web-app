// RFC 8414: where to register, sign in and get tokens.
import { authorizationServerMetadata, json, preflight } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return json(authorizationServerMetadata(req));
}
export const OPTIONS = preflight;
