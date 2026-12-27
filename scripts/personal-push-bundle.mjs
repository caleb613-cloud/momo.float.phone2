// 離線推送部署包：來源檔 → public/ai-phone-push/。
// 版本標記是全部來源檔內容的雜湊，任何一支函式或 schema 改了就會變，不用人去改號碼：
// 蓋進閘道器（health 會回報），也寫進 version.json 給 App 比對。

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const pairs = [
  ["supabase/functions/ai-phone-push/index.ts", "public/ai-phone-push/gateway.mjs"],
  ["supabase/functions/push-generate/index.ts", "public/ai-phone-push/push-generate.mjs"],
  ["supabase/functions/push-shortcut-result/index.ts", "public/ai-phone-push/push-shortcut-result.mjs"],
  ["supabase/functions/push-bridge/index.ts", "public/ai-phone-push/push-bridge.mjs"],
  ["supabase/functions/screen-chat/index.ts", "public/ai-phone-push/screen-chat.mjs"],
  ["docs/personal-push-supabase.sql", "public/ai-phone-push/schema.sql"],
];
export const VERSION_FILE = "public/ai-phone-push/version.json";
const PLACEHOLDER = "__AI_PHONE_PUSH_BUNDLE_VERSION__";

/** 換行統一成 LF 再算，Windows 和 Linux 算出來一樣 */
export function bundleVersion(texts) {
  const hash = createHash("sha256");
  for (const text of texts) hash.update(text.replaceAll("\r\n", "\n")).update("\0");
  return hash.digest("hex").slice(0, 12);
}

export function buildBundle() {
  const sources = pairs.map(([source]) => readFileSync(resolve(root, source), "utf8"));
  if (sources[0].split(PLACEHOLDER).length !== 2) throw new Error("閘道器裡找不到（或不只一個）版本標記的位置");
  const version = bundleVersion(sources);
  const files = pairs.map(([, output], i) => [output, i === 0 ? sources[i].replace(PLACEHOLDER, version) : sources[i]]);
  return { version, files: [...files, [VERSION_FILE, `${JSON.stringify({ version })}\n`]] };
}
