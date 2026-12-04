import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { decodeText } from "./io/text.ts";

/** SHA-256 over every source file (path + content, LF-normalised so Windows checkouts hash the same). */
export function codeHash(root: string): string {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d).sort()) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith(".ts")) files.push(p);
    }
  };
  walk(join(root, "src"));
  const h = createHash("sha256");
  for (const f of files) {
    h.update(relative(root, f).split("\\").join("/") + "\n");
    h.update(decodeText(readFileSync(f)).replace(/\r\n/g, "\n"));
  }
  return h.digest("hex");
}

export interface HarnessCard {
  name: string;
  purpose: string;
  first_demo: string;
  acceptance_evidence: string;
  graduate_extension: string;
  starting_tools: string;
  input: string;
  editable_unit: string;
  provenance: string;
}

export function loadHarnessCard(root: string): HarnessCard {
  return JSON.parse(decodeText(readFileSync(join(root, "harness.json")))) as HarnessCard;
}
