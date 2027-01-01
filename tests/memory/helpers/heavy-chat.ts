// 聊了很久的假資料（四個假角色）：整週日程、朋友圈、整理過和還沒整理的私聊、慢信、一堆記憶、世界書。
// context-size.test.ts 用它確認收短之後該記得的還在；同一份拿到舊版跑就是「改前」的字數。
import { newChar, put } from "./memory-kit";
import * as chat from "../../../lib/chat-storage";
import * as settings from "../../../lib/settings-storage";
import { loadCharacters, saveCharacters } from "../../../lib/character-storage";
import { saveCalendarWeekPlan } from "../../../lib/calendar-storage";
import { getWeekStartIso } from "../../../lib/calendar-utils";
import { addMomentComment, saveMomentPosts } from "../../../lib/moments-storage";
import { setLastSummarizedTimestamp } from "../../../lib/memory-storage";
import { loadRealWorldSettings, saveRealWorldSettings } from "../../../lib/real-world/types";
import { buildChatPromptMessages } from "../../../lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "../../../lib/group-chat-engine";
import { prepareShortTermContext } from "../../../lib/short-term-assembler";

type Any = any;
/** 2026-12-22 星期二 21:30（台北） */
export const NOW = Date.parse("2026-12-22T13:30:00Z");
const RealDate = Date, MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
class Pinned extends RealDate {
    constructor(...args: unknown[]) { super(...(args.length ? args : [NOW]) as []); }
    static now() { return NOW; }
}
const iso = (at: number) => new RealDate(at).toISOString();
export const textOf = (messages: Array<{ content: unknown }>) => messages.map(m => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n");

const NAMES = ["周遠", "林澄", "許河", "方野"];
const WORK = ["檢查船底的焊縫", "跟廠商確認零件", "整理工具間", "畫維修圖", "試新的漆料", "幫忙搬貨上架", "回客戶的電話", "清點庫存"];
const DATES = ["21", "22", "23", "24", "25", "26", "27"].map(day => `2026-12-${day}`);

function week(owner: string, who: number) {
    const item = (date: string, start: string, end: string, title: string, over: Any = {}) => ({ id: `${owner}${date}${start}`, date, weekday: "", startTime: start, endTime: end, location: "碼頭工作室", title, availability: "busy", source: "generated", detail: "照平常的步調做", createdAt: "", updatedAt: "", ...over });
    const items = DATES.flatMap((date, d) => [
        item(date, "00:00", "06:40", "睡覺", { availability: "dnd", location: "住處" }), item(date, "07:00", "07:30", "煎蛋配吐司", { availability: "free", location: "住處" }), item(date, "07:40", "08:20", "騎車去碼頭", { availability: "dnd", location: "住處→碼頭" }),
        ...["08:30", "10:00", "13:30", "15:00", "16:30"].map((start, i) => item(date, start, start.replace(/^(\d\d):(\d\d)/, (_, h, m) => `${String(+h + 1).padStart(2, "0")}:${m}`), WORK[(i + d + who) % WORK.length])),
        item(date, "12:00", "12:50", "午餐吃麵", { availability: "free", location: "巷口麵攤" }), item(date, "18:30", "19:20", "晚餐自己煮", { availability: "free", location: "住處" }), item(date, "22:00", "22:40", "擦工具收尾", { availability: "free" }), item(date, "23:00", "23:59", "睡覺", { availability: "dnd", location: "住處" }),
    ]);
    if (who === 0) items.push(item("2026-12-26", "19:40", "21:00", "陪小滿看燈會", { agreed: true, location: "河堤" }), item("2026-12-25", "20:00", "21:00", "和林澄一起試菜", { location: "麵攤" }), item("2026-12-23", "17:40", "18:20", "船東來驗收", { availability: "dnd" }));
    return items;
}

/** summarized：私聊前幾則整理進記憶了 */
export async function heavyChat(summarized = 200) {
    (globalThis as Any).Date = Pinned;
    let seed = 7; Math.random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const { id, sid } = newChar({ name: NAMES[0], persona: "修船的人。話少。", personality: "嘴硬心軟。" });
    const him = loadCharacters().find(item => item.id === id)!, ids = [id, `${id}b`, `${id}c`, `${id}d`];
    saveCharacters(ids.map((cid, i) => ({ ...him, id: cid, name: NAMES[i] })));
    settings.saveUserIdentities([{ id: "me", name: "小滿", gender: "女", bio: "" } as Any]);
    const entry = (uid: number, key: string, content: string) => ({ uid, key, content, disable: false, constant: false, position: 1 });
    settings.saveWorldBooks([{ id: "wb", name: "河堤", entries: [entry(1, "燈塔", "【燈塔】河口的燈塔十年前就停用了。"), entry(2, "紅豆湯", "【紅豆湯】巷口的紅豆湯只賣冬天。")] } as Any]);
    settings.saveBindingConfig({ ...settings.loadBindingConfig(), globalDefaults: { apiConfigId: "api1", userIdentityId: "me", worldBookIds: ["wb"] } as Any });
    ids.forEach((cid, i) => {
        saveCalendarWeekPlan({ id: `p${cid}`, ownerType: "character", ownerId: cid, weekStart: getWeekStartIso(new Date(NOW)), updatedAt: "", items: week(cid, i) } as Any);
        if (!i) saveCalendarWeekPlan({ id: `q${cid}`, ownerType: "character", ownerId: cid, weekStart: "2027-01-11", updatedAt: "", items: [{ ...week(cid, 1)[0], id: "far", date: "2027-01-16", startTime: "14:00", endTime: "17:00", title: "陪小滿去看牙醫", location: "診所", agreed: true }] } as Any);
    });
    const real = loadRealWorldSettings(), note = "你們住在同一座靠海的小城，平常都在河堤邊碰面，誰家有事大家都會知道，逢年過節會一起在麵攤吃飯。";
    saveRealWorldSettings({ ...real, characters: Object.fromEntries(ids.map((cid, i) => [cid, { worldView: "parallel", worldNote: i === 3 ? `${note}他剛搬來。` : note, meetMode: "special", meetNote: "只有起霧的晚上，走過河口那座舊橋才碰得到面", virtualName: `${["東", "西", "南", "北"][i]}岸`, city: "" }])) } as Any);

    // 朋友圈：十四則，照片是生圖用的長描述
    const photo = (what: string) => `${what}，黃昏的暖光從左後方打進來，前景有淺景深的木桌邊緣，構圖留白，底片顆粒，低飽和度，遠處海面反光。畫面沒有人物。`;
    saveMomentPosts(Array.from({ length: 14 }, (_, i) => ({ id: `mo${i}`, authorType: i % 4 === 3 ? "user" : "character", authorId: i % 4 === 3 ? "user" : id, content: i === 12 ? "修好的小船今天下水，取名叫豆花。" : i === 13 ? "燈塔那邊的欄杆漆完了。" : i % 4 === 3 ? `今天第 ${i} 杯咖啡，還是很想睡。` : `碼頭第 ${i} 天，風很大，漆又得重上一次。`, photoDescription: i % 4 === 3 ? undefined : photo(i === 12 ? "一艘漆成淡黃色的小木船浮在碼頭邊" : `工作檯上第 ${i} 塊刨好的木板`), visibility: ids, likes: [{ authorType: "npc", authorId: "npc", authorName: "路過的人", createdAt: iso(NOW - (14 - i) * 8 * HOUR) }], createdAt: iso(NOW - (14 - i) * 8 * HOUR) })) as Any);
    for (let i = 0; i < 14; i++) {
        for (let k = 0; k < 4; k++) addMomentComment({ postId: `mo${i}`, authorType: "npc", authorId: `n${k}`, authorName: `鄰居${k}`, content: `第 ${i} 則看了好幾遍，這個顏色配傍晚的光真的很好看，下次也想去現場看看。`, createdAt: iso(NOW - (14 - i) * 8 * HOUR + (k + 1) * MIN) } as Any);
        if (i === 12) addMomentComment({ postId: "mo12", authorType: "user", authorId: "user", content: "豆花這名字是我取的欸", createdAt: iso(NOW - 15 * HOUR) } as Any);
    }

    // 私聊：260 則，前 200 則整理過
    const said = (i: number) => i === 30 ? "我對花生過敏，很嚴重那種" : i === 150 ? "巷口那家燈塔造型的店收掉了" : i === 215 ? "我昨天把腳踏車鑰匙弄丟了" : i === 258 ? "好想喝紅豆湯" : i % 2 ? `嗯，第 ${i} 件我記下了，妳先把手邊的事做完，晚一點我再過去看看情況怎麼樣。` : `第 ${i} 件事跟你說一下，今天路上人很多，走了好久才到。`;
    const at = (i: number) => NOW - (262 - i) * 20 * MIN;
    const letter = (n: number, when: number, body: string) => ({ id: `${id}letter${n}`, sessionId: sid, role: "system", mediaType: "system_instruction", content: `小滿在 12 月 ${n} 日寫給你的慢信，你在你那邊的早上收到。小滿在信裡寫：\n「${body}」\n你會另外寫一封回信寄回去。禁止為了這封信在聊天裡另外回一次。小滿自己提起這封信時可以聊。`, status: "sent", createdAt: iso(when), mediaData: { letterEvent: "arrived", compactSystemInstruction: true, shortTermMemoryEvent: true } });
    const messages = Array.from({ length: 260 }, (_, i) => ({ id: `${id}d${i}`, sessionId: sid, role: i % 2 && i !== 215 ? "assistant" : "user", content: said(i), status: "sent", createdAt: iso(at(i)) })) as Any[];
    messages.splice(231, 0, letter(21, at(230) + MIN, `那天在頂樓看到流星，我許的願是養一隻叫麻糬的貓。${"後來我一直在想要怎麼跟你說這件事。".repeat(8)}`));
    messages.splice(161, 0, letter(19, at(160) + MIN, `外婆留給我的懷錶停了，我想請你修。${"我把它放在抽屜裡，每次打開都會看一下。".repeat(8)}`));
    const group = { id: `g${id}`, contactId: `group:g${id}`, isGroup: true, groupName: "河堤小隊", participantIds: ids, unreadCount: 0, isPinned: false, updatedAt: "" };
    const solo = { id: sid, contactId: id, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" };
    chat.saveChatSessions([solo, group] as Any);
    for (const message of messages) chat.upsertImportedChatMessage(message as Any);
    for (const cid of ids) setLastSummarizedTimestamp(cid, iso(at(summarized - 1) + 2 * MIN));

    // 記憶：每位二十幾條
    for (const [i, cid] of ids.entries()) {
        for (let k = 0; k < 24; k++) await put(cid, `${cid}m${k}`, `小滿說起第 ${k} 次去市場買菜的事，那天下著雨，她拎了兩大袋，走到橋上才想起忘了買蔥，又折回去一趟。`, { importance: 0.5, category: "experience", createdAt: iso(NOW - (k + 5) * DAY) } as Any);
        if (i) continue;
        await put(cid, `${cid}safe`, "小滿對花生過敏，很嚴重，會喘", { importance: 0.9, category: "fact", createdAt: iso(NOW - 40 * DAY) } as Any);
        await put(cid, `${cid}promise`, "我答應小滿元旦早上一起去看日出", { importance: 0.9, category: "promise", createdAt: iso(NOW - 40 * DAY) } as Any);
        await put(cid, `${cid}nomention`, "小滿不想再提起前公司的事", { importance: 0.9, category: "fact", createdAt: iso(NOW - 40 * DAY) } as Any);
        await put(cid, `${cid}watch`, "小滿寫信請我修外婆留給她的懷錶", { importance: 0.8, category: "experience", createdAt: iso(NOW - 3 * DAY) } as Any);
    }
    const groupTalk = ["今天市場人好多", "雨也很大", "你們晚餐吃什麼"].flatMap((text, i) => [
        { id: `gu${i}`, sessionId: group.id, role: "user", content: text, status: "sent", createdAt: iso(NOW - (6 - i * 2) * MIN) },
        ...(i < 2 ? [{ id: `ga${i}`, sessionId: group.id, role: "assistant", content: "嗯，路上小心。", senderCharacterId: ids[i], senderName: NAMES[i], status: "sent", createdAt: iso(NOW - (5 - i * 2) * MIN) }] : []),
    ]) as Any[];
    const first = [{ id: "o0", sessionId: sid, role: "user", content: "我走到門口了", status: "sent", createdAt: iso(NOW - MIN) }] as Any[];
    const going = [...first.map(m => ({ ...m, createdAt: iso(NOW - 9 * MIN) })), { id: "o1", sessionId: sid, role: "assistant", content: "<content>他把門拉開。</content>", status: "sent", createdAt: iso(NOW - 6 * MIN) }, { id: "o2", sessionId: sid, role: "user", content: "外面好冷", status: "sent", createdAt: iso(NOW - MIN) }] as Any[];
    const offline = async (history: Any[]) => (await buildChatPromptMessages(solo as Any, history, { appTags: ["chat", "offline"], excludeOfflineSessionId: sid, now: NOW, noLiveLocation: true, preview: true } as Any)).llmMessages as Any[];
    const groupPack = async (tag: string, talk = groupTalk) => (await previewGroupPromptRequestSnapshot(group as Any, talk as Any, { appTags: ["group_chat", tag] } as Any)).messages as Any[];
    return { id, ids, sid, solo, group, groupTalk, first, going, offline, groupPack, recent: (appId: string) => prepareShortTermContext(id, appId, { history: [] }) };
}
