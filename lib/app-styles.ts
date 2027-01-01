// lib/app-styles.ts — 各 App 的寫法選項：只送選到的那一段，跟著原本那次請求一起送，不多一次呼叫。
// 線下、夢境和劇情（文風方案）有自己的選法，不在這裡。每組第一個是預設，沒選過就用它。
import { kvGet, kvSet } from "./kv-db";

export type StyleApp = "strategy" | "vn" | "adventure" | "diary" | "interview";
/** name 送給模型（【寫法：…】）；label 是按鈕上短一點的名字；note 是選到時給她看的一句，不送 */
export type AppStyle = { id: string; name: string; label?: string; prompt: string; note: string };

export const APP_STYLES: Record<StyleApp, { keep: string; styles: readonly AppStyle[] }> = {
  strategy: {
    keep: "這只管寫法。心動值、關係階段的規則和三個選項照規定；跟玩家選的世界觀衝突時，照世界觀。",
    styles: [
      { id: "tension", name: "曖昧拉扯", label: "曖昧", prompt: "兩個人都有話沒說，誰也不先說破。在意藏在小動作、試探、裝沒聽懂、岔開話題或多留一下裡，靠近一點又退一點，留著差一點就說出口的餘地。", note: "互相試探，誰都不說破" },
      { id: "sweet", name: "甜甜日常", label: "甜日常", prompt: "把重心放在一起做的小事和日常相處裡，讓記得對方的習慣和順手的照顧，在做事的過程裡露出來。甜和好笑都來自兩個人的反應。衝突很小，很快就說開。", note: "一起做小事，甜中帶好笑" },
      { id: "ache", name: "揪心", prompt: "讓兩個人各自在意的事撞在一起。在意的事都有代價，誤會要有根據，心裡的為難寫得出原因。難過從他的選擇和具體舉動裡透出來。禁止用車禍、重病或刻意虐待來製造難過。", note: "都在意，卻各有為難" },
    ],
  },
  vn: {
    keep: "這只管旁白和臺詞的比重。逐幀格式、可用場景和立繪名照規定。",
    styles: [
      { id: "talk", name: "對白多", label: "重對白", prompt: "靠兩個人說話把事情往前推：一句引出下一句，會答非所問、會搶話、會突然不講。光看說話的方式就聽得出是誰。旁白只交代必要的動作和場景。", note: "兩個人一來一往聊下去" },
      { id: "inner", name: "內心獨白多", label: "重獨白", prompt: "角色心裡的話佔比較多，跟對白交錯著寫。開口前或說完話都可以冒出念頭，嘴上說的和心裡想的可以對不上。獨白用他自己的口氣，短短一句也可以。", note: "嘴上一套，心裡一套" },
      { id: "mood", name: "氛圍敘事", label: "重氛圍", prompt: "旁白比重拉高，把場景的光線、聲音、物件和動作停頓寫細，對白留短、留精準，讓沒說出口的情緒留在畫面和空白裡。", note: "多寫畫面，話說得少" },
    ],
  },
  adventure: {
    keep: "這只管旁白和 NPC 的寫法。判定、數值、主線推進的快慢和輸出格式照規定。",
    styles: [
      { id: "tight", name: "緊張刺激", label: "緊張", prompt: "危機和選擇接得快。眼前的情況和拖下去的代價都要讓人看懂，該玩家決定的地方就停下來。描述短，一兩句就夠。環境只寫會影響下一步的。", note: "危機一個接一個" },
      { id: "funny", name: "輕鬆搞笑", label: "搞笑", prompt: "意外和隊友的反應要好笑，好笑從各人的個性來：遇到同一件事，每個人慌的方式都不一樣。前面出過的糗，後面可以再派上用場。判定輸了，也寫出輸得有趣的結果。", note: "隊友出糗，輸了也好笑" },
      { id: "explore", name: "沉浸探索", label: "探索", prompt: "節奏放穩，把現場的環境線索、異常細節和 NPC 的反應寫具體，讓玩家自己拼湊狀況、決定要查哪裡或怎麼互動。線索給得夠，答案留給玩家想。", note: "慢慢查線索，答案自己找" },
    ],
  },
  diary: {
    keep: [
      "這是私人手記，不是作文：寫當天幾件不同的事、小細節和當下的心情。待辦、紙條（image）、單獨一句（quote）、塗改（correction）看當天自然選用，每篇的組合要不同。",
      "禁止整篇只有段落在講同一件事；禁止為了湊花樣硬塞；禁止編沒發生過的事，沒什麼事的日子就寫小事。",
      "這只管寫法。長短照字數規定，輸出格式照規定。",
    ].join("\n"),
    styles: [
      { id: "jot", name: "隨手記", prompt: "手邊的事、剛想到的事都可以直接寫起來，想到哪寫到哪，語氣輕鬆、會跳，不必交代前因後果。寫到一半可以插進別的事，有的長有的短。禁止只剩兩三句。", note: "想到什麼寫什麼" },
      { id: "earnest", name: "認真寫", prompt: "其中一件寫得深一點：寫清楚發生了什麼、他為什麼放在心上，想不通的就留著。其他的事也要記到，幾句帶過就好。", note: "挑一件事寫深一點" },
    ],
  },
  interview: {
    keep: "維持一問一答，輸出格式照規定。",
    styles: [
      { id: "casual", name: "輕鬆閒聊", label: "輕鬆聊", prompt: "語氣輕鬆生活化，從眼前的小事或對方剛說到的東西問起，可以順勢開玩笑、互相吐槽，但都圍繞本期主題往下聊，禁止整場岔成跟主題無關的流水帳。", note: "聊生活，不離主題" },
      { id: "deep", name: "深入長談", label: "深入談", prompt: "順著上一個回答往下追問，抓住對方輕輕帶過的那個細節，少換題，把一件事談透。對方停一下、改口，都照樣寫進來。", note: "抓一件事一直問下去" },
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
