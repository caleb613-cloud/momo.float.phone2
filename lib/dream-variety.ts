// lib/dream-variety.ts — 夢境劇場的「每場夢都不一樣」：沒給主題時由程式抽一個方向，存在那場夢裡，整場照同一個。
// 最近的私聊只有兩種情形進得了夢：抽到「最近的回憶」，或這場有「白天的影子」（約三場一場、只有幾句）；這個決定也一起存。
// 偷看一場夢與寫一場夢共用：抽過的方向、最近夢過什麼互相都知道。只讀夢境劇場自己的兩個鍵，不打 API、不碰聊天與記憶。
import { kvGet } from "./kv-db";

export const DREAMS_KEY = "float_dreams_v1";
export const DREAM_STORIES_KEY = "float_dream_stories_v1";

export type DreamDirection = "world" | "identity" | "past" | "future" | "timeline" | "absurd" | "offkey" | "memory";

/** 方向只寫種類，不放例子（例子會被照抄，每場夢又變成同一個）。elsewhere：場景不能就是他平常的職業和世界。 */
const DIRECTIONS: Record<DreamDirection, { label: string; rule: string; elsewhere: boolean }> = {
  world: { label: "別的世界", elsewhere: true, rule: "整場發生在另一個世界，地方、規矩和生活方式都跟你們平常的不一樣，兩人本來就是那裡的人。" },
  identity: { label: "別的身分", elsewhere: true, rule: "兩人在夢裡各有別的身分，職業、處境、彼此的稱呼和怎麼認識都重新決定，兩人都當成本來就是這樣。" },
  past: { label: "過去", elsewhere: true, rule: "整場發生在過去，是早於你們現在的年代；生活、東西和規矩照那個年代，兩人都是那個時候的成年人。" },
  future: { label: "未來", elsewhere: true, rule: "整場發生在未來，比你們現在晚很多；兩人的生活、處境和周圍的東西都已經變了，寫他們在那時的樣子。" },
  timeline: { label: "另一條時間線", elsewhere: false, rule: "整場發生在另一條時間線：某個關鍵的地方走了不同的路，兩人的處境和認識的方式因此不一樣。直接寫那條線上的生活，禁止拿來跟原本的對比或解釋。" },
  absurd: { label: "稀奇古怪", elsewhere: false, rule: "整場稀奇古怪、不講道理：事情的因果、東西的用途、人和空間的樣子都可以亂來，裡面的人照樣認真對待。" },
  offkey: { label: "普通日常但有一處不對", elsewhere: false, rule: "整場是很普通的日常，但有一處不對，而且從頭到尾就是那一處；那一處要具體、開場就看得出來，兩人照常過下去，禁止再加別的怪事。" },
  memory: { label: "最近的回憶", elsewhere: false, rule: "整場圍著你們最近真的發生過的一件事，挑一件就好，但在夢裡變了樣子：地方、順序、東西和人的反應都對不上，禁止照原本的經過重演。" },
};
export const DREAM_DIRECTIONS = Object.keys(DIRECTIONS) as DreamDirection[];

/** 舊的夢、她給主題的夢沒有方向；備份裡認不得的值也當沒有 */
export function normalizeDreamDirection(value: unknown): DreamDirection | undefined {
  return DREAM_DIRECTIONS.find(d => d === value);
}
export const dreamDirectionLabel = (direction: DreamDirection) => DIRECTIONS[direction].label;

type PastDream = { id: string; createdAt: number; direction?: DreamDirection; shadow: boolean; opening: string };
const OPENING_MAX = 80;
/** 最近幾場附開頭；最近幾次抽過的方向先不抽 */
export const DREAM_RECENT_COUNT = 4;

function readList(key: string): Array<Record<string, unknown>> {
  if (typeof window === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(kvGet(key) || "[]");
    return Array.isArray(parsed) ? parsed.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object") : [];
  } catch {
    return [];
  }
}

const list = (value: unknown) => (Array.isArray(value) ? (value as Array<Record<string, unknown>>) : []);

/** 這個角色做過的夢，偷看的和寫過的合在一起，新的在前；開頭直接截存好的內容，不另外呼叫。 */
function pastDreams(characterId: string): PastDream[] {
  const entry = (item: Record<string, unknown>, text: string): PastDream => {
    const opening = text.replace(/\s+/g, " ").trim();
    return {
      id: String(item.id ?? ""),
      createdAt: Number(item.createdAt) || 0,
      direction: normalizeDreamDirection(item.direction),
      shadow: item.shadow === true,
      opening: opening.length > OPENING_MAX ? `${opening.slice(0, OPENING_MAX)}…` : opening,
    };
  };
  const mine = (item: Record<string, unknown>) => item.characterId === characterId;
  const peeks = readList(DREAMS_KEY).filter(mine).map(d => entry(d, list(d.fragments).flatMap(f => (Array.isArray(f?.lines) ? f.lines : [])).join("／")));
  const stories = readList(DREAM_STORIES_KEY).filter(mine).map(s => entry(s, String(list(s.turns).find(t => t?.role === "char")?.text ?? "")));
  return [...peeks, ...stories].sort((a, b) => b.createdAt - a.createdAt);
}

/** 這場夢抽到什麼：跟夢一起存，後面每一輪都照它。shadow：有「白天的影子」 */
export type DreamPlan = { direction?: DreamDirection; shadow?: true };

/**
 * 抽方向和白天的影子。同一個角色最近幾次抽過的方向先不抽（偷看和寫一場一起算）；她給了主題就不抽方向。
 * 影子：上一場帶過私聊（影子或最近的回憶）這場就沒有，否則一半機會，長期下來約三場一場。
 * hasChat：最近有沒有私聊；沒有就不抽「最近的回憶」，也沒有影子。
 */
export function drawDreamPlan(characterId: string, { theme = false, hasChat = true, random = Math.random }: { theme?: boolean; hasChat?: boolean; random?: () => number } = {}): DreamPlan {
  const past = pastDreams(characterId);
  let direction: DreamDirection | undefined;
  if (!theme) {
    const used = past.flatMap(d => (d.direction ? [d.direction] : [])).slice(0, DREAM_RECENT_COUNT);
    const pool = DREAM_DIRECTIONS.filter(d => !used.includes(d) && (hasChat || d !== "memory"));
    direction = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
  }
  const last = past[0];
  const chance = !hasChat || direction === "memory" || last?.shadow || last?.direction === "memory" ? 0 : last ? 1 / 2 : 1 / 3;
  return { ...(direction ? { direction } : {}), ...(random() < chance ? { shadow: true as const } : {}) };
}

export type DreamChatUse = "memory" | "shadow";
/** 這場夢怎麼用最近的私聊；沒有就不放 */
export function dreamChatUse(plan: { direction?: unknown; shadow?: unknown }): DreamChatUse | undefined {
  if (normalizeDreamDirection(plan.direction) === "memory") return "memory";
  return plan.shadow === true ? "shadow" : undefined;
}

/** 最近幾場夢的開頭；before：只算比這場早的（續寫舊的夢時，不把後來的夢算進去）。沒有回空陣列。 */
export function recentDreamLines(characterId: string, before?: { id: string; createdAt: number }): string[] {
  const dreams = pastDreams(characterId)
    .filter(d => d.opening && (!before || (d.id !== before.id && d.createdAt <= before.createdAt)))
    .slice(0, DREAM_RECENT_COUNT);
  if (!dreams.length) return [];
  return [
    "【最近做過的夢】只列開頭，用來避開：",
    ...dreams.map(d => `- ${d.direction ? `（${dreamDirectionLabel(d.direction)}）` : ""}${d.opening}`),
    "禁止重複上面這些夢的場景、身分和開場方式，換個說法也算重複。",
  ];
}

type Names = { char: string; user: string };

/** 這場夢照誰的：抽到的方向、她寫的主題，或（舊的夢）前文 */
export type DreamBasis = { direction?: DreamDirection; seed?: string };

/** 這場夢的方向；給主題的夢只說照她寫的，舊的夢不加。 */
export function dreamDirectionLines(basis: DreamBasis, { user }: Names): string[] {
  if (basis.seed) return [`【這場夢的方向】以${user}寫的主題或開頭為準：世界、身分、年代、時間照${user}寫的，沒寫到的才由你補。`];
  if (!basis.direction) return [];
  const { label, rule, elsewhere } = DIRECTIONS[basis.direction];
  return [
    `【這場夢的方向】${label}`,
    rule,
    `具體是什麼樣子由你決定，要明確、寫得出細節，開場就看得出來；禁止選最先想到、最常見的那一種${elsewhere ? "，也禁止直接拿角色設定裡的職業和世界當場景" : ""}。整場照同一個方向，定下來的世界、身分、年代禁止中途換掉。`,
  ];
}

/** 夢裡哪些照設定、哪些可以換。只限夢裡。 */
export function dreamIdentityRule(basis: DreamBasis, { char, user }: Names): string {
  const by = basis.seed ? `${user}寫的主題` : basis.direction ? "這場夢的方向" : "這場夢的前文";
  return `- **夢裡的人**：${char}的性格、說話方式和對${user}的感情照上面的設定；身分、職業、世界、年代、兩人在夢裡怎麼認識，可以照${by}換，跟世界設定衝突時以${by}為準。${user}在夢裡是什麼人也可以由這場夢決定。這些只限這場夢，禁止當成你們真的發生過的事，也禁止說成${user}真的做過或說過。`;
}

/** 每個方向、每一輪都帶，主題也不能蓋過 */
export const DREAM_ADULT_RULE = "- **一律成年**：不管夢到什麼年代、身分或時間，親密或戀愛的內容裡兩人一律是成年人；禁止寫任何一方未成年時期的戀愛或親密。這條優先於主題、方向和設定。";

/** 貼在最後的一句：方向離動筆的地方太遠，寫幾輪就會滑回平常的樣子。 */
export function dreamDirectionReminder(basis: DreamBasis, opened: boolean): string {
  if (basis.seed || !basis.direction) return "";
  return `（這場夢的方向：${dreamDirectionLabel(basis.direction)}。${opened ? "前文定下的世界、身分、年代照著寫下去，禁止中途換掉" : "開場就要看得出來"}；${basis.direction === "memory" ? "只圍著那一件事，要變形、錯置，禁止把聊天重演一遍" : "禁止拿你們聊過的事當主題或情節"}。）`;
}
