// 省電模式：這台裝置的偏好，預設關。只停畫面上的動畫和毛玻璃，不改使用者原本的動效、模糊設定，
// 也不碰背景保活、主動訊息、推送和輪詢。標記掛在 <html data-power-save>。
import { useSyncExternalStore } from "react";
import { POWER_SAVE_KEY } from "./power-save-boot";

const EVENT = "float-power-save-changed";

export function readPowerSave(): boolean {
  try {
    return window.localStorage.getItem(POWER_SAVE_KEY) === "1";
  } catch {
    return false;
  }
}

/** 現在畫面是不是省電模式（只看標記，給畫動畫的地方用） */
export function isPowerSaving(): boolean {
  return typeof document !== "undefined" && document.documentElement.hasAttribute("data-power-save");
}

export function applyPowerSave(root: HTMLElement = document.documentElement): void {
  root.toggleAttribute("data-power-save", readPowerSave());
}

export function savePowerSave(on: boolean): boolean {
  try {
    if (on) window.localStorage.setItem("float_power_save_v1", "1");
    else window.localStorage.removeItem("float_power_save_v1");
  } catch {
    return false;
  }
  applyPowerSave();
  window.dispatchEvent(new Event(EVENT));
  return true;
}

function subscribe(onChange: () => void): () => void {
  const other = (event: StorageEvent) => {
    if (event.key !== POWER_SAVE_KEY && event.key !== null) return;
    applyPowerSave();
    onChange();
  };
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", other);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", other);
  };
}

export function usePowerSave(): boolean {
  return useSyncExternalStore(subscribe, readPowerSave, () => false);
}
