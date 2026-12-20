import "./globals.css";
import { TopNav } from "@/components/TopNav";
import { ThemeProvider } from "@/components/ThemeProvider";
import { Inter, Noto_Sans_Devanagari } from "next/font/google";

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

const notoSansDevanagari = Noto_Sans_Devanagari({
  subsets: ["devanagari"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-noto-sans-devanagari",
  display: "swap",
});

export const metadata = {
  title: "ChowkSetu Winter — Common-Point Worker Desk",
  description: "Winter Hacks project — worker discovery, booking, and ops dashboard",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${inter.variable} ${notoSansDevanagari.variable}`}
    >
      <body suppressHydrationWarning>
        <ThemeProvider>
          <TopNav />
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
