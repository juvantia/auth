import type { Metadata } from "next";
import { Barlow_Condensed, Cinzel, Space_Grotesk, Inter } from "next/font/google";
import "./globals.css";
import { SuperTokensProvider } from "@/components/auth/SuperTokensProvider";

const cinzel = Cinzel({
  variable: "--font-cinzel",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "900"],
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-grotesk",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

// Neon Vitrum's inscriptions and values.
const barlowCondensed = Barlow_Condensed({
  variable: "--font-barlow",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "Auth | JUVANTIA",
  description: "Secure Identity & Account Center for the Juvantia Ecosystem",
  // The service sign A (style/brand/service-signs); a changed icon gets a new address.
  icons: {
    icon: [
      { url: "/favicon_io/favicon.ico?v=20261026", type: "image/x-icon" },
      { url: "/favicon_io/favicon-16x16.png?v=20261026", type: "image/png", sizes: "16x16" },
      { url: "/favicon_io/favicon-32x32.png?v=20261026", type: "image/png", sizes: "32x32" },
    ],
    apple: { url: "/favicon_io/apple-touch-icon.png?v=20261026", sizes: "180x180" },
  },
  manifest: "/favicon_io/site.webmanifest",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${cinzel.variable} ${spaceGrotesk.variable} ${barlowCondensed.variable} ${inter.variable} antialiased`}
    >
      <body>
        <SuperTokensProvider>{children}</SuperTokensProvider>
      </body>
    </html>
  );
}
