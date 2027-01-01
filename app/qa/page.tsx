"use client";
// 暫時的量測頁，只在預覽分支，不進 main。
import { useEffect, useRef, useState } from "react";
import { hydrateKvDb, kvGet, kvSet } from "@/lib/kv-db";
import { createCharacter, loadCharacters, saveCharacters } from "@/lib/character-storage";
import * as settings from "@/lib/settings-storage";
import * as tools from "@/lib/tool-storage";
import { addLineBot } from "@/lib/line-storage";
import { addWeixinBot } from "@/lib/weixin-storage";
import { saveChatScreenEffectRules } from "@/lib/chat-screen-effects";
import { createWorldBookGroup, saveWorldBookGroups } from "@/lib/worldbook-groups";
import { loadChatSessions, saveChatSessions, pushChatMessage } from "@/lib/chat-storage";

/* eslint-disable @typescript-eslint/no-explicit-any */
async function seed() {
  await hydrateKvDb();
  const long = "名字很長很長的測試角色放不放得下";
  const a = createCharacter({ name: "測試甲", persona: "測試用", personality: "安靜" } as never), b = createCharacter({ name: long, persona: "測試用" } as never);
  saveCharacters([...loadCharacters(), a, b]);
  const g1 = createWorldBookGroup("名字很長很長的測試分組放不放得下"), g2 = createWorldBookGroup("短");
  saveWorldBookGroups([g1, { ...g2, enabled: false }]);
  settings.saveWorldBooks(["測試書一", "名字很長很長的測試書放不放得下這一排", "測試書三"].map((n, i) => ({ ...settings.createWorldBook(n), ...(i < 2 ? { groupId: g1.id } : {}) }) as never));
  settings.saveApiConfigs(["測試模型一", "名字很長很長的測試模型設定"].map((name, i) => ({ id: "qa" + i, name, provider: "openai", apiKey: "x", baseUrl: "https://example.invalid/v1", defaultModel: "test", enableImageRecognition: false, enableImageGeneration: false }) as never));
  settings.saveRegexes([settings.createRegexGroup("測試正則"), settings.createRegexGroup("測試正則二")]);
  for (const [name, id] of [["測試 Bot", a.id], [long, b.id]]) { addLineBot({ characterId: id, channelAccessToken: "x", enabled: false, nickname: name }); addWeixinBot({ characterId: id, botToken: "x", enabled: false, nickname: name }); }
  saveChatScreenEffectRules([{ id: "r1", keyword: "生日快樂", emojis: "🎂", enabled: true }, { id: "r2", keyword: "很長很長的觸發詞放不放得下", emojis: "🎉", enabled: false }]);
  const rp = tools.createRestToolPackage("測試工具包"), cp = tools.createCompositeToolPackage("名字很長很長的組合套件放不放得下");
  tools.saveRestToolPackages([...tools.loadRestToolPackages(), rp]); tools.saveRestTools([...tools.loadRestTools(), tools.createRestTool("測試工具", rp.id), tools.createRestTool("單獨工具")]);
  tools.saveCompositeToolPackages([...tools.loadCompositeToolPackages(), cp]); tools.saveCompositeTools([...tools.loadCompositeTools(), tools.createCompositeTool("組合工具", cp.id)]);
  tools.saveMcpServers([...tools.loadMcpServers(), tools.createMcpServer("測試伺服器", "https://example.invalid/mcp")]);
  const iso = new Date().toISOString();
  saveChatSessions([...loadChatSessions(), { id: "qa_a", contactId: a.id, unreadCount: 3, updatedAt: iso, isPinned: false }, { id: "qa_b", contactId: b.id, unreadCount: 12, updatedAt: iso, isPinned: true }] as never);
  for (const [role, content] of [["assistant", "早點睡。"], ["user", "你睡了嗎"]]) { pushChatMessage({ sessionId: "qa_a", role, content } as never); pushChatMessage({ sessionId: "qa_b", role, content } as never); }
  await new Promise(r => setTimeout(r, 1500));
  return "seeded";
}

function helpers(win: any) {
  const doc: Document = win.document, vw = win.innerWidth, vh = win.innerHeight;
  const ctx = doc.createElement("canvas").getContext("2d")!;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
  const seen = (el: Element) => { const r = el.getBoundingClientRect(); if (r.width < 4 || r.height < 4 || r.right < 1 || r.left > vw - 1 || r.bottom < 1 || r.top > vh - 1) return false; for (let e: Element | null = el; e; e = e.parentElement) { const s = win.getComputedStyle(e); if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) < .05) return false; } return true; };
  const label = (el: Element) => (el.getAttribute("aria-label") || (el as HTMLElement).innerText || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 24);
  const all = (sel = "button,[role=button],[role=tab],[role=switch],a", root: ParentNode = doc) => [...root.querySelectorAll(sel)].filter(seen);
  const ls = (root?: ParentNode) => all(undefined, root).map(e => { const r = e.getBoundingClientRect(); return `${label(e) || "?"} .${String(e.className).split(" ")[0]} ${r1(r.left)},${r1(r.top)} ${r1(r.width)}x${r1(r.height)}`; }).join("\n");
  const tap = async (text: string, nth = 0, sel?: string) => { const hits = [...doc.querySelectorAll(sel ?? "button,[role=button],[role=tab],[role=switch],a,label,summary")].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && (label(e) === text || (e as HTMLElement).innerText?.trim() === text); }); const soft = hits.length ? hits : [...doc.querySelectorAll("button,[role=button],a,div,span")].filter(e => e.getBoundingClientRect().width > 0 && (e as HTMLElement).innerText?.trim().startsWith(text)).sort((x, y) => (x as HTMLElement).innerText.length - (y as HTMLElement).innerText.length); const el = soft[nth] as HTMLElement; if (!el) return `沒有「${text}」`; el.scrollIntoView({ block: "center" }); el.click(); await sleep(700); return `按了 ${label(el)}`; };
  /** 看得到的墨：文字用字型實際量到的上下緣，圖示用線條外框 */
  const ink = (el: Element) => {
    const box = { l: 1e9, r: -1e9, t: 1e9, b: -1e9, kinds: new Set<string>() };
    const add = (l: number, r: number, t: number, b: number, k: string) => { box.l = Math.min(box.l, l); box.r = Math.max(box.r, r); box.t = Math.min(box.t, t); box.b = Math.max(box.b, b); box.kinds.add(k); };
    const walk = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const text = n.textContent ?? ""; if (!text.trim() || !seen(n.parentElement!)) continue;
      const s = win.getComputedStyle(n.parentElement!); ctx.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      const range = doc.createRange(); range.selectNodeContents(n); const ls = parseFloat(s.letterSpacing) || 0;
      const m = ctx.measureText(/[\u4e00-\u9fff]/.test(text) ? "國" : /[a-z0-9]/i.test(text) ? "H" : text.trim());
      for (const r of range.getClientRects()) { if (r.width < 1) continue; const base = r.top + (r.height - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxAscent; add(r.left, r.right - ls, base - m.actualBoundingBoxAscent, base + m.actualBoundingBoxDescent, "字"); }
    }
    for (const svg of el.querySelectorAll("svg")) { if (!seen(svg)) continue; for (const c of svg.querySelectorAll("path,line,circle,rect,polyline,polygon,ellipse")) { const r = c.getBoundingClientRect(); if (r.width || r.height) add(r.left, r.right, r.top, r.bottom, "圖:" + (String(svg.getAttribute("class")).match(/lucide-([\w-]+)/)?.[1] ?? "svg")); } }
    return box.r < box.l ? null : box;
  };
  const measure = (limit = 1, root: ParentNode = doc) => {
    const out: string[] = []; let n = 0;
    for (const el of all("button,[role=button],[role=tab],a,[class*=badge],[class*=pill],[class*=chip],[class*=tag]", root)) {
      const i = ink(el); if (!i) continue; n++;
      const s = win.getComputedStyle(el), r = el.getBoundingClientRect();
      const dx = (i.l + i.r) / 2 - (r.left + r.right) / 2, dy = (i.t + i.b) / 2 - (r.top + r.bottom) / 2;
      const mid = s.justifyContent === "center" || s.placeItems.includes("center") || s.justifyItems === "center" || (s.display.includes("block") && s.textAlign === "center") || r.width <= 50;
      const face = s.backgroundColor !== "rgba(0, 0, 0, 0)" || s.backgroundImage !== "none" || parseFloat(s.borderTopWidth) > 0;
      if ((mid && Math.abs(dx) > limit) || Math.abs(dy) > limit) out.push(`${label(el) || "?"} | .${String(el.className).split(/\s+/).slice(0, 3).join(".")} | ${r1(r.width)}x${r1(r.height)} | 橫${mid ? r1(dx) : "-"} 直${r1(dy)} | ${[...i.kinds].join("+")}${face ? " | 有底" : ""}`);
    }
    return `量 ${n} 顆，偏的 ${out.length}\n` + out.join("\n");
  };
  const wide = () => [...doc.querySelectorAll("body *")].filter(e => seen(e) && e.getBoundingClientRect().right > vw + 1 && e.children.length === 0).slice(0, 12).map(e => `${label(e)} .${String((e as any).className?.baseVal ?? e.className).split(" ")[0]} 右緣${r1(e.getBoundingClientRect().right)}`).join("\n") || "沒有超出";
  return { doc, win, vw, vh, sleep, seen, label, all, ls, tap, ink, measure, wide, r1 };
}

export default function QaPage() {
  const frame = useRef<HTMLIFrameElement>(null);
  const [code, setCode] = useState(""), [out, setOut] = useState("等"), [w, setW] = useState(390);
  useEffect(() => { void hydrateKvDb().then(() => setOut("好")); }, []);
  const run = async () => {
    setOut("跑"); const win = frame.current!.contentWindow as any;
    try { const h = { ...helpers(win), seed, setW, kvGet, kvSet, reload: async () => { win.location.reload(); await new Promise(r => setTimeout(r, 6000)); return "重開"; }, open: async () => { frame.current!.src = "/"; await new Promise(r => setTimeout(r, 7000)); return "開了"; } };
      const v = await new Function(...Object.keys(h), `return (async()=>{${code}})()`)(...Object.values(h)); setOut("完：" + (typeof v === "string" ? v : JSON.stringify(v, null, 1))); } catch (e) { setOut("錯：" + String(e)); }
  };
  return <div style={{ display: "flex", gap: 12, height: "100vh", overflow: "hidden", fontFamily: "sans-serif", fontSize: 12 }}>
    <iframe ref={frame} title="app" style={{ width: w, height: 844, border: 0, flex: "none" }} />
    <div style={{ flex: 1, overflow: "auto" }}><textarea aria-label="code" value={code} onChange={e => setCode(e.target.value)} style={{ width: "100%", height: 120 }} /><button onClick={() => void run()}>run</button><pre id="out" role="log" aria-label="out">{out}</pre></div>
  </div>;
}
