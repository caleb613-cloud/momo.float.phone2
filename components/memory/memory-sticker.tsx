"use client";

import { Fragment, useEffect, useState } from "react";
import { resolveCustomStickerUrl } from "@/lib/custom-sticker-storage";
import { findMemorySticker, splitStickerTags } from "@/lib/memory-timeline-text";

/** 圖片在 IndexedDB，讀過一次就記著；讀不到也記，不再重讀 */
const urls = new Map<string, string | null>();

function MemorySticker({ name, characterIds }: { name: string; characterIds: readonly (string | undefined)[] }) {
    const found = findMemorySticker(name, characterIds);
    const assetId = found?.custom?.externalUrl ? "" : found?.custom?.assetId ?? "";
    const [, redraw] = useState(0);
    const [broken, setBroken] = useState("");

    useEffect(() => {
        if (!assetId || urls.has(assetId)) return;
        let cancelled = false;
        resolveCustomStickerUrl(assetId).catch(() => null).then((url) => {
            urls.set(assetId, url);
            if (!cancelled) redraw(n => n + 1);
        });
        return () => { cancelled = true; };
    }, [assetId]);

    if (assetId && !urls.has(assetId)) return <span className="mem-tl-sticker" />;
    const url = assetId ? urls.get(assetId) : found?.custom?.externalUrl || found?.url;
    // eslint-disable-next-line @next/next/no-img-element
    if (url && url !== broken) return <img className="mem-tl-sticker" src={url} alt="貼圖" onError={() => setBroken(url)} />;
    return <>{found?.emoji || "[貼圖]"}</>;
}

/** 記憶裡的一段文字：貼圖標記換成圖，找不到就寫 [貼圖] */
export function MemoryText({ text, characterIds }: { text: string; characterIds: readonly (string | undefined)[] }) {
    return <>{splitStickerTags(text).map((part, i) => typeof part === "string"
        ? <Fragment key={i}>{part}</Fragment>
        : <MemorySticker key={i} name={part.sticker} characterIds={characterIds} />)}</>;
}
