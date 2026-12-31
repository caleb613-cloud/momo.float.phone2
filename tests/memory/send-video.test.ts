// 她從「＋」傳的影片：存檔、給模型看的字和畫面、清空間、匯出
import test from "node:test";
import assert from "node:assert/strict";
import Dexie from "dexie";
import { newChar, setModel, calls } from "./helpers/memory-kit";
import * as chat from "@/lib/chat-storage";
import { loadApiConfigs, saveApiConfigs } from "@/lib/settings-storage";
import { applyVisionImagePromptLimit, buildChatPromptMessages, generateChatCompletion, prepareVisionHistory, withCloudSizedImages } from "@/lib/chat-engine";
import { formatRichMediaForHistory } from "@/lib/llm-prompt-assembler";
import { directMessageBody } from "@/lib/short-term-assembler";
import { dropStoredVideo, quotedText, storeSentVideo, thinFrames, type VideoClip } from "@/lib/video-clip";
import { searchHaystackOf } from "@/lib/chat-search-text";
import { generateGroupChatCompletion } from "@/lib/group-chat-engine";
import { createCharacter, loadCharacters, saveCharacters } from "@/lib/character-storage";
import { buildProviderRequest, toLlmRequestMessages } from "@/lib/llm-provider-adapter";
import { cloneMessageForCloud } from "@/lib/weixin-cloud-sync";
import { createChatRecordExport, importChatRecordFile } from "@/lib/chat-record-transfer";
import { cleanChatMedia } from "@/lib/media-maintenance";
import { loadMediaBlob } from "@/lib/media-cache-storage";
import { keepExistingMedia } from "@/lib/data-management/keep-media";

// 媒體庫換成放在記憶體裡的；其他表照 memory-kit 的替身
const media = new Map<string, unknown>();
let full = 0;
const probe = new Dexie("sv_probe"); probe.version(1).stores({ entries: "id" });
let proto = Object.getPrototypeOf(probe.table("entries"));
while (!Object.prototype.hasOwnProperty.call(proto, "put")) proto = Object.getPrototypeOf(proto);
const { put, get, delete: drop } = proto;
proto.put = async function (row: { id?: string; blob?: Blob }) { if (!row.blob) return put.call(this, row); if (full && media.size >= full) throw new Error("滿了"); media.set(row.id!, row); return row.id; };
proto.get = async function (id: string) { return media.has(id) ? media.get(id) : id?.startsWith?.("mc_") ? undefined : get.call(this, id); };
proto.delete = async function (id: string) { if (id?.startsWith?.("mc_")) { media.delete(id); return; } return drop.call(this, id); };

const realFetch = globalThis.fetch;
globalThis.fetch = (async (u: string, init?: RequestInit) => {
    if (!String(u).startsWith("data:")) return realFetch(u, init);
    const [head, body] = String(u).split(",");
    return new Response(new Blob([Buffer.from(body, "base64")], { type: head.slice(5).split(";")[0] }));
}) as typeof fetch;
(globalThis as Record<string, unknown>).FileReader = class { result = ""; onload?: () => void; onloadend?: () => void; readAsDataURL(b: Blob) { void b.arrayBuffer().then(a => { this.result = `data:${b.type};base64,${Buffer.from(a).toString("base64")}`; this.onload?.(); this.onloadend?.(); }); } };

const url = (s: string) => `data:image/jpeg;base64,${Buffer.from(s).toString("base64")}`;
const clip = (n = 8): VideoClip => ({ cover: url("封面"), seconds: 7.4, width: 720, height: 1280, live: false, frames: Array.from({ length: n }, (_, i) => url(`格${i + 1}`)) });
const film = () => new File(["影片本體"], "IMG_1.mov", { type: "video/quicktime" });
const see = (on: boolean, baseUrl?: string) => saveApiConfigs(loadApiConfigs().map(c => ({ ...c, enableImageRecognition: on, ...(baseUrl ? { baseUrl } : {}) })));
const send = async (sid: string, note = "", n = 8, coverOnly = false) => { const s = await storeSentVideo(film(), clip(n), coverOnly); return chat.pushChatMessage({ role: "user", sessionId: sid, mediaType: "media_file", content: note, mediaUrl: s.mediaUrl, mediaData: s.mediaData }); };
const build = async (sid: string, options = {}) => (await buildChatPromptMessages(chat.loadChatSessions().find(s => s.id === sid)!, chat.loadChatMessages(sid), { appTags: ["chat", "text"], ...options })).llmMessages;
type Part = { type: string; text?: string; image_url?: { url: string; detail: string } };
const pics = (list: { content: unknown }[]) => list.flatMap(m => Array.isArray(m.content) ? m.content as Part[] : []).filter(p => p.type === "image_url").map(p => Buffer.from(p.image_url!.url.split(",")[1], "base64").toString());
const words = (list: { content: unknown }[]) => list.map(m => Array.isArray(m.content) ? (m.content as Part[]).map(p => p.text ?? "").join("") : String(m.content)).join("\n");

test("傳的那一輪：畫面照順序、跟附言同一則、一次請求送完；沒有聲音說清楚", async () => {
    const { sid } = newChar(); see(true);
    await send(sid, "燈剛好亮起來");
    setModel(() => "好");
    const session = chat.loadChatSessions().find(s => s.id === sid)!;
    const list = await build(sid);
    assert.deepEqual(pics(list), Array.from({ length: 8 }, (_, i) => `格${i + 1}`));
    const own = list.find(m => Array.isArray(m.content))!;
    assert.ok(words([own]).includes("[影片：約 7 秒]接著的 8 張圖是同一支影片依時間先後抽出的畫面，不是分開拍的照片。你只看得到這些畫面，沒有收到聲音。禁止假裝聽到影片裡的說話、音樂或任何聲響；禁止把畫面之間沒看到的事當成看到；禁止逐張報告畫面。\n燈剛好亮起來"), words([own]));
    await generateChatCompletion(session, chat.loadChatMessages(sid), { appTags: ["chat", "text"] });
    assert.equal(calls.length, 1);
});

test("之後的回合不再帶畫面、也不說看得到；沒寫附言也不會整則不見", async () => {
    const { sid } = newChar(); see(true);
    await send(sid);
    chat.pushChatMessage({ role: "assistant", sessionId: sid, content: "船快出畫面了" });
    chat.pushChatMessage({ role: "user", sessionId: sid, content: "對啊" });
    const list = await build(sid);
    assert.deepEqual(pics(list), []);
    assert.ok(words(list).includes("[影片：約 7 秒，先前傳來的]現在看不到畫面，也沒有聲音。禁止補出當時對話裡沒提過的內容。"));
    // 重新生成：他那句拿掉再組一次，畫面要再帶一次
    const kept = chat.loadChatMessages(sid).slice(0, 1);
    const again = (await buildChatPromptMessages(chat.loadChatSessions().find(s => s.id === sid)!, kept, { appTags: ["chat", "text"], rewriteNote: "重寫" })).llmMessages;
    assert.equal(pics(again).length, 8);
});

test("沒開圖片辨識、圖片名額設 0、雲端代組：不帶畫面，並說沒收到", async () => {
    const { sid } = newChar(); see(false);
    await send(sid, "看");
    assert.deepEqual(pics(await build(sid)), []);
    assert.ok(words(await build(sid)).includes("[影片：約 7 秒]影片的畫面和聲音都沒有收到。禁止假裝看過或聽過，禁止描述或猜測影片內容。\n看"));
    see(true);
    assert.deepEqual(pics(await build(sid, { snapshotForLater: true })), []);
    const zero = applyVisionImagePromptLimit(chat.loadChatMessages(sid).map(m => ({ ...m })), 0);
    await prepareVisionHistory(zero);
    assert.equal(zero[0].visionFrames, undefined);
    assert.equal(chat.loadChatMessages(sid)[0].mediaData!.videoFrames!.length, 8, "存檔的那份沒動");
});

test("API 只收 3 張就平均挑 3 張；雲端代回那份裝不下也平均挑", async () => {
    const { sid } = newChar(); see(true, "https://api.groq.com/openai/v1");
    await send(sid);
    assert.deepEqual(pics(await build(sid)), ["格1", "格5", "格8"]);
    assert.deepEqual(thinFrames([1, 2, 3], 5), [1, 2, 3]);
    const heavy = [{ role: "user" as const, content: Array.from({ length: 60 }, () => ({ type: "image_url" as const, image_url: { url: "x".repeat(20_000), detail: "low" as const } })) }];
    const slim = await withCloudSizedImages(heavy as never);
    const size = JSON.stringify(slim).length;
    assert.ok(size > 100_000 && size < 520_000, String(size));
});

test("預覽、搜尋、引用寫影片；記憶寫她傳的影片，不是工具生成", async () => {
    const { sid } = newChar();
    const msg = await send(sid, "你們看");
    assert.equal(formatRichMediaForHistory(msg, "小晴", "群聊", true), "[影片：約 7 秒]你們看");
    assert.equal(directMessageBody(msg), "[傳了一支影片：約 7 秒]你們看");
    assert.equal(chat.getChatMessagePreview(msg), "[影片] 你們看");
    assert.match(searchHaystackOf(msg), /影片/);
    assert.equal(quotedText(msg), "你們看");
    assert.equal(quotedText({ ...msg, content: "" }), "[影片]");
    assert.match(directMessageBody({ ...msg, role: "assistant", content: "", mediaData: { fileType: "video", fileName: "a.mp4" } }), /工具生成的影片/);
});

test("群聊：一次請求、畫面只帶一次", async () => {
    newChar(); see(true);
    const ids = ["甲", "乙"].map((name, i) => { const c = { ...createCharacter({ name, persona: "朋友", avatar: null, tags: [] } as never), id: `g${i}` }; saveCharacters([...loadCharacters(), c as never]); return c.id; });
    const g = chat.createGroupSession("小群", ids);
    await send(g.id, "你們看");
    const bodies: string[] = [], mock = globalThis.fetch;
    globalThis.fetch = (async (u: string, init?: RequestInit) => { if (!String(u).startsWith("data:")) bodies.push(String(init?.body)); return mock(u, init); }) as typeof fetch;
    setModel(() => "[甲]: 好\n[乙]: 看到了");
    try { await generateGroupChatCompletion(g, chat.loadChatMessages(g.id), undefined, { skipMemorySummarization: true }); } finally { globalThis.fetch = mock; }
    assert.equal(bodies.length, 1);
    const list = JSON.parse(bodies[0]).messages;
    assert.equal(pics(list).length, 8);
    assert.match(words(list), /\]: \[影片：約 7 秒\]接著的 8 張圖[^\n]*\n你們看/);
    assert.ok(!bodies[0].includes("videoFrame"));
});

test("Gemini 3：影片畫面指定低解析度；同一包有大張照片、舊款模型就不指定", async () => {
    const config = (model: string) => ({ id: "a", name: "a", provider: "Google", baseUrl: "https://generativelanguage.googleapis.com/v1beta", apiKey: "k", defaultModel: model, enableImageRecognition: true }) as never;
    const { sid } = newChar(); see(true);
    await send(sid);
    const list = await build(sid);
    const resolution = (model: string, extra: unknown[] = []) => (buildProviderRequest(config(model), null, toLlmRequestMessages([...list, ...extra] as never)).body as { generationConfig?: { mediaResolution?: string } }).generationConfig?.mediaResolution;
    assert.equal(resolution("gemini-3-flash"), "MEDIA_RESOLUTION_LOW");
    assert.equal(resolution("gemini-2.5-flash"), undefined);
    assert.equal(resolution("gemini-3-flash", [{ role: "user", content: [{ type: "image_url", image_url: { url: url("大"), detail: "high" } }] }]), undefined);
});

test("微信雲端那份只帶文字，不帶畫面", async () => {
    const { sid } = newChar();
    const copy = cloneMessageForCloud(await send(sid, "看"));
    assert.equal(copy.mediaData!.videoFrames, undefined);
    assert.equal(copy.content, "看");
});

test("在照片和影片親手刪掉：封面和畫面一起刪，歷史還是她傳的影片", async () => {
    const { sid } = newChar(); media.clear();
    const msg = await send(sid, "那天的");
    await cleanChatMedia(msg, new Date().toISOString(), new Set(), true);
    assert.equal(media.size, 0);
    const now = chat.loadChatMessages(sid)[0];
    assert.equal(directMessageBody(now), "[傳了一支影片：約 7 秒]那天的");
    assert.equal(chat.getChatMessagePreview(now), "[影片] 那天的");
    see(true);
    const text = words(await build(sid));
    assert.match(text, /\[影片：約 7 秒\]那天的\n\[系統標註：這部影片已經刪掉/);
    assert.doesNotMatch(text, /畫面和聲音都沒有收到/);
});

test("只含最近幾天圖片的備份：封面和畫面跟影片同一類，不會影片在、封面不見", async () => {
    media.clear();
    await storeSentVideo(film(), clip(4), false);
    assert.deepEqual([...new Set([...media.values()].map(row => (row as { mediaCategory: string }).mediaCategory))], ["video"]);
});

test("空間不夠：存到一半的全部拿掉，不留半則；只留封面就不存本體", async () => {
    media.clear(); full = 5;
    await assert.rejects(storeSentVideo(film(), clip(), false));
    assert.equal(media.size, 0); full = 0;
    const kept = await storeSentVideo(film(), clip(), true);
    assert.equal(kept.mediaUrl, undefined); assert.equal(media.size, 9);
    await dropStoredVideo(kept); assert.equal(media.size, 0);
});

test("清空間：本體和畫面刪掉、封面留著，訊息還在", async () => {
    const { sid } = newChar(); media.clear();
    const msg = await send(sid, "留著");
    assert.equal(media.size, 10);
    await cleanChatMedia(msg, new Date().toISOString());
    const now = chat.loadChatMessages(sid)[0];
    assert.equal(now.mediaUrl, undefined); assert.equal(now.content, "留著"); assert.ok(now.mediaData!.mediaCleanedAt);
    assert.equal(media.size, 1); assert.ok(await loadMediaBlob(now.mediaData!.videoCover!));
});

test("單一聊天匯出再匯入：影片、封面、畫面都跟著；備份還原不會把封面蓋掉", async () => {
    const from = newChar(), to = newChar(); media.clear();
    await send(from.sid, "帶走", 4);
    const room = (id: string, contactId: string) => ({ id, contactId, updatedAt: "", isPinned: false, unreadCount: 0 }) as never;
    const file = await createChatRecordExport(room(from.sid, from.id), "周遠");
    media.clear();
    await importChatRecordFile(new File([file], "a.json"), room(to.sid, to.id));
    const got = chat.loadChatMessages(to.sid)[0].mediaData!;
    for (const ref of [chat.loadChatMessages(to.sid)[0].mediaUrl!, got.videoCover!, ...got.videoFrames!]) assert.ok(await loadMediaBlob(ref), ref);
    assert.equal((keepExistingMedia({ id: "1", mediaData: {} }, { id: "1", mediaData: { videoCover: "media-store://a" } }) as { mediaData: { videoCover?: string } }).mediaData.videoCover, "media-store://a");
});
