import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { POWER_SAVE_BOOT_SCRIPT, POWER_SAVE_KEY } from "../../lib/power-save-boot";
import { applyPowerSave, readPowerSave, savePowerSave } from "../../lib/power-save";

function fakePage(stored: Record<string, string> = {}) {
  const attrs = new Set<string>();
  const root = {
    setAttribute: (name: string) => void attrs.add(name),
    hasAttribute: (name: string) => attrs.has(name),
    toggleAttribute: (name: string, on: boolean) => void (on ? attrs.add(name) : attrs.delete(name)),
  };
  const localStorage = {
    getItem: (key: string) => stored[key] ?? null,
    setItem: (key: string, value: string) => void (stored[key] = value),
    removeItem: (key: string) => void delete stored[key],
  };
  return { stored, attrs, root, localStorage };
}

test("省電模式：預設關，開了只多一個自己的鍵，關掉就清乾淨", () => {
  const page = fakePage({ float_color_scheme_v1: "dark" });
  const saved = { window: (globalThis as any).window, document: (globalThis as any).document };
  Object.assign(globalThis, { window: { localStorage: page.localStorage, dispatchEvent: () => true }, document: { documentElement: page.root } });
  try {
    assert.equal(readPowerSave(), false);
    applyPowerSave();
    assert.equal(page.attrs.size, 0);
    savePowerSave(true);
    assert.deepEqual(page.stored, { float_color_scheme_v1: "dark", [POWER_SAVE_KEY]: "1" });
    assert.ok(page.attrs.has("data-power-save"));
    savePowerSave(false);
    assert.deepEqual(page.stored, { float_color_scheme_v1: "dark" });
    assert.equal(page.attrs.size, 0);
  } finally {
    Object.assign(globalThis, saved);
  }
});

test("省電模式：開頁那段跟之後讀的一致", () => {
  for (const value of ["1", null]) {
    const page = fakePage(value ? { [POWER_SAVE_KEY]: value } : {});
    new Function("localStorage", "document", POWER_SAVE_BOOT_SCRIPT)(page.localStorage, { documentElement: page.root });
    assert.equal(page.attrs.has("data-power-save"), value === "1");
  }
});

test("省電模式：樣式都要有開關標記，平常的畫面不受影響", () => {
  for (const file of ["power-save.css", "power-save-surfaces.css"]) {
    const css = readFileSync(`styles/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const heads = css.split("{").slice(0, -1).map(part => part.split("}").pop()!.trim()).filter(head => head && !head.startsWith("@"));
    assert.ok(heads.length > 3);
    for (const head of heads) assert.match(head, /\[data-power-save\]/, head);
  }
});
