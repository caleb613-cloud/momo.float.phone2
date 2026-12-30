// 從世界書搬進來的 8 句：聊天和長文各送一次；存過舊版的人補得到，自己改過、自己拿掉的不動；關掉內建文風不另外補送
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadChatAppSettings, saveChatAppSettings } from "../../lib/chat-storage";
import { houseProse, PROSE_DEFAULTS, saveProse } from "../../lib/house-prose";
import { CALL_TALK_RULES, CHAT_TALK_RULES } from "../../lib/writing-habits";

const BOTH = [
  "- 禁止給角色加設定沒有的自稱、口頭禪、暱稱或招牌語氣；老子、爺、小爺這類自抬身價的自稱，角色卡沒寫就禁止用。",
  "- 禁止把平常的相處數成數字：第幾次、幾秒、幾分鐘、排名、記分。場景真的需要數字才寫，禁止編出精確的數字；不確定就說不確定。",
  "- 普通的回答可以普通：直接回答、讓一個玩笑過去、說不出妙語都行，禁止每句都要回擊、耍帥、撩人或佔上風。不必每一輪都有新東西，講完或卡住時才帶新的。",
];
const CHAT = [
  "- 禁止浮誇的網路梗和行話：原地超度、當場起草、強制回本、流水線排班表、CPU。禁止無故給對方冠上大當家、老大、大科學家、大小姐這類頭銜，原本就有的暱稱除外。",
  "- 禁止拿機制、變數、模型、評估這類術語講感情，禁止把日常拔高成救贖、宿命、羈絆，禁止替對方歸納心思。",
];
const PACE = "- 段落長短要有變化，禁止每段一樣長，禁止每段都照總說、分點、總結寫。";
const FLIP = "- 禁止先否定再翻轉的句子：不是……，而是……、與其說……不如說……、這不叫……這叫……、你不是……你只是……。直接寫是什麼。";
const OLD_FLIP = "- 禁止先否定再翻轉的句子：不是……，而是……、與其說……不如說……。直接寫是什麼。";
const LONG = [...BOTH, PACE, FLIP], KINDS = ["base", "story", "dream", "first", "diary", "interview", "cocreate"] as const;
const times = (text: string, part: string) => text.split(part).length - 1;
/** 還沒有這 8 句的那一版 */
const past = JSON.parse(readFileSync(new URL("./fixtures/house-prose-history.json", import.meta.url), "utf8")) as { lines: string[]; versions: Array<{ commit: string; common: number[] }> };
const before = past.versions.find(item => item.commit === "c4373f34")!.common.map(i => past.lines[i]).join("\n");

test("聊天、通話各一次；每種長文各一次，套話清單多三個；只給一邊的不會跑到另一邊", () => {
  for (const rules of [CHAT_TALK_RULES, CALL_TALK_RULES]) { for (const line of [...BOTH, ...CHAT]) assert.equal(times(rules, line.replace("不必每一輪都有新東西，講完或卡住時才帶新的。", "")), 1, line); assert.ok(!rules.includes("不必每一輪都有新東西")); assert.ok(!rules.includes(PACE)); }
  for (const kind of KINDS) { const text = houseProse(kind); for (const line of [...LONG, "、那一刻、終於明白、這才意識到"]) assert.equal(times(text, line), 1, `${kind} ${line}`); for (const line of CHAT) assert.ok(!text.includes(line)); }
});

test("存過舊版：每一句補一次，自己加的還在，存著的不改寫", () => {
  try {
    const mine = `${before}\n- 我自己的一條。`; saveProse("common", mine);
    for (const kind of KINDS) { const text = houseProse(kind); for (const line of [...LONG, "、那一刻、終於明白、這才意識到"]) assert.equal(times(text, line), 1, `${kind} ${line}`); assert.ok(!text.includes(OLD_FLIP)); }
    assert.match(houseProse("story"), /我自己的一條/); assert.equal(loadChatAppSettings().houseProseText?.common, mine);
    // 那一行自己改過：不動，其他照補
    saveProse("common", before.replace(OLD_FLIP, `${OLD_FLIP}我改的`)); const text = houseProse("story");
    assert.ok(text.includes(`${OLD_FLIP}我改的`)); assert.ok(!text.includes(FLIP)); for (const line of [...BOTH, PACE]) assert.equal(times(text, line), 1, line);
    // 標題被拿掉也送得到
    saveProse("common", before.split("\n").filter(line => !line.startsWith("【禁用 AI 腔】")).join("\n")); for (const kind of KINDS) for (const line of [...BOTH, PACE]) assert.equal(times(houseProse(kind), line), 1, `${kind} ${line}`);
  } finally { saveProse("common", null); }
});

test("新版裡自己拿掉的不補回來；整段自己寫的、清空的、關掉的都不補", () => {
  try {
    saveProse("common", PROSE_DEFAULTS.common.replace(`${BOTH[1]}\n`, "")); let text = houseProse("story"); assert.ok(!text.includes(BOTH[1])); assert.equal(times(text, BOTH[0]), 1);
    saveProse("common", "【文風】短句。\n- 只有我寫的。"); text = houseProse("base"); for (const line of LONG) assert.ok(!text.includes(line));
    saveProse("common", ""); assert.ok(!houseProse("base").includes(PACE));
    saveProse("common", before); saveChatAppSettings({ ...loadChatAppSettings(), houseProse: false }); assert.equal(houseProse("story"), "");
  } finally { saveChatAppSettings({ ...loadChatAppSettings(), houseProse: true }); saveProse("common", null); }
});
