// 有設定生圖代理時：Google 帶參考圖也經過代理，路徑和 header 都換成原生的（代理地址在載入時就讀好，所以獨立一檔）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import Dexie from "dexie";
import "./helpers/fake-idb";

const table = Object.getPrototypeOf((new Dexie("stub") as unknown as { Table: { prototype: object } }).Table.prototype) as Record<string, unknown>;
table.put = async (row: { id: string }) => row.id;
(globalThis as { FileReader?: unknown }).FileReader = class {
    result = "";
    onload?: () => void;
    async readAsDataURL(blob: Blob) { this.result = `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`; this.onload?.(); }
};

test("代理：Google 帶圖、不帶圖、其他服務商帶圖，各打一次", async () => {
    process.env.NEXT_PUBLIC_IMAGE_GEN_PROXY_URL = "https://proxy.fake.local/";
    const { generateImageFromConfiguredApi } = await import("../../lib/image-generation-service");
    const { saveChatImageToIndexedDB } = await import("../../lib/chat-asset-storage");
    const calls: Array<{ url: string; headers: Record<string, string>; body: BodyInit }> = [];
    let status = 200;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
        calls.push({ url: String(url), headers: init.headers as Record<string, string>, body: init.body as BodyInit });
        if (status !== 200) return new Response("", { status });
        return String(url).includes(":generateContent")
            ? Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" } }] } }] })
            : Response.json({ data: [{ b64_json: "iVBORw0KGgo=" }] });
    }) as typeof fetch;
    const assetId = await saveChatImageToIndexedDB(new Blob([Buffer.from("R0lGODlhAQABAAAAACw=", "base64")], { type: "image/gif" }));
    const draw = (baseUrl: string, useReferenceImage: boolean, model = "gemini-2.5-flash-image") => generateImageFromConfiguredApi({
        description: "貓", characterId: "c_a", useReferenceImage,
        settings: {
            enabled: true, provider: "openai", requestMode: "server", apiKey: "fake-key-0000", baseUrl, model, size: "1536x1024", quality: "auto", extraPrompt: "",
            characterReferences: { c_a: { assetId, updatedAt: 1 } },
        } as never,
    });
    const google = "https://generativelanguage.googleapis.com/v1beta/openai/";
    assert.equal((await draw(google, true))?.usedReferenceImage, true);
    await draw(google, false);
    await draw(google, false, "models/imagen-4.0-generate-001");
    await draw("https://other.fake.local/v1", true);
    assert.deepEqual(calls.map(call => call.url), [
        "https://proxy.fake.local/models/gemini-2.5-flash-image:generateContent",
        "https://proxy.fake.local/models/gemini-2.5-flash-image:generateContent",
        "https://proxy.fake.local/images/generations",
        "https://proxy.fake.local/images/edits",
    ]);
    assert.deepEqual(calls[0].headers, { "x-goog-api-key": "fake-key-0000", "Content-Type": "application/json", "x-upstream-base-url": "https://generativelanguage.googleapis.com/v1beta" });
    assert.equal(JSON.parse(String(calls[0].body)).generationConfig.imageConfig.aspectRatio, "3:2");
    assert.deepEqual(calls[1].headers, calls[0].headers);
    assert.deepEqual(JSON.parse(String(calls[1].body)).contents[0].parts, [{ text: "貓" }]);
    assert.equal(calls[2].headers["x-upstream-base-url"], "https://generativelanguage.googleapis.com/v1beta/openai");
    assert.ok(calls[3].body instanceof FormData);
    status = 404;
    await assert.rejects(draw("https://other.fake.local/v1", true), /這個服務不支援參考圖/);
    assert.equal(calls.length, 5);
});
