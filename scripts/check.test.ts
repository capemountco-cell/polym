// The keyless check script must not be able to reach order code: walk its
// imports (and theirs) and refuse any order, trading or credential module.
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "..");
function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(root, "src", spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(from), spec);
  else return null; // a package
  for (const p of [base + ".ts", join(base, "index.ts"), base])
    if (existsSync(p) && p.endsWith(".ts")) return p;
  return null;
}
function graph(entry: string): Set<string> {
  const seen = new Set<string>();
  const walk = (f: string) => {
    if (seen.has(f)) return;
    seen.add(f);
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(
      /(?:import|export)[^"']*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g,
    )) {
      const r = resolveImport(f, (m[1] ?? m[2])!);
      if (r) walk(r);
    }
  };
  walk(entry);
  return seen;
}

describe.each(["scripts/check.ts", "scripts/scan-edges.ts"])("keyless script %s", (entry) => {
  const files = [...graph(join(root, entry))].map((f) => f.slice(root.length + 1));
  it("imports no order, trading or credential code", () => {
    expect(files).toContain("src/exchange/polymarket/marketdata.ts");
    for (const bad of [
      "src/bot/orders.ts",
      "src/bot/run.ts",
      "src/bot/main.ts",
      "src/bot/state.ts",
      "src/exchange/polymarket/trading.ts",
      "src/exchange/polymarket/credentials.ts",
    ])
      expect(files).not.toContain(bad);
  });
  it("reads no keys from the environment", () => {
    for (const f of files)
      expect(readFileSync(join(root, f), "utf8")).not.toMatch(
        /POLYMARKET_(KEY_ID|SECRET_KEY)|process\.env/,
      );
  });
});
