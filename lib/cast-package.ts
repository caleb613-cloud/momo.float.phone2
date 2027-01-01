// lib/cast-package.ts — 角色包：一個 zip 裝好幾張角色卡、大家共用的世界書、彼此的關係，一次匯入。
// 裡面放：.png／.json 角色卡；.json 世界書（掛給這一包裡的每個人）；選填「角色關係.json」。其他檔案（說明文字）略過。
import { createCharacterWorldGroup, getCharacterWorldGroupId, linkCharactersInWorld, loadCharacterWorldGroups } from "./character-world-storage";
import { readCardWorldBooks, type CardWorldBook } from "./character-worldbook-transfer";

/** from 是 to 的 label；名字照卡上的寫 */
export type CastRelation = { from: string; to: string; label: string };
/** world：這一包的人住的世界叫什麼；沒寫就照平常，放進目前的世界 */
export type CastPackage = { cards: File[]; books: CardWorldBook[]; relations: CastRelation[]; world?: string };

export const isCastPackage = (file: Pick<File, "name" | "type">): boolean => /\.zip$/i.test(file.name) || file.type === "application/zip" || file.type === "application/x-zip-compressed";
const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function readRelations(raw: unknown): CastRelation[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap(item => isRec(item) && [item.from, item.to, item.label].every(v => typeof v === "string" && v.trim())
    ? [{ from: String(item.from).trim(), to: String(item.to).trim(), label: String(item.label).trim() }] : []);
}

/** 讀不懂整包就丟出帶原因的 Error；單一檔案讀不懂留給角色卡那邊說 */
export async function readCastPackage(file: File): Promise<CastPackage> {
  const JSZip = (await import("jszip")).default;
  let zip: Awaited<ReturnType<typeof JSZip.loadAsync>>;
  try { zip = await JSZip.loadAsync(await file.arrayBuffer()); } catch { throw new Error("這個 zip 打不開，可能沒下載完整"); }
  const out: CastPackage = { cards: [], books: [], relations: [] };
  for (const entry of Object.values(zip.files).sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"))) {
    const name = entry.name.split("/").pop() ?? "";
    if (entry.dir || !name || name.startsWith(".") || entry.name.startsWith("__MACOSX/")) continue;
    if (/\.png$/i.test(name)) { out.cards.push(new File([await entry.async("arraybuffer")], name, { type: "image/png" })); continue; }
    if (!/\.json$/i.test(name)) continue;
    const text = await entry.async("string");
    let data: unknown;
    try { data = JSON.parse(text); } catch { data = null; }
    if (isRec(data) && data.schema === "float_cast") {
      out.relations.push(...readRelations(data.relations));
      if (typeof data.world === "string" && data.world.trim()) out.world = data.world.trim().slice(0, 40);
      continue;
    }
    // 世界書檔：有條目、沒有人設。其他的當角色卡
    if (isRec(data) && data.entries && !data.data && data.persona === undefined && data.first_mes === undefined) {
      const entries = Array.isArray(data.entries) ? data.entries : Object.values(data.entries as object);
      out.books.push(...readCardWorldBooks(JSON.stringify({ worldBooks: [{ ...data, name: data.name || name.replace(/\.json$/i, ""), entries, bind: { defaults: true } }] })));
      continue;
    }
    out.cards.push(new File([text], name, { type: "application/json" }));
  }
  if (out.cards.length === 0) throw new Error("這個 zip 裡沒有角色卡");
  return out;
}

/** 新來的人搬進這一包的世界；已經有同名的世界就用那個，沒有才建。覆蓋的人留在原本的世界 */
export function moveCastToWorld(world: string | undefined, freshIds: readonly string[]): void {
  if (!world || freshIds.length === 0) return;
  const group = loadCharacterWorldGroups().find(item => item.name.trim() === world) ?? createCharacterWorldGroup(world);
  linkCharactersInWorld(group.id, freshIds, []);
}

/** 角色都存好以後連關係：只連這一批匯入、又在同一個世界的。同樣的關係不重複，原本有的不動。回傳連了幾條 */
export function linkCastRelations(relations: readonly CastRelation[], idByName: ReadonlyMap<string, string>): number {
  const byWorld = new Map<string, CastRelation[]>();
  for (const { from, to, label } of relations) {
    const a = idByName.get(from), b = idByName.get(to), world = a && getCharacterWorldGroupId(a);
    if (!a || !b || !world || getCharacterWorldGroupId(b) !== world) continue;
    byWorld.set(world, [...(byWorld.get(world) ?? []), { from: a, to: b, label }]);
  }
  for (const [world, list] of byWorld) linkCharactersInWorld(world, [], list);
  return [...byWorld.values()].flat().length;
}
