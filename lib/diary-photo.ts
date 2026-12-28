"use client";

// 日記上那張照片：自己放、生成、換回角色頭像。
// 圖放在主題素材庫（跟聊天圖片同一個地方），備份、還原、清理都走原本那一套；日記只記編號。

import { useEffect, useState } from "react";

import { setDiaryEntryPhoto, DIARY_PHOTO_ID_PREFIX } from "./diary-entry-storage";
import { DIARY_ENTRIES_UPDATED_EVENT } from "./diary-entry-timer-service";
import type { DiaryEntry, DiaryEntryPhoto } from "./diary-entry-types";
import { describeEmptyImageResult, explainImageGenerationGap, generateImageFromConfiguredApi, ImageGenerationError } from "./image-generation-service";
import { clipText } from "./clip-text";
import { deleteMediaRef } from "./media-cache-storage";
import { deleteThemeAsset, getThemeAssetDataUrl, saveThemeAssetFromBlob } from "./theme-storage";
import type { ThemeAssetType } from "./theme-types";
import { explainRequestFailure } from "./usage-log";

/** 生圖還缺什麼（照這位角色在手記用的方案看）；設定好了就是 null */
export function explainDiaryImageGap(characterId: string): string | null {
  return explainImageGenerationGap(characterId, "diary");
}

export function isDiaryImageReady(characterId: string): boolean {
  return explainDiaryImageGap(characterId) === null;
}

const clip = (text: string, max: number) => clipText(text.replace(/\s+/g, " ").trim(), max);

/** 畫面描述：角色自己寫了畫面就用那個，沒有就拿這一篇的內容在本機整理，不另外呼叫文字模型 */
export function buildDiaryPhotoPrompt(entry: DiaryEntry): string {
  const image = entry.blocks.find(block => block.type === "image");
  const scene = image && image.type === "image"
    ? [image.description, image.caption].filter(Boolean).join("。")
    : [
        `一張夾在日記裡的生活照，拍的是這一天看見的景物。日記標題：${entry.title}`,
        entry.weather && `天氣：${entry.weather}`,
        entry.mood && `氣氛：${entry.mood}`,
        `內容：${clip(entry.body, 300)}`,
      ].filter(Boolean).join("。");
  return `${scene}。構圖簡單，接近正方形，畫面裡不要出現文字。`;
}

/** 這篇在存圖、生圖的時候被刪了 */
export const DIARY_GONE_MESSAGE = "這篇日記已經刪掉了，照片沒有留";
/** 每一篇最後選的是第幾次：先選的那張晚存好，不蓋掉後選的 */
const picks = new Map<string, number>();
const nextPick = (entryId: string): number => { const turn = (picks.get(entryId) ?? 0) + 1; picks.set(entryId, turn); return turn; };

/** 回傳這篇還在不在 */
async function storePhoto(entryId: string, blob: Blob, source: DiaryEntryPhoto["source"], turn: number): Promise<boolean> {
  const uuid = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const assetId = await saveThemeAssetFromBlob(blob, "diary_photo" as ThemeAssetType, DIARY_PHOTO_ID_PREFIX + uuid);
  if (picks.get(entryId) !== turn) {
    await deleteThemeAsset(assetId).catch(() => undefined);
    return true;
  }
  if (!setDiaryEntryPhoto(entryId, { source, assetId })) {
    // 存圖的時候這篇被刪了，不留沒人用的圖
    await deleteThemeAsset(assetId).catch(() => undefined);
    return false;
  }
  window.dispatchEvent(new CustomEvent(DIARY_ENTRIES_UPDATED_EVENT));
  return true;
}

/** 回傳這篇還在不在 */
export function uploadDiaryPhoto(entryId: string, file: File): Promise<boolean> {
  return storePhoto(entryId, file, "upload", nextPick(entryId));
}

export function resetDiaryPhoto(entryId: string): void {
  nextPick(entryId);
  setDiaryEntryPhoto(entryId, null);
  window.dispatchEvent(new CustomEvent(DIARY_ENTRIES_UPDATED_EVENT));
}

export type DiaryPhotoJob = { status: "generating" } | { status: "failed"; error: string };

const jobs = new Map<string, DiaryPhotoJob>();
const listeners = new Set<() => void>();
const setJob = (entryId: string, job: DiaryPhotoJob | null) => {
  if (job) jobs.set(entryId, job);
  else jobs.delete(entryId);
  listeners.forEach(listener => listener());
};
/** 切到背景時請求可能一直掛著 */
const TIMEOUT_MS = 600_000;

/** 按一次呼叫一次生圖 API。離開手記也會繼續，回來看得到狀態；失敗時原本的照片不動。成功回傳 null，失敗回傳原因 */
export async function generateDiaryPhoto(entry: DiaryEntry): Promise<string | null> {
  if (jobs.get(entry.id)?.status === "generating") return null;
  setJob(entry.id, { status: "generating" });
  const turn = nextPick(entry.id);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const result = await generateImageFromConfiguredApi({
      description: buildDiaryPhotoPrompt(entry),
      characterId: entry.characterId,
      appId: "diary",
      signal: controller.signal,
    });
    if (!result) throw new ImageGenerationError(describeEmptyImageResult(entry.characterId, "diary"));
    let here = true;
    try {
      here = await storePhoto(entry.id, result.blob, "generated", turn);
    } finally {
      // 生圖服務另外存了一份原圖在媒體快取，日記用自己的那份就好
      await deleteMediaRef(result.mediaRef).catch(() => undefined);
    }
    setJob(entry.id, null);
    return here ? null : DIARY_GONE_MESSAGE;
  } catch (error) {
    const message = controller.signal.aborted ? "等太久了，沒有收到圖"
      : error instanceof ImageGenerationError ? error.message : explainRequestFailure(error);
    setJob(entry.id, { status: "failed", error: message });
    return message;
  } finally {
    clearTimeout(timer);
  }
}

export function useDiaryPhotoJob(entryId: string): DiaryPhotoJob | null {
  const [job, setState] = useState(() => jobs.get(entryId) ?? null);
  useEffect(() => {
    const sync = () => setState(jobs.get(entryId) ?? null);
    sync();
    listeners.add(sync);
    return () => { listeners.delete(sync); };
  }, [entryId]);
  return job;
}

const urls = new Map<string, string>();

/** 這篇夾的照片。讀不到（只還原了文字）就退回頭像，再沒有就用預設那張 */
export function useDiaryPhotoSrc(entry: DiaryEntry, avatar: string): string {
  const fallback = avatar || "/art/diary/photo-default.webp";
  const assetId = entry.photo?.assetId;
  const [loaded, setLoaded] = useState<{ id: string; url: string } | null>(null);
  useEffect(() => {
    if (!assetId || urls.has(assetId)) return;
    let alive = true;
    void getThemeAssetDataUrl(assetId).catch(() => null).then(url => {
      if (url) {
        if (urls.size > 5) urls.delete(urls.keys().next().value as string);
        urls.set(assetId, url);
      }
      if (alive) setLoaded({ id: assetId, url: url || "" });
    });
    return () => { alive = false; };
  }, [assetId]);
  if (!assetId) return fallback;
  const url = urls.get(assetId) ?? (loaded?.id === assetId ? loaded.url : null);
  // null 是還在讀：先空著，不閃一下頭像
  return url === null ? "" : url || fallback;
}
