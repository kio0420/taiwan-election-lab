import { describe, expect, it } from "vitest";
import text from "../../../docs/METHODOLOGY.md?raw";
import { parseMarkdown } from "./markdown";

describe("parseMarkdown", () => {
  it("略過第一個二級標題以前的內容，連續清單合成一組", () => {
    expect(parseMarkdown("# 甲\n\n前言\n\n## 乙\n\n- **丙**：丁\n- 戊\n\n己")).toEqual([
      { kind: "heading", text: "乙" },
      {
        kind: "list",
        items: [
          [
            { text: "丙", bold: true },
            { text: "：丁", bold: false },
          ],
          [{ text: "戊", bold: false }],
        ],
      },
      { kind: "text", spans: [{ text: "己", bold: false }] },
    ]);
  });

  it("方法說明沒有用到不支援的語法", () => {
    const words = parseMarkdown(text).flatMap((b) => {
      if (b.kind === "heading") return [b.text];
      const lines = b.kind === "list" ? b.items : [b.spans];
      return lines.map((spans) => spans.map((x) => x.text).join(""));
    });
    expect(words.length).toBeGreaterThan(20);
    for (const w of words) expect(w).not.toMatch(/^#|^\||\]\(|`|\*|^\d+\. /);
  });
});
