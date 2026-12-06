// Shown to phone visitors instead of the web app: the web layout is built for a large screen,
// so phones get the Android app instead.
import { Logo } from "@/components/brand/Logo";

// The APK lives on a GitHub release, not in this repo, so a new build is one upload
// (see README, "Phones") and needs no commit or redeploy.
export const APK_URL = "https://github.com/SyncSpace1/web-app/releases/latest/download/syncspace.apk";

export function MobileDownload({ ios }: { ios: boolean }) {
  return (
    <main className="flex min-h-full flex-col items-center justify-center gap-6 px-6 py-10 text-center">
      <Logo size={88} tile />
      <div>
        <h1 className="text-3xl font-black">SyncSpace</h1>
        <p className="mt-2 text-sm text-muted">Find time together.</p>
      </div>
      <p className="max-w-xs text-base">
        {ios
          ? "SyncSpace on the web is made for a computer, and the phone app is Android-only for now. Open this page on a computer to use it."
          : "SyncSpace on the web is made for a computer. On your phone, use the Android app."}
      </p>
      {!ios && (
        <>
          <a href={APK_URL} className="w-full max-w-xs rounded-[12px] bg-accent px-5 py-3.5 text-base font-extrabold text-on-accent">
            Download the Android app
          </a>
          <p className="max-w-xs text-xs text-muted">
            After the download, open the file to install it. Android may ask you to allow installs from your browser first.
          </p>
        </>
      )}
    </main>
  );
}
