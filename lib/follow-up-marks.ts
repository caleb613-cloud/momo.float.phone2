// 追問時插進歷史的「距上次回覆已過約 N 秒」。每一輪從那時候她最近說的話算起，不是從她最後一句（那會變成負的）。
import type { ChatMessage } from "./chat-storage";

type Timed = Pick<ChatMessage, "role" | "createdAt">;

/** history[index] 那則追問說出來時，她已經安靜幾秒；她還沒說過話就回 0 */
export function silenceBefore(history: readonly Timed[], index: number): number {
    const at = Date.parse(history[index].createdAt);
    for (let i = index - 1; i >= 0; i -= 1) {
        if (history[i].role !== "user") continue;
        return Math.max(0, Math.round((at - Date.parse(history[i].createdAt)) / 1000)) || 0;
    }
    return 0;
}
