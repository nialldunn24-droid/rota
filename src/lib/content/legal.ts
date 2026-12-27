import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";

export const LEGAL_SLUGS = ["terms", "privacy", "cookies", "direct-debit-guarantee", "partner-terms"] as const;
export type LegalSlug = (typeof LEGAL_SLUGS)[number];

export type Block = { type: "h2"; text: string } | { type: "p"; text: string } | { type: "ul"; items: string[] };

/** Reads a legal document: small front matter + a deliberately tiny markdown subset. */
export async function readLegal(slug: LegalSlug) {
  const raw = await readFile(path.join(process.cwd(), "content", "legal", `${slug}.md`), "utf8");
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
  if (!m) throw new Error(`Malformed legal document ${slug}`);
  const meta = Object.fromEntries(m[1]!.split("\n").map((l) => l.split(/:\s*/, 2) as [string, string]));
  const blocks: Block[] = [];
  for (const chunk of m[2]!.trim().split(/\n{2,}/)) {
    const lines = chunk.split("\n");
    if (lines[0]!.startsWith("## ")) {
      blocks.push({ type: "h2", text: lines[0]!.slice(3) });
      if (lines.length > 1) lines.shift(); else continue;
    }
    if (lines.every((l) => l.startsWith("- "))) blocks.push({ type: "ul", items: lines.map((l) => l.slice(2)) });
    else blocks.push({ type: "p", text: lines.join(" ") });
  }
  return { title: meta.title ?? slug, reviewed: meta.reviewed === "true", blocks };
}
