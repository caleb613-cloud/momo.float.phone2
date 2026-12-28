// 第一次使用會卡住的地方：小螢幕被擋、按了沒說明。畫面在真瀏覽器量過，這裡守住關鍵的寫法不被改回去
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { saveCharacters, loadCharacters } from "../../lib/character-storage";
import { loadChatContacts } from "../../lib/chat-storage";
import { GroupCreateModal } from "../../components/chat/group-create-modal";
import { loadApiConfigs, saveApiConfigs } from "../../lib/settings-storage";
import { generateXiaohongshuNpcFeed } from "../../lib/xiaohongshu-engine";
import { DEFAULT_XIAOHONGSHU_SETTINGS } from "../../lib/xiaohongshu-types";
import { settingsPageForMessage } from "../../lib/provider-error-text";
import { goAndComeBack } from "../../lib/mascot-events";

(globalThis as { React?: unknown }).React = React; // 測試的轉譯用舊寫法，要有全域的 React
const read = (file: string) => readFileSync(file, "utf8");
const rule = (file: string, selector: string) => { const css = read(file), i = css.indexOf(`${selector} {`); assert.ok(i >= 0, selector); return css.slice(i, css.indexOf("}", i)); };

test("02 桌面：名字疊在下一排的點按範圍上面", () => {
    assert.match(rule("styles/phone-shell.css", ".icon-grid > .icon-item .icon-label"), /position: relative; z-index: 1/);
});

test("16、20、25、52、73 矮螢幕：天空、頭像、照片、銀行卡、「＋」各自讓位", () => {
    assert.match(read("styles/chat-list.css"), /max-height: 600px\) \{ \.chat-list-page:has\(\.chat-onboarding\) \.chat-list-horizon/);
    assert.match(read("components/chat/onboarding-checklist.tsx"), /chat-onboarding/);
    assert.match(rule("styles/widgets.css", ".wg-ms-avatar"), /flex: 0 1 85px/);
    assert.match(rule("styles/shopping.css", ".shop-empty-photo"), /max-height: calc\(100dvh - \d+px\)/);
    assert.match(read("components/chat/wallet-panel.tsx"), /min-height: max-content/);
    assert.match(read("styles/calendar.css"), /max-height: 700px\) \{\s*\.calendar-app-shell:has\(\.calendar-month-scroll\) \{\s*& \.calendar-fab-stack \{ top:/);
});

test("26 只有圖示的按鈕都有名稱", () => {
    const room = read("components/chat/chat-room.tsx");
    for (const [key, name] of [["emoji", "表情"], ["sticker", "表情包"], ["plus", "更多功能"]]) assert.ok(room.includes(`<button data-key="${key}" aria-label="${name}"`), key);
    const api = read("components/settings/api-settings.tsx");
    for (const name of ["編輯", "刪除"]) assert.match(api, new RegExp(`aria-label=\\{\`${name} \\$\\{config\\.name \\|\\| config\\.provider\\}\`\\}\\s*className="ui-link-btn api-card-icon"`));
});

test("53、80 文字放得下：加號面板一行內、圍觀和禁言固定兩行小字，框高不變", () => {
    const room = read("components/chat/chat-room.tsx");
    assert.ok(room.includes('label: "番外指令", active'));
    const hint = /"(只圍觀[^"]+)"/.exec(room)![1].split("\\n");
    assert.equal(hint.length, 2);
    for (const line of hint) assert.ok(line.length * 11.5 <= 72, `${line}（320 寬的框內只有 72px）`);
    assert.match(read("styles/chat-input-row.css"), /textarea:disabled::placeholder \{ font-size: 11\.5px; line-height: 13px/);
    assert.match(rule("styles/chat-input-row.css", ".chat-input-bar[data-one-row] .chat-input-textarea"), /min-height: 34px/);
});

test("77 換照片的兩顆跟檔案裡其他按鈕一樣墊玻璃", () => {
    const page = read("components/phone-character-app.tsx"), i = page.indexOf('className="cs-photo-actions"');
    assert.equal(page.slice(i, page.indexOf("</div>", i)).split('className="cs-btn"').length - 1, 2);
});

test("78、79 建群：沒加好友的看得出來、開著視窗不會先加；圍觀那格只有一個開關", () => {
    newChar();
    assert.ok(loadCharacters().length); saveCharacters(loadCharacters());
    const before = loadChatContacts().length;
    const html = renderToStaticMarkup(React.createElement(GroupCreateModal, { onCreate: () => {}, onClose: () => {} } as never));
    assert.match(html, />未加好友</);
    assert.equal(loadChatContacts().length, before);
    const modal = read("components/chat/group-create-modal.tsx");
    assert.ok(modal.includes("建立時會一起加為好友：{newFriends.map(c => c.name)"));
    assert.equal(modal.split("setIsSpectator(").length - 1, 1);
});

test("74 小紅書：一組 API 都沒有去「API 設定」，選的那組不在了才去「API 套用規則」", async () => {
    newChar();
    const old = loadApiConfigs();
    const page = async () => generateXiaohongshuNpcFeed(DEFAULT_XIAOHONGSHU_SETTINGS).then(() => "", (error: Error) => settingsPageForMessage(error.message));
    saveApiConfigs([]);
    assert.equal(await page(), "api");
    saveApiConfigs(old);
});

test("74、76 去設定或角色頁會記得回來；四個入口沒角色時都給「前往角色」", () => {
    const seen: unknown[] = [], win = globalThis as { window?: unknown };
    const old = win.window;
    win.window = { dispatchEvent: (event: CustomEvent) => { seen.push(event.detail); } };
    try { goAndComeBack("settings", "api"); } finally { win.window = old; }
    assert.deepEqual(seen, [{ app: "settings", mode: "api", comeBack: true }]);
    for (const file of ["diary/diary-entries-app", "interview/interview-magazine-app", "focus/focus-app", "letters/letters-app"]) {
        const code = read(`components/${file}.tsx`);
        assert.ok(code.includes("前往角色") && code.includes('goAndComeBack("characters")'), file);
    }
    const button = read("components/interview/interview-magazine-app.tsx").split("\n").find(line => line.includes('label="前往角色"'));
    assert.ok(button && !button.includes("disabled"), "沒有嘉賓時也要按得下去");
    assert.match(read("components/interview/interview-magazine-app.tsx"), /setTheme\(parkedPlan\.theme\); setScreen\("setup"\)/);
});

test("75 小紅書開著時錯誤只出現一次；沒收到內容不給空白的「AI原始輸出」", () => {
    assert.match(read("components/xiaohongshu/xiaohongshu-app.tsx"), /if \(!visibleRef\.current\) onNotice\?\.\(message\)/);
    assert.match(read("components/checkphone/checkphone-debug-error-card.tsx"), /if \(!rawOutput\) return [^;]*\? `錯誤資訊：\$\{errorText\}` : "";/);
});
