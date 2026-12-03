import { GeistMono } from "geist/font/mono";
import { Inter } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import Navbar from "@/components/layout/Navbar";
import Backdrop from "@/components/layout/Backdrop";
import PageTransition from "@/components/PageTransition";
import ThemeProvider from "@/components/theme/ThemeProvider";

// Inter (variable) for all UI and display text.
const inter = Inter({ subsets: ["latin"], display: "swap", variable: "--font-inter" });

export const metadata = {
  title: {
    default: "Mentora — find the right mentor, automatically",
    template: "%s · Mentora",
  },
  description:
    "Mentora uses AI to match startups with domain-expert mentors — from pitch deck to personalised intro, in seconds.",
};

export const viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f8fc" },
    { media: "(prefers-color-scheme: dark)", color: "#0a1224" },
  ],
};

export default function RootLayout({ children }) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${GeistMono.variable}`}
      suppressHydrationWarning
    >
      <body className="min-h-screen bg-background text-foreground antialiased font-sans">
        <ThemeProvider>
          <Backdrop />
          <div className="relative min-h-screen flex flex-col">
            {/* The navbar lives outside the transition so it stays put while
                page content animates between routes. It hides itself on
                routes that bring their own chrome. */}
            <Navbar />
            <PageTransition>{children}</PageTransition>
          </div>
          <Toaster position="top-center" />
        </ThemeProvider>
      </body>
    </html>
  );
}
