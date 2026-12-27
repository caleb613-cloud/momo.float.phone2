// lib/plain-error.ts — 要顯示給人看的錯誤文字：拿掉金鑰，網址只留主機名。

/** key：這次用的金鑰，出現在訊息裡就遮掉 */
export function withoutSecrets(text: string, key?: string): string {
  let out = text;
  if (key && key.trim().length >= 6) out = out.split(key.trim()).join("（金鑰）");
  return out
    .replace(/https?:\/\/([^\s/?#"'<>\\]+)[^\s"'<>\\，。；）]*/gi, "$1")
    .replace(/\bBearer\s+[\w.~+/=-]{8,}/gi, "Bearer （金鑰）")
    .replace(/\b(?:(?:sk|pk|rk|gsk|xai|pa)-|gsk_|jina_|hf_|AIza)[A-Za-z0-9_-]{16,}/g, "（金鑰）")
    .replace(/([?&"']?(?:api[-_]?key|key|token|authorization)["']?\s*[=:]\s*["']?)[\w.~+/=-]{8,}/gi, "$1（金鑰）");
}
