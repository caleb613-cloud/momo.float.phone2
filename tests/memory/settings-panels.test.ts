// 提示詞檢視、雲服務重連：換了對象就不拿上一份充數；換了專案就不沿用上一個專案的狀態
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mountFile } from "./helpers/mount-file";
import * as registry from "../../components/debug-prompt-registry";
import * as config from "../../lib/cloud-backup/config";
import { clipText } from "../../lib/clip-text";

type Node = { type: unknown; props: Record<string, any> };
const later = () => { let done!: (value?: any) => void; const promise = new Promise<any>(resolve => { done = resolve; }); return { promise, done }; };
const settle = () => new Promise<void>(done => setTimeout(done, 0));
const text = (node: Node): string => [node.props.children].flat(9).map((kid: any) => typeof kid === "string" ? kid : kid?.props ? text(kid) : "").join("");
const typed = (value: string) => ({ target: { value } });

function viewer(over: Record<string, unknown>) {
    const people = [{ id: "a", name: "周遠" }, { id: "b", name: "林澄" }];
    const page = mountFile("components/debug-prompt-panel.tsx", "DebugPromptPanel", {
        "@/lib/debug-store": { getDebugChatState: () => null, getDebugPromptSnapshot: () => null }, "@/lib/floating-dock-store": { getFloatingDockState: () => ({}) }, "@/lib/calendar-utils": { getWeekStartIso: () => "2026-01-05" },
        "@/lib/chat-storage": { CHAT_APP_SETTINGS_UPDATED_EVENT: "x", loadChatAppSettings: () => ({ promptViewerEnabled: true }), hydrateChatStorage: async () => undefined, loadChatContacts: () => [], loadChatSessions: () => people.map(({ id }) => ({ id, contactId: id })), loadChatMessages: () => [] },
        "@/lib/character-storage": { loadCharacters: () => people }, "@/lib/character-view": { orderCharacters: (list: unknown) => list }, "@/lib/reading-storage": { loadBooks: () => [] }, "@/lib/map-storage": { loadMapWorlds: () => [] }, "@/lib/moments-storage": { getAllPosts: () => [] },
        "@/components/debug-prompt-registry": registry, "@/lib/diary-entry-storage": { loadDiaryEntries: () => [] }, "@/lib/clip-text": { clipText }, ...over,
    }, { requestAnimationFrame: () => 0, window: new EventTarget(), document: new EventTarget() });
    const draw = (): Node[] => page.render(); draw(); draw().find(node => node.props["aria-label"] === "開啟提示詞檢視器")!.props.onClick({ stopPropagation() {} }); draw();
    const press = (label: string) => draw().find(node => node.type === "button" && text(node).trim() === label)!.props.onClick();
    return { draw, press, tab: (label: string) => { press(label); draw(); draw(); }, body: () => draw().find(node => node.props.className === "pv-msg-body")?.props.children, pick: (id: string) => { draw().find(node => node.type === "select" && [node.props.children].flat(9).some((kid: any) => kid?.props?.value === id))!.props.onChange(typed(id)); draw(); draw(); } };
}
const result = (content: string) => ({ messages: [{ role: "system", content }], model: "m", presetName: "p", characterName: "周遠" });

test("提示詞檢視：預覽到一半換頁、換人，舊結果不放進來；沒換的照常顯示；摺疊時不切半個表情", async () => {
    const slow = later(), moved = viewer({ "@/lib/diary-entry-engine": { previewDiaryEntryPromptPayload: () => slow.promise } });
    moved.tab("日記"); const wait = moved.press("預覽"); moved.tab("購物"); slow.done(result("私人日記")); await wait; assert.equal(moved.body(), undefined);
    const usual = viewer({ "@/lib/diary-entry-engine": { previewDiaryEntryPromptPayload: async () => result(`${"字".repeat(119)}🌙後面`) } });
    usual.tab("日記"); await usual.press("預覽"); assert.match(String(usual.body()), /^字+\.\.\.$/); usual.pick("b"); assert.equal(usual.body(), undefined);
});

async function reconnect(opt: { url?: string; found: boolean; saved: boolean | null }) {
    let current: any = { ...config.DEFAULT_CLOUD_BACKUP_CONFIG, url: "https://a.supabase.co", key: "fixture" }, deployed: string | null = "有", scheduled = opt.saved;
    const page = mountFile("components/settings/cloud-services-setup.tsx", "CloudServicesSetup", {
        "@/lib/cloud-backup/config": { ...config, loadCloudBackupConfig: () => current, saveCloudBackupConfig: (next: any) => { current = next; } }, "@/lib/cloud-backup/storage-client": { testCloudBackupConnection: async () => ({ ok: true }) },
        "@/lib/cloud-deploy-status": { getWeixinCloudDeployedAt: () => deployed, markWeixinCloudDeployed: () => { deployed = "有"; }, clearWeixinCloudDeployed: () => { deployed = null; scheduled = null; }, savedWeixinCloudScheduled: () => scheduled, saveWeixinCloudScheduled: (on: boolean) => { scheduled = on; } },
        "@/lib/weixin-cloud-sync": { probeWeixinCloudDeployed: async () => opt.found }, "@/lib/personal-push-cloud": { connectPersonalPushCloud: async () => ({ status: "absent" }), isPersonalPushCloudActive: () => false }, "@/lib/personal-push-version": { isPushCloudOutdated: () => false }, "@/components/ui/form": { Input: "Field" },
    });
    const draw = (): Node[] => page.render(), press = (label: string) => draw().find(node => node.type === "button" && text(node).includes(label))!.props.onClick(); draw(); draw();
    press("已經部署過"); if (opt.url) draw().filter(node => node.type === "Field").find(node => String(node.props.value).includes("supabase.co"))!.props.onChange(typed(opt.url)); press("探測並連線"); await settle(); await settle(); draw();
    return { deployed, scheduled };
}

test("雲服務重連：同一個專案原本關著的定時不會被記成開；換到沒部署微信的專案，舊標記清掉", async () => {
    assert.deepEqual(await reconnect({ found: true, saved: false }), { deployed: "有", scheduled: false }); assert.deepEqual(await reconnect({ found: true, saved: null }), { deployed: "有", scheduled: true });
    assert.deepEqual(await reconnect({ found: false, saved: true, url: "https://b.supabase.co" }), { deployed: null, scheduled: null }); assert.deepEqual(await reconnect({ found: false, saved: true }), { deployed: "有", scheduled: true });
});
