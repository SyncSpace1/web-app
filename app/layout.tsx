import type { Metadata, Viewport } from "next";
import { Inter, Nunito } from "next/font/google";
import "./globals.css";
import { ThemeProvider, themeBootScript } from "@/components/providers/ThemeProvider";
import { ToastProvider } from "@/components/providers/ToastProvider";
import { DialogProvider } from "@/components/providers/DialogProvider";

const nunito = Nunito({ subsets: ["latin"], variable: "--font-nunito", display: "swap" });
/** The Alyesha theme's font; not fetched until that theme is used. */
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap", preload: false });

export const metadata: Metadata = {
  title: "SyncSpace",
  description: "A calendar for people who plan things together. Find time together.",
};

export const viewport: Viewport = { themeColor: "#011627", colorScheme: "dark" };

// The shared shell. The signed-in app (and its phone download page) lives in (main)/layout.tsx;
// public pages such as /book/[slug] don't need an account or the phone redirect.
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-theme="Michael" className={`${nunito.variable} ${inter.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body>
        <ThemeProvider>
          <ToastProvider>
            <DialogProvider>{children}</DialogProvider>
          </ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
