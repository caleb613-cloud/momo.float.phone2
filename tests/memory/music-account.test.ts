// 音樂：換帳號、登出之後看不到上一個帳號的東西，慢回來的舊回應不算；收藏、評論不送錯。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as kv from "../../lib/kv-db";
import * as bg from "../../lib/music-bg";
import * as cover from "../../lib/cover-color";
import * as lyrics from "../../lib/music-lyrics";
import { mountFile } from "./helpers/mount-file";

const APP = "components/music/music-app.tsx";
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const later = <T>() => { let done!: (value: T) => void; const wait = new Promise<T>(resolve => { done = resolve; }); return { wait, done }; };
const song = (id: number) => ({ id, name: `測試${id}`, artists: "甲", album: "範例", duration: 60_000 });
const list = (id: number) => ({ id, name: `歌單${id}`, trackCount: 1, coverUrl: "", creator: "" });
type Api = Record<string, unknown>;
type Els = Array<{ type: unknown; props: Record<string, any> }>;
const byClass = (els: Els, name: string) => els.find(el => el.props.className === name)?.props;
const words = (node: any): string => Array.isArray(node) ? node.map(words).join("") : node?.props ? words(node.props.children) : typeof node === "string" ? node : "";
const press = (els: Els, label: string) => els.find(el => el.type === "button" && (words(el) === label || el.props["aria-label"] === label))!.props.onClick();

/** 設定存在這裡；登入資料也是 */
const store = { baseUrl: "https://one.test", cookie: "" };
const service = (api: Api = {}): Api => ({
  isNeteaseConfigured: () => true, loadMusicApiConfig: () => ({ baseUrl: store.baseUrl, enabled: true }), saveMusicApiConfig: (next: { baseUrl: string }) => { store.baseUrl = next.baseUrl; },
  saveNeteaseCookie: (cookie: string) => { store.cookie = cookie; }, clearNeteaseCookie: () => { store.cookie = ""; }, checkLoginStatus: async () => ({ loggedIn: false }),
  getUserPlaylists: async () => [], getQrKey: async () => "key", getQrImage: async () => "data:,", getUserRecordWithCounts: async () => [], getUserDetail: async () => null,
  getRecentSongs: async () => [], getDjSublist: async () => [], getAlbumSublist: async () => [], getUserEvents: async () => [], ...api,
});
const mount = (name: string, api: Api = {}, globals: Record<string, unknown> = {}) => mountFile(APP, name, {
  "@/lib/kv-db": kv, "@/lib/music-service": service(api), "@/lib/music-context": { useMusicControls: () => ({ currentTrack: null, queue: [] }) },
  "@/lib/music-storage": { loadAllTracks: async () => [] }, "@/lib/music-bg": bg,
  "@/lib/theme-storage": { readThemeProfile: () => ({ cssOverrides: "" }) },
}, globals);
const mine = (api: Api = {}) => { const ui = mount("MineTab", api), props = { player: {}, playlists: [], loading: false, formatTime: String }; ui.render(props); return { ...ui, draw: () => ui.render(props) }; };
function settings(api: Api = {}) {
  const timers = new Map<number, () => unknown>(), saved: unknown[] = []; let id = 0;
  const ui = mount("MusicSettingsTab", api, { setInterval: (run: () => unknown) => { timers.set(++id, run); return id; }, clearInterval: (n: number) => { timers.delete(n); } });
  const draw = () => ui.render({ onSaved: (changed: unknown) => saved.push(changed), onBack() {} }); draw();
  return { ...ui, draw, timers, saved, press: (label: string) => press(draw(), label), poll: () => [...timers.values()][0]() };
}
test.beforeEach(() => { store.baseUrl = "https://one.test"; store.cookie = ""; for (const key of kv.kvKeysWithPrefix("music-")) kv.kvRemove(key); });

/** 上一個帳號看過「我的」，暫存都寫好了 */
async function before() {
  const page = mine({ getUserDetail: async () => ({ nickname: "原帳號" }), getRecentSongs: async () => [song(79)] });
  await tick(); assert.equal(byClass(page.draw(), "music-mine-name")!.children, "原帳號"); page.leave();
  kv.kvSet("music-recommend-daily", JSON.stringify({ data: [song(5)] })); kv.kvSet("music-recommend-toplists", JSON.stringify({ data: [] }));
}
const clean = () => {
  const page = mine().draw();
  assert.equal(byClass(page, "music-mine-name")!.children, "未登入"); assert.ok(!page.some(el => el.props.song?.id === 79));
  assert.equal(kv.kvGet("music-recommend-daily"), null); assert.ok(kv.kvGet("music-recommend-toplists"), "大家都一樣的排行榜留著");
};

test("MS71 72 登出：暱稱、最近播放、每日推薦都不留給下一個人", async () => {
  await before();
  const ui = settings({ checkLoginStatus: async () => ({ loggedIn: true, nickname: "原帳號" }) }); await tick();
  ui.press("退出登入"); assert.deepEqual(ui.saved, [true]); clean();
});

test("換另一個帳號登入、換伺服器也一樣；只按儲存、什麼都沒改的不清", async () => {
  await before();
  const same = settings(); same.press("儲存"); assert.deepEqual(same.saved, [false]);
  assert.equal(byClass(mine().draw(), "music-mine-name")!.children, "原帳號");
  const login = settings({ checkQrStatus: async () => ({ code: 803, cookie: "新" }) }); await login.press("掃碼登入"); await login.poll();
  assert.deepEqual(login.saved, [true]); clean();
  await before();
  const server = settings(); byClass(server.draw(), "music-settings-input")!.onChange({ target: { value: "https://two.test" } }); server.press("儲存");
  assert.deepEqual(server.saved, [true]); clean();
});

test("MS78 兩次查詢重疊：登出之後，前一次晚到的授權不寫回來", async () => {
  const slow = later<object>(); let n = 0;
  const ui = settings({ checkQrStatus: () => ++n === 1 ? slow.wait : Promise.resolve({ code: 803, cookie: "舊" }) });
  await ui.press("掃碼登入"); const first = ui.poll(); await ui.poll(); assert.equal(store.cookie, "舊");
  ui.press("退出登入"); slow.done({ code: 803, cookie: "舊" }); await first;
  assert.equal(store.cookie, ""); assert.deepEqual(ui.saved, [true, true]);
});

test("MS77 關掉設定之後才回來的授權不算；取碼途中關掉、連按兩次都不留下計時器", async () => {
  const slow = later<object>(), ui = settings({ checkQrStatus: () => slow.wait });
  await ui.press("掃碼登入"); const poll = ui.poll(); ui.leave(); slow.done({ code: 803, cookie: "舊" }); await poll;
  assert.equal(store.cookie, ""); assert.deepEqual(ui.saved, []);
  const key = later<string>(), left = settings({ getQrKey: () => key.wait }), start = left.press("掃碼登入"); left.leave(); key.done("key"); await start; assert.equal(left.timers.size, 0);
  const again = later<string>(), twice = settings({ getQrKey: () => again.wait }), runs = [twice.press("掃碼登入"), twice.press("掃碼登入")]; again.done("key"); await Promise.all(runs); assert.equal(twice.timers.size, 1);
});

test("MS55 56 換帳號：開著的每日推薦收起來，舊帳號慢回來的歌單不蓋掉新的，離開後也不寫暫存", async () => {
  const slow = later<object[]>(); let n = 0;
  const ui = mount("MusicApp", { getUserPlaylists: () => ++n === 1 ? slow.wait : Promise.resolve([list(8)]) });
  const draw = () => ui.render({ onClose() {} }), has = (key: string) => draw().find(el => key in el.props)?.props;
  draw(); const home = draw().find(el => "onOpenDaily" in el.props)!; home.props.onOpenDaily([song(1)]); assert.ok(has("songs"));
  press(draw(), "設定"); has("onSaved")!.onSaved(true);
  assert.equal(has("songs"), undefined);
  assert.equal(n, 2, "跟以前一樣只重讀一次"); await tick(); slow.done([list(7)]); await tick();
  assert.deepEqual(JSON.parse(kv.kvGet("music-playlists-cache")!).map((item: { id: number }) => item.id), [8]);
  press(draw(), "我的"); assert.deepEqual(has("playlists")!.playlists.map((item: { id: number }) => item.id), [8]);
  const late = later<object[]>(), gone = mount("MusicApp", { getUserPlaylists: () => late.wait }); gone.render({ onClose() {} }); gone.leave(); late.done([list(9)]); await tick();
  assert.deepEqual(JSON.parse(kv.kvGet("music-playlists-cache")!).map((item: { id: number }) => item.id), [8]);
});

test("MS32 選歌單時換歌了：收藏的還是按喜歡的那一首", async () => {
  const added: unknown[] = [], player: Record<string, unknown> = { currentTrack: { id: "netease_1", title: "甲" }, queue: [], playMode: "sequence", isPlaying: false, currentTime: 0, duration: 0, volume: 1 };
  const ui = mountFile("components/music/music-player.tsx", "MusicPlayer", {
    "@/lib/music-context": { useMusicPlayer: () => player, useMusicControls: () => player, useMusicProgress: () => player, useMusicTime: () => player },
    "@/lib/music-service": { isNeteaseConfigured: () => true, getUserPlaylists: async () => [list(3)], getSongCommentPage: async () => ({ total: 0 }), getTrackPlaylistId: () => null, recordTrackPlaylist: (id: number, to: number) => added.push(["記", id, to]), addTracksToPlaylist: async (to: number, ids: number[]) => { added.push([to, ids]); return { ok: true, message: "" }; } },
    "@/lib/music-bg": bg, "@/lib/music-lyrics": lyrics, "@/lib/cover-color": { ...cover, extractCoverPalette: async () => cover.DEFAULT_COVER_PALETTE },
  });
  ui.render(); await tick(); const like = ui.render().find(el => el.props.className === "mp-social-btn")!; await like.props.onClick(); await tick();
  player.currentTrack = { id: "netease_2", title: "乙" }; ui.render();
  await byClass(ui.render(), "music-playlist-picker-item")!.onClick();
  assert.deepEqual(added, [[3, [1]], ["記", 1, 3]]); assert.equal(byClass(ui.render(), "music-playlist-picker"), undefined);
});

test("MS46 注音選字按 Enter 不送出評論；選好再按才送", async () => {
  const sent: string[] = [];
  const ui = mountFile("components/music/music-comments.tsx", "MusicCommentsPage", { "@/lib/music-service": { getSongCommentPage: async () => ({ hotComments: [], comments: [], total: 0, hasMore: false }), postSongComment: async (_: number, text: string) => { sent.push(text); return { ok: true, message: "" }; } } });
  const field = () => byClass(ui.render({ songId: 1 }), "mcmt-input")!;
  field(); await tick(); field().onChange({ target: { value: "字" } });
  field().onKeyDown({ key: "Enter", nativeEvent: { isComposing: true } }); await tick(); assert.deepEqual(sent, []);
  field().onKeyDown({ key: "Enter", nativeEvent: { isComposing: false } }); await tick(); assert.deepEqual(sent, ["字"]);
});
