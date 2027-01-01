// 介面驗收時代替外面的服務：全部回假資料，不打真的 API、不花錢。
const now = () => new Date().toISOString();
const list = (n, make) => Array.from({ length: n }, (_, i) => make(i + 1));
const common = () => ({ createdAt: now(), updatedAt: now() });
const game = i => ({ id: `hg${i}`, title: `共享遊戲${i}`, codeName: "GAME", subtitle: "副標題", synopsis: "一段介紹的文字，說明這個遊戲怎麼玩。", playNote: "玩法", coverImage: "", tags: ["文字", "雙人"], authorId: "x", authorName: "作者", authorAvatar: "", source: "community", version: 1, roleSlots: [], pickerHtml: "<p>選人</p>", gameHtml: "<p>遊戲</p>", allowExternalControl: false, purchaseCount: 12, rating: 4.5, likeCount: 23, favoriteCount: 4, commentCount: 2, ...common() });
const app = i => ({ id: `mk${i}`, appId: `m.app.${i}`, name: `市場應用${i}`, version: "1.0.0", changelog: "修正", authorId: "x", authorName: "作者", description: "一段介紹的文字。", permissions: ["app.data.read"], manifest: { id: `m.app.${i}`, name: `市場應用${i}`, version: "1.0.0", entry: "index.html", permissions: [] }, packageUrl: "https://example.com/a.zip", packagePath: "a", packageKind: "html", packageSize: 1234, reviewStatus: "approved", installCount: 23, likeCount: 4, ...common() });
const mix = (i, type) => ({ id: `hm${i}`, type, kind: "character", name: `線上酒材${i}`, hook: "一句介紹", cover: "", tags: ["安靜"], authorId: "x", authorName: "作者", authorAvatar: "", intro: "介紹", charName: "角色", partNames: ["角色卡", "風味"], parts: [], likeCount: 3, saveCount: 4, useCount: 4, pourCount: 4, favoriteCount: 1, commentCount: 0, ...common() });
const HUB = ["預設", "預設", "預設", "世界書", "世界書", "角色卡"];
const hub = () => ({ schema: "ai_phone_share_index", schemaVersion: 1, generatedAt: now(), folders: [...new Set(HUB)].map(name => ({ name, count: HUB.filter(x => x === name).length })), entries: HUB.map((folder, i) => ({ folder, name: `分享的資源 ${i}`, type: i % 2 ? "file" : "dir", path: `x/${i}`, files: [`x/${i}/a.json`], images: [], description: "一段說明文字，看看列表怎麼排。", author: "投稿人", updatedAt: now() })) });

/** 回 undefined＝讓它照常走（自己的網頁檔案）；null＝擋掉 */
function reply(url) {
  const path = url.pathname;
  if (url.hostname === "127.0.0.1") return { choices: [{ message: { role: "assistant", content: "好。" }, finish_reason: "stop" }] };
  if (/_index\.json$/.test(path)) return hub();
  if (url.hostname === "api.github.com") return "a".repeat(40);
  if (url.hostname !== "localhost") return null;
  if (!path.startsWith("/api/")) return undefined;
  if (path === "/api/threads") return { profile: { id: "1", username: "qa_user" }, posts: list(2, i => ({ id: String(i), text: "今天的雨下得很慢。", timestamp: "2026-12-30T10:00:00+0000", media_type: "TEXT_POST", permalink: "https://www.threads.net/@x/post/1" })) };
  if (path === "/api/hot-news") return { updatedAt: now(), items: list(8, i => ({ title: `這是一則測試用的新聞標題，長度會換行 ${i}`, description: "摘要的文字放在這裡，看看換行之後的間距。", link: "https://example.com", source: "a", sourceName: "測試社", pubDate: now(), multiSource: i % 3 === 0 })) };
  if (path.startsWith("/api/game-hall/state")) return { ok: true, likedIds: [], favoriteIds: [] };
  if (path.startsWith("/api/game-hall/comments")) return { ok: true, comments: [{ id: "c1", gameId: "hg1", authorId: "y", authorName: "留言的人", authorAvatar: "", content: "很好玩", createdAt: now() }] };
  if (path.startsWith("/api/game-hall")) return { ok: true, games: url.searchParams.get("installed") ? [] : list(3, game), game: game(1) };
  if (path.startsWith("/api/app-market")) return { ok: true, apps: list(3, app), app: app(1) };
  if (path.startsWith("/api/mixology")) { const type = url.searchParams.get("type"); return { ok: true, entries: list(3, i => mix(i, type)), entry: mix(1, type), comments: [] }; }
  if (path === "/api/line") return { ok: true, configured: { secret: true, token: true, supabase: true }, queuePending: 0, ownerLocked: false };
  return { ok: false, error: "驗收環境沒有這個服務" };
}
module.exports = { reply };
