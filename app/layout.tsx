import type { Metadata } from "next";
import { Schibsted_Grotesk } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const font = Schibsted_Grotesk({ subsets: ["latin"], variable: "--font" });
export const metadata: Metadata = {
  title: { default: "OAuth launch guides", template: "%s | OAuth launch guides" },
  description: "How long it takes to get an OAuth app ready for your users, what blocks approval, and what to do next.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={font.variable}>
      <body>
        <a className="skip" href="#main">Skip to content</a>
        <header className="top">
          <Link href="/" className="brand">OAuth launch guides</Link>
          <nav><Link href="/evidence">How we check</Link></nav>
        </header>
        <main id="main">{children}</main>
      </body>
    </html>
  );
}
