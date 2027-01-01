// 私聊中低：畫面檔真的跑（沒有 DOM）——晚回來的不蓋過新的、關掉就不再跳出來、失敗不當成功、選字的 Enter 不送出
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as effects from "../../lib/chat-screen-effects";
import * as chars from "../../lib/character-storage";
import * as chat from "../../lib/chat-storage";
import * as goals from "../../lib/char-goals";
import * as life from "../../lib/char-life";
import * as invites from "../../lib/float-invites";
import * as numbers from "../../lib/number-draft";
import * as vectors from "../../lib/embedding-setup";
import * as settings from "../../lib/settings-storage";
import * as stickers from "../../lib/custom-sticker-storage";
import { extractHiddenBlocks } from "../../lib/hidden-blocks";
import { isToolFlowMessage } from "../../lib/tool-flow-message";
import { BODY_NUMBERS_RULE } from "../../lib/plain-talk";
import { localFn } from "./helpers/local-fn";
import { localUi } from "./helpers/local-ui";
import { mountFile } from "./helpers/mount-file";

const tick = () => new Promise(resolve => setImmediate(resolve));
const window = () => ({ window: new EventTarget(), document: { querySelector: () => null, body: {} } });
const one = "https://example.invalid/1.gif", two = "https://example.invalid/2.gif";

test("此刻：關掉再開，先前那次晚回來的不蓋過新的", async () => {
    const pending: ((v: unknown) => void)[] = [];
    const ui = mountFile("components/chat/now-moment-chip.tsx", "NowMomentChip", {
        "@/lib/now-moment": { canShowNow: () => true, isNowMoodOnly: () => false, formatStateValues: () => "", getLatestStateValues: () => [], getNowMoment: () => new Promise(resolve => pending.push(resolve)) },
        "@/lib/mood-tracker": { getMoodState: () => ({}) }, "@/lib/next-paint": { nextPaint: async () => {} },
        "react-dom": { createPortal: (node: unknown) => node },
    }, window());
    const draw = () => ui.render({ characterId: "a", characterName: "阿澈" });
    const toggle = () => { draw().find(n => n.type === "button")!.props.onClick(); draw(); };
    toggle();
    draw().find(n => n.props.children === "關上")!.props.onClick(); draw();
    toggle();
    pending[1]({ line: "新的" }); await tick();
    pending[0]({ line: "舊的" }); await tick();
    assert.equal(draw().find(n => n.props.className === "chat-now-line")?.props.children, "新的");
    ui.leave();
});

test("查手機：等的時候關掉，內容回來也不再打開", async () => {
    let release!: (v: unknown) => void, enabled = true;
    const ui = mountFile("components/chat/peek-phone-section.tsx", "PeekPhoneSection", { "@/lib/peek-phone": {
        canPeek: () => true, isRemotePeek: () => true, loadPeekHistory: () => [], getPeekPrefs: () => ({ enabled, sources: ["vocab"] }), setPeekPrefs: (_: string, p: { enabled: boolean }) => { enabled = p.enabled; },
        generatePeek: () => new Promise(resolve => { release = resolve; }), PEEK_SOURCE_IDS: ["vocab"], PEEK_SOURCE_LABELS: {}, PEEK_SOURCE_DESCS: {},
    } }, window());
    const draw = () => ui.render({ characterId: "a" });
    const go = async (close: boolean) => {
        const waiting = draw().find(n => n.props.children === "分享")!.props.onClick();
        if (close) draw().find(n => n.props.children === "開")!.props.onClick();
        release({ ok: true, steps: [], closing: "再見" }); await waiting;
        return draw().some(n => n.props.state?.live);
    };
    assert.equal(await go(true), false);
    enabled = true;
    assert.equal(await go(false), true);
});

test("邀約間隔：全形讀得出來、負的收回下限、空白保留原本的", () => {
    const fill = (value: string) => {
        const { id } = newChar();
        const draw = localUi("components/chat/float-invite-section.tsx", "InviteRow", { ...invites, ...numbers, useEffect() {}, Input: "input", MapPin: "i" });
        const field = () => draw({ characterId: id, icon: {} }).find(n => n.props.placeholder === "1～60")!.props;
        field().onChange({ target: { value } }); field().onBlur();
        return invites.getInviteInterval(id);
    };
    assert.deepEqual(["１２", "-8", "", "99"].map(fill), [12, 1, 5, 60]);
});

test("一起看：校正 00:99 不算數", () => {
    let at: number | undefined, note = "";
    const run = (calibrate: string) => { at = undefined; note = ""; localFn("components/chat/watch-together-view.tsx", "applyCalibrate", { calibrate, setNote: (t: string) => { note = t; }, report: (s: number) => { at = s; }, playingRef: { current: false }, setPos() {}, setCalibrate() {} })(); return at; };
    assert.equal(run("00:99"), undefined);
    assert.ok(note);
    assert.equal(run("1:75:00"), undefined);
    assert.deepEqual([run("03:12"), run("90:00"), run("1:02:03")], [192, 5400, 3723]);
});

test("同名的兩張貼圖各送自己的圖；膚色和複合表情不拆開", async () => {
    const { id } = newChar(), pack = stickers.createStickerPack("貓", "").id;
    stickers.togglePackAssignment(pack, id);
    stickers.addStickerByUrlToPack(pack, "喵", one); stickers.addStickerByUrlToPack(pack, "喵", two);
    const ui = mountFile("components/chat/emoji-panel.tsx", "StickerPanel", { "@/lib/custom-sticker-storage": stickers }, window());
    const sent: string[] = [], props = { characterId: id, onSend: (_: string, url: string) => sent.push(url) };
    ui.render(props); await tick(); await tick();
    for (const n of ui.render(props).filter(n => n.props.title === "喵")) n.props.onClick();
    assert.deepEqual(sent, [one, two]);
    assert.deepEqual(localFn("components/chat/chat-screen-effect.tsx", "splitEmojis")("👍🏻❤️"), ["👍🏻", "❤️"]);
});

test("表情雨滿 50 條：不再多畫一條存不進去的", () => {
    effects.saveChatScreenEffectRules(Array.from({ length: 50 }, (_, i) => ({ id: String(i), keyword: `字${i}`, enabled: true, emojis: "🎈" })) as never);
    const ui = mountFile("components/chat/screen-effect-settings-modal.tsx", "ScreenEffectSettingsModal", { "@/lib/chat-screen-effects": effects }, window());
    assert.equal(ui.render({}).find(n => n.props.className === "screen-fx-add-btn")?.props.disabled, true);
});

test("注音選字按 Enter 不會把半個字加成目標", () => {
    const { id } = newChar();
    const ui = mountFile("components/chat/char-goals-section.tsx", "CharGoalsSection", { "@/lib/char-goals": goals, "@/lib/char-life": life }, window());
    const draw = () => ui.render({ characterId: id, accent: "" });
    const field = () => draw().find(n => n.props.placeholder === "加一個長期目標")!.props;
    draw().find(n => n.props.role === "button")!.props.onClick();
    field().onChange({ target: { value: "ㄒㄩㄝ" } });
    field().onKeyDown({ key: "Enter", preventDefault() {}, nativeEvent: { isComposing: true } });
    assert.equal(goals.loadCharGoals(id).goals.length, 0);
    field().onChange({ target: { value: "學畫" } });
    field().onKeyDown({ key: "Enter", preventDefault() {}, nativeEvent: { isComposing: false } });
    assert.deepEqual(goals.loadCharGoals(id).goals.map(g => g.text), ["學畫"]);
});

test("換大頭照：後選的先好了，慢的那張不蓋回去", async () => {
    const { id } = newChar();
    const a = "data:image/png;base64,AA==", b = "data:image/png;base64,AQ==";
    let finish!: (s: string) => void;
    const slow = new Promise<string>(resolve => { finish = resolve; });
    const change = localFn("components/chat/chat-settings-panel.tsx", "updateCharacterAvatar", { ...chars, session: { contactId: id }, fileToAvatarDataUrl: (file: unknown) => file, setAvatarRevision() {}, avatarPickRef: { current: { own: 0, character: 0 } }, alert() {} });
    const first = change(slow); await change(b); finish(a); await first;
    assert.equal(chars.loadCharacters()[0].avatar, b);
});

test("請他取備註：工具呼叫不當對話、內心不當備註、空引號不存", async () => {
    const ask = async (answer: string, extra: object = {}) => {
        const { sid } = newChar(), out: Record<string, unknown> & { history?: unknown[] } = {};
        chat.pushChatMessage({ sessionId: sid, role: "assistant", content: "測試資料", ...extra } as never);
        await localFn("components/chat/chat-settings-panel.tsx", "requestCharacterRemark", {
            ...settings, ...chat, isToolFlowMessage, extractHiddenBlocks, session: chat.loadChatSessions()[0], character: chars.loadCharacters()[0], refreshingCharacterRemark: false, userIdentity: { name: "小晴" }, plainTalkAndRested: () => "", BODY_NUMBERS_RULE, toneAfter: (text: string) => text,
            setRefreshingCharacterRemark() {}, setCharacterRemarkForUser() {}, updateSession: (x: object) => Object.assign(out, x),
            sendLLMRequest: async (_: unknown, __: unknown, m: unknown[]) => { out.history = m.slice(1, -1); return answer; }, alert: (text: string) => { out.error = text; },
        })();
        return out;
    };
    assert.deepEqual((await ask("同事", { mediaType: "tool_call" })).history, []);
    assert.equal((await ask("[內心]沒想好[/內心]\n老朋友")).characterRemarkForUser, "老朋友");
    const empty = await ask('[給使用者備註：   ""   ]');
    assert.ok(empty.error && !empty.characterRemarkForUser);
});

test("新手清單：他回過就一直算聊過；只有背後的工具不算", () => {
    const talked = () => localFn("components/chat/onboarding-checklist.tsx", "readProgress", { ...chat, ...chars, ...settings, ...vectors, isToolFlowMessage })().chat;
    const { sid } = newChar();
    chat.pushChatMessage({ sessionId: sid, role: "assistant", content: "測試", mediaType: "tool_call" } as never);
    assert.equal(talked(), false);
    chat.pushChatMessage({ sessionId: sid, role: "assistant", content: "嗨" });
    for (let i = 0; i < 60; i += 1) chat.pushChatMessage({ sessionId: sid, role: "user", content: String(i) });
    assert.equal(talked(), true);
});
