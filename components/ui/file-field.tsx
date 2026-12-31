"use client";

import { Upload } from "lucide-react";

/** 檔名太長時省略中間：前半可以縮，最後幾個字和副檔名一定看得到 */
export function MiddleName({ name }: { name: string }) {
  const chars = Array.from(name), dot = name.lastIndexOf(".");
  const ext = dot > 0 ? Array.from(name.slice(dot)).length : 0;
  const keep = Math.min(chars.length, Math.min(ext, 8) + 4);
  return (
    <span className="ui-middle-name" title={name}>
      <span>{chars.slice(0, chars.length - keep).join("")}</span>
      <span>{chars.slice(chars.length - keep).join("")}</span>
    </span>
  );
}

/**
 * 選檔案的欄位：原生的檔案欄還在（鍵盤、讀屏照用），只是看不見，畫面換成 Float 的輸入框。
 * file 由外面拿著：選完顯示檔名，沒選顯示「選擇檔案」。
 */
export function FileField({ file, onPick, accept, disabled, label }: {
  file: File | null;
  onPick: (file: File | null) => void;
  accept?: string;
  disabled?: boolean;
  label: string;
}) {
  return (
    <label className="ui-input ui-file-field" data-disabled={disabled || undefined}>
      <input type="file" accept={accept} disabled={disabled} aria-label={file ? `${label}：${file.name}` : `${label}：選擇檔案`}
        onChange={event => onPick(event.target.files?.[0] ?? null)} />
      <Upload size={16} aria-hidden="true" />
      {file ? <MiddleName name={file.name} /> : <span className="ui-file-field-empty">選擇檔案</span>}
    </label>
  );
}
