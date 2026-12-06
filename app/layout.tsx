import type { Metadata, Viewport } from "next";
import { Nunito } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";
import { ThemeProvider, themeBootScript } from "@/components/providers/ThemeProvider";
import { AuthProvider } from "@/components/providers/AuthProvider";
import { ToastProvider } from "@/components/providers/ToastProvider";
import { DialogProvider } from "@/components/providers/DialogProvider";
import { MobileDownload } from "@/components/mobile/MobileDownload";

const nunito = Nunito({ subsets: ["latin"], variable: "--font-nunito", display: "swap" });

export const metadata: Metadata = {
  title: "SyncSpace",
  description: "A calendar for people who plan things together. Find time together.",
};

export const viewport: Viewport = { themeColor: "#011627", colorScheme: "dark" };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Phones get a download page for the Android app instead of the (desktop-sized) web app.
  const ua = (await headers()).get("user-agent") ?? "";
  const ios = /iPhone|iPod/i.test(ua);
  const phone = ios || /Android.*Mobile|Windows Phone|webOS|BlackBerry|Opera Mini|IEMobile/i.test(ua);
  return (
    <html lang="en" data-theme="Michael" className={nunito.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body>
        {phone ? (
          <MobileDownload ios={ios} />
        ) : (
          <ThemeProvider>
            <ToastProvider>
              <DialogProvider>
                <AuthProvider>{children}</AuthProvider>
              </DialogProvider>
            </ToastProvider>
          </ThemeProvider>
        )}
      </body>
    </html>
  );
}
