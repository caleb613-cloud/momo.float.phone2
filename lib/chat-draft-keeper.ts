// 打到一半的字：App 退到背景時先存一份。iPhone 可能在背景把整個 App 收掉，
// 新版本上線後重新整理也一樣；下次進同一個聊天就放回輸入框。只留一份，放回去就刪掉。
export const CHAT_DRAFT_KEY = "float_chat_draft_v1";
const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

type SavedDraft = { sessionId: string; offline: boolean; text: string; at: number };

function read(): SavedDraft | null {
    try {
        const parsed = JSON.parse(window.localStorage.getItem(CHAT_DRAFT_KEY) ?? "null") as SavedDraft | null;
        return parsed && typeof parsed.text === "string" && Date.now() - Number(parsed.at) < DRAFT_MAX_AGE_MS ? parsed : null;
    } catch {
        return null;
    }
}

export function saveChatDraft(sessionId: string, offline: boolean, text: string): void {
    if (typeof window === "undefined" || !text.trim()) return;
    try {
        window.localStorage.setItem(CHAT_DRAFT_KEY, JSON.stringify({ sessionId, offline, text, at: Date.now() }));
    } catch { /* 存不了就只留在畫面上 */ }
}

/** 這個聊天有沒有存著的草稿；別的聊天的不算。 */
export function readChatDraft(sessionId: string, offline: boolean): string {
    if (typeof window === "undefined") return "";
    const draft = read();
    return draft && draft.sessionId === sessionId && draft.offline === offline ? draft.text : "";
}

export function dropChatDraft(sessionId: string, offline: boolean): void {
    if (!readChatDraft(sessionId, offline)) return;
    try { window.localStorage.removeItem(CHAT_DRAFT_KEY); } catch { /* 下次再刪 */ }
}

type DraftInput = { getText: () => string; appendText: (text: string, options?: { focus?: boolean }) => void };

/** 掛在聊天室：回到畫面時字還在輸入框裡，就把存的那份拿掉。 */
export function installChatDraftKeeper(sessionId: string, offline: boolean, input: () => DraftInput | null): () => void {
    // 聊天室剛打開的一兩秒裡輸入列會重掛，放進去的字跟著不見：這段時間看著，不見了再放一次，穩定後才刪掉存的那份
    let timer: ReturnType<typeof setTimeout> | undefined;
    const draft = readChatDraft(sessionId, offline);
    let filled: DraftInput | null = null;
    let kept = ""; // 這一頁退到背景時存的字
    // 只刪這一頁放回去或存下的那份；同一間聊天可能開著另一頁，它存的不能動
    const dropOwn = (text: string) => { if (text && readChatDraft(sessionId, offline) === text) dropChatDraft(sessionId, offline); };
    const restore = (left: number) => {
        const target = input();
        // 放進去的還是同一個輸入框，字卻沒了：是她自己清掉或送出了，不再放回來
        if (target && target === filled && !target.getText()) { dropOwn(draft); return; }
        if (target && !target.getText()) { target.appendText(draft, { focus: false }); filled = target; }
        // 重裝一次時字已經在框裡：一樣算放過了
        else if (target?.getText() === draft) filled = target;
        if (left > 0) timer = setTimeout(() => restore(left - 1), 200);
        else if (target?.getText()) dropOwn(draft);
    };
    // 聊天室一重畫輸入框的物件就換新的，認不出是不是同一個：聽到她動過、而且變空了，就是自己清掉的
    const onInput = () => {
        if (!filled || input()?.getText()) return;
        clearTimeout(timer);
        dropOwn(draft);
    };
    if (draft) { restore(10); document.addEventListener("input", onInput); }
    const save = () => {
        const text = input()?.getText() ?? "";
        saveChatDraft(sessionId, offline, text);
        if (text.trim()) kept = text;
    };
    const onVisibility = () => {
        if (document.visibilityState === "hidden") save();
        else { dropOwn(kept); kept = ""; }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", save);
    return () => {
        clearTimeout(timer);
        document.removeEventListener("input", onInput);
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("pagehide", save);
    };
}
