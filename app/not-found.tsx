import Link from "next/link";
export default function NotFound() {
  return <section className="hero"><h1>No guide at this address</h1><p className="lede">It may not have been researched yet, or the link is incomplete.</p><p><Link href="/">Look up an app</Link></p></section>;
}
