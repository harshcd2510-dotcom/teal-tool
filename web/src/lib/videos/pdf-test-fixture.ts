/** Minimal uncompressed PDF with Helvetica text runs. Test fixture only. */
export function pdfWithLiteralText(text: string): Buffer {
  // Keep each Tj short and wrap so glyphs stay on-page; xref must be exact so
  // PDF.js does not rebuild the file and clip the content stream at 4 KB.
  const chunkSize = 40;
  const lines: string[] = ["BT /F1 8 Tf 72 780 Td"];
  for (let i = 0; i < text.length; i += chunkSize) {
    const escaped = text
      .slice(i, i + chunkSize)
      .replace(/\\/g, "\\\\")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)");
    if (i === 0) lines.push(`(${escaped}) Tj`);
    else lines.push(`0 -6 Td (${escaped}) Tj`);
  }
  lines.push("ET");
  const stream = `${lines.join("\n")}\n`;
  const streamBytes = latin1(stream);

  const objects = [
    latin1("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"),
    latin1("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"),
    latin1(
      "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    ),
    Buffer.concat([
      latin1(`4 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`),
      streamBytes,
      latin1("endstream\nendobj\n"),
    ]),
    latin1("5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n"),
  ];

  const header = latin1("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const offsets = [0];
  let cursor = header.length;
  for (const object of objects) {
    offsets.push(cursor);
    cursor += object.length;
  }
  const xrefAt = cursor;
  const xrefLines = ["xref\r\n", "0 6\r\n", `${xrefEntry(0, 65535, "f")}`];
  for (let i = 1; i <= 5; i++) xrefLines.push(xrefEntry(offsets[i] ?? 0, 0, "n"));
  const xref = latin1(xrefLines.join(""));
  const trailer = latin1(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);
  return Buffer.concat([header, ...objects, xref, trailer]);
}

function latin1(value: string): Buffer {
  return Buffer.from(value, "latin1");
}

function xrefEntry(offset: number, gen: number, flag: "n" | "f"): string {
  return `${String(offset).padStart(10, "0")} ${String(gen).padStart(5, "0")} ${flag} \n`;
}
