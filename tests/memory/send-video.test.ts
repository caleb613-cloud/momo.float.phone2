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
import { dropStoredVideo, storeSentVideo, thinFrames, type VideoClip } from "@/lib/video-clip";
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
    assert.match(words([own]), /\[影片:約7秒\]燈剛好亮起來[\s\S]*沒有收到聲音[\s\S]*禁止假裝聽到/);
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
    assert.match(words(list), /\[影片:約7秒\]\s*（這支影片是先前傳來的/);
});

test("沒開圖片辨識、圖片名額設 0、雲端代組：不帶畫面，並說沒收到", async () => {
    const { sid } = newChar(); see(false);
    await send(sid, "看");
    assert.deepEqual(pics(await build(sid)), []);
    assert.match(words(await build(sid)), /\[影片:約7秒\]看\n（這支影片的畫面和聲音都沒有收到/);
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

test("群聊同一種寫法；預覽、記憶讀到的都是影片，不是工具生成", async () => {
    const { sid } = newChar();
    const msg = await send(sid, "你們看");
    assert.equal(formatRichMediaForHistory(msg, "小晴", "群聊", true), "[影片:約7秒]你們看");
    assert.equal(directMessageBody(msg), "[影片:約7秒]你們看");
    assert.equal(chat.getChatMessagePreview(msg), "[影片] 你們看");
    assert.match(directMessageBody({ ...msg, role: "assistant", content: "", mediaData: { fileType: "video", fileName: "a.mp4" } }), /工具生成的影片/);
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
