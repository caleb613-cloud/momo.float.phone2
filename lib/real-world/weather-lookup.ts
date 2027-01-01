// lib/real-world/weather-lookup.ts — 角色想用網頁搜尋查天氣時先看這裡：
// 手上已經有那個地方的天氣就直接給，不連網；虛擬地名網路上沒有，不拿去搜。其他城市照常搜尋。只讀快取。
import { loadCharacters } from "@/lib/character-storage";
import { homeWeatherCity, locatedWeatherCity, locationVisibleTo, userPlaceLabel } from "./location";
import { weatherText } from "./prompt";
import { loadRealWorldSettings } from "./types";
import { readWeatherCache } from "./weather";

const ABOUT_WEATHER = /天氣|氣溫|溫度|降雨|下雨|會不會雨|氣象|颱風|weather|forecast/i;
/** 拿掉之後什麼都不剩，就是沒寫哪裡 */
const FILLER = /天氣|氣溫|溫度|降雨機率|降雨|下雨|會不會雨?|氣象|預報|weather|forecast|today|tomorrow|今天|今晚|今日|明天|明日|後天|現在|目前|最近|這週|本週|週末|早上|下午|晚上|幾度|如何|怎麼樣|怎樣|嗎|的|[\d\s月日號\/.,，。？?年-]/gi;
const loose = (name: string) => name.trim().toLowerCase().replace(/臺/g, "台").replace(/(市|縣|區)$/, "");

/** 不用搜尋時，要回給角色的話；要照常搜尋回 null */
export function weatherInsteadOfSearch(query: string, characterId: string | undefined): string | null {
  if (!ABOUT_WEATHER.test(query)) return null;
  const s = loadRealWorldSettings(), ch = characterId ? s.characters[characterId] : undefined, asked = query.toLowerCase().replace(/臺/g, "台");
  const names = (name: string | undefined) => { const key = loose(name ?? ""); return key.length >= 2 && asked.includes(key); };
  const mineVirtual = names(ch?.virtualName), hersVirtual = names(s.user.virtualName);
  const herCity = characterId && locationVisibleTo(s, characterId) ? locatedWeatherCity(s) || homeWeatherCity(s) : s.user.city.trim();
  const nowhere = !query.replace(FILLER, "");
  const mine = mineVirtual || names(ch?.city), hers = hersVirtual || names(herCity) || nowhere;
  if (!mine && !hers) return null;
  const lines: string[] = [];
  if (s.weatherEnabled) {
    if (mine && ch?.city && ch.worldView !== "ai_self") lines.push(weatherText(ch.virtualName || (ch.worldView === "parallel" ? "" : ch.city), "你這邊", readWeatherCache(ch.city), loadCharacters().find(item => item.id === characterId)?.timeZone));
    if (hers && herCity) lines.push(weatherText(userPlaceLabel(s), "對方那邊", readWeatherCache(herCity), s.user.timeZone));
  }
  const known = lines.filter(Boolean);
  if (known.length) return `天氣不用搜尋，你本來就知道：\n${known.join("\n")}\n只講這裡有寫的；沒寫到的日子就說還不確定，禁止自己補數字。`;
  if (!mineVirtual && !hersVirtual) return null;
  return `「${mineVirtual ? ch!.virtualName.trim() : s.user.virtualName.trim()}」是${mineVirtual ? "你" : "對方"}那邊的地方，網路上查不到。現在沒有那裡的天氣資料：照平常聊天帶過，禁止寫氣溫、降雨機率這些數字，禁止說自己去查了。`;
}
