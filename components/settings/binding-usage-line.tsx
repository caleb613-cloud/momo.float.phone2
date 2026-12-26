"use client";

import { bindingUsageText } from "@/lib/binding-usage";

/** 內頁的一行小字，按了去「API 套用規則」。 */
export function BindingUsageLine({ labels }: { labels: readonly string[] }) {
    return (
        <button
            type="button"
            className="menu-desc ts-12 mx-2 !mt-0 min-h-[44px] bg-transparent border-none p-0 text-left cursor-pointer"
            onClick={() => window.dispatchEvent(new CustomEvent("settings-navigate", { detail: { page: "binding" } }))}
        >
            {bindingUsageText(labels)}
        </button>
    );
}
