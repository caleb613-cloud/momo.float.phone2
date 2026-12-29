"use client";

// 刪角色時的選項：要不要連他的記憶和查手機內容一起刪。預設不勾＝留著，跟以前一樣。
import { useEffect, useState } from "react";
import { describeVnDelete } from "@/lib/vn-character-delete";
import { hasCharacterPhoneData } from "@/lib/character-phone-data";
import { getMemoryCount } from "@/lib/memory-storage";
import { describeGameDelete } from "@/lib/game-character-delete";
import { describeCoCreateDelete } from "@/lib/cocreate-memory";
import { describeDwellingDelete } from "@/lib/dwelling-character-delete";

export function DeleteMemoriesOption({ characterId, checked, disabled, onChange }: {
  characterId: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  // 他在別的 App 裡、勾了會一起刪的東西
  const extras: string[] = [];
  const [found, setFound] = useState<{ id: string; count: number; phone: boolean } | null>(null);
  extras.push(...describeVnDelete(characterId));
  const [dwelling, setDwelling] = useState<{ id: string; lines: string[] } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void describeDwellingDelete(characterId).then(lines => { if (!cancelled) setDwelling({ id: characterId, lines }); });
    return () => { cancelled = true; };
  }, [characterId]);
  useEffect(() => {
    let cancelled = false;
    Promise.all([getMemoryCount(characterId), hasCharacterPhoneData(characterId)]).then(
      ([count, phone]) => { if (!cancelled) setFound({ id: characterId, count, phone }); },
      () => { /* 讀不到就不給選，照舊留著 */ },
    );
    return () => { cancelled = true; };
  }, [characterId]);
  extras.push(...describeGameDelete(characterId), ...describeCoCreateDelete(characterId), ...(dwelling?.id === characterId ? dwelling.lines : []));
  // 換人之後數到之前，不拿上一位的數字頂著
  const { count, phone } = found?.id === characterId ? found : { count: 0, phone: false };
  if (!count && !phone && !extras.length) return null;
  const what = [count ? ` ${count} 條記憶` : "", phone ? "查手機內容" : ""].filter(Boolean).join("和");
  const after = [count ? "記憶會先備份，可在記憶庫復原" : "", phone ? "查手機內容刪了救不回來" : ""].filter(Boolean);
  return (
    <label className="char-delete-memories">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span>
        一起刪除他的{what || "記憶和紀錄"}
        {(checked ? after : ["不勾就留著；其他角色的都不會動"]).map(line => <small key={line}>{line}</small>)}
        {extras.map(line => <small key={line}>勾了也會刪掉{line}，刪了救不回來</small>)}
      </span>
    </label>
  );
}
