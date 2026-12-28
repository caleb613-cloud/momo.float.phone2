import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getEnabledInternalCapabilities, getInternalCapability, loadInternalCapabilities, MEMORY_WRITE_CAPABILITY_ID, saveInternalCapabilities } from "../../lib/internal-capability-storage";

test("聊天時當場記住：搬家不改代號和現在的模式；記憶設定改的就是聊天讀的那一份；工具箱不再列", () => {
  assert.equal(MEMORY_WRITE_CAPABILITY_ID, "memory_write");
  const set = (mode: "off" | "confirm" | "auto") => saveInternalCapabilities(loadInternalCapabilities().map(item => item.id === MEMORY_WRITE_CAPABILITY_ID ? { ...item, mode, enabled: mode !== "off" } : item));
  const sent = () => getEnabledInternalCapabilities("chat").some(item => item.id === MEMORY_WRITE_CAPABILITY_ID);
  set("confirm"); assert.equal(sent(), true); assert.equal(getInternalCapability(MEMORY_WRITE_CAPABILITY_ID)?.mode, "confirm");
  set("off"); assert.equal(sent(), false);
  assert.match(readFileSync("components/settings/toolbox-settings.tsx", "utf8"), /item\.id !== MEMORY_WRITE_CAPABILITY_ID/);
});
