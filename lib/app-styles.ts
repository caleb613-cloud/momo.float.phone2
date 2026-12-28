// lib/app-styles.ts — 各 App 的寫法選項：只送選到的那一段，跟著原本那次請求一起送，不多一次呼叫。
// 線下、夢境（內心／動作）和劇情（文風方案）有自己的選法，不在這裡。每組第一個是預設，沒選過就用它。
import { kvGet, kvSet } from "./kv-db";

export type StyleApp = "strategy" | "vn" | "adventure" | "diary" | "interview";
export type AppStyle = { id: string; name: string; prompt: string };

export const APP_STYLES: Record<StyleApp, { keep: string; styles: readonly AppStyle[] }> = {
  strategy: {
    keep: "這只管寫法。心動值、關係階段的規則和三個選項照規定；跟玩家選的世界觀衝突時，照世界觀。",
    styles: [
      { id: "tension", name: "曖昧拉扯", prompt: "兩個人都有話沒說，誰也不先說破。在意藏在小動作、試探和岔開的話題裡，靠近一點又退一點。" },
      { id: "sweet", name: "甜甜日常", prompt: "寫相處和小小的在意：一起做的小事、記得對方的習慣、順手的照顧。衝突很小，很快就說開。" },
      { id: "ache", name: "揪心", prompt: "在意的事都有代價，誤會要有根據，心裡的為難寫得出原因。禁止用車禍、重病或刻意虐待來製造難過。" },
    ],
  },
  vn: {
    keep: "這只管旁白和臺詞的比重。逐幀格式、可用場景和立繪名照規定。",
    styles: [
      { id: "talk", name: "對白多", prompt: "靠兩個人說話把事情往前推，旁白只交代必要的動作和場景。" },
      { id: "inner", name: "內心獨白多", prompt: "角色心裡的話佔比較多，跟對白交錯著寫，讓嘴上說的和心裡想的互相對照。" },
    ],
  },
  adventure: {
    keep: "這只管旁白和 NPC 的寫法。判定、數值、主線推進的快慢和輸出格式照規定。",
    styles: [
      { id: "tight", name: "緊張刺激", prompt: "危機和選擇接得快，描述短，一兩句就讓人知道眼前的情況和代價。" },
      { id: "funny", name: "輕鬆搞笑", prompt: "意外和隊友的反應要好笑，好笑從各人的個性來；判定輸了，也寫出輸得有趣的結果。" },
    ],
  },
  diary: {
    keep: [
      "這是私人手記，不是作文：寫當天幾件不同的事、小細節和當下的心情。待辦、紙條（image）、單獨一句（quote）、塗改（correction）看當天自然選用，每篇的組合要不同。",
      "禁止整篇只有段落在講同一件事；禁止為了湊花樣硬塞；禁止編沒發生過的事，沒什麼事的日子就寫小事。",
      "這只管寫法。長短照字數規定，輸出格式照規定。",
    ].join("\n"),
    styles: [
      { id: "jot", name: "隨手記", prompt: "想到哪寫到哪，語氣輕鬆、會跳，不必交代前因後果，但禁止只剩兩三句。" },
      { id: "earnest", name: "認真寫", prompt: "其中一件寫得深一點：發生了什麼、他怎麼想、為什麼放在心上；其他的事也要記到。" },
    ],
  },
  interview: {
    keep: "維持一問一答，輸出格式照規定。",
    styles: [
      { id: "casual", name: "輕鬆閒聊", prompt: "問題生活化，可以岔題、開玩笑，聊到哪裡算哪裡。" },
      { id: "deep", name: "深入長談", prompt: "順著上一個回答往下追問，少換題，把一件事談透。" },
    ],
  },
};

/** 每個 App、每位角色各記一個；跟著備份走 */
const KEY = "float_app_styles_v1";
type Saved = Partial<Record<StyleApp, Record<string, string>>>;

function load(): Saved {
  try {
    const parsed: unknown = JSON.parse(kvGet(KEY) || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Saved : {};
  } catch {
    return {};
  }
}

/** 認得就用，沒選過、或存的代號已經沒有了就用第一個 */
export function appStyle(app: StyleApp, id: string | undefined): AppStyle {
  const { styles } = APP_STYLES[app];
  return styles.find(style => style.id === id) ?? styles[0];
}

export function savedAppStyle(app: StyleApp, characterId: string): AppStyle {
  const saved = load()[app]?.[characterId];
  return appStyle(app, typeof saved === "string" ? saved : undefined);
}

export function saveAppStyle(app: StyleApp, characterIds: string | readonly string[], id: string): void {
  const saved = load();
  const ids = typeof characterIds === "string" ? [characterIds] : characterIds;
  kvSet(KEY, JSON.stringify({ ...saved, [app]: { ...saved[app], ...Object.fromEntries(ids.map(characterId => [characterId, appStyle(app, id).id])) } }));
}

/** 送出去的那一段 */
export function appStyleRule(app: StyleApp, style: AppStyle): string {
  return `【寫法：${style.name}】${style.prompt}\n${APP_STYLES[app].keep}`;
}
