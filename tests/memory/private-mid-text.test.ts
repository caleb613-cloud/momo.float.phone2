// 私聊中低：回覆的解析、角色用的工具、寫信與節奏標記、邀約時間（都跑實際的函式）
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { extractUsage } from "../../lib/api-helpers";
import { splitBilingualText } from "../../lib/bilingual-text";
import { settleTransfer } from "../../lib/chat-money";
import { searchHaystackOf } from "../../lib/chat-search-text";
import { loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { getInviteInterval, inviteWayText, loadFloatInvites, maybeSendFloatInvite, parseInviteOutput, setInviteInterval } from "../../lib/float-invites";
import { silenceBefore } from "../../lib/follow-up-marks";
import { parseAndSaveResponse } from "../../lib/follow-up-service";
import { loadInternalCapabilities, saveInternalCapabilities } from "../../lib/internal-capability-storage";
import { mentionsHisLetter } from "../../lib/letter-notices";
import { parseLetterInReply } from "../../lib/letter-tag";
import { registerMusicControlBridge } from "../../lib/music-control-bridge";
import { asksForPace, buildPaceRule, isPaceRule, paceFor, takePaceMarks } from "../../lib/pace-mark";
import { formatPromptEventLabel, stripPromptEventTimestamps } from "../../lib/prompt-time";
import { isRomanticRelationship } from "../../lib/real-world/relationship";
import { loadRealWorldSettings, saveRealWorldSettings } from "../../lib/real-world/types";
import { parseAIResponse } from "../../lib/rich-message-parser";
import { readSpokenTime } from "../../lib/spoken-time";
import { cleanStreamText } from "../../lib/stream-preview";
import { loadTimedWakeSchedules } from "../../lib/timed-wake-storage";
import { executeToolCalls, formatToolResults, parseToolCalls } from "../../lib/tool-executor";
import { loadCompositeTools, loadRestTools, saveCompositeToolPackages, saveCompositeTools, saveRestToolPackages, saveRestTools } from "../../lib/tool-storage";
import { cuesAround, parseWatchUrl } from "../../lib/watch-together";
import { fetchWatchInfo } from "../../lib/watch-captions";
import { upsertCalendarScheduleItem } from "../../lib/calendar-storage";
import { localFn } from "./helpers/local-fn";

const parse = (text: string) => parseAIResponse(text, [], { splitLines: true });
const world = (id: string, over: Record<string, unknown>) => { const s = loadRealWorldSettings(); saveRealWorldSettings({ ...s, characters: { ...s.characters, [id]: { ...s.characters[id], ...over } as never } }); };

test("語音條只有數字也還是語音；狀態值前後有空白也讀得到 0", () => {
    assert.equal(parse("[語音條:123]").parts[0]?.mediaType, "audio");
    assert.equal(parseAIResponse("晚安[焦慮值： 0 ]", [{ name: "焦慮值", value: 99 }]).stateValues[0].value, 0);
});

test("引用後面接一段 HTML：照原樣留著，不露出內部的佔位字", () => {
    const code = "```html\n<b>早安</b>\n```";
    assert.equal(parse(`[引用:昨天]${code}`).parts[0].content, code);
});

test("他寫 0 元、不到一分、大到存不下的錢都不出卡片；正常的照出並四捨五入到分", () => {
    assert.deepEqual(parse("[轉帳:0:零]\n[轉帳:0.001:小]\n[轉帳:99999999999999999999:大]\n[轉帳:1.005:好]").parts.map(p => p.mediaData?.amount), [1.01]);
});

test("以前存下來的 0 元轉帳：收不下來就不說收到", () => {
    const { sid } = newChar();
    const old = pushChatMessage({ sessionId: sid, role: "assistant", content: "", mediaType: "transfer", mediaData: { status: "pending", amount: 0 } });
    assert.equal(settleTransfer(old, true), null);
    assert.equal(loadChatMessages(sid)[0].mediaData?.status, "pending");
});

test("只翻了一行的雙語：沒翻的那行算原文，收起中文時還看得到", () => {
    const out = splitBilingualText("Good morning | 早安\nsee you later")!;
    assert.match(out.original, /see you later/);
    assert.match(out.translated, /早安/);
});

test("背景回覆：他給她取的備註要存；只有狀態值也留得住", async () => {
    const { sid } = newChar();
    await parseAndSaveResponse("[給使用者備註:小月]", sid, 0, 1, [], { silent: true });
    assert.equal(loadChatSessions().find(s => s.id === sid)?.characterRemarkForUser, "小月");
    await parseAndSaveResponse("[好感度:88]", sid, 0, 1, loadChatMessages(sid), { silent: true });
    assert.equal(loadChatMessages(sid).at(-1)?.stateValues?.[0]?.value, 88);
});

test("追問的安靜秒數從那時候她最近的話算起，不會變成負的", () => {
    const at = (s: number) => new Date(1e12 + s * 1000).toISOString();
    const h = [{ role: "user" as const, createdAt: at(0) }, { role: "assistant" as const, createdAt: at(90) }, { role: "user" as const, createdAt: at(500) }];
    assert.equal(silenceBefore(h, 1), 90);
    assert.equal(silenceBefore([h[1]], 0), 0);
});

test("串流預覽：要送去朋友圈、別人那裡的內容不先露出來，前後說的話照看得到", () => {
    assert.equal(cleanStreamText("早安\n[朋友圈]今天好累[/朋友圈]\n吃了沒").replace(/\s+/g, " ").trim(), "早安 吃了沒");
    assert.equal(cleanStreamText('好\n[私信 "林澄"]偷偷跟你說').trim(), "好");
    assert.match(cleanStreamText("我在朋友圈看到你了"), /朋友圈看到你/);
});

test("用量寫在最外層也讀得到；搜尋找得到很長訊息的尾巴", () => {
    assert.equal(extractUsage({ usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3, totalTokenCount: 10 } })?.total_tokens, 10);
    assert.match(searchHaystackOf({ role: "user", content: `${"字".repeat(30_000)}關鍵` } as never), /關鍵/);
});

test("關掉時間感：虛擬曆印的時間也拿掉", () => {
    for (const era of [{ name: "星年", offset: 10, ancientHours: false }, { name: "", offset: 0, ancientHours: true }]) {
        const label = formatPromptEventLabel("私聊", "2024-02-29T09:00:00Z", true, { timeZone: "UTC", era });
        assert.notEqual(label, "[私聊]");
        assert.equal(stripPromptEventTimestamps(label), "[私聊]");
    }
    assert.equal(stripPromptEventTimestamps("[私聊]\n(我們5月1日 見)"), "[私聊]\n(我們5月1日 見)");
});

test("節奏標記：兩句一樣的話，標在第二句就算第二句的", () => {
    assert.equal(takePaceMarks("好\n〔猶豫〕好", "pace-a", true), "好\n好");
    assert.deepEqual([paceFor("pace-a", { content: "好" }), paceFor("pace-a", { content: "好" })], [undefined, "hesitate"]);
    takePaceMarks("〔猶豫〕好\n好", "pace-b", true);
    assert.deepEqual([paceFor("pace-b", { content: "好" }), paceFor("pace-b", { content: "好" })], ["hesitate", undefined]);
    takePaceMarks("〔猶豫〕\n好", "pace-c", true);
    assert.equal(paceFor("pace-c", { content: "好" }), "hesitate");
});

test("她貼的文章剛好同一個標題：不當成是我們請他標的，也不拿掉", () => {
    const hers = { role: "user", content: "### 傳訊息的節奏\n我寫的作文" };
    assert.deepEqual([asksForPace([hers]), isPaceRule(hers)], [false, false]);
    for (const group of [false, true]) {
        const ours = { role: "system", content: buildPaceRule("阿澈", group) };
        assert.deepEqual([asksForPace([ours]), isPaceRule(ours), asksForPace([{ content: [{ text: `前面\n${ours.content}` }] }])], [true, true, true]);
    }
});

test("信的天數寫 .5 是一天不是五天；其他寫法照舊", () => {
    const days = (text: string) => parseLetterInReply(`標題：想妳\n幾天後寄到：${text}\n你好`)?.days;
    assert.deepEqual([".5", "0.5", "3 天", "1,000", "２.９", "-4"].map(days), [1, 1, 3, 365, 3, 1]);
});

test("問包裹到了沒不算問過信；問信照樣算", () => {
    for (const text of ["我寄給妳的包裹收到了嗎？", "寄給你的那個禮物到了嗎"]) assert.equal(mentionsHisLetter(text, "character"), false, text);
    for (const text of ["我寄給妳的收到了嗎？", "寄給妳的那封看了嗎"]) assert.equal(mentionsHisLetter(text, "character"), true, text);
    assert.equal(mentionsHisLetter("你寄來的包裹到了", "user"), false);
    assert.equal(mentionsHisLetter("你寄來的我收到了", "user"), true);
});

// ── 工具 ──
const run = async (name: string, args: Record<string, unknown>, ctx: Record<string, unknown> = {}) => (await executeToolCalls([{ name, args }], { appId: "chat", sourceEngine: "chat", ...ctx } as never))[0];
const enableAll = () => saveInternalCapabilities(loadInternalCapabilities().map(c => ({ ...c, enabled: true, mode: "auto", updatedAt: 1 }) as never));

test("動作參數寫壞：不拿空的去執行，告訴他寫壞了；沒有參數的照常", async () => {
    const { toolCalls, cleanText } = parseToolCalls('好[執行動作:寫入記憶({"content": })]');
    assert.equal(cleanText, "好");
    const [result] = await executeToolCalls(toolCalls);
    assert.equal(result.success, false);
    assert.match(result.error ?? "", /寫壞/);
    assert.equal(parseToolCalls("[執行動作:查詢()]").toolCalls[0].argsError, undefined);
    assert.equal(parseToolCalls("[執行動作:查詢({'a':1})]").toolCalls[0].args.a, 1);
});

test("工具箱：照套件名放進去；文字 false 是關閉；沒有步驟的不讓新增", async () => {
    enableAll();
    const pkg = { id: "p1", name: "旅行", enabled: true, createdBy: "ai" };
    saveRestToolPackages([pkg as never]); saveCompositeToolPackages([pkg as never]); saveRestTools([]); saveCompositeTools([]);
    const rest = { name: "查票", packageName: "旅行", endpoint: "https://a.test/x", method: "GET", parameterSchema: "{}", enabled: "false" };
    const made = await run("新增REST工具", rest);
    assert.equal(made.success, true, made.error);
    const saved = loadRestTools().find(t => t.name === "查票");
    assert.deepEqual([saved?.packageId, saved?.enabled], ["p1", false]);
    const combo = { name: "一次查", packageName: "旅行", parameterSchema: "{}", steps: [{ toolName: "查票" }] };
    assert.equal((await run("新增組合工具", combo)).success, true);
    assert.equal(loadCompositeTools().find(t => t.name === "一次查")?.packageId, "p1");
    assert.equal((await run("新增組合工具", { ...combo, name: "空的", steps: [] })).success, false);
});

test("記憶內容給成物件：不存成一串看不懂的字", async () => {
    enableAll();
    const { id, sid } = newChar();
    const result = await run("寫入記憶", { content: {} }, { characterId: id, sessionId: sid });
    assert.equal(result.success, false);
    assert.match(result.error ?? "", /文字/);
});

test("一週行程太多：少給幾筆並寫明少了幾筆，不從中間切斷", async () => {
    enableAll();
    const { id, sid } = newChar();
    for (let i = 0; i < 30; i += 1) upsertCalendarScheduleItem("character", id, "2024-02-26", { id: `i${i}`, date: "2024-02-28", startTime: "10:00", endTime: "11:00", title: `排練第 ${i} 場`, location: "禮堂", source: "manual" } as never);
    const result = await run("檢視日程", { date: "2024-02-28" }, { characterId: id, sessionId: sid });
    const data = JSON.parse(result.data!);
    assert.ok(data.items.length > 0 && data.omitted > 0);
    assert.equal(data.items.length + data.omitted, 30);
});

test("播放器說沒放成功就是沒成功；文字 false 不會清掉她的播放清單", async () => {
    enableAll();
    let flags: unknown;
    registerMusicControlBridge({ playByQuery: async () => ({ ok: false, message: "未能播放" }), addToQueue: async (_t: unknown, f: unknown) => { flags = f; return { ok: true, message: "好", queue: [] }; } } as never);
    const { id, sid } = newChar();
    const played = await run("播放音樂", { query: "測試" }, { characterId: id, sessionId: sid });
    assert.deepEqual([played.success, played.error], [false, "未能播放"]);
    const boolArg = localFn("lib/tool-executor.ts", "boolArg", { cleanToolString: (v: unknown) => String(v ?? "").trim() });
    assert.deepEqual([boolArg("false"), boolArg("true"), boolArg(undefined)], [false, true, false]);
    assert.equal(flags, undefined);
    registerMusicControlBridge(null);
});

test("稍後主動聯絡：負的、0、看不懂的時間不自己改掉；全形和帶「分鐘」的讀得出來", async () => {
    enableAll();
    const wake = async (delayMinutes: unknown) => {
        const { id, sid } = newChar();
        const result = await run("稍後主動聯絡", { intent: "提醒喝水", delayMinutes }, { characterId: id, sessionId: sid });
        return result.success ? loadTimedWakeSchedules().find(s => s.sessionId === sid)?.delayMinutes : result.success;
    };
    for (const bad of [-5, 0, "-5", "半小時", "2 小時"]) assert.equal(await wake(bad), false, String(bad));
    assert.deepEqual([await wake("３０"), await wake("30 分鐘"), await wake(20), await wake(undefined)], [30, 30, 20, 15]);
});

test("傳檔案認得出圖片；小紅書短網址認得；做完沒回內容不說成錯誤", async () => {
    const kind = localFn("lib/tool-executor.ts", "inferMediaAttachmentType");
    assert.deepEqual([kind("media-store://demo", "照片.png"), kind("https://a.test/b.mp3?x=1", "說明"), kind("https://a.test/b", "說明")], ["image", "audio", "file"]);
    const xhs = localFn("lib/tool-executor.ts", "isXiaohongshuUrl");
    assert.deepEqual(["https://xhslink.com/demo", "https://www.xiaohongshu.com/a", "https://fakexhslink.com/a", "https://xhslink.com.evil.test/a"].map(url => xhs(url)), [true, true, false, false]);
    assert.doesNotMatch(formatToolResults([{ name: "測試", success: true, data: "" }]), /未知錯誤|error=/);
    assert.match(formatToolResults([{ name: "測試", success: false }]), /未知錯誤/);
});

// ── 邀約、一起看 ──
const fixed = new Date(2024, 1, 28, 12), reply = { place: "河堤", when: "2024-03-01 20:00", message: "一起散步" };
const invite = (over: object) => parseInviteOutput(JSON.stringify({ ...reply, ...over }), fixed);

test("邀約時間：寫壞的不拿半截用、話和卡片對不上不約、全形讀得出來", () => {
    assert.equal(invite({})?.time, "20:00");
    assert.equal(invite({ when: "2024-03-01 19:599" }), null);
    assert.equal(invite({ message: "那天晚上七點見" }), null);
    assert.equal(invite({ message: "那天晚上八點見" })?.time, "20:00");
    assert.equal(invite({ when: "2024-03-01", message: "下午３點半見" })?.time, "15:30");
    assert.equal(readSpokenTime("明天下午３點半到"), "15:30");
    assert.equal(readSpokenTime("上午 我們 19:30 見"), null, "CX08 上午和 19:30 對不上，不猜");
    assert.equal(readSpokenTime("晚上 我們七點見"), "19:00"); assert.equal(readSpokenTime("早上，我們 19:30 見"), "19:30", "隔著標點的照舊不算");
});

test("平行世界沒另選見面方式：約線上的；等回答時關掉就不送", async () => {
    const { id, sid } = newChar({ timeZone: "Asia/Taipei" });
    const noon = new Date("2024-02-28T12:00:00+08:00");
    pushChatMessage({ sessionId: sid, role: "user", content: "嗨", createdAt: noon.toISOString() } as never);
    saveChatSessions(loadChatSessions().map(s => ({ ...s, updatedAt: noon.toISOString() })));
    world(id, { worldView: "parallel", meetMode: "" });
    assert.doesNotMatch(inviteWayText(id), /出門/);
    const random = Math.random; Math.random = () => 0;
    try {
        let prompt = "";
        setModel(p => { prompt = p; setInviteInterval(id, 0); return JSON.stringify(reply); });
        await maybeSendFloatInvite(noon);
        assert.match(prompt, /沒辦法實體見面/);
        assert.doesNotMatch(prompt, /出門走走/);
        assert.equal(getInviteInterval(id), 0);
        assert.equal(loadFloatInvites().filter(i => i.characterId === id).length, 0);
    } finally { Math.random = random; setModel(() => "[]"); }
});

test("寫明沒有交往就不當戀人；真的戀人照樣算", () => {
    const { id } = newChar();
    const romantic = (relationNote: string) => { world(id, { relationNote, relations: [] }); return isRomanticRelationship(id); };
    for (const note of ["只是同事，沒有交往", "不是情侶", "從未在交往", "沒談過戀愛"]) assert.equal(romantic(note), false, note);
    for (const note of ["不是朋友，是戀人", "交往三年，沒有吵過架", "他是我男友", "沒有公開的戀人"]) assert.equal(romantic(note), true, note);
});

test("一起看：離譜的時間從頭播、錯的編號不認、字幕不提前、沒有第二集不拿第一集字幕", async () => {
    assert.equal(parseWatchUrl(`https://youtu.be/abcdefghijk?t=${"9".repeat(400)}`)?.startSec, 0);
    assert.equal(parseWatchUrl("https://youtu.be/abcdefghijk?t=1h2m3s")?.startSec, 3723);
    assert.equal(parseWatchUrl("https://www.bilibili.com/video/BV1abcdef123X"), null);
    assert.equal(parseWatchUrl("https://www.bilibili.com/video/BV1abcdef123/")?.id, "BV1abcdef123");
    const cues = [[10, "現在"], [12, "下一幕"]] as never;
    assert.deepEqual([cuesAround(cues, 10, 1, 0)[0][1], cuesAround(cues, 10, 1)[0][1]], ["現在", "下一幕"]);
    const real = globalThis.fetch;
    (globalThis as { fetch: unknown }).fetch = async (url: string) => new Response(JSON.stringify(String(url).includes("wbi/view") ? { data: { cid: 1, title: "片", pages: [{ cid: 1 }] } }
        : String(url).includes("/player/") ? { data: { subtitle: { subtitles: [{ lan: "zh", subtitle_url: "https://a.hdslb.com/x" }] } } } : { body: [{ from: 1, content: "第一集" }] }));
    try {
        assert.deepEqual((await fetchWatchInfo("bilibili", "BV1abcdef123", 2)).cues, []);
        assert.equal((await fetchWatchInfo("bilibili", "BV1abcdef123", 1)).cues.length, 1);
    } finally { globalThis.fetch = real; }
});

