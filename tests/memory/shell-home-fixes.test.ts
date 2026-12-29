// 桌面主畫面：拖放取消與放不下保留原佈局、來電照編號認人、通知與資料夾的小毛病。
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as chat from "../../lib/chat-storage";
import * as desktopConfig from "../../lib/desktop-config";
import { replyToDeclinedCall } from "../../lib/declined-call-reply";
import { localFn } from "./helpers/local-fn";
import { fakePage } from "./helpers/real-libs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const SHELL = "components/desktop-shell.tsx";
const icon = (id: string, row = 1, col = 1) => ({ id, row, col });

function dropKit(drag: any, now: { layout?: any; dock?: string[] } = {}) {
    const set: Record<string, any> = {};
    const commitDrop = localFn(SHELL, "commitDrop", {
        editDragRef: { current: drag }, ghostRef: { current: null }, layoutRef: { current: now.layout ?? drag.initialLayout }, dockRef: { current: now.dock ?? drag.initialDock },
        widgetsRef: { current: [] }, getDesktopIconLayoutItems: (l: any) => Object.values(l).flat(), commitMergeDrop: () => { set.merged = true; return true; },
        setLayout: (v: any) => { set.layout = v; }, setWidgets: () => {}, setDock: (v: any) => { set.dock = v; }, setFolders: (v: any) => { set.folders = v; },
        setDropTarget: () => {}, setMergeTargetId: () => {}, setDragItem: () => {}, window: { setTimeout: () => { set.kept = true; } },
    });
    return { set, commitDrop };
}
const dragging = (over: object = {}) => ({
    active: true, itemType: "icon", itemId: "diary", targetPage: "page1", sourceFolderId: null,
    initialLayout: { page1: [icon("diary")] }, initialDock: ["settings"], initialWidgets: [], initialFolders: { "folder:a": { icons: ["diary", "music"] } }, ...over,
});

test("系統取消拖曳：換位與成組都整個還原", () => {
    for (const drag of [dragging(), dragging({ mergeArmed: true, mergeTargetIconId: "music", mergeTargetPage: "page1" })]) {
        const { set, commitDrop } = dropKit(drag);
        commitDrop(true);
        assert.equal(set.merged, undefined);
        assert.equal(set.kept, undefined);
        assert.deepEqual([set.layout, set.dock, set.folders], [drag.initialLayout, drag.initialDock, drag.initialFolders]);
    }
});

test("從資料夾拖到放不下的頁：圖示回資料夾；放得下照常", () => {
    const drag = dragging({ sourceFolderId: "folder:a", initialLayout: { page1: [] } });
    const full = dropKit(drag);
    full.commitDrop();
    assert.equal(full.set.folders, drag.initialFolders);
    // 移到空格馬上放手：畫面還沒更新（layoutRef 裡還沒有它），照樣算放成
    const fit = dropKit(dragging({ sourceFolderId: "folder:a", placed: true, initialLayout: { page1: [] } }));
    fit.commitDrop();
    assert.equal(fit.set.kept, true);
});

test("底欄圖示拖到滿頁：底欄不少那一顆", () => {
    let dock = ["settings", "theme"];
    const initialDock = dock;
    localFn(SHELL, "simulateDragReflow", {
        getDesktopPageNumber: () => 1, DOCK_PAGE_KEY: "dock", buildWidgetOccupancy: () => [[false]], cloneDesktopLayout: (l: any) => ({ ...l }), ensureDesktopPage: () => {},
        findNearestFreeCell: () => null, setDock: (v: string[]) => { dock = v; }, setLayout: () => {}, setWidgets: () => {}, resetDragPreview: () => { dock = initialDock; },
    })({ itemType: "icon", itemId: "settings", sourcePage: "dock", sourceFolderId: null, initialDock, initialWidgets: [], initialLayout: { page1: [icon("chat")] } }, "page1", 1, 1);
    assert.deepEqual(dock, initialDock);
});

test("底欄、資料夾拖出來的那顆被拆掉後，還是擋得住瀏覽器捲動；放手就不再擋", () => {
    const on: Record<string, (event: unknown) => void> = {}, editDragRef: { current: any } = { current: null };
    const element = { cloneNode: () => ({ style: {} }), addEventListener: (type: string, fn: any) => { on[type] = fn; }, removeEventListener: (type: string) => { delete on[type]; } };
    editDragRef.current = dragging({ active: false, element });
    localFn(SHELL, "activateDragAt", { editDragRef, ghostRef: { current: null }, shellRef: { current: null }, workspaceRef: { current: null }, setDragItem: () => {}, updateGhostPos: () => {} })(1, 0, 0);
    let blocked = 0;
    const move = () => on.touchmove({ cancelable: true, preventDefault: () => { blocked++; } });
    move();
    assert.equal(blocked, 1);
    editDragRef.current = null;
    move();
    assert.equal(blocked, 1);
    on.touchend({});
    assert.deepEqual(Object.keys(on), []);
});

test("滑到一半被系統取消：留在原頁", () => {
    let offset = 120; const swipeRef = { current: { pointerId: 1, deltaX: -200 } };
    localFn(SHELL, { has: "commitDrop(true)", inner: true }, {
        cancelLongPress: () => {}, swipeLayerRef: { current: null }, editTapRef: { current: null }, editDragRef: { current: null },
        commitDrop: () => {}, swipeRef, setSwipeDrag: (v: number) => { offset = v; },
    })({ pointerId: 1 });
    assert.deepEqual([offset, swipeRef.current.pointerId], [0, null]);
    assert.doesNotMatch(readFileSync(SHELL, "utf8"), /onPointerCancel=\{handleSwipeEnd\}/);
});

test("同一個圖示存在兩頁：只留第一個，其他位置不動", () => {
    const base = { ...desktopConfig, GRID_ROWS: 6, GRID_COLS: 4, getInstalledCustomIconIds: () => new Set(), isFolderIconId: () => false, isCustomAppIconId: () => false, buildWidgetOccupancy: () => Array.from({ length: 6 }, () => []) };
    const migrateLegacyDesktopIconId = localFn(SHELL, "migrateLegacyDesktopIconId", base);
    const normalizePageV2 = localFn(SHELL, "normalizePageV2", { ...base, migrateLegacyDesktopIconId });
    const layout = localFn(SHELL, "normalizeLayout", {
        ...base, normalizePageV2, createDefaultDesktopIconLayout: () => ({}), getDesktopPageNumber: (k: string) => Number(k.slice(4)) || 0, getDesktopPageKey: (n: number) => `page${n}`,
        getDesktopIconLayoutItems: (l: any) => Object.values(l).flat(), placeIconOnAvailablePage: () => {}, trimEmptyTrailingPages: (l: unknown) => l,
        PAGE_1_DEFAULT: [], PAGE_2_DEFAULT: [], PAGE_3_DEFAULT: [], PAGE_4_DEFAULT: [], DOCK_DEFAULT: [],
    })({ page1: [icon("chat", 1, 2)], page2: [icon("chat", 1, 2), icon("diary", 2, 1)] }, []);
    const chats = Object.entries<any[]>(layout).flatMap(([page, list]) => list.filter(i => i.id === "chat").map(i => [page, i.row, i.col]));
    assert.deepEqual(chats, [["page1", 1, 2]]);
});

test("資料夾改名：回傳實際存下的名字", () => {
    const foldersRef = { current: { "folder:a": { name: "記事", icons: [] } } };
    const rename = localFn(SHELL, "renameFolder", { foldersRef, setFolders: () => {}, writeDesktopFolders: () => {} });
    assert.equal(rename("folder:a", "  小屋  "), "小屋");
    assert.equal(rename("folder:a", "   "), "資料夾");
});

test("輸入法組字中的 Enter 不確認改名", () => {
    let blurred = 0;
    const key = localFn(SHELL, { has: "as HTMLInputElement).blur()", inner: true }, {});
    const press = (isComposing: boolean, keyCode: number) => key({ key: "Enter", keyCode, nativeEvent: { isComposing }, target: { blur: () => { blurred++; } } });
    press(true, 13); press(false, 229);
    assert.equal(blurred, 0);
    press(false, 13);
    assert.equal(blurred, 1);
});

test("群來電：照發起人編號認人，同名分不出來就不猜", () => {
    const pushed: any[] = [];
    const run = (detail: object) => {
        localFn(SHELL, "onTrigger", {
            loadChatSessions: () => [{ id: "G", isGroup: true, participantIds: ["two", "three", "four"] }],
            loadCharacters: () => [{ id: "one", name: "晴" }, { id: "two", name: "晴" }, { id: "three", name: "霞" }, { id: "four", name: "霞" }],
            pushChatMessage: (m: unknown) => pushed.push(m), setIncomingCall: () => {}, sendBrowserNotification: () => {}, resolveUserIdentity: () => null,
        })({ detail: { sessionId: "G", type: "voice", ...detail } });
        return pushed.at(-1).senderCharacterId;
    };
    assert.equal(run({ characterName: "晴" }), "two");
    assert.equal(run({ characterName: "霞", characterId: "four" }), "four");
    assert.equal(run({ characterName: "霞" }), undefined);
});

test("聊天室：群來電帶編號；橫幅接聽後通話頁知道誰打的", () => {
    const source = readFileSync("components/chat/chat-room.tsx", "utf8");
    assert.match(source, /characterName: r\.characterName, characterId: r\.characterId/);
    let name = "";
    localFn("components/chat/chat-room.tsx", { has: "incoming-call-dismiss", inner: true }, {
        session: { id: "G" }, wrapperRef: {}, isChatRoomElementVisible: () => true, setCallInitiator: () => {}, setCallInitiatorName: (v: string) => { name = v; },
        setShowVoiceCall: () => {}, setShowVideoCall: () => {}, window: { dispatchEvent: () => {} }, CustomEvent: class {},
    })({ detail: { sessionId: "G", type: "voice", characterName: "霞" } });
    assert.equal(name, "霞");
});

test("滑掉通知後馬上來新的：收起的延時可以被清掉", () => {
    const timer = { current: null as number | null };
    localFn(SHELL, { has: "drag.dy < -44", inner: true }, {
        noticeDragRef: { current: { dragging: true, dy: -80 } }, setNoticeDragY: () => {}, chatMessageNoticeTimerRef: timer,
        window: { setTimeout: () => 7 }, setChatMessageNotice: () => {}, armNoticeAutoDismiss: () => {},
    })();
    assert.equal(timer.current, 7);
});

test("開啟已經不存在的 App：給提示，不切到空白畫面", () => {
    let opened: string | null = null, notice = "";
    localFn(SHELL, { has: "const nextAppId = String(detail.appId)", inner: true }, {
        customAppIdFromIconId: () => null, ICONS: desktopConfig.ICONS, setNotice: (v: string) => { notice = v; }, setActiveApp: (v: string) => { opened = v; },
        setCustomAppLaunchContext: () => {}, setAppMarketLaunchContext: () => {}, musicOverlayControllerRef: { current: null }, setChatInitSessionId: () => {},
    })({ detail: { appId: "removed" } });
    assert.equal(opened, null);
    assert.ok(notice);
});

test("小窗放大：不再把那個聊天當成小窗開著", () => {
    let mini: string | null = "A";
    localFn(SHELL, { has: "const sid = miniSessionRef.current?.id", inner: true }, {
        setShowMiniChat: () => {}, setMiniChatSoundSessionId: (v: string | null) => { mini = v; }, musicOverlayControllerRef: { current: null },
        setActiveApp: () => {}, miniSessionRef: { current: { id: "A" } }, setChatInitSessionId: () => {},
    })();
    assert.equal(mini, null);
});

test("整理桌面時，隱藏中悄悄話的設定鈕點得到", () => {
    let blocked = false;
    class Element { closest(selector: string) { return selector.includes(".wg-couple-hidden-badge") ? this : null; } }
    localFn(SHELL, { has: ".widget-delete-btn", inner: true }, { HTMLElement: Element, shouldBypassDesktopItemPointerCapture: () => false })(
        { target: new Element(), stopPropagation: () => { blocked = true; }, preventDefault: () => {} });
    assert.equal(blocked, false);
});

test("拒接後聊天在等回覆時被刪掉：回覆不寫進去", async () => {
    const { sid } = newChar(); (globalThis as { window?: unknown }).window ??= fakePage();
    chat.pushChatMessage({ sessionId: sid, role: "user", content: "[我拒絕了語音通話]" });
    setModel(() => { chat.saveChatSessions([]); return "明天見"; });
    await replyToDeclinedCall(sid);
    assert.equal(chat.loadChatMessages(sid).some(m => m.content.includes("明天見")), false);
});
