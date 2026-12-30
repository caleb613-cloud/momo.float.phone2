// 新手第一次打開會卡住的四處：先把會發生什麼說清楚（只加說明，不改功能）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import * as config from "../../lib/checkphone-config";
import * as storage from "../../lib/checkphone-storage";
import * as tracker from "../../lib/checkphone-refresh-tracker";
import * as scripts from "../../lib/story-scripts";
import * as file from "../../lib/story-file";
import * as world from "../../lib/story-world";
import { mountFile } from "./helpers/mount-file";

type Any = any;
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
/** 畫面上看得到的字 */
const words = (nodes: Any[]) => nodes.flatMap(n => [n.props.children].flat(5)).filter(c => typeof c === "string").join("\n");

async function moments(contacts: string[], posts: Any[] = []) {
    const notices: string[] = []; let went = 0;
    const win = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
    win.addEventListener("global-notice", e => notices.push((e as CustomEvent).detail));
    const page = mountFile("components/chat/moments-feed.tsx", "MomentsFeed", {
        "@/lib/chat-storage": { loadChatContacts: () => contacts.map(characterId => ({ characterId })) },
        "@/lib/moments-storage": { getAllPosts: () => posts, loadMomentPosts: () => posts, getUnreadMomentsNotifications: () => [], },
        "@/lib/moments-engine": { isMomentsPostGenerating: () => false, triggerRefreshPost: () => [] },
        "@/components/ui/page-shell": { PageShell: "page" }, "./moment-post-card": { MomentPostCard: "post" }, "lucide-react": new Proxy({}, { get: (_, key) => String(key) }),
    }, { window: win, document: Object.assign(new EventTarget(), { querySelector: () => null, documentElement: { getAttribute: () => null, setAttribute() { } } }), MutationObserver: class { observe() { } disconnect() { } }, requestAnimationFrame: () => 1, cancelAnimationFrame() { } });
    const draw = () => { const nodes = page.render({ onCloseApp() { }, onAddFriend: () => { went += 1; } }); const right = nodes.find(n => n.type === "page")?.props.rightAction; const more = (tree: Any): Any[] => Array.isArray(tree) ? tree.flatMap(more) : tree?.props ? [tree, ...more(tree.props.children)] : []; return [...nodes, ...more(right)]; };
    draw(); await settle();
    return { draw, notices, went: () => went, press: (label: string) => draw().find(n => n.type === "button" && (n.props.children === label || n.props["aria-label"] === label || words([n, ...[n.props.children].flat().filter((c: Any) => c?.props)]).includes(label)))!.props.onClick({}) };
}

test("朋友圈沒有好友：說原因、說去哪裡加、按了會帶去；重新整理也講明白", async () => {
    const page = await moments([]);
    assert.match(words(page.draw()), /還沒有好友，所以沒有人發文，你發的也不會有人按讚或留言。.*「聯絡人」按右上角加好友/);
    assert.doesNotMatch(words(page.draw()), /還沒有貼文，發一則吧/);
    page.press("去加好友"); assert.equal(page.went(), 1);
    page.press("發文與更多"); page.press("重新整理");
    assert.deepEqual(page.notices, ["還沒有好友，加了好友才會有新貼文"]);
    // 自己先發過文：貼文照樣在，說明也還在
    const mine = await moments([], [{ id: "p", authorType: "user", authorId: "me", createdAt: "2026-01-01T00:00:00Z", content: "" }]);
    assert.equal(mine.draw().filter(n => n.type === "post").length, 1); assert.match(words(mine.draw()), /還沒有好友/);
});

test("朋友圈有好友：跟原本一樣", async () => {
    const page = await moments(["c1"]);
    assert.match(words(page.draw()), /還沒有貼文，發一則吧/); assert.doesNotMatch(words(page.draw()), /還沒有好友/);
    page.press("發文與更多"); page.press("重新整理"); assert.deepEqual(page.notices, ["暫時沒有新貼文"]);
});

async function phone(desktop: boolean, filled: boolean) {
    const me = { id: "甲", name: "林澄" }, apps = ["notes", "messages"], manifest = { characterId: "甲", topAppIds: apps, dockAppIds: [], allAppIds: apps };
    const page = mountFile("components/checkphone/checkphone-app.tsx", "CheckPhoneApp", {
        "@/lib/character-storage": { loadCharacters: () => [me] }, "@/lib/character-view": { visibleCharacters: (_: string, list: Any) => list }, "@/components/ui/use-character-view": { useVisibleCharacters: (_: string, list: Any) => list },
        "@/lib/checkphone-config": config, "@/lib/checkphone-settings": { loadCheckPhoneSettings: () => ({}) }, "@/lib/checkphone-refresh-tracker": tracker,
        "@/components/checkphone/checkphone-home": { CheckPhoneHome: "home", CharacterFace: "face", LockMark: "lock", plain: (text = "") => text, zonedNow: () => ({ date: "2024-02-29", time: "09:00" }) },
        "@/lib/checkphone-storage": { ...storage, hydrateCheckPhoneStorage: async () => { }, loadPhoneSnapshot: async () => null, readPhoneSnapshotCache: (_: string, id: string) => filled && id === "messages" ? { payload: {} } : null,
            readPhoneManifestCache: () => desktop ? manifest : null, loadPhoneManifest: async () => desktop ? manifest : null },
    }, { window: { setTimeout: () => 1, clearTimeout() { } }, document: new EventTarget() });
    const draw = () => page.render({ onClose() { } });
    draw(); draw().find(n => "onEnter" in n.props)!.props.onEnter("甲", null); draw(); await settle();
    return words(draw());
}

test("查手機：開始查看之前就說他會知道、App 會是空的、各用幾次 API", async () => {
    const start = await phone(false, false);
    assert.match(start, /用 1 次 API，只產生桌面。裡面的 App 還是空的，要點進去各自生成/);
    assert.match(start, /看過有內容的 App，他會知道/); assert.match(start, /開始查看/);
});

test("查手機的桌面：全空時說怎麼生成；有內容時，點開之前先說他會知道", async () => {
    const empty = await phone(true, false), some = await phone(true, true);
    assert.match(empty, /App 裡還是空的：點進去各自生成，或按上面的四方格一次生成 1 到 4 個，每次用 1 次 API。看過之後，他會知道/);
    assert.match(some, /點開有內容的 App，他會知道你看過/); assert.doesNotMatch(some, /還是空的/);
});

test("二十三個 App 空的時候都說同一句：怎麼按、用幾次、他會知道；不再寫成同步", () => {
    const pages = readdirSync("components/checkphone").filter(name => /^checkphone-.+-page\.tsx$/.test(name)).map(name => name.slice(11, -9));
    assert.equal(pages.length, 23);
    for (const app of pages) {
        const source = readFileSync(`components/checkphone/checkphone-${app}-page.tsx`, "utf8");
        assert.equal(source.split("{CHECKPHONE_EMPTY_HINT}").length, 2, app); assert.doesNotMatch(source, /點重新整理，?同步|重新整理就會產生/, app);
        assert.match(source, /aria-label="重新整理"/, app);
    }
    assert.equal(config.CHECKPHONE_EMPTY_HINT, "按右上角的圓圈箭頭才會生成這一頁，用 1 次 API。生成後，他會知道你看過。");
});

test("說明跟實際一樣：空的 App 點開不記；正看著的那一頁生成好、或點開有內容的，才記一筆", async () => {
    const seen = () => storage.loadCheckPhoneProjectionEntries("乙").map(e => e.appId), snap = (appId: "notes" | "messages") => ({ id: `乙:${appId}`, characterId: "乙", appId, updatedAt: "2026-01-01T00:00:00Z", payload: {} }) as Any;
    await storage.setCheckPhoneViewingApp("乙", "notes"); assert.deepEqual(seen(), []);
    await storage.savePhoneSnapshot(snap("notes")); assert.deepEqual(seen(), ["notes"]);
    await storage.setCheckPhoneViewingApp(null, null); await storage.savePhoneSnapshot(snap("messages")); assert.deepEqual(seen(), ["notes"]);
    await storage.setCheckPhoneViewingApp("乙", "messages"); assert.deepEqual(seen().sort(), ["messages", "notes"]);
});

test("劇本開局頁：先說不進記憶，也說之後怎麼讓他記得；每一本都有", () => {
    for (const book of scripts.STORY_SCRIPT_BOOKS) {
        const page = mountFile("components/story/story-script-pages.tsx", "StoryScriptPages", { "@/lib/story-file": file, "@/lib/story-scripts": scripts, "@/lib/story-world": world });
        const said = words(page.render({ sheet: { kind: "script", bookId: book.id }, onSheet() { }, messages: [], theme: "paper", showArt: true }));
        assert.match(said, /不看他的記憶，寫的也不會進他的記憶.*「目錄」按「結束並加入記憶」/, book.id);
    }
});
