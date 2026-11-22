import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono, Outfit } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { THEME_SCRIPT } from "@/lib/theme";
import { Providers } from "./providers";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
// The wordmark's face (D-134); one weight, only used for "Dopl".
const outfit = Outfit({ subsets: ["latin"], weight: "600", variable: "--font-outfit" });
const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Dopl", template: "%s · Dopl" },
  description: "Projects, notes, mail and an AI teammate for the IT team.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  // The canvas colour of each theme (globals.css). It follows the OS, not the
  // in-app choice, since the browser reads it before any script runs.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F5F5F6" },
    { media: "(prefers-color-scheme: dark)", color: "#121214" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The theme script sets `.dark` on <html> before the first paint (D-147),
    // so the class may differ from what the server sent.
    <html
      lang="en"
      className={`${inter.variable} ${jetbrains.variable} ${outfit.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <NextIntlClientProvider>
          <Providers>{children}</Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
