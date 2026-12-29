// lib/keep-broken-copy.ts — 整份存檔讀不懂時：先把原文另存一份，存好了才讓新的內容蓋上去。
import { withUnreadableSave } from "./keep-unreadable";
import { kvGet, kvSet, kvSetAsync } from "./kv-db";
import { noticeSaveError } from "./storage-health";

/**
 * 一份存檔用一個，放在模組最外層。讀檔用 read() 拿原文，讀懂了呼叫 ok(raw)；存檔一律走 write(text)。
 * - key：來源鍵；copyKey：原文另存到哪一格（兩個都要登記 data-management/modules.ts）
 * - readable：這份原文讀不讀得懂，丟錯也算讀不懂。只在存檔前、原文還沒 ok 過時才問
 * - what：另存失敗時提示裡的名稱
 * 不同的壞檔最多留 max 份，先留的不蓋掉；留滿之後再壞的不另存。
 */
export function guardBrokenSave({ key, copyKey, readable, what, max = 3 }: {
  key: string; copyKey: string; readable: (raw: string) => boolean; what: string; max?: number;
}) {
  let okRaw: string | null = null;
  /** 原文還沒另存好：新的內容先放這裡，原檔不動 */
  let held: { raw: string; text: string } | null = null;
  let copying: string | null = null;

  const isOk = (raw: string) => {
    if (raw === okRaw) return true;
    try { if (!readable(raw)) return false; } catch { return false; }
    okRaw = raw;
    return true;
  };

  async function copyThenReplace(raw: string): Promise<void> {
    if (copying === raw) return;
    copying = raw;
    try {
      await kvSetAsync(copyKey, withUnreadableSave(kvGet(copyKey), key, raw, max));
      // 等的時候整份被換掉（例如還原備份）：不蓋
      if (held?.raw !== raw || kvGet(key) !== raw) return;
      okRaw = held.text;
      held = null;
      kvSet(key, okRaw);
    } catch (err) {
      console.warn(`[Storage] ${what}讀不懂的存檔沒能另存：`, err);
      noticeSaveError(new Error(`${what}舊的存檔讀不出來，也沒能另外留一份，所以新的內容還沒存進去。先到「資料管理」清出空間，再操作一次`), what);
    } finally {
      if (copying === raw) copying = null;
    }
  }

  return {
    read(): string | null {
      const raw = kvGet(key);
      return held && held.raw === raw ? held.text : raw;
    },
    ok(raw: string): void { okRaw = raw; },
    write(text: string): void {
      const raw = kvGet(key);
      if (raw && (held?.raw === raw || !isOk(raw))) {
        held = { raw, text };
        void copyThenReplace(raw);
        return;
      }
      held = null;
      okRaw = text;
      kvSet(key, text);
    },
  };
}
