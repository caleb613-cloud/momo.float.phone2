import { isAutoScheduleEnabled } from "@/lib/auto-schedule";

/** 送出好友申請之前寫明會自動用到幾次 API */
export function AddFriendCost({ characterId }: { characterId: string }) {
    return (
        <p className="m-0 ts-12 text-[var(--c-text)] text-center">
            {isAutoScheduleEnabled(characterId) ? "加好後他會先回你，再排好他這一週，約用 2 次 API" : "加好後他會先回你，用 1 次 API"}
        </p>
    );
}
