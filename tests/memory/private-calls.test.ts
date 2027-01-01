// 通話和按住說話：放手、靜音、縮小、掛斷之後，麥克風和鏡頭要放掉，晚到的聲音和文字不能再送、再播
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as marker from "../../lib/call-marker";
import * as bilingual from "../../lib/bilingual-text";
import * as parser from "../../lib/rich-message-parser";
import { localFn } from "./helpers/local-fn";
import { mountFile } from "./helpers/mount-file";

const tick = () => new Promise<void>(resolve => setImmediate(resolve));

function hold() {
    let now = 1000, allowed = true, active = true, opened!: (r: unknown) => void, stopped!: (b: Blob) => void;
    const log: string[] = [];
    const fake = { stop: () => { log.push("stop"); return new Promise(resolve => { stopped = resolve; }); }, cancel: () => log.push("cancel") };
    const m = mountFile("components/chat/use-hold-to-talk.ts", "useHoldToTalk", {
        "@/lib/stt-cloud": { startCallRecording: () => new Promise(resolve => { opened = resolve; }), resolveCloudSttConfig: () => ({}), transcribeAudioBlob: async () => { log.push("upload"); return "收到"; } },
    }, { Date: { now: () => now } });
    let handle: any;
    const keep = m.out.useHoldToTalk;
    m.out.useHoldToTalk = (options: unknown) => { handle = keep(options); return null; };
    m.render({ canStart: () => allowed, isActive: () => active, onTranscript: (t: string) => log.push(t), onError: (t: string) => log.push(`!${t}`) });
    const e = (pointerId = 1) => ({ preventDefault() {}, target: {}, pointerId });
    handle.pressHandlers.onPointerDown(e());
    return {
        log, open: async () => { opened(fake); await tick(); }, up: (ms = 500, id = 1) => { now += ms; handle.pressHandlers.onPointerUp(e(id)); }, cancel: () => { now += 500; handle.pressHandlers.onPointerCancel(e()); },
        done: async () => { stopped?.(new Blob(["x"])); await tick(); }, leave: m.leave, forbid: () => { allowed = false; }, hang: () => { active = false; },
    };
}

test("按住說話：正常放手才送出；另一根手指放開不算", async () => {
    const h = hold(); await h.open(); h.up(500, 2);
    assert.ok(!h.log.includes("stop"));
    h.up(); await h.done();
    assert.deepEqual(h.log, ["stop", "upload", "收到"]);
});

test("按住說話：麥克風開得慢、被系統打斷、離開、掛斷、不能說了，都不送出也不留著錄", async () => {
    const slow = hold(); slow.up(); await slow.open();
    assert.ok(slow.log.includes("cancel"));
    const cut = hold(); await cut.open(); cut.cancel(); await cut.done();
    assert.deepEqual(cut.log.filter(x => x === "cancel" || x === "upload"), ["cancel"]);
    assert.ok(cut.log.at(-1)!.startsWith("!這次被打斷了"));
    for (const end of ["leave", "hang"] as const) { const h = hold(); await h.open(); h.up(); h[end](); await h.done(); assert.ok(!h.log.includes("upload"), end); }
    const busy = hold(); busy.forbid(); await busy.open();
    assert.deepEqual(busy.log, ["cancel"]);
});

test("錄音器開不起來：麥克風馬上放掉；錄到上限自己停的，放手時還拿得到", async () => {
    const open = (mode: string) => {
        let closed = false, limit!: () => void;
        class Recorder {
            static isTypeSupported = () => true;
            ondataavailable!: (e: unknown) => void; onstop!: () => void;
            constructor() { if (mode === "ctor") throw new Error("壞"); }
            start() { if (mode === "start") throw new Error("壞"); }
            stop() { this.ondataavailable({ data: new Blob(["字"]) }); this.onstop(); }
        }
        const start = localFn("lib/stt-cloud.ts", "startCallRecording", { isCallRecordingSupported: () => true, MediaRecorder: Recorder, MAX_RECORDING_MS: 1, window: { setTimeout: (fn: () => void) => { limit = fn; }, clearTimeout() {} }, navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => { closed = true; } }] }) } } });
        return { start, closed: () => closed, limit: () => limit() };
    };
    for (const mode of ["ctor", "start"]) { const r = open(mode); await assert.rejects(r.start(), /壞/); assert.ok(r.closed(), mode); }
    const r = open("ok"), active = await r.start(); r.limit();
    assert.ok((await active.stop())?.size);
});

function phone(kind: "voice" | "video", over: { mode?: string; last?: string; camera?: (c: any) => unknown } = {}) {
    const s: any = { heard: 0, plays: 0, sent: 0, writes: [] as { content: string }[] };
    const jobs = new Map<() => void, number>();
    const later = (fn: () => void, ms: number) => { jobs.set(fn, ms); return fn; }, clear = (fn: () => void) => { jobs.delete(fn); };
    const props: Record<string, unknown> = { session: { id: "s", contactId: "c" }, character: { id: "c", name: "阿澈" }, initiator: "character", onEnd() {} };
    const m = mountFile(`components/chat/${kind}-call-screen.tsx`, kind === "voice" ? "VoiceCallScreen" : "VideoCallScreen", {
        "@/lib/chat-storage": { loadChatMessages: () => over.last ? [{ role: "user", content: over.last }] : [], pushChatMessage: (x: { content: string }) => { s.writes.push(x); return { ...x, id: `${s.writes.length}` }; }, getLatestCharacterStateValues: () => [], resolveChatUserAvatar: () => null },
        "@/lib/settings-storage": { resolveUserIdentity: () => ({ name: "小晴" }) }, "@/lib/rich-message-parser": parser, "@/lib/bilingual-text": bilingual, "@/lib/call-marker": marker,
        "@/lib/chat-engine": { generateChatCompletion: async () => { s.sent += 1; return "早安"; }, flattenCompletionResult: (x: string) => x },
        "@/lib/stt-cloud": { isCallRecordingSupported: () => over.mode === "hold", resolveCloudSttConfig: () => ({}) },
        "@/lib/stt-service": { createSTTSession: (cb: unknown) => { s.stt = cb; return { isSupported: true, start: () => { s.heard += 1; }, abort() {} }; } },
        "./voice-input-platform": { isIOSDevice: () => false, isAndroidBrowser: () => over.mode === "text" },
        "./use-hold-to-talk": { useHoldToTalk: (cb: unknown) => { s.hold = cb; return { recState: "idle", pressHandlers: {} }; } },
        "@/lib/voice-tone": { toneFor: () => undefined, voiceDelivery: (text: string) => ({ text }) }, "@/lib/tts-service": { resolveVoiceConfig: () => ({}), setCallAudioSessionActive() {}, synthesizeSpeech: () => new Promise(resolve => { s.synth = () => resolve(new Blob(["a"])); }), playAudioBlobViaMediaElement: () => { s.plays += 1; return { promise: Promise.resolve(), abort() {} }; } },
    }, { navigator: { mediaDevices: { getUserMedia: over.camera } }, setTimeout: later, clearTimeout: clear, setInterval: later, clearInterval: clear, window: { setTimeout: later, clearTimeout: clear } });
    let nodes = m.render(props);
    const draw = () => { nodes = m.render(props); };
    const by = (match: (p: Record<string, any>) => boolean) => nodes.find(n => match(n.props))?.props;
    const label = (text: string) => by(p => p["aria-label"] === text), cls = (text: string) => by(p => !!p.className?.includes?.(text));
    const press = (p: Record<string, any> | undefined) => { const r = p!.onClick(); draw(); return r; };
    draw(); press(cls("ui-call-btn-success"));
    return {
        s, draw, leave: m.leave,
        mute: () => press(kind === "voice" ? cls("ui-call-btn-muted") : label("靜音麥克風") ?? label("取消靜音麥克風")),
        text: () => press(label("切換到文字輸入")), mini: (on: boolean) => { props.minimized = on; draw(); draw(); }, hang: () => press(cls("ui-call-btn-danger")), tap: (name: string) => press(label(name)),
        pass: (ms: number) => { for (const [fn, at] of [...jobs]) if (at === ms) { jobs.delete(fn); fn(); } draw(); },
        say: (text: string) => { nodes.find(n => n.type === "input")!.props.onChange({ target: { value: text } }); draw(); nodes.find(n => n.type === "form")!.props.onSubmit({ preventDefault() {} }); draw(); },
        last: () => s.writes.at(-1)?.content,
    };
}
const kinds = ["voice", "video"] as const;

test("沒聽到聲音要重聽時：已經靜音、改打字、縮小了就不再開麥克風；都沒有才重聽", () => {
    for (const kind of kinds) for (const [what, heard] of [["mute", 1], ["text", 1], ["mini", 1], ["none", 2]] as const) {
        const p = phone(kind); p.pass(500); p.s.stt.onNoSpeech(); p.draw();
        if (what === "mini") p.mini(true); else if (what !== "none") p[what]();
        p.pass(300);
        assert.equal(p.s.heard, heard, `${kind} ${what}`);
    }
});

test("話講到一半靜音或縮小，回來要能繼續聽", () => {
    for (const kind of kinds) for (const what of ["mute", "mini"] as const) {
        const p = phone(kind); p.pass(500); p.s.stt.onInterim("還沒講完"); p.draw();
        if (what === "mute") { p.mute(); p.draw(); p.mute(); } else { p.mini(true); p.mini(false); }
        p.pass(500);
        assert.equal(p.s.heard, 2, `${kind} ${what}`);
    }
});

test("語音合成好的時候已經縮小或掛斷：不播；還在就播", async () => {
    for (const kind of kinds) for (const [what, plays] of [["mini", 0], ["hang", 0], ["stay", 1]] as const) {
        const p = phone(kind, { mode: "text" }); p.say("在嗎"); await tick(); p.draw();
        if (what === "mini") p.mini(true); else if (what === "hang") p.hang();
        p.s.synth(); await tick();
        assert.equal(p.s.plays, plays, `${kind} ${what}`);
    }
});

test("掛斷後才辨識好的話：不存、不送，最後一筆還是結束記號", () => {
    for (const kind of kinds) {
        const p = phone(kind, { mode: "hold" }); p.s.hold.onRecordingStart(); p.draw(); p.s.hold.onTranscribeStart(); p.draw(); p.hang();
        assert.equal(p.s.hold.isActive(), false);
        p.s.hold.onTranscript("晚到的話");
        assert.equal(p.s.sent, 0); assert.match(p.last(), /結束通話了/);
    }
});

test("沒按掛斷就離開：補一筆結束記號，只補一次；聊天裡提到「取消了」「發起了」不算記號", () => {
    for (const kind of kinds) {
        const word = kind === "voice" ? "語音" : "視訊";
        const p = phone(kind, { mode: "text", last: `他昨天發起了${word}通話的測試` }); p.say("活動取消了"); p.leave();
        assert.equal(p.s.writes[0].content, `[我向小晴發起了${word}通話]`);
        assert.equal(p.last(), `[我結束通話了${word}通話]`);
        const q = phone(kind, { mode: "text" }); q.hang(); q.leave();
        assert.equal(q.s.writes.length, 2);
    }
});

test("鏡頭：離開後才開好、連點開兩次，全部放掉；換不到另一顆就不說換了", async () => {
    const cam = () => { const track = { stopped: false, stop() { track.stopped = true; }, getSettings: () => ({ facingMode: "user" }) }; return { track, getTracks: () => [track], getVideoTracks: () => [track] }; };
    let give!: (x: unknown) => void;
    const late = cam(), p = phone("video", { mode: "text", camera: () => new Promise(resolve => { give = resolve; }) });
    const opening = p.tap("開啟鏡頭"); p.hang(); p.leave(); give(late); await opening;
    assert.ok(late.track.stopped);
    const all: ReturnType<typeof cam>[] = [], q = phone("video", { mode: "text", camera: async () => { const c = cam(); all.push(c); return c; } });
    await Promise.all([q.tap("開啟鏡頭"), q.tap("開啟鏡頭")]);
    assert.equal(all.filter(c => !c.track.stopped).length, 1);
    q.draw(); q.hang(); q.leave();
    assert.equal(all.filter(c => !c.track.stopped).length, 0);
    const asked: string[] = [], r = phone("video", { mode: "text", camera: async ({ video }: any) => { if (video.facingMode.exact) asked.push(video.facingMode.exact); if (video.facingMode.exact === "environment") throw new Error("沒有"); return cam(); } });
    await r.tap("開啟鏡頭"); r.draw(); await r.tap("切換前後鏡頭"); r.draw(); await r.tap("切換前後鏡頭");
    assert.deepEqual(asked, ["user", "environment", "environment"]);
});
