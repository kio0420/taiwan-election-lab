/** 只支援 docs/METHODOLOGY.md 用到的語法：標題、段落、清單、粗體。 */
export interface Span {
  text: string;
  bold: boolean;
}
export type Block =
  | { kind: "heading"; text: string }
  | { kind: "text"; spans: Span[] }
  | { kind: "list"; items: Span[][] };

const spansOf = (text: string): Span[] =>
  text
    .split("**")
    .map((part, i) => ({ text: part, bold: i % 2 === 1 }))
    .filter((s) => s.text);

/** 從第一個二級標題開始讀，前面的說明是給看原始檔的人。 */
export function parseMarkdown(source: string): Block[] {
  const lines = source.split("\n");
  const blocks: Block[] = [];
  for (const line of lines.slice(lines.findIndex((l) => l.startsWith("## ")))) {
    const last = blocks.at(-1);
    if (line.startsWith("## ")) blocks.push({ kind: "heading", text: line.slice(3) });
    else if (line.startsWith("- ")) {
      if (last?.kind === "list") last.items.push(spansOf(line.slice(2)));
      else blocks.push({ kind: "list", items: [spansOf(line.slice(2))] });
    } else if (line.trim()) blocks.push({ kind: "text", spans: spansOf(line) });
  }
  return blocks;
}
