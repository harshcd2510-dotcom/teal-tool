import assert from "node:assert/strict";
import test from "node:test";
import { parseWebSearchResponse, safeHttpUrl } from "./web-citations.ts";

test("web search: sources come only from url_citation annotations, deduped and safe", () => {
  const parsed = parseWebSearchResponse({
    choices: [
      {
        message: {
          content: "Notes about chess openings [1].",
          annotations: [
            { type: "url_citation", url_citation: { url: "https://www.chess.com/article/openings#top", title: "Openings guide", content: "The Sicilian is the most popular reply to 1.e4." } },
            { type: "url_citation", url_citation: { url: "https://www.chess.com/article/openings", title: "Dup" } },
            { type: "url_citation", url_citation: { url: "javascript:alert(1)", title: "Bad" } },
            { type: "file", url_citation: { url: "https://example.com/x" } },
            { type: "url_citation", url_citation: { url: "https://lichess.org/stats" } },
          ],
        },
      },
    ],
  });
  assert.ok(parsed);
  assert.equal(parsed.notes, "Notes about chess openings [1].");
  assert.deepEqual(
    parsed.citations.map((c) => c.url),
    ["https://www.chess.com/article/openings", "https://lichess.org/stats"],
  );
  assert.equal(parsed.citations[0]?.title, "Openings guide");
  assert.equal(parsed.citations[1]?.title, "lichess.org");
});

test("web search: no text means no research", () => {
  assert.equal(parseWebSearchResponse({ choices: [{ message: { content: "  " } }] }), null);
  assert.equal(parseWebSearchResponse(null), null);
  assert.equal(safeHttpUrl("https://user:pw@example.com"), null);
  assert.equal(safeHttpUrl("ftp://example.com"), null);
});
