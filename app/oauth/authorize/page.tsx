// OAuth authorization endpoint: the page an AI app opens to connect to SyncSpace. The request is
// checked here on the server; the sign-in and Allow/Deny happen in AuthorizeClient.
import type { Metadata } from "next";
import { readClientId, redirectUriMatches } from "@/lib/mcp/tokens";
import { AuthorizeClient } from "./AuthorizeClient";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Connect to SyncSpace" };

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Search> }) {
  const q = await searchParams;
  const clientId = one(q.client_id);
  const redirectUri = one(q.redirect_uri);
  const client = clientId ? await readClientId(clientId) : null;

  // Without a known client and a matching redirect we must not redirect anywhere: show an error.
  if (!client) return <Problem text="This connection link isn't valid. Start connecting SyncSpace again from your AI app." />;
  if (!redirectUri || !redirectUriMatches(client.redirectUris, redirectUri)) return <Problem text="This app asked to return to an address it didn't register, so SyncSpace stopped here." />;
  if (one(q.response_type) !== "code") return <Problem text='Unsupported request (response_type must be "code").' />;
  if (!one(q.code_challenge) || one(q.code_challenge_method) !== "S256") return <Problem text="This app didn't use PKCE (S256), which SyncSpace requires." />;

  return (
    <AuthorizeClient
      clientName={client.name}
      redirectHost={new URL(redirectUri).host || new URL(redirectUri).protocol}
      params={{ client_id: clientId, redirect_uri: redirectUri, code_challenge: one(q.code_challenge), state: one(q.state) }}
    />
  );
}

function Problem({ text }: { text: string }) {
  return (
    <main className="flex h-full items-center justify-center bg-bg px-6">
      <div className="w-full max-w-md rounded-[16px] bg-raised p-8 text-center shadow-2xl ring-1 ring-white/10">
        <h1 className="text-2xl font-black">Can&apos;t connect</h1>
        <p className="mt-3 text-muted">{text}</p>
      </div>
    </main>
  );
}
