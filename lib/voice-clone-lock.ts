// 複製音色一次只送一個：鎖放在頁面外面，視窗關掉、離開設定再回來都還在。
// 送出後人不在那一頁時，記住已經複製好的那個，回來先提醒，免得以為沒成功又複製一次（每個音色第一次用都要錢）。
let running = false;
const unseen = new Map<string, string>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach(listener => listener());

export const isVoiceCloning = (): boolean => running;
export const subscribeVoiceCloning = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** 已經有一個在送就不執行，回 false */
export async function runVoiceClone(task: () => Promise<void>): Promise<boolean> {
    if (running) return false;
    running = true; tell();
    try { await task(); return true; } finally { running = false; tell(); }
}

export const noteUnseenClone = (configId: string, voiceId: string): void => { unseen.set(configId, voiceId); };
export const unseenClone = (configId: string): string | undefined => unseen.get(configId);
export const clearUnseenClone = (configId: string): void => { unseen.delete(configId); };
