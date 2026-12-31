import test from "node:test";
import assert from "node:assert/strict";
import { newChar, setModel, calls } from "./helpers/memory-kit";
import * as chat from "@/lib/chat-storage";
import type { ChatMessage } from "@/lib/chat-storage";
import { applyVisionImagePromptLimit, prepareVisionHistory } from "@/lib/chat-engine";
import { MAX_ROUND_IMAGES, fitVisionRound, latestPhotoRound, planVisionPieces } from "@/lib/vision-size";

const photo = (id: string, over: Partial<ChatMessage> = {}) => ({ id, sessionId: "s", role: "user", content: "", status: "sent", createdAt: "2026-12-31T00:00:00.000Z", mediaType: "image", mediaUrl: id, ...over }) as ChatMessage;
const he = photo("他", { role: "assistant", mediaType: undefined, mediaUrl: undefined, content: "嗯" });

test("單張：長邊 1536；本來就小的不放大", () => {
    assert.deepEqual(planVisionPieces(1170, 2532, 1536, 20), [{ y: 0, h: 2532, outW: 710, outH: 1536 }]);
    assert.deepEqual(planVisionPieces(400, 300, 1536, 20), [{ y: 0, h: 300, outW: 400, outH: 300 }]);
    assert.equal(planVisionPieces(4000, 3000, 1536, 20)[0].outW, 1536);
});

test("超長截圖：切開、從頭蓋到尾、每塊寬度跟單張差不多；塊數不夠也不漏", () => {
    for (const [h, max] of [[7000, 20], [30000, 20], [30000, 3], [7000, 2]] as const) {
        const list = planVisionPieces(1170, h, 1536, max);
        assert.ok(list.length > 1 && list.length <= max);
        assert.equal(list[0].y, 0);
        const last = list[list.length - 1];
        assert.ok(Math.abs(last.y + last.h - h) < 1);
        for (let i = 1; i < list.length; i += 1) assert.ok(list[i].y < list[i - 1].y + list[i - 1].h, "有重疊");
    }
    assert.ok(planVisionPieces(1170, 7000, 1536, 20)[0].outW >= 700);
    assert.equal(planVisionPieces(1170, 7000, 1536, 1).length, 1);
});

test("整輪太大就往下縮，縮到裝得下就停；不送超過的張數", async () => {
    const tried: [number, number][] = [];
    const out = await fitVisionRound(async (side, each) => { tried.push([side, each]); return [{ size: side }]; }, 9, 20, 900);
    assert.deepEqual(tried, [[1536, 2], [1152, 2], [896, 2]]);
    assert.equal(out[0].size, 896);
    const each: number[] = [];
    await fitVisionRound(async (_, n) => { each.push(n); return []; }, 3, 3);
    assert.deepEqual(each, [1]);
});

test("這一輪剛傳的才算：他回過就不算；貼圖、視訊畫面、一起看的截圖不算", () => {
    const history = [photo("舊"), he, photo("1"), photo("貼圖", { mediaType: "sticker" }), photo("2"), photo("video-frame-1"), photo("截圖", { mediaData: { label: "影片截圖" } })];
    assert.deepEqual(latestPhotoRound(history).map(m => m.id), ["1", "2"]);
    assert.deepEqual(latestPhotoRound([...history, he]), []);
    assert.equal(latestPhotoRound(Array.from({ length: 30 }, (_, i) => photo(String(i)))).length, MAX_ROUND_IMAGES);
});

test("圖片名額 1：一次傳 9 張全部看得到，舊照片照樣收掉；設 0 就都不看", () => {
    const history = () => [photo("舊"), he, ...Array.from({ length: 9 }, (_, i) => photo(`n${i}`))];
    assert.equal(applyVisionImagePromptLimit(history(), 1).filter(m => m.mediaUrl).length, 9);
    assert.equal(applyVisionImagePromptLimit(history(), 0).filter(m => m.mediaUrl).length, 0);
    assert.equal(applyVisionImagePromptLimit([photo("舊1"), photo("舊2"), he], 1).filter(m => m.mediaUrl).length, 1);
});

/** 假瀏覽器：圖的大小寫在檔案內容裡，畫出來的 JPEG 內容是「寬x高」 */
async function inBrowser(run: () => Promise<void>) {
    const g = globalThis as Record<string, unknown>, old = { document: g.document, Image: g.Image, FileReader: g.FileReader, create: URL.createObjectURL };
    const blobs = new Map<string, Blob>();
    URL.createObjectURL = (b: Blob) => { const u = `blob:${blobs.size}`; blobs.set(u, b); return u; };
    g.Image = class { naturalWidth = 0; naturalHeight = 0; onload?: () => void; onerror?: () => void; decode = async () => {}; set src(u: string) { void blobs.get(u)!.text().then(t => { [this.naturalWidth, this.naturalHeight] = t.split("x").map(Number); this.onload?.(); }); } };
    g.FileReader = class { result = ""; onload?: () => void; onloadend?: () => void; readAsDataURL(b: Blob) { void b.arrayBuffer().then(a => { this.result = `data:${b.type};base64,${Buffer.from(a).toString("base64")}`; this.onload?.(); this.onloadend?.(); }); } };
    g.document = { createElement: () => { const c = { width: 0, height: 0, getContext: () => ({ fillRect() {}, drawImage() {} }), toBlob: (fn: (b: Blob) => void, type: string) => fn(new Blob([`${c.width}x${c.height}`], { type })) }; return c; } };
    try { await run(); } finally { Object.assign(g, { document: old.document, Image: old.Image, FileReader: old.FileReader }); URL.createObjectURL = old.create; }
}
const pic = (w: number, h: number) => `data:image/png;base64,${Buffer.from(`${w}x${h}`).toString("base64")}`;
const sizeOf = (url?: string) => Buffer.from((url ?? "").split(",")[1] ?? "", "base64").toString();

test("送出前：這輪的用大張、長截圖帶其他幾塊；舊照片和貼圖照舊 512；存檔的那份沒被動到", () => inBrowser(async () => {
    const history = [photo("舊", { mediaUrl: pic(1170, 2532) }), he, photo("新", { mediaUrl: pic(1170, 2532) }), photo("長", { mediaUrl: pic(1170, 7000) }), photo("貼", { mediaType: "sticker", mediaUrl: undefined, mediaData: { stickerUrl: pic(900, 900) } })];
    await prepareVisionHistory(history);
    assert.equal(sizeOf(history[0].mediaUrl), "237x512"); assert.equal(history[0].visionLarge, undefined);
    assert.equal(sizeOf(history[2].mediaUrl), "710x1536"); assert.equal(history[2].visionLarge, true);
    assert.ok(history[3].visionMore!.length >= 2);
    assert.equal(sizeOf(history[4].mediaData!.stickerUrl), "512x512");
    const cloud = [photo("雲端", { mediaUrl: pic(1170, 2532) })];
    await prepareVisionHistory(cloud, { large: false });
    assert.equal(sizeOf(cloud[0].mediaUrl), "237x512");
}));

test("真的組成請求：兩張照片一次送出、照順序、用大張；之後的回合換回小張；雲端代回那份也是小張", () => inBrowser(async () => {
    const { sid } = newChar();
    const { loadApiConfigs, saveApiConfigs } = await import("@/lib/settings-storage");
    const { buildChatPromptMessages, withCloudSizedImages } = await import("@/lib/chat-engine");
    saveApiConfigs(loadApiConfigs().map(c => ({ ...c, enableImageRecognition: true })));
    const session = chat.loadChatSessions().find(s => s.id === sid)!;
    const parts = (list: { content: unknown }[]) => list.flatMap(m => Array.isArray(m.content) ? m.content as { type: string; image_url?: { url: string; detail: string } }[] : []).filter(p => p.type === "image_url").map(p => [sizeOf(p.image_url!.url), p.image_url!.detail]);
    chat.pushChatMessage({ role: "user", sessionId: sid, mediaType: "image", content: "", mediaUrl: pic(1170, 2532) });
    chat.pushChatMessage({ role: "user", sessionId: sid, mediaType: "image", content: "", mediaUrl: pic(1600, 1200) });
    setModel(() => "好");
    const { llmMessages } = await buildChatPromptMessages(session, chat.loadChatMessages(sid), { appTags: ["chat", "text"] });
    assert.deepEqual(parts(llmMessages), [["710x1536", "high"], ["1536x1152", "high"]]);
    assert.deepEqual(parts(await withCloudSizedImages(llmMessages)), [["237x512", "low"], ["512x384", "low"]]);
    assert.equal(calls.length, 0);
    assert.equal(chat.loadChatMessages(sid)[0].mediaUrl, pic(1170, 2532), "存檔的原圖沒動");
    assert.equal(chat.loadChatMessages(sid)[0].visionLarge, undefined);
    chat.pushChatMessage({ role: "assistant", sessionId: sid, content: "看到了" });
    chat.pushChatMessage({ role: "user", sessionId: sid, content: "那天很冷" });
    const later = await buildChatPromptMessages(session, chat.loadChatMessages(sid), { appTags: ["chat", "text"] });
    assert.deepEqual(parts(later.llmMessages), [["512x384", "low"]]);
}));
