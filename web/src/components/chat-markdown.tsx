import { Fragment, type ReactNode } from "react";

/**
 * Tiny, safe Markdown for Teal chat bubbles (Channel Doctor, Avatar Teal).
 * Supports headings, bullet and numbered lists, tables, `---` dividers,
 * > quotes, paragraphs, **bold**, *italic* and `code`. Builds React nodes —
 * never injects HTML.
 */

type Block =
  | { kind: "h"; text: string }
  | { kind: "p"; lines: string[] }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[]; start: number }
  | { kind: "hr" }
  | { kind: "quote"; lines: string[] }
  | { kind: "table"; head: string[]; rows: string[][] };

const BULLET_RE = /^\s*(?:[-*•])\s+(.*)$/;
const NUMBER_RE = /^\s*(\d+)[.)]\s+(.*)$/;
const HEADING_RE = /^\s*#{1,4}\s+(.*)$/;
const HR_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
const TABLE_RULE_RE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function cells(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

export function parseChatMarkdown(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!.trimEnd();
    const last = blocks[blocks.length - 1];
    if (!line.trim()) {
      blocks.push({ kind: "p", lines: [] });
      continue;
    }
    if (TABLE_ROW_RE.test(line) && TABLE_RULE_RE.test(lines[index + 1] ?? "")) {
      const head = cells(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && TABLE_ROW_RE.test(lines[index]!)) {
        rows.push(cells(lines[index]!));
        index += 1;
      }
      index -= 1;
      blocks.push({ kind: "table", head, rows });
      continue;
    }
    if (HR_RE.test(line)) {
      blocks.push({ kind: "hr" });
      continue;
    }
    const quote = line.match(QUOTE_RE);
    if (quote) {
      if (last?.kind === "quote") last.lines.push(quote[1]!);
      else blocks.push({ kind: "quote", lines: [quote[1]!] });
      continue;
    }
    const heading = line.match(HEADING_RE);
    if (heading) {
      blocks.push({ kind: "h", text: heading[1]!.replace(/\*\*/g, "") });
      continue;
    }
    const bullet = line.match(BULLET_RE);
    if (bullet) {
      if (last?.kind === "ul") last.items.push(bullet[1]!);
      else blocks.push({ kind: "ul", items: [bullet[1]!] });
      continue;
    }
    const numbered = line.match(NUMBER_RE);
    if (numbered) {
      // Models put a blank line between numbered items; keep counting across it.
      const prev = [...blocks].reverse().find((block) => block.kind !== "p" || block.lines.length > 0);
      if (last?.kind === "ol") last.items.push(numbered[2]!);
      else if (prev?.kind === "ol" && Number(numbered[1]) === prev.start + prev.items.length) {
        while (blocks.at(-1) !== prev) blocks.pop();
        prev.items.push(numbered[2]!);
      }
      else blocks.push({ kind: "ol", items: [numbered[2]!], start: Number(numbered[1]) || 1 });
      continue;
    }
    // A continuation line under a list item (indented) belongs to that item.
    if (/^\s{2,}\S/.test(lines[index]!) && (last?.kind === "ul" || last?.kind === "ol")) {
      last.items[last.items.length - 1] += ` ${line.trim()}`;
      continue;
    }
    // A lone bold line reads as a mini heading.
    const soloBold = line.trim().match(/^\*\*([^*]+)\*\*:?$/);
    if (soloBold) {
      blocks.push({ kind: "h", text: soloBold[1]! });
      continue;
    }
    if (last?.kind === "p" && last.lines.length > 0) last.lines.push(line.trim());
    else blocks.push({ kind: "p", lines: [line.trim()] });
  }
  return blocks.filter((block) => block.kind !== "p" || block.lines.length > 0);
}

const INLINE_RE = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;

export function renderInline(text: string): ReactNode[] {
  return text.split(INLINE_RE).map((part, index) => {
    if (!part) return null;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return <code key={index}>{part.slice(1, -1)}</code>;
    }
    if ((part.startsWith("*") && part.endsWith("*")) || (part.startsWith("_") && part.endsWith("_"))) {
      return part.length > 2 ? <em key={index}>{part.slice(1, -1)}</em> : part;
    }
    return <Fragment key={index}>{part}</Fragment>;
  });
}

export function ChatMarkdown({ text }: { text: string }) {
  const blocks = parseChatMarkdown(text);
  return (
    <div className="chat-md">
      {blocks.map((block, index) => {
        if (block.kind === "h") return <h4 key={index}>{renderInline(block.text)}</h4>;
        if (block.kind === "ul") {
          return (
            <ul key={index}>
              {block.items.map((item, i) => (
                <li key={i}>{renderInline(item)}</li>
              ))}
            </ul>
          );
        }
        if (block.kind === "hr") return <hr key={index} />;
        if (block.kind === "quote") {
          return (
            <blockquote key={index}>
              {block.lines.map((line, i) => (
                <Fragment key={i}>
                  {i > 0 ? <br /> : null}
                  {renderInline(line)}
                </Fragment>
              ))}
            </blockquote>
          );
        }
        if (block.kind === "table") {
          return (
            <div key={index} className="chat-table">
              <table>
                <thead>
                  <tr>
                    {block.head.map((cell, i) => (
                      <th key={i} scope="col">{renderInline(cell)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, r) => (
                    <tr key={r}>
                      {block.head.map((_, c) => (
                        <td key={c}>{renderInline(row[c] ?? "")}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.kind === "ol") {
          return (
            <ol key={index} start={block.start === 1 ? undefined : block.start}>
              {block.items.map((item, i) => (
                <li key={i}>{renderInline(item)}</li>
              ))}
            </ol>
          );
        }
        return (
          <p key={index}>
            {block.lines.map((line, i) => (
              <Fragment key={i}>
                {i > 0 ? <br /> : null}
                {renderInline(line)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
