// 變慢（長測 308）：把「每次都掃全部再排序」換成省時的寫法，結果要和原本的算法一模一樣。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as cs from "../../lib/chat-storage";
import * as settings from "../../lib/settings-storage";
import type { ChatMessage } from "../../lib/chat-storage";
import "./helpers/fake-idb";

const T0 = Date.parse("2026-12-01T00:00:00Z");
const time = (m: ChatMessage) => { const t = new Date(m.createdAt).getTime(); return Number.isFinite(t) ? t : 0; };

test("最新的狀態值：和全部篩出來再排序的舊算法相同", () => {
    cs.saveChatSessions([
        { id: "sv_a", contactId: "c1", isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" },
        { id: "sv_b", contactId: "c2", isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" },
        { id: "sv_g", contactId: "g", isGroup: true, participantIds: ["c1", "c2"], unreadCount: 0, isPinned: false, updatedAt: "" },
    ] as never);
    const times = ["2026-12-02T08:00:00+08:00", "2026-12-02T00:00:00.000Z", "壞掉的時間", "9999-99-99T99:99:99.999Z"];
    for (let k = 0; k < 90; k++) {
        const group = k % 5 === 0;
        cs.pushChatMessage({
            sessionId: group ? "sv_g" : k % 2 ? "sv_a" : "sv_b", role: "assistant", content: `第 ${k} 句`,
            createdAt: k % 11 === 0 ? times[(k / 11) % times.length] : new Date(T0 + ((k * 37) % 50) * 3_600_000).toISOString(),
            ...(k % 4 === 3 ? {} : { stateValues: [{ name: "心情", value: k }] }),
            ...(group && k % 10 === 0 ? { senderCharacterId: k % 20 ? "c1" : "c2" } : {}),
        } as never);
    }
    const all = cs.__chatSessionIndexTestHooks.allMessages();
    const owner = (m: ChatMessage) => !m.stateValues?.length ? null : m.senderCharacterId ?? ({ sv_a: "c1", sv_b: "c2" } as Record<string, string>)[m.sessionId] ?? null;
    const naive = (id: string, before?: ChatMessage) => all
        .filter(m => owner(m) === id && (!before || (time(m) !== time(before) ? time(m) < time(before) : m.id < before.id)))
        .sort((a, b) => time(b) - time(a) || b.id.localeCompare(a.id))[0]?.stateValues ?? [];
    for (const id of ["c1", "c2", "沒有這個人"]) {
        assert.deepEqual(cs.getLatestCharacterStateValues(id), naive(id), id);
        for (const before of all) assert.deepEqual(cs.getLatestCharacterStateValues(id, { before }), naive(id, before), `${id} 在 ${before.id} 之前`);
    }
});

test("預覽：一般文字不查使用者名字，需要把名字換成「你」的照舊", () => {
    settings.saveUserIdentities([{ id: "me", name: "知夏", isDefault: true }] as never);
    const m = (x: object) => cs.getChatMessagePreview({ id: "p", sessionId: "s", role: "assistant", content: "", status: "sent", createdAt: "", ...x } as never);
    assert.equal(m({ content: "知夏，早" }), "知夏，早");
    assert.equal(m({ role: "system", content: "知夏加入了群聊" }), "你加入了群聊");
    assert.equal(m({ mediaType: "accept_transfer", content: "知夏收下了轉帳" }), "你收下了轉帳");
    assert.equal(m({ mediaType: "poke", mediaData: { pokeSender: "林澄", pokeTarget: "知夏" } }), "林澄 拍了拍 你");
    assert.equal(m({ role: "system", content: "[我向知夏發起了語音通話]" }), "對方向你發起了語音通話");
});

test("搜尋聊天記錄照時間切段，不照固定則數（每段之間瀏覽器至少等 4 毫秒）", () => {
    const panel = readFileSync("components/chat/chat-settings-panel.tsx", "utf8");
    assert.match(panel, /SEARCH_SCAN_SLICE_MS/);
    assert.doesNotMatch(panel, /SEARCH_SCAN_CHUNK_SIZE/);
});
