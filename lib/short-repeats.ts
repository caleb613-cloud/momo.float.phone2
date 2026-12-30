// lib/short-repeats.ts — 兩、三個字的詞最近一講再講：自動抓，不靠列詞表。長文（夢境、劇情、漫卷…）和聊天共用。
// 瀏覽器的斷詞常把「盤算了」切成「盤／算了」，不能只信它：再看這個詞前後接的字會不會變，一直接同一個字的多半是半截。零依賴。
/** 拿來湊句子的字：有一個就不算一個詞 */
const FILLER = new Set("的了是在有不沒他她它你妳我您們這那個一也就都還又才只很更再把被讓給對從到向和跟與而但卻因為所以如果時候什麼怎自己著過得地之下上裡來去會能可要想說道些每次像似乎已經然後於是兩二三四五六七八九十百千半幾第天年月日點分秒刻嗎呢吧啊啦喔哦嗯欸誒呀嘛麼吃喝睡走坐站看聽問答叫做等先今明昨早晚好多少大小真的誰您您");
/** 到處都會出現的詞，重複很正常 */
const EVERYDAY = new Set("喜歡 說話 聲音 時間 工作 知道 覺得 生活 開始 現在 看見 聽見 東西 事情 地方 名字 身上 身邊 關係 感覺 習慣 直接 忽然 突然 慢慢 成為 變成 非常 需要 溫柔 安靜 認真 平常 世界 朋友 今天 明天 遊戲 衣服 問題 旁邊 附近 路上 學校 醫院 醫生 老師 同學 同事 家人 媽媽 爸爸 小時 星期 消息 訊息 計畫 約定 提醒 處理 安排 行程 學習 讀書 考試 聊天 語音 房子 車子 飯店 餐廳 咖啡 房間 門口 記得 希望 辛苦 舒服 音樂 電影 早餐 午餐 晚餐 頭髮 溫度 心情 繼續 結束 準備 決定 告訴 放心 相信 確定 隨便 簡單 重要 可愛 故意 害怕 緊張 生氣 難過 開心 擔心 休息 回家 手機 電話 照片 週末 天氣 公司 外套 窗戶 終於 終究 其實 根本 剛才 剛剛 原本 原來 只是 還是 或是 可能 應該 當然 至少 所有 全部 整個 完全 繼續 立刻 馬上 永遠 偶爾 有時 以前 以後 後來 之間 中間 外面 裡面 旁人 別人 大家 對方 彼此 起來 出來 過來 進去 回來 出去 離開 停下 站起 轉身 轉頭 抬頭 低頭 回頭 伸手 開口 發現 注意 記住 忘記 打開 關上 放下 拿起".split(" "));
/** 前面有這些字、後面接這些字：是場上的東西或地方，要能照常寫 */
const THING_BEFORE = /[張件條隻座扇盞捲塊盒袋杯瓶頂雙輛顆棟間棵艘排層根把將往朝靠]$/, THING_AFTER = /^[上下裡內外旁邊前後中間底頂]/;
/** 最後一個字是這些的多半是東西、地方的名字 */
const THING_END = /[台臺泡燈桌椅床門窗杯碗盤瓶壺船車路巷街店樓館鞋衣褲帽傘票紙書筆箱櫃鍋刀花樹草葉海山河湖橋岸口狗貓魚鳥雨雪風煙酒茶飯麵菜湯糖果瓜牆板鏡鐘錶鑰匙包袋布巾毯被枕球琴機器]$/;
/** 「在渡口，」「從碼頭來」：講的是地方 */
const PLACE = (before: string, after: string) => /[從往回到]$/.test(before) || (/在$/.test(before) && /^(?:[的那]|$)/.test(after));

let segmenter: { segment: (text: string) => Iterable<{ index: number; segment: string }> } | null | undefined;
/** 每個詞從哪裡開始；瀏覽器不會斷詞就回 null */
export function wordStarts(text: string): Set<number> | null {
  if (segmenter === undefined) {
    try { segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter("zh-Hant", { granularity: "word" }) : null; } catch { segmenter = null; }
  }
  if (!segmenter) return null;
  const starts = new Set<number>([0, text.length]);
  for (const part of segmenter.segment(text)) starts.add(part.index);
  return starts;
}

type Seen = { turns: Set<number>; before: Set<string>; after: Set<string>; whole: boolean; thing: boolean };

/**
 * 最近幾段（舊到新）裡，三個字的出現在兩段以上、兩個字的三段以上。
 * skip：這次不算的（名字、她寫過的、職業、正在用的）。
 */
export function repeatedShortWords(turns: readonly string[], skip: (word: string) => boolean = () => false, { window = 6, limit = 3 } = {}): string[] {
  const seen = new Map<string, Seen>();
  turns.slice(-window).forEach((text, turn) => {
    for (const run of text.match(/\p{Script=Han}{2,}/gu) ?? []) {
      const starts = wordStarts(run);
      for (const size of [3, 2]) for (let i = 0; i + size <= run.length; i += 1) {
        const word = run.slice(i, i + size);
        if ([...word].some(char => FILLER.has(char)) || EVERYDAY.has(word) || THING_END.test(word)) continue;
        const hit = seen.get(word) ?? { turns: new Set(), before: new Set(), after: new Set(), whole: false, thing: false };
        hit.turns.add(turn);
        hit.before.add(run[i - 1] ?? "^"); hit.after.add(run[i + size] ?? "$");
        hit.whole ||= !starts || (starts.has(i) && starts.has(i + size));
        const before = run.slice(0, i), after = run.slice(i + size);
        hit.thing ||= THING_BEFORE.test(before) || THING_AFTER.test(after) || PLACE(before, after);
        seen.set(word, hit);
      }
    }
  });
  const free = (sides: Set<string>, end: string) => sides.size > 1 || sides.has(end) || [...sides].every(char => FILLER.has(char));
  return [...seen].filter(([word, hit]) => hit.turns.size >= (word.length === 3 ? 2 : 3)
    && (hit.whole || (word.length === 3 && word[0] === word[2])) && !hit.thing
    && free(hit.before, "^") && free(hit.after, "$") && !skip(word))
    .sort((a, b) => b[1].turns.size - a[1].turns.size || Math.max(...b[1].turns) - Math.max(...a[1].turns))
    .map(([word]) => word)
    .filter((word, i, all) => !all.some(other => other.length > word.length && other.includes(word)))
    .slice(0, limit);
}
