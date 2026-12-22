import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const WEB = fileURLToPath(new URL("../../../", import.meta.url));

/** Files exempt from this check. Keep empty unless a file has a documented reason. */
const ALLOWLIST: string[] = [];

const RAW_LAST_ARG = /^(?:error|err|e|[A-Za-z_$][\w$]*Error)$/;

function walkTsFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      walkTsFiles(path, out);
      continue;
    }
    if (name.endsWith(".ts") && !name.endsWith(".test.ts")) out.push(path);
  }
  return out;
}

function lineOf(source: string, index: number): number {
  return source.slice(0, index).split("\n").length;
}

function skipString(source: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (quote === "`" && ch === "$" && source[i + 1] === "{") {
      i = skipBalanced(source, i + 1, "{", "}");
      continue;
    }
    if (ch === quote) return i + 1;
    i += 1;
  }
  return i;
}

function skipBalanced(source: string, start: number, open: string, close: string): number {
  let depth = 0;
  let i = start;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      i = skipString(source, i, ch);
      continue;
    }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return i;
}

function splitTopLevelArgs(inner: string): string[] {
  const args: string[] = [];
  let current = "";
  let i = 0;
  while (i < inner.length) {
    const ch = inner[i];
    if (ch === "'" || ch === '"' || ch === "`") {
      const next = skipString(inner, i, ch);
      current += inner.slice(i, next);
      i = next;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      const close = ch === "(" ? ")" : ch === "[" ? "]" : "}";
      const next = skipBalanced(inner, i, ch, close);
      current += inner.slice(i, next);
      i = next;
      continue;
    }
    if (ch === ",") {
      args.push(current.trim());
      current = "";
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  if (current.trim()) args.push(current.trim());
  return args;
}

function rawErrorLogHits(source: string): number[] {
  const hits: number[] = [];
  const re = /console\.(?:error|warn)\(/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const open = match.index + match[0].length - 1;
    const close = skipBalanced(source, open, "(", ")");
    const inner = source.slice(open + 1, close - 1);
    const args = splitTopLevelArgs(inner);
    const last = args.at(-1) ?? "";
    if (RAW_LAST_ARG.test(last)) hits.push(lineOf(source, match.index));
    re.lastIndex = close;
  }
  return hits;
}

function isAllowlisted(webRel: string): boolean {
  return ALLOWLIST.some((entry) => webRel === entry || webRel.startsWith(entry));
}

test("console.error/warn last args are not raw error objects", () => {
  const hits: string[] = [];
  for (const file of walkTsFiles(SRC)) {
    const webRel = relative(WEB, file).split("\\").join("/");
    if (isAllowlisted(webRel)) continue;
    for (const line of rawErrorLogHits(readFileSync(file, "utf8"))) {
      hits.push(`${webRel}:${line}`);
    }
  }
  assert.equal(hits.length, 0, hits.join("\n"));
});
