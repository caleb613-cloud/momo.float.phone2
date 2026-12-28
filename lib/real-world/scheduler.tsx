"use client";

// lib/real-world/scheduler.tsx — 打開 Float、從背景回來時一定重新定位一次（有開才會；還沒授權可以跳詢問，見 locateOnForeground），
// 畫面可見時每 30 分鐘再更新一次（不跳詢問）。每次都接著更新天氣快取。聊天每一輪另外由 locationForTurn 重新定位。
import { useEffect } from "react";
import { refreshRealWorldWeather } from "./weather";
import { fillZoneCities, locatedWeatherCity, locateOnForeground, refreshUserLocation } from "./location";
import { loadRealWorldSettings } from "./types";
import { autoImportWeatherAppOnce } from "./migration";

/** 天氣最多等定位這麼久；晚到的定位換了城市再更新一次 */
const WEATHER_WAIT_MS = 8000;

/** 有開定位就先定位（天氣可能要跟著城市），再更新天氣。 */
export async function refreshLocationAndWeather(foreground: boolean): Promise<void> {
  autoImportWeatherAppOnce();
  const cityNow = () => locatedWeatherCity(loadRealWorldSettings());
  const locating = loadRealWorldSettings().location.enabled
    ? (foreground ? locateOnForeground() : refreshUserLocation({ background: true })).catch(() => null)
    : Promise.resolve(null);
  await Promise.race([locating, new Promise(resolve => { setTimeout(resolve, WEATHER_WAIT_MS); })]);
  const city = cityNow();
  await refreshRealWorldWeather().catch(() => { /* 靜默 */ });
  await locating;
  await fillZoneCities().catch(() => { /* 晚點再試 */ });
  if (cityNow() !== city) await refreshRealWorldWeather().catch(() => { /* 靜默 */ });
}

export function RealWorldWeatherScheduler(): null {
  useEffect(() => {
    const visible = () => document.visibilityState !== "hidden";
    const onForeground = () => { if (visible()) void refreshLocationAndWeather(true); };
    onForeground();
    document.addEventListener("visibilitychange", onForeground);
    window.addEventListener("pageshow", onForeground);
    const timer = window.setInterval(() => { if (visible()) void refreshLocationAndWeather(false); }, 30 * 60 * 1000);
    return () => {
      document.removeEventListener("visibilitychange", onForeground);
      window.removeEventListener("pageshow", onForeground);
      window.clearInterval(timer);
    };
  }, []);
  return null;
}
