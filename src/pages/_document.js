import { Html, Head, Main, NextScript } from "next/document";
import { ThemeProvider } from "@/components/themeProvider";

export default function Document() {
  return (
    <Html lang="en">
      <Head />
      <body>
        <ThemeProvider>
          <Main />
          <NextScript />
        </ThemeProvider>
      </body>
    </Html>
  );
}
