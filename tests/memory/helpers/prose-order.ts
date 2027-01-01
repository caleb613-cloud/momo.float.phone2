// 2027-01-01 內建文風重排（house-prose 的 ORDER、moveLines、titledProse）：把送出的那一塊換回重排前的樣子，好跟重排前逐行、一字不差地對。
import { HOUSE_PROSE_LEAD } from "../../../lib/house-prose";

const OLD = ["文風", "禁用套話", "台灣語感", "禁用 AI 腔", "敘事與收尾", "比喻與重複", "貼著人寫", "角色帶著劇情走", "穿著", "像真的人", "合常理", "重要的時刻", "節奏", "私人書寫", "專訪", "一起寫作品"];
/** 標題放回同一行 */
export const untitled = (text: string): string => text.replace(/^### (【[^】]+】)\n(?=(- )?)/gmu, (_all, head: string, bullet?: string) => (bullet ? `${head}\n` : head));
/** 只認得出廠的標題；段落長短、加自稱放回【敘事與收尾】「擺拍」那條後面 */
function oldOrder(text: string): string {
  const from = text.indexOf(HOUSE_PROSE_LEAD);
  if (from < 0) return text;
  const blank = text.indexOf("\n\n", from), to = blank < 0 ? text.length : blank, [lead, ...lines] = untitled(text.slice(from, to)).split("\n");
  const blocks: string[][] = [];
  for (const line of lines) if (line.startsWith("【") || !blocks.length) blocks.push([line]); else blocks.at(-1)!.push(line);
  for (const start of ["- 禁止給角色加設定沒有的自稱", "- 段落長短要有變化"]) {
    const block = blocks.find(item => item.some(line => line.startsWith(start))), pose = blocks.find(item => item.some(line => line.startsWith("- 禁止沒道理的擺拍動作")));
    if (!block || !pose) continue;
    const [line] = block.splice(block.findIndex(item => item.startsWith(start)), 1);
    pose.splice(pose.findIndex(item => item.startsWith("- 禁止沒道理的擺拍動作")) + 1, 0, line);
  }
  const rank = (block: string[]) => OLD.findIndex(head => block[0].startsWith(`【${head}】`));
  return text.slice(0, from) + [lead, ...blocks.sort((a, b) => rank(a) - rank(b)).flat()].join("\n") + text.slice(to);
}

/** 2027-01-01 在【禁用套話】補的兩組：先拿掉再比 */
const withoutNewStock = (text: string) => text.replace(/^- (?:膽子、還敢|火的套話)：[^\n]*\n/gm, "");
export const beforeReorder: typeof oldOrder = text => oldOrder(withoutNewStock(text));
