// 音樂：只播最後點的那首、停了就不再響；沒播成照實說、不留紀錄；佇列數量說清楚；喜歡真的存下來；
// 送出評論不清掉下一則；連不上跟真的沒有分得開；登入狀態照最新的。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFileSync } from "node:fs";
import { mountFile } from "./helpers/mount-file";
import * as bg from "../../lib/music-bg";
import * as clip from "../../lib/clip-text";
import * as cover from "../../lib/cover-color";
import * as kv from "../../lib/kv-db";
import * as lyricsLib from "../../lib/music-lyrics";
import * as queueLib from "../../lib/music-queue";

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const later = <T,>() => { let done!: (v: T) => void; const wait = new Promise<T>(resolve => { done = resolve; }); return { wait, done }; };
const local = (id: string, over = {}) => ({ id, title: `歌${id}`, artist: "小滿", duration: 60, liked: false, addedAt: "", ...over });
const online = (n: number, over = {}) => local(`netease_${n}`, over);
const song = (id: number) => ({ id, name: `歌${id}`, artists: "小滿", album: "", duration: 1000 });
const text = (node: unknown): string => Array.isArray(node) ? node.map(text).join("") : node && typeof node === "object" && "props" in node ? text((node as { props: { children: unknown } }).props.children) : node === false || node == null ? "" : String(node);
const press = (els: { type: unknown; props: Record<string, any> }[], label: string) => els.find(el => el.type === "button" && (text(el.props.children) === label || el.props.title === label))!.props.onClick();
const byClass = (els: { props: Record<string, any> }[], name: string) => els.filter(el => String(el.props.className ?? "").split(" ").includes(name)).map(el => el.props);

/** 整個播放器：假的 <audio>、假的音樂服務 */
function provider(service: Record<string, unknown> = {}, storage: Record<string, unknown> = {}) {
    const played: string[] = [], marked: string[] = []; let bridge: any, audio: any;
    const fail = { name: "" };
    class FakeAudio extends EventTarget { src = ""; volume = 1; currentTime = 0; duration = 60; paused = true; constructor() { super(); audio = this; }
        async play() { if (fail.name) throw Object.assign(new Error(), { name: fail.name }); this.paused = false; this.dispatchEvent(new Event("play")); }
        pause() { this.paused = true; this.dispatchEvent(new Event("pause")); } }
    const ui = mountFile("lib/music-context.tsx", "MusicProvider", {
        "./music-storage": { getAudioBlob: async () => new Blob(["a"]), markTrackPlayed: async (id: string) => { marked.push(id); }, ...storage },
        "./music-service": { getNeteasePlayUrl: async (id: number) => `unit:${id}`, getNeteasePlayInfo: async (id: number) => ({ url: `unit:${id}` }), getNeteaseSongDetail: async () => null, getNeteaseLyricsWithTranslation: async () => ({ lyrics: "[00:00]詞", tlyric: "" }), ...service },
        "./kv-db": { kvGet: () => null, kvSet() {}, registerKvMigration() {} }, "./cross-app-timeline": { recordMusicPlay: (t: { id: string }) => played.push(t.id) },
        "./music-control-bridge": { registerMusicControlBridge: (b: unknown) => { bridge = b; } }, "./music-queue": queueLib,
    }, { Audio: FakeAudio, URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} } });
    const draw = () => { ui.render({ children: null }); return ui.render({ children: null }).filter(el => el.type === "Provider").at(-1)!.props.value; };
    draw();
    return { draw, played, marked, fail, bridge: () => { draw(); return bridge; }, audio: () => audio, leave: ui.leave };
}

test("讀檔中按停止、關浮窗都不會再響；依序點兩首只播後點的", async () => {
    const slow = later<Blob>(); let n = 0;
    const p = provider({}, { getAudioBlob: () => ++n === 1 ? slow.wait : Promise.resolve(new Blob(["b"])) });
    p.draw().playTrack(local("甲")); p.draw().playTrack(local("乙")); await tick(); slow.done(new Blob(["a"])); await tick();
    assert.equal(p.draw().currentTrack.id, "乙"); assert.deepEqual(p.played, ["乙"]);
    for (const quit of ["stop", "dismissFloat"]) {
        const wait = later<Blob>(), q = provider({}, { getAudioBlob: () => wait.wait });
        q.draw().playTrack(local("甲")); q.draw()[quit](); wait.done(new Blob(["a"])); await tick();
        assert.equal(q.draw().isPlaying, false); assert.equal(q.audio().paused, true); assert.deepEqual(q.played, []);
    }
});

test("一首播完自動接下一首，不搶她剛點、還在載入的那首", async () => {
    const p = provider(); p.draw().setQueue([local("甲"), local("乙")]); p.draw().playTrack(local("甲")); await tick(); p.draw();
    const turn = queueLib.takePlayTurn(); // 在別的畫面點了一首，還在找網址
    p.audio().dispatchEvent(new Event("ended")); await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(p.draw().currentTrack.id, "乙"); assert.equal(queueLib.playTurnPassed(turn), false);
});

test("真的播出聲才留紀錄；被擋下的照實回報，之後她按播放才記；線上點播也記", async () => {
    const p = provider(); p.fail.name = "NotAllowedError";
    const got = await p.bridge().playTrack(local("甲"));
    assert.equal(got.ok, false); assert.match(got.message, /按一下播放/); assert.deepEqual([p.played, p.marked], [[], []]);
    p.fail.name = ""; p.draw().togglePlay(); await tick(); assert.deepEqual([p.played, p.marked], [["甲"], ["甲"]]);
    p.draw().pause(); p.draw().resume(); await tick(); assert.deepEqual(p.played, ["甲"], "暫停再播不重複記");
    p.draw().playUrl("unit:1", online(1, { lyrics: "" })); await tick(); assert.deepEqual(p.played, ["甲", "netease_1"]);
    const gone = provider({}, { getAudioBlob: async () => null }), missing = await gone.bridge().playTrack(local("丙"));
    assert.equal(missing.ok, false); assert.match(missing.message, /「歌丙」的檔案不在了/);
});

test("佇列滿了說滿了；點播時畫面和存檔都不超過上限，重複的只算一次", async () => {
    const p = provider(); p.draw().setQueue(Array.from({ length: 200 }, (_, i) => local(`q${i}`)));
    const full = await p.bridge().addToQueue([local("新")]);
    assert.equal(full.ok, false); assert.match(full.message, /滿了/);
    await p.bridge().playTrack(local("新")); assert.equal(p.draw().queue.length, 200); assert.equal(p.draw().queue[0].id, "新");
    const twice = await p.bridge().addToQueue([local("a"), local("a")], { replace: true }); assert.match(twice.message, /共 1 首/); assert.equal(twice.ok, true);
});

test("佇列接下一首線上歌：歌詞補上", async () => {
    const p = provider(); p.draw().playUrl("unit:2", online(2)); p.draw(); await tick();
    assert.equal(p.draw().currentTrack.lyrics, "[00:00]詞");
});

test("指定歌手：同名的歌挑那位歌手的；裝置上的不是那位時，網路上有才改播", async () => {
    const service = (tracks: object[], songs: object[] = []) => mountFile("lib/music-service.ts", "x", {
        "./music-storage": { loadAllTracks: async () => tracks }, "./kv-db": { kvGet: (key: string) => /cookie/.test(key) ? null : JSON.stringify({ enabled: true, baseUrl: "https://music.test" }), kvSet() {}, registerKvMigration() {} },
        "./music-api-defaults": { DEFAULT_NETEASE_API_BASE: "https://music.test", isLegacyMusicApiBase: () => false },
    }, { fetch: async (url: string) => new Response(JSON.stringify(url.includes("cloudsearch") ? { result: { songs } } : { data: [{ url: "https://x/1.mp3" }] })) }).out;
    const two = [local("a", { title: "雨", artist: "林澄" }), local("b", { title: "雨", artist: "周遠" })];
    assert.equal((await service(two).findPlayableMatch("雨", "周遠")).result.localTrack.id, "b");
    assert.equal((await service(two).findPlayableMatch("雨")).result.localTrack.id, "a");
    assert.equal((await service([local("c", { title: "雨", artist: "未知歌手" })]).findPlayableMatch("雨", "周遠")).result.localTrack.id, "c");
    assert.equal((await service(two).findPlayableMatch("雨", "許和")).result.localTrack.id, "a", "哪裡都沒有那位歌手：照舊播同名的");
});

function player(service: Record<string, unknown> = {}, over: Record<string, unknown> = {}, storage: Record<string, unknown> = {}) {
    const state: Record<string, any> = { currentTrack: online(1), queue: [], playMode: "sequence", isPlaying: false, currentTime: 0, duration: 0, volume: 1, ...over };
    const map: Record<number, number> = {};
    const ui = mountFile("components/music/music-player.tsx", "MusicPlayer", {
        "@/lib/music-context": { useMusicPlayer: () => state }, "@/lib/music-bg": bg, "@/lib/music-lyrics": lyricsLib, "@/lib/music-queue": queueLib,
        "@/lib/cover-color": { ...cover, extractCoverPalette: async () => cover.DEFAULT_COVER_PALETTE },
        "@/lib/music-storage": { isTrackLiked: async () => false, updateTrackMeta: async () => true, ...storage },
        "@/lib/music-service": { isNeteaseConfigured: () => true, getUserPlaylists: async () => [{ id: 7, name: "收藏", coverUrl: "", trackCount: 1 }], getSongCommentPage: async () => ({ total: 0 }), getTrackPlaylistId: (id: number) => map[id] ?? null, recordTrackPlaylist: (id: number, to: number) => { map[id] = to; }, removeTrackPlaylistRecord: (id: number) => { delete map[id]; }, addTracksToPlaylist: async () => ({ ok: true, message: "" }), ...service },
    });
    const draw = () => { ui.render(); return ui.render(); };
    const heart = () => byClass(draw(), "mp-social-btn")[0], lit = () => "data-liked" in heart();
    return { state, map, draw, heart, lit, open: async () => { await heart().onClick(); await tick(); draw(); }, pick: () => byClass(draw(), "music-playlist-picker-item")[0]?.onClick(), close: () => byClass(draw(), "music-playlist-picker-overlay")[0].onClick() };
}

test("線上的愛心照真的收藏了沒有：沒選、沒成功都不亮，成功的重開還亮，移除沒成功照舊", async () => {
    const p = player(); await p.open(); p.close(); assert.equal(p.lit(), false);
    const bad = player({ addTracksToPlaylist: async () => ({ ok: false, message: "" }) }); await bad.open(); await bad.pick(); assert.equal(bad.lit(), false);
    await p.open(); await p.pick(); assert.equal(p.lit(), true);
    const again = player({ getTrackPlaylistId: (id: number) => p.map[id] ?? null }); assert.equal(again.lit(), true);
    const stay = player({ removeTracksFromPlaylist: async () => ({ ok: false, message: "斷線" }) }); stay.map[1] = 7; stay.state.currentTrack = online(2); stay.draw(); stay.state.currentTrack = online(1); assert.equal(stay.lit(), true);
    await stay.heart().onClick(); assert.equal(stay.map[1], 7); assert.equal(stay.lit(), true);
});

test("選歌單連按只送一次；等的時候替別首開的選單不關掉", async () => {
    const slow = later<object>(); let sent = 0;
    const p = player({ addTracksToPlaylist: () => { sent++; return slow.wait; } }); await p.open();
    const first = p.pick(); void p.pick(); assert.equal(sent, 1);
    p.close(); p.state.currentTrack = online(2); await p.open(); slow.done({ ok: true, message: "" }); await first;
    assert.equal(byClass(p.draw(), "music-playlist-picker").length, 1);
});

test("裝置上的歌：喜歡真的存進去；沒存成愛心退回去並說一聲", async () => {
    const saved: unknown[] = [], p = player({}, { currentTrack: local("甲") }, { updateTrackMeta: async (id: string, over: object) => { saved.push([id, over]); return true; } });
    p.draw(); await tick(); await p.heart().onClick(); assert.deepEqual(saved, [["甲", { liked: true }]]); assert.equal(p.lit(), true);
    const kept = player({}, { currentTrack: local("甲") }, { isTrackLiked: async () => true }); kept.draw(); await tick(); assert.equal(kept.lit(), true, "佇列裡是舊的複本，照存著的");
    const bad = player({}, { currentTrack: local("甲") }, { updateTrackMeta: async () => false }); bad.draw(); await tick(); await bad.heart().onClick(); assert.equal(bad.lit(), false); assert.ok(byClass(bad.draw(), "music-toast-err").length);
});

function comments(service: Record<string, unknown>) {
    const ui = mountFile("components/music/music-comments.tsx", "MusicCommentsPage", { "@/lib/music-service": { postSongComment: async () => ({ ok: true, message: "" }), ...service } }, { setTimeout: () => 0, clearTimeout() {} });
    const draw = () => ui.render({ songId: 1 }); draw();
    const field = () => byClass(draw(), "mcmt-input")[0];
    return { draw, field, write: (value: string) => field().onChange({ target: { value } }), send: () => field().onKeyDown({ key: "Enter", nativeEvent: {}, preventDefault() {} }), list: () => draw().filter(el => el.props.comment).map(el => el.props.comment.content) };
}
const page = (over = {}) => ({ hotComments: [], comments: [], total: 0, hasMore: false, ...over });

test("送出評論後，等的時候打的下一則還在；還在載入時送出的不會被蓋掉", async () => {
    const post = later<object>(), first = later<object>();
    const ui = comments({ getSongCommentPage: () => first.wait, postSongComment: () => post.wait });
    ui.write("第一則"); ui.send(); ui.write("第二則"); post.done({ ok: true, message: "" }); await tick(); assert.equal(ui.field().value, "第二則");
    first.done(page({ comments: [{ id: 5, content: "舊的" }], total: 1 })); await tick(); assert.deepEqual(ui.list(), ["第一則", "舊的"]);
});

test("評論翻頁斷線：看過的和「載入更多」都留著，再按就接上", async () => {
    let n = 0;
    const ui = comments({ getSongCommentPage: async () => [page({ comments: [{ id: 1, content: "一" }], total: 2, hasMore: true }), page({ failed: true }), page({ comments: [{ id: 2, content: "二" }], total: 2 })][n++] });
    await tick(); press(ui.draw(), "最新"); await byClass(ui.draw(), "mcmt-more")[0].onClick(); assert.deepEqual(ui.list(), ["一"]);
    await byClass(ui.draw(), "mcmt-more")[0].onClick(); assert.deepEqual(ui.list(), ["一", "二"]);
});

function app(name: string, service: Record<string, unknown> = {}, over: Record<string, unknown> = {}, storage: Record<string, unknown> = {}, notices: string[] = []) {
    const log: unknown[] = [], state: Record<string, any> = { currentTrack: null, queue: [], setQueue: (q: unknown[]) => { state.queue = q; }, playUrl: (_: string, t: unknown) => { queueLib.takePlayTurn(); log.push(t); }, playTrack() {}, removeFromQueue() {}, stop() {}, ...over };
    const timers: (() => Promise<void>)[] = [];
    const ui = mountFile("components/music/music-app.tsx", name, {
        "@/lib/music-context": { useMusicControls: () => state, useMusicPlayer: () => state }, "@/lib/music-queue": queueLib, "@/lib/kv-db": kv, "@/lib/music-bg": bg, "@/lib/clip-text": clip,
        "@/lib/storage-health": { noticeSaveError: (_: unknown, what: string) => notices.push(what) }, "@/lib/theme-storage": { readThemeProfile: () => ({ cssOverrides: "" }) }, "@/lib/music-storage": { loadAllTracks: async () => [], ...storage },
        "@/lib/music-service": { isNeteaseConfigured: () => true, loadMusicApiConfig: () => ({ baseUrl: "https://one.test" }), getUserPlaylists: async () => [], checkLoginStatus: async () => ({ loggedIn: false }), getNeteasePlayInfo: async (id: number) => ({ url: `unit:${id}` }), getNeteaseSongDetail: async () => null, getNeteaseLyrics: async () => "", saveMusicApiConfig() {}, getQrKey: async () => "k", getQrImage: async () => "img", ...service },
    }, { setInterval: (fn: () => Promise<void>) => timers.push(fn), clearInterval() {}, setTimeout: () => 0, clearTimeout() {} });
    return { ui, state, log, timers };
}

test("線上連點兩首：先點的晚回來也不搶；全播超過兩百首時正在播的在佇列裡，都不能播就不動原本的佇列", async () => {
    const slow = later<object>(), a = app("MusicApp", { getNeteasePlayInfo: (id: number) => id === 1 ? slow.wait : Promise.resolve({ url: "u" }) });
    const draw = () => { a.ui.render({ onClose() {} }); return a.ui.render({ onClose() {} }); }, home = () => draw().find(el => "onOpenDaily" in el.props)!.props;
    const first = home().onPlayNetease(song(1)); await home().onPlayNetease(song(2)); slow.done({ url: "u" }); await first;
    assert.deepEqual(a.log.map((t: any) => t.id), ["netease_2"]);
    const b = app("MusicApp", { getNeteasePlayInfo: async (id: number) => id === 201 ? { url: "u", trial: true } : { url: null, reason: "無版權" } }, { queue: [local("原本")] });
    const drawB = () => { b.ui.render({ onClose() {} }); return b.ui.render({ onClose() {} }); }, homeB = () => drawB().find(el => "onOpenDaily" in el.props)!.props;
    await homeB().onPlayAll([song(1), song(2)]); assert.equal(b.state.queue[0].id, "原本");
    await homeB().onPlayAll(Array.from({ length: 201 }, (_, i) => song(i + 1))); assert.equal(b.state.queue.length, 200); assert.ok(b.state.queue.some((t: any) => t.id === "netease_201"));
    assert.match(text(byClass(drawB(), "music-toast-chip")[0].children), /跳過 200 首.*30 秒試聽/);
});

test("歌單清空了就不再出現舊的，連不上時留著；從歌單切到搜尋，返回一次就離開；刪不掉的歌留在清單", async () => {
    kv.kvSet("music-playlists-cache", JSON.stringify([{ id: 7 }]));
    const off = app("MusicApp", { getUserPlaylists: async () => { throw new Error("斷線"); } }); off.ui.render({ onClose() {} }); await tick(); assert.ok(kv.kvGet("music-playlists-cache"));
    app("MusicApp").ui.render({ onClose() {} }); await tick(); assert.equal(kv.kvGet("music-playlists-cache") || null, null);
    let closed = 0; const notices: string[] = [];
    const a = app("MusicApp", {}, {}, { loadAllTracks: async () => [local("甲")], deleteTrack: async () => { throw new Error("連不上"); } }, notices), draw = () => { a.ui.render({ onClose: () => closed++ }); return a.ui.render({ onClose: () => closed++ }); };
    draw(); await tick(); draw().find(el => "onOpenDaily" in el.props)!.props.onOpenDaily([song(1)]);
    press(draw(), "搜尋"); assert.equal(text(byClass(draw(), "music-header-title")[0].children), "搜尋"); press(draw(), "返回"); assert.equal(closed, 1);
    press(draw(), "裝置上"); await draw().find(el => "onDelete" in el.props)!.props.onDelete("甲", { stopPropagation() {} });
    assert.equal(draw().find(el => "onDelete" in el.props)!.props.tracks.length, 1); assert.equal(notices.length, 1);
});

test("歌單裡清空了不留舊曲、連不上留著舊曲；剛按的收藏不被較早的查詢改回去", async () => {
    const list = { id: 9, name: "收藏", coverUrl: "", trackCount: 1, creator: "" }, key = "music-playlist-tracks-9", slow = later<object>();
    const open = (service: object) => { const a = app("PlaylistsTab", { getPlaylistDetail: async () => null, getPlaylistTracks: async () => [], ...service }); const draw = () => { const props = { activePlaylist: list, playlists: [], formatTime: String, player: a.state, onToast() {}, onPlayNetease() {}, onPlayAll() {}, setActivePlaylist() {} }; a.ui.render(props); return a.ui.render(props); }; draw(); return draw; };
    kv.kvSet(key, JSON.stringify([song(1)]));
    const off = open({ getPlaylistTracks: async () => { throw new Error("斷線"); } }); await tick(); assert.ok(byClass(off(), "music-playlist-play-all").length); assert.ok(kv.kvGet(key));
    open({}); await tick(); assert.equal(kv.kvGet(key) || null, null);
    const draw = open({ getPlaylistDetail: () => slow.wait, subscribePlaylist: async () => ({ ok: true, message: "" }) });
    await press(draw(), "收藏歌單"); slow.done({ ...list, subscribed: false }); await tick(); assert.ok(draw().some(el => el.props.title === "取消收藏"));
});

test("搜尋只收最後一次的結果；連不上不說找不到", async () => {
    const slow = later<object[]>(), a = app("OnlineSearchTab", { searchNetease: (q: string) => q === "甲" ? slow.wait : q === "斷" ? Promise.reject(new Error()) : Promise.resolve([song(2)]) });
    const props = { initialQuery: "", player: a.state, formatTime: String, onPlayNetease() {} }, draw = () => { a.ui.render(props); return a.ui.render(props); };
    const go = (value: string) => { byClass(draw(), "music-search-input")[0].onChange({ target: { value } }); byClass(draw(), "music-search-input")[0].onKeyDown({ key: "Enter", nativeEvent: {} }); };
    go("甲"); go("乙"); await tick(); slow.done([song(1)]); await tick(); assert.equal(text(byClass(draw(), "music-song-title")[0].children), "歌2");
    go("斷"); await tick(); assert.match(text(byClass(draw(), "music-empty-text")[0].children), /連不上/);
});

test("設定：換了網址就照新網址的帳號；剛登入的名字不被較早的查詢改回去；過期之後不再說已掃碼；一直連不上會說", async () => {
    const open = (service: Record<string, unknown>) => { const a = app("MusicSettingsTab", service), draw = () => { a.ui.render({ onBack() {}, onSaved() {} }); return a.ui.render({ onBack() {}, onSaved() {} }); }; draw(); return { a, draw, name: () => text(byClass(draw(), "music-qr-nickname")[0]?.children), status: () => text(byClass(draw(), "music-qr-status")[0]?.children) }; };
    const one = open({ checkLoginStatus: async (base: string) => ({ loggedIn: base === "https://one.test", nickname: "小禾" }) }); await tick(); assert.match(one.name(), /小禾/);
    byClass(one.draw(), "music-settings-input")[0].onChange({ target: { value: "https://two.test" } }); one.draw(); await tick(); assert.equal(one.name(), "");
    const slow = later<object>(), two = open({ checkLoginStatus: () => slow.wait, checkQrStatus: async () => ({ code: 803, nickname: "新帳號" }) });
    await press(two.draw(), "掃碼登入"); await two.a.timers[0](); slow.done({ loggedIn: true, nickname: "舊帳號" }); await tick(); assert.match(two.name(), /新帳號/);
    const late = later<object>(); let n = 0; const three = open({ checkQrStatus: () => ++n === 1 ? late.wait : Promise.resolve({ code: 800 }) });
    await press(three.draw(), "掃碼登入"); const old = three.a.timers[0](); await three.a.timers[0](); late.done({ code: 802 }); await old; assert.match(three.status(), /過期/);
    let code = 0; const four = open({ checkQrStatus: async () => ({ code }) }); await press(four.draw(), "掃碼登入"); for (let i = 0; i < 4; i++) await four.a.timers[0]();
    assert.match(four.status(), /連不上/); code = 801; await four.a.timers[0](); assert.match(four.status(), /App 掃碼/);
});

test("歌手頁連點兩首：只播後點的", async () => {
    const slow = later<object>(), log: string[] = [], state = { currentTrack: null, setQueue() {}, playUrl: (_: string, t: { id: string }) => { queueLib.takePlayTurn(); log.push(t.id); } };
    const ui = mountFile("components/music/music-artist.tsx", "MusicArtistPage", { "@/lib/music-context": { useMusicPlayer: () => state }, "@/lib/music-queue": queueLib,
        "@/lib/music-service": { getArtistDetail: async () => null, getArtistTopSongs: async () => [song(1), song(2)], getArtistAlbums: async () => [], getNeteasePlayInfo: (id: number) => id === 1 ? slow.wait : Promise.resolve({ url: "u" }), getNeteaseSongDetail: async () => null, getNeteaseLyrics: async () => "" } });
    ui.render({ artistId: 1, artistName: "小滿", onClose() {} }); await tick();
    const songs = byClass(ui.render({ artistId: 1, artistName: "小滿", onClose() {} }), "mart-song"); const a = songs[0].onClick(); await songs[1].onClick(); await tick(); slow.done({ url: "u" }); await a; await tick();
    assert.deepEqual(log, ["netease_2"]);
});

/** 從大檔案裡單獨拿一個函式出來跑 */
function pull(file: string, name: string, env: Record<string, unknown>) {
    const src = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS); let code = "";
    const walk = (n: ts.Node): void => { if (ts.isFunctionDeclaration(n) && n.name?.text === name) code ||= n.getText(); else if (ts.isVariableDeclaration(n) && n.name.getText() === name) code ||= `const ${n.getText()}`; ts.forEachChild(n, walk); };
    walk(src); return Function(...Object.keys(env), `${ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}\nreturn ${name}`)(...Object.values(env));
}

test("角色點歌：找不到、沒播成都不說播放了；播成才說", async () => {
    const run = async (found: unknown, result: object) => {
        const log: { content: string; mediaType?: string }[] = [];
        await pull("components/chat/chat-room.tsx", "autoPlayMusic", { getMusicControlBridge: () => ({ playTrack: async () => result }), findPlayableMatch: async () => found, session: { id: "s" }, pushChatMessage: (m: never) => { log.push(m); return m; }, setMessages() {} })("雨", "阿澈");
        return log.map(m => m.content);
    };
    const found = { result: { source: "local", localTrack: local("甲") } };
    assert.deepEqual(await run(null, {}), ["沒有找到這個音樂哦~"]);
    assert.deepEqual(await run(found, { ok: false, message: "「歌甲」已經選好，按一下播放就會開始" }), ["「歌甲」已經選好，按一下播放就會開始"]);
    assert.deepEqual(await run(found, { ok: true, message: "" }), ["阿澈播放了「歌甲」"]);
});

test("工具切歌、播歌：沒有歌可切、沒播成都回報沒成功，也不多送一輪", async () => {
    const bridge = { getState: () => ({ currentTrack: null, queue: [] }), next() { throw Error("不該切"); }, playByQuery: async () => ({ ok: false, message: "沒有找到可播放的音樂" }) };
    const success = (name: string, data: unknown, more: object) => ({ name, success: true, data, ...more });
    const env = { getMusicBridgeResult: () => ({ bridge }), cleanToolString: (v: unknown) => String(v ?? ""), musicToolSuccess: success };
    const file = "lib/tool-executor.ts", next = pull(file, "executeMusicSwitchTool", env)({ action: "next" });
    assert.equal(next.success, false); assert.equal(next.continueConversation, false);
    const play = await pull(file, "executeMusicPlayTool", { ...env, musicPlayed: pull(file, "musicPlayed", env) })({ query: "雨" });
    assert.equal(play.success, false); assert.equal(play.continueConversation, false);
});

// ── 標「低」的（2026-12-29） ──
test("換歌先放新歌的長度；停了之後「繼續」不會放出沒有名字的歌；清單清空後單曲循環照樣重播", async () => {
    const p = provider(); p.draw().playTrack(local("甲", { duration: 300 })); await tick(); p.audio().duration = 300; p.audio().dispatchEvent(new Event("loadedmetadata")); assert.equal(p.draw().duration, 300);
    p.draw().playUrl("unit:2", online(2, { duration: 60 })); assert.equal(p.draw().duration, 60); await tick();
    p.draw().playTrack(local("丙", { duration: 90 })); await tick(); assert.equal(p.draw().duration, 90);
    p.draw().stop(); p.draw().playUrl("unit:3", online(3)); await tick(); assert.equal(p.draw().isPlaying, true, "停了之後直接點線上的歌照播");
    p.draw().stop(); p.bridge().resume(); await tick(); assert.equal(p.draw().isPlaying, false); assert.equal(p.audio().paused, true);
    p.draw().playTrack(local("乙")); await tick(); assert.equal(p.draw().isPlaying, true); p.draw().pause(); p.draw().resume(); await tick(); assert.equal(p.draw().isPlaying, true);
    p.bridge().setPlayMode("repeat-one"); p.draw().setQueue([]); p.draw(); p.audio().paused = true; p.audio().dispatchEvent(new Event("ended")); await new Promise(resolve => setTimeout(resolve, 5)); assert.equal(p.audio().paused, false);
});

test("加進歌單、移出歌單：看裡面那層的結果；本來就在裡面的算在", async () => {
    const service = (data: object) => mountFile("lib/music-service.ts", "x", {
        "./kv-db": { kvGet: () => JSON.stringify({ enabled: true, baseUrl: "https://music.test" }), kvSet() {}, registerKvMigration() {} }, "./music-api-defaults": { DEFAULT_NETEASE_API_BASE: "https://music.test", isLegacyMusicApiBase: () => false, normalizeMusicApiBaseUrl: (url: string) => url },
    }, { fetch: async () => new Response(JSON.stringify(data)) }).out;
    const add = async (data: object) => service(data).addTracksToPlaylist(1, [2]), del = async (data: object) => service(data).removeTracksFromPlaylist(1, [2]);
    for (const ok of [{ status: 200, body: { code: 200 } }, { code: 200 }]) { assert.equal((await add(ok)).ok, true); assert.equal((await del(ok)).ok, true); }
    for (const bad of [{ status: 200, body: { code: 401, message: "要登入" } }, { code: 400 }]) { assert.equal((await add(bad)).ok, false); assert.equal((await del(bad)).ok, false); }
    assert.deepEqual(await add({ status: 200, body: { code: 502 } }), { ok: true, message: "歌曲已在歌單中" });
});

test("開歌手頁時換了歌，不跳到舊歌手；拖進度被系統打斷不跳過去", async () => {
    const slow = later<object>(), seeks: number[] = [], p = player({ getNeteaseSongDetail: () => slow.wait }, { seek: (t: number) => seeks.push(t), duration: 60 });
    const artist = (x: typeof p) => x.draw().some(el => "artistId" in el.props);
    const open = byClass(p.draw(), "mp-artist")[0].onClick(); p.state.currentTrack = online(2); p.draw(); slow.done({ artistList: [{ id: 9, name: "林澄" }] }); await open; assert.equal(artist(p), false);
    const same = player({ getNeteaseSongDetail: async () => ({ artistList: [{ id: 9, name: "林澄" }] }) }); await byClass(same.draw(), "mp-artist")[0].onClick(); assert.equal(artist(same), true);
    const wave = () => byClass(p.draw(), "mp-wave")[0], at = { clientX: 5, pointerId: 1, preventDefault() {}, stopPropagation() {}, currentTarget: { setPointerCapture() {} }, target: {} };
    wave().onPointerDown(at); wave().onPointerCancel(at); wave().onPointerUp(at); assert.deepEqual(seeks, []); wave().onPointerDown(at); wave().onPointerUp(at); assert.equal(seeks.length, 1);
});

test("浮窗：點一下展開；被系統打斷不展開也不關掉音樂", () => {
    let gone = 0; const state = { currentTrack: online(1), queue: [], isPlaying: true, floatDismissed: false, showFullPlayer: false, dismissFloat: () => { gone++; } };
    const ui = mountFile("components/music/music-float.tsx", "MusicFloat", { "@/lib/music-context": { useMusicControlsOptional: () => state } }, { performance, window: Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 780 }) });
    const box = () => { ui.render({}); return byClass(ui.render({}), "music-float")[0]; }, at = (x: number) => ({ clientX: x, clientY: x, pointerId: 1, preventDefault() {}, stopPropagation() {}, target: { closest: () => null } });
    const looks = () => JSON.stringify([Object.entries(box()).filter(([k]) => k.startsWith("data-")), String(box().className)]), before = looks();
    box().onPointerDown(at(50)); box().onPointerCancel(at(0)); assert.equal(looks(), before); assert.equal(gone, 0);
    box().onPointerDown(at(50)); box().onPointerUp(at(50)); assert.notEqual(looks(), before);
});

test("空的音樂檔不加進清單並說一聲；歌單真的是 0 首就寫 0；別人的喜歡清單不算自己的；選字的 Enter 不搜尋", async () => {
    const saved: string[] = [], said: string[] = [], file = (name: string, size: number) => ({ name, size, type: "audio/mpeg" });
    const upload = pull("components/music/music-app.tsx", "handleUpload", { parseFilename: (name: string) => ({ title: name.replace(/\..+$/, ""), artist: "" }), getAudioDuration: async () => 1, generateTrackId: () => "id", saveTrack: async (t: { title: string }) => { saved.push(t.title); }, noticeSaveError() {}, setTracks() {}, showMusicToast: (words: string) => said.push(words), fileInputRef: { current: null } });
    await upload([file("雨.mp3", 0)]); assert.deepEqual(saved, []); assert.match(said[0], /「雨\.mp3」是空的檔案/); await upload([file("晴.mp3", 5)]); assert.deepEqual(saved, ["晴"]); assert.equal(said.length, 1);
    const list = { id: 19, name: "收藏", coverUrl: "", trackCount: 8, creator: "" }, tab = app("PlaylistsTab", { getPlaylistDetail: async () => ({ ...list, trackCount: 0 }), getPlaylistTracks: async () => [] });
    const props = { activePlaylist: list, playlists: [], formatTime: String, player: tab.state, onToast() {}, onPlayNetease() {}, onPlayAll() {}, setActivePlaylist() {} }, look = () => { tab.ui.render(props); return tab.ui.render(props).map(el => text(el)); };
    look(); await tick(); assert.ok(look().includes("0 首")); assert.ok(!look().includes("8 首"));
    const mine = Function("playlists", `return ${/const likePlaylist = (.+);/.exec(readFileSync("components/music/music-app.tsx", "utf8"))![1]}`);
    assert.equal(mine([{ name: "林澄喜歡的音樂", subscribed: true }]), null); assert.equal(mine([{ name: "林澄喜歡的音樂", subscribed: true, specialType: 5 }, { name: "我喜歡的音樂", subscribed: false }]).name, "我喜歡的音樂");
    const asked: string[] = [], find = app("OnlineSearchTab", { searchNetease: async (q: string) => { asked.push(q); return []; } }), box = () => { const p = { initialQuery: "", player: find.state, formatTime: String, onPlayNetease() {} }; find.ui.render(p); return byClass(find.ui.render(p), "music-search-input")[0]; };
    box().onChange({ target: { value: "ㄩ" } }); box().onKeyDown({ key: "Enter", nativeEvent: { isComposing: true } }); await tick(); assert.deepEqual(asked, []); box().onKeyDown({ key: "Enter", nativeEvent: {} }); await tick(); assert.deepEqual(asked, ["ㄩ"]);
});

test("設定：改了網址，舊網址的測試結果不掛上來；壓圖時改的播放頁模式留著", async () => {
    const slow = later<object>(), pic = later<string>();
    const a = app("MusicSettingsTab", { testNeteaseConnection: () => slow.wait }), draw = () => { a.ui.render({ onBack() {}, onSaved() {} }); return a.ui.render({ onBack() {}, onSaved() {} }); };
    draw(); await tick(); const asking = draw().find(el => el.type === "button" && /測試/.test(text(el)))!.props.onClick(); byClass(draw(), "music-settings-input")[0].onChange({ target: { value: "https://two.test" } });
    slow.done({ ok: true, message: "連上了" }); await asking; assert.equal(byClass(draw(), "music-settings-result").length, 0);
    let stored: Record<string, unknown> = { image: "", playerImage: "", playerMode: "follow" }; const old = { ...stored };
    const run = pull("components/music/music-app.tsx", "handleBgUpload", { fileToCompressedDataUrl: () => pic.wait, applyBg: (next: Record<string, unknown>) => { stored = next; }, bg: old, loadMusicBg: () => stored, setBgUrlDraft() {}, setPlayerUrlDraft() {}, setBgMsg() {}, bgFileRef: {}, playerFileRef: {} })([{}], "app");
    stored = { ...stored, playerMode: "custom" }; pic.done("data:新圖"); await run; assert.deepEqual([stored.image, stored.playerMode], ["data:新圖", "custom"]);
    await pull("components/music/music-app.tsx", "handleBgUpload", { fileToCompressedDataUrl: async () => "data:播放頁", applyBg: (next: Record<string, unknown>) => { stored = next; }, bg: old, loadMusicBg: () => stored, setBgUrlDraft() {}, setPlayerUrlDraft() {}, setBgMsg() {}, bgFileRef: {}, playerFileRef: {} })([{}], "player");
    assert.deepEqual([stored.image, stored.playerImage], ["data:新圖", "data:播放頁"], "換播放頁的圖不把另一張換回舊的");
});

test("歌手頁：只能試聽的說一聲；熱門寫的首數跟列出來的一樣；歌詞剛好截在表情中間不留半個", async () => {
    const state = { currentTrack: null, setQueue() {}, playUrl() {} }, songs = Array.from({ length: 50 }, (_, i) => song(i + 1));
    const ui = mountFile("components/music/music-artist.tsx", "MusicArtistPage", { "@/lib/music-context": { useMusicPlayer: () => state }, "@/lib/music-queue": queueLib,
        "@/lib/music-service": { getArtistDetail: async () => null, getArtistTopSongs: async () => songs, getArtistAlbums: async () => [], getNeteasePlayInfo: async () => ({ url: "u", trial: true }), getNeteaseSongDetail: async () => null, getNeteaseLyrics: async () => "" } });
    const draw = () => ui.render({ artistId: 1, artistName: "小滿", onClose() {} }); draw(); await tick();
    assert.equal(byClass(draw(), "mart-song").length, 20); assert.equal(text(byClass(draw(), "mart-sec-head")[0].children), "熱門歌曲20 首");
    byClass(draw(), "mart-song")[0].onClick(); await tick(); assert.match(text(byClass(draw(), "mcmt-toast")[0].children), /30 秒試聽/);
    const lib = mountFile("lib/music-lyrics.ts", "x", { "./clip-text": clip, "./music-control-bridge": { getMusicControlBridge: () => ({ getState: () => ({ isPlaying: true, currentTime: 1, duration: 9, currentTrack: local("甲", { lyrics: `[00:00.00]${"詞".repeat(59)}🌿` }) }) }) } }).out;
    assert.match(lib.buildListenTogetherBlock("s"), /詞詞/); assert.doesNotMatch(lib.buildListenTogetherBlock("s"), /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
});

test("評論沒送出：用錯誤樣式、打的字還在；送出了是平常的樣式", async () => {
    for (const ok of [false, true]) {
        const ui = comments({ getSongCommentPage: async () => page(), postSongComment: async () => ({ ok, message: ok ? "評論已傳送" : "傳送失敗" }) }); ui.write("好聽"); ui.send(); await tick();
        const toast = byClass(ui.draw(), "mcmt-toast")[0]; assert.equal(toast.className, `music-toast music-toast-${ok ? "ok" : "err"} mcmt-toast`); assert.equal(text(toast.children), ok ? "評論已傳送" : "傳送失敗"); assert.equal(ui.field().value, ok ? "" : "好聽");
    }
});
