"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { BottomSheet } from "@/components/ui/modal";
import { bindingUsageText, onlyPlace, type BindingPlace } from "@/lib/binding-usage";
import { setBindingPlaceLink, type BindingPlaceLink } from "@/lib/character-deeplink";

/** 內頁的一行小字，按了去「API 套用規則」裡掛著的那個地方；掛在好幾處就先問要看哪一處。 */
export function BindingUsageLine({ places }: { places: readonly BindingPlace[] }) {
    const [choosing, setChoosing] = useState(false);
    const open = (place: BindingPlaceLink) => {
        setChoosing(false);
        setBindingPlaceLink(place);
        window.dispatchEvent(new CustomEvent("settings-navigate", { detail: { page: "binding" } }));
    };
    return (
        <>
            <button
                type="button"
                className="menu-desc ts-12 mx-2 w-[calc(100%-16px)] !mt-0 min-h-[44px] bg-transparent border-none p-0 text-left cursor-pointer"
                onClick={() => { const place = onlyPlace(places); if (place) open(place); else setChoosing(true); }}
            >
                {bindingUsageText(places.map(place => place.label))}
            </button>
            {choosing && (
                <BottomSheet title="要看哪一處的設定" onClose={() => setChoosing(false)}>
                    <div className="menu-group settings-paper w-full">
                        {places.map(place => (
                            <button key={`${place.characterId ?? ""}|${place.appId ?? ""}`} type="button" className="menu-item settings-row settings-row-link" onClick={() => open(place)}>
                                <span className="settings-tools-menu-copy"><span className="menu-label">{place.label}</span></span>
                                <ChevronRight size={16} className="settings-account-chevron" aria-hidden="true" />
                            </button>
                        ))}
                    </div>
                </BottomSheet>
            )}
        </>
    );
}
