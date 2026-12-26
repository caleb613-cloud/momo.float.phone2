// 模型有時會把整份回覆包進一層 ```，或前面多一句「好的，以下是內容：」。拿掉外層，裡面一個字不動。

const TEXT_LANGS = new Set(["", "text", "txt", "plaintext", "plain", "markdown", "md", "xml", "html", "json"]);

/** 只有一組圍欄、而且包住幾乎全部內容時才拆；真的在貼程式碼就原樣留著。寫到一半沒收尾的也拆。 */
export function unwrapModelFence(raw: string): string {
  const text = raw.trim();
  const open = text.match(/^(?:([^\n`]{1,40})\n+)?```([\w-]*)[ \t]*(?:\n|$)/);
  if (!open || !TEXT_LANGS.has(open[2].toLowerCase())) return raw;
  let body = text.slice(open[0].length);
  let after = "";
  const close = body.lastIndexOf("```");
  if (close >= 0) {
    after = body.slice(close + 3).trim();
    body = body.slice(0, close);
  }
  if (body.includes("```") || after.length > 40) return raw;
  // 「以下是內容：」這種開場不是內容；其他的話留著
  const lead = (open[1] ?? "").trim();
  return [/[:：]$/.test(lead) ? "" : lead, body.trim(), after].filter(Boolean).join("\n\n");
}

/** 圍欄裡的東西被取走之後，剩下的空圍欄 */
export function dropEmptyFences(text: string): string {
  return text.replace(/```[\w-]*[ \t]*\n\s*```[ \t]*(?=\n|$)/g, "").replace(/\n{3,}/g, "\n\n").trim();
}
