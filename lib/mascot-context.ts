// lib/mascot-context.ts
// Global mascot page context — sync read/write + subscribe (same pattern as mascot-state.ts).

import type { MascotCardFields } from "./mascot-tools";

export type MascotPageContext = {
  page: string;       // "character" | "worldbook" | "regex" | "preset" | "chat" | "vn" | "desktop"
  mode: string;       // "idle" | "viewing" | "editing" | "chatting"
  label: string;      // e.g. "角色編輯 · 葉思恆"
  /** 給模型看的頁名：畫面上的 label 含還沒儲存的字時才給，沒給就用 label */
  modelLabel?: string;
  fields: Record<string, string>;  // current editable field values
};

/** 有還沒儲存的改動時才登記；每次開始編輯是新的一個，內容等使用者按了才讀 */
export type MascotUnsavedCard = { read: () => MascotCardFields };

const DEFAULT_CONTEXT: MascotPageContext = {
  page: "desktop",
  mode: "idle",
  label: "桌面",
  fields: {},
};

let _ctx: MascotPageContext = { ...DEFAULT_CONTEXT };
const _listeners = new Set<() => void>();

function notify() { _listeners.forEach((fn) => fn()); }

export function getMascotContext(): MascotPageContext { return _ctx; }

export function setMascotContext(ctx: MascotPageContext) {
  _ctx = ctx;
  notify();
}

let _unsavedCard: MascotUnsavedCard | null = null;

export function getMascotUnsavedCard(): MascotUnsavedCard | null { return _unsavedCard; }

export function setMascotUnsavedCard(card: MascotUnsavedCard | null) {
  if (_unsavedCard === card) return;
  _unsavedCard = card;
  notify();
}

export function subscribeMascotContext(fn: () => void) {
  _listeners.add(fn);
  return () => { _listeners.delete(fn); };
}
