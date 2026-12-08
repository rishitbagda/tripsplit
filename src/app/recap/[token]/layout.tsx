import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Trip recap · TripSplit",
  description: "A read-only trip recap.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function RecapLayout({ children }: { children: React.ReactNode }) {
  return <main className="recap-page">{children}</main>;
}
