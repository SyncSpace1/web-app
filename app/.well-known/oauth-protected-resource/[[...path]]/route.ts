// RFC 9728: /.well-known/oauth-protected-resource and /.well-known/oauth-protected-resource/api/mcp
import { json, preflight, protectedResourceMetadata } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return json(protectedResourceMetadata(req));
}
export const OPTIONS = preflight;
