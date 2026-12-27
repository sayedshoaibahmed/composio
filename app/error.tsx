"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return <section className="hero"><h1>This page did not load</h1><p className="lede">Guides could not be read from storage. Trying again often works.</p><button onClick={reset}>Try again</button></section>;
}
