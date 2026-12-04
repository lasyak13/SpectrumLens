import { readFileSync } from "node:fs";

// Decode text files the way Windows tools actually write them:
// UTF-8 with or without BOM, and UTF-16 LE/BE (PowerShell 5.1's default for `>` and Tee-Object).
export function decodeText(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2));
    swapped.swap16();
    return swapped.toString("utf16le");
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString("utf8");
  return buf.toString("utf8");
}

export function readTextFile(path: string): string {
  return decodeText(readFileSync(path));
}
