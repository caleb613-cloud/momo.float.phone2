"use client";

import { useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/ui/modal";

/** 寫了還沒存就按返回：先問一次，免得寫到一半不見。沒改過就直接離開。 */
export function useDiscardGuard(dirty: boolean, leave: () => void): { back: () => void; dialog: ReactNode } {
    const [asking, setAsking] = useState(false);
    return {
        back: () => { if (dirty) setAsking(true); else leave(); },
        dialog: asking ? (
            <ConfirmDialog
                title="確定要放棄編輯嗎？"
                message="改過的內容還沒儲存，離開後就沒有了。"
                variant="danger"
                confirmLabel="放棄更改"
                cancelLabel="繼續編輯"
                onConfirm={() => { setAsking(false); leave(); }}
                onCancel={() => setAsking(false)}
            />
        ) : null,
    };
}
