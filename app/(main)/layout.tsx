import { headers } from "next/headers";
import { AuthProvider } from "@/components/providers/AuthProvider";
import { MobileDownload } from "@/components/mobile/MobileDownload";

export default async function MainLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Phones get a download page for the Android app instead of the (desktop-sized) web app.
  const ua = (await headers()).get("user-agent") ?? "";
  const ios = /iPhone|iPod/i.test(ua);
  const phone = ios || /Android.*Mobile|Windows Phone|webOS|BlackBerry|Opera Mini|IEMobile/i.test(ua);
  return phone ? <MobileDownload ios={ios} /> : <AuthProvider>{children}</AuthProvider>;
}
