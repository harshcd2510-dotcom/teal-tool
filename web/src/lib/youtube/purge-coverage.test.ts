import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCHEMA = readFileSync(fileURLToPath(new URL("../db/schema.ts", import.meta.url)), "utf8");
const ACCESS_LOST = readFileSync(fileURLToPath(new URL("./access-lost.ts", import.meta.url)), "utf8");

/**
 * Tables with channel_id that hold the creator's own Teal work or metering, not YouTube API data.
 * purgeChannelYoutubeData must keep these (access-lost.ts: the creator's videos, chats, Library stay).
 */
const NOT_YOUTUBE_DATA: Record<string, string> = {
  voice_transcripts: "Creator-uploaded captions (.srt/.vtt), not YouTube API data.",
  voice_claims: "Voice claims derived from those uploads, not YouTube API data.",
  videos: "Creator's own Teal production packs; access-lost keeps this work.",
  generation_usage: "Per-channel generation quota counters, not YouTube API data.",
  teal_choice_events: "Creator choice log (TEAL-native), not YouTube API data.",
  doctor_threads: "Channel Doctor chats; access-lost keeps the creator's own Teal work.",
  tool_sessions: "Saved tool runs; creator's own Teal work.",
  feedback: "Creator-submitted product feedback, not YouTube API data.",
};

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

type ChannelTable = { exportName: string; table: string; line: number };

function channelIdTables(source: string): ChannelTable[] {
  const tables: ChannelTable[] = [];
  const re = /export const (\w+) = pgTable\(/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const open = match.index + match[0].length - 1;
    let i = open + 1;
    while (i < source.length && /\s/.test(source[i]!)) i += 1;
    if (source[i] !== '"') continue;
    const nameEnd = source.indexOf('"', i + 1);
    const table = source.slice(i + 1, nameEnd);
    i = nameEnd + 1;
    while (i < source.length && source[i] !== "{") i += 1;
    const colsEnd = skipBalanced(source, i, "{", "}");
    const columnsSrc = source.slice(i, colsEnd);
    if (/\btext\(\s*"channel_id"\s*\)/.test(columnsSrc)) {
      tables.push({ exportName: match[1]!, table, line: lineOf(source, match.index) });
    }
  }
  return tables;
}

function purgedExportNames(source: string): string[] {
  const start = source.indexOf("export async function deleteChannelYoutubeData");
  assert.ok(start >= 0, "deleteChannelYoutubeData not found");
  const brace = source.indexOf("{", start);
  const body = source.slice(brace, skipBalanced(source, brace, "{", "}"));
  return [...body.matchAll(/tx\.delete\(\s*schema\.(\w+)\s*\)/g)].map((row) => row[1]!);
}

test("every channel_id table is purged as YouTube data or listed in NOT_YOUTUBE_DATA", () => {
  const tables = channelIdTables(SCHEMA);
  assert.ok(tables.length >= 14, `expected the known channel_id tables, found ${tables.length}`);

  const byExport = new Map(tables.map((row) => [row.exportName, row]));
  const byTable = new Map(tables.map((row) => [row.table, row]));
  const purged = purgedExportNames(ACCESS_LOST);
  assert.ok(purged.length > 0, "deleteChannelYoutubeData deletes no tables");

  const missing: string[] = [];
  for (const name of purged) {
    const row = byExport.get(name);
    assert.ok(row, `purge deletes schema.${name} which has no channel_id column in schema.ts`);
    assert.equal(row.table in NOT_YOUTUBE_DATA, false, `${row.table} is purged and also in NOT_YOUTUBE_DATA`);
  }

  for (const row of tables) {
    const isPurged = purged.includes(row.exportName);
    const reason = NOT_YOUTUBE_DATA[row.table];
    if (isPurged === Boolean(reason)) {
      missing.push(
        `${row.table} (schema.ts:${row.line}): ${isPurged ? "purged but also in NOT_YOUTUBE_DATA" : "neither purged nor in NOT_YOUTUBE_DATA"}`,
      );
    }
    if (reason) assert.ok(reason.trim().length > 0, `${row.table} needs a one-line reason`);
  }
  assert.equal(missing.length, 0, missing.join("\n"));

  for (const table of Object.keys(NOT_YOUTUBE_DATA)) {
    assert.ok(byTable.has(table), `NOT_YOUTUBE_DATA ${table} is not a channel_id table; drop it`);
  }
});
