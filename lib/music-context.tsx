// lib/music-context.tsx — Global music playback state & <audio> management
"use client";

import { createContext, useContext, useState, useRef, useCallback, useEffect, useMemo, type ReactNode } from "react";
import type { MusicTrack } from "./music-storage";
import { getAudioBlob, markTrackPlayed } from "./music-storage";
import { findPlayableMatch, getNeteaseLyricsWithTranslation, getNeteasePlayUrl, getNeteasePlayInfo, getNeteaseSongDetail } from "./music-service";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { recordMusicPlay } from "./cross-app-timeline";
import { registerMusicControlBridge, type PlayResult } from "./music-control-bridge";
import { currentPlayTurn, playTurnPassed, QUEUE_MAX_SIZE, takePlayTurn } from "./music-queue";

// ── Types ──

export type PlayMode = "sequence" | "shuffle" | "repeat-one";

export type MusicState = {
    currentTrack: MusicTrack | null;
    isPlaying: boolean;
    currentTime: number;
    duration: number;
    playMode: PlayMode;
    queue: MusicTrack[];
    volume: number;
    showFullPlayer: boolean;
    floatDismissed: boolean;
};

export type MusicActions = {
    playTrack: (track: MusicTrack) => void;
    playUrl: (url: string, track: MusicTrack) => void; // play from URL (online streams)
    pause: () => void;
    resume: () => void;
    togglePlay: () => void;
    next: () => void;
    prev: () => void;
    seek: (time: number) => void;
    setPlayMode: (mode: PlayMode) => void;
    setQueue: (tracks: MusicTrack[]) => void;
    removeFromQueue: (trackId: string) => void;
    setVolume: (vol: number) => void;
    stop: () => void;
    dismissFloat: () => void;
    openFullPlayer: () => void;
    closeFullPlayer: () => void;
};

type MusicContextValue = MusicState & MusicActions;
export type MusicControlsValue = Omit<MusicContextValue, "currentTime">;

const MusicContext = createContext<MusicContextValue | null>(null);
const MusicControlsContext = createContext<MusicControlsValue | null>(null);

export function useMusicPlayer(): MusicContextValue {
    const ctx = useContext(MusicContext);
    if (!ctx) throw new Error("useMusicPlayer must be used within <MusicProvider>");
    return ctx;
}

// Optional: use in components that may render outside provider
export function useMusicPlayerOptional(): MusicContextValue | null {
    return useContext(MusicContext);
}

export function useMusicControls(): MusicControlsValue {
    const ctx = useContext(MusicControlsContext);
    if (!ctx) throw new Error("useMusicControls must be used within <MusicProvider>");
    return ctx;
}

export function useMusicControlsOptional(): MusicControlsValue | null {
    return useContext(MusicControlsContext);
}

// ── Queue persistence ──

const QUEUE_STORAGE_KEY = "ai_phone_music_queue_v1";
registerKvMigration(QUEUE_STORAGE_KEY);

function loadPersistedQueue(): MusicTrack[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(QUEUE_STORAGE_KEY);
        if (!raw) return [];
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr.slice(0, QUEUE_MAX_SIZE) : [];
    } catch { return []; }
}

function persistQueue(q: MusicTrack[]): void {
    try { kvSet(QUEUE_STORAGE_KEY, JSON.stringify(q.slice(0, QUEUE_MAX_SIZE))); } catch { /* ignore */ }
}

/** 開始播要等多久：網路慢時先當成正在載入，不一直等下去 */
const PLAY_WAIT_MS = 5000;
const REPLACED: PlayResult = { ok: false, message: "已經改播別首" };

// ── Provider ──

export function MusicProvider({ children }: { children: ReactNode }) {
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const blobUrlRef = useRef<string | null>(null);

    const [currentTrack, setCurrentTrack] = useState<MusicTrack | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [playMode, setPlayMode] = useState<PlayMode>("sequence");
    const [queue, setQueueRaw] = useState<MusicTrack[]>(() => loadPersistedQueue());
    const [volume, setVolumeState] = useState(0.8);
    const [showFullPlayer, setShowFullPlayer] = useState(false);
    const [floatDismissed, setFloatDismissed] = useState(false);

    // Persist queue on change.
    useEffect(() => {
        persistQueue(queue);
    }, [queue]);

    /** Wrapped setQueue with max size enforcement */
    const setQueue = useCallback((tracks: MusicTrack[]) => {
        setQueueRaw(tracks.slice(0, QUEUE_MAX_SIZE));
    }, []);

    // Initialize audio element once
    useEffect(() => {
        const audio = new Audio();
        audio.volume = 0.8;
        audioRef.current = audio;

        audio.addEventListener("timeupdate", () => {
            setCurrentTime(audio.currentTime);
        });
        audio.addEventListener("loadedmetadata", () => {
            setDuration(audio.duration || 0);
        });
        audio.addEventListener("ended", () => {
            handleTrackEnd();
        });
        audio.addEventListener("pause", () => setIsPlaying(false));
        audio.addEventListener("play", () => setIsPlaying(true));

        return () => {
            audio.pause();
            audio.src = "";
            if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleTrackEnd = useCallback(() => {
        setCurrentTrack(prev => {
            setQueueRaw(q => {
                // 播放列表清空了，單曲循環照樣重播這一首
                if (q.length === 0 && playModeRef.current !== "repeat-one") return q;

                // Find current index
                const idx = prev ? q.findIndex(t => t.id === prev.id) : -1;

                let nextTrack: MusicTrack | null = null;
                // Read playMode from DOM to avoid stale closure
                const mode = playModeRef.current;

                if (mode === "repeat-one") {
                    nextTrack = prev;
                } else if (mode === "shuffle") {
                    const randomIdx = Math.floor(Math.random() * q.length);
                    nextTrack = q[randomIdx];
                } else {
                    // sequence
                    const nextIdx = idx + 1;
                    if (nextIdx < q.length) {
                        nextTrack = q[nextIdx];
                    }
                }

                if (nextTrack) {
                    // Defer to avoid state conflicts
                    const turn = currentPlayTurn();
                    setTimeout(() => loadAndPlay(nextTrack!, turn), 0);
                }
                return q;
            });
            return prev;
        });
    }, []);

    const playModeRef = useRef(playMode);
    useEffect(() => { playModeRef.current = playMode; }, [playMode]);

    const cleanupBlobUrl = useCallback(() => {
        if (blobUrlRef.current) {
            URL.revokeObjectURL(blobUrlRef.current);
            blobUrlRef.current = null;
        }
    }, []);

    /** 還沒播出聲的那首：真的開始播了才記下來 */
    const unplayedRef = useRef<MusicTrack | null>(null);
    /** 按過停止、還沒選下一首：這時「繼續」沒有歌可以接 */
    const stoppedRef = useRef(false);
    const startAudio = useCallback(async (): Promise<PlayResult> => {
        const audio = audioRef.current, track = unplayedRef.current;
        if (!audio) return { ok: false, message: "音樂播放器未就緒" };
        if (stoppedRef.current) return { ok: false, message: "現在沒有正在聽的歌" };
        const name = track ? `「${track.title}」` : "音樂";
        let timer: ReturnType<typeof setTimeout> | undefined;
        const started = Promise.resolve(audio.play()).then(() => {
            if (!track || unplayedRef.current !== track) return;
            unplayedRef.current = null;
            recordMusicPlay(track);
            if (!track.id.startsWith("netease_")) void markTrackPlayed(track.id, track.lastPlayedAt).catch(() => undefined);
        });
        try {
            await Promise.race([started, new Promise<void>(resolve => { timer = setTimeout(resolve, PLAY_WAIT_MS); })]);
            return { ok: true, message: `正在播放${name}` };
        } catch (error) {
            if (track && unplayedRef.current !== track) return REPLACED;
            // Autoplay blocked — user interaction needed
            const blocked = (error as { name?: string } | null)?.name === "NotAllowedError";
            return { ok: false, message: blocked ? `${name}已經選好，按一下播放就會開始` : `${name}沒有播出來，稍後再試` };
        } finally {
            clearTimeout(timer);
        }
    }, []);

    const loadAndPlay = useCallback(async (track: MusicTrack, autoTurn?: number): Promise<PlayResult> => {
        const audio = audioRef.current;
        if (!audio) return { ok: false, message: "音樂播放器未就緒" };
        const turn = autoTurn ?? takePlayTurn();
        if (playTurnPassed(turn)) return REPLACED;

        cleanupBlobUrl();
        audio.pause();

        // Netease tracks: fetch play URL from API
        if (track.id.startsWith("netease_")) {
            const nid = parseInt(track.id.replace("netease_", ""), 10);
            const playUrl = await getNeteasePlayUrl(nid);
            if (playTurnPassed(turn)) return REPLACED;
            if (!playUrl) return { ok: false, message: "沒有找到可播放的音樂" };
            audio.src = playUrl;
        } else {
            // Local tracks: load blob from IndexedDB
            const blob = await getAudioBlob(track.id);
            if (playTurnPassed(turn)) return REPLACED;
            // 不含圖片的備份還原回來，歌名還在、檔案是空的：說清楚，不要停在 0:00 當成在播
            if (!blob?.size) {
                const message = `「${track.title}」的檔案不在了，請重新加入`;
                window.dispatchEvent(new CustomEvent("global-notice", { detail: message }));
                return { ok: false, message };
            }
            const url = URL.createObjectURL(blob);
            blobUrlRef.current = url;
            audio.src = url;
            track = { ...track, lastPlayedAt: new Date().toISOString() };
        }

        unplayedRef.current = track;
        stoppedRef.current = false;
        setCurrentTrack(track);
        setCurrentTime(0);
        setDuration(track.duration || 0); // 新的長度還沒讀到前，先用歌曲資料裡的
        return { ...await startAudio(), track };
    }, [cleanupBlobUrl, startAudio]);

    const playTrack = useCallback((track: MusicTrack) => {
        setFloatDismissed(false);
        void loadAndPlay(track);
    }, [loadAndPlay]);

    const startUrl = useCallback(async (url: string, track: MusicTrack): Promise<PlayResult> => {
        const audio = audioRef.current;
        if (!audio) return { ok: false, message: "音樂播放器未就緒" };
        takePlayTurn();
        setFloatDismissed(false);
        cleanupBlobUrl();
        audio.pause();
        audio.src = url;
        unplayedRef.current = track;
        stoppedRef.current = false;
        setCurrentTrack(track);
        setCurrentTime(0);
        setDuration(track.duration || 0);
        return { ...await startAudio(), track };
    }, [cleanupBlobUrl, startAudio]);

    /** Play from a direct URL (for online streaming) */
    const playUrl = useCallback((url: string, track: MusicTrack) => { void startUrl(url, track); }, [startUrl]);

    // 從佇列接下一首的線上歌沒帶歌詞：播到的時候補上，跟直接點播一樣
    const lyricless = currentTrack?.id.startsWith("netease_") && currentTrack.lyrics === undefined ? currentTrack.id : "";
    useEffect(() => {
        if (!lyricless) return;
        let gone = false;
        void getNeteaseLyricsWithTranslation(parseInt(lyricless.replace("netease_", ""), 10)).then(found => {
            if (!gone) setCurrentTrack(cur => cur?.id === lyricless && cur.lyrics === undefined ? { ...cur, lyrics: found.lyrics, tlyric: found.tlyric || cur.tlyric } : cur);
        }).catch(() => undefined);
        return () => { gone = true; };
    }, [lyricless]);

    const pause = useCallback(() => {
        audioRef.current?.pause();
    }, []);

    const resume = useCallback(() => { void startAudio(); }, [startAudio]);

    const togglePlay = useCallback(() => {
        const audio = audioRef.current;
        if (!audio) return;
        if (audio.paused) void startAudio();
        else audio.pause();
    }, [startAudio]);

    const next = useCallback(() => {
        if (queue.length === 0 || !currentTrack) return;
        const idx = queue.findIndex(t => t.id === currentTrack.id);
        let nextIdx: number;
        if (playMode === "shuffle") {
            nextIdx = Math.floor(Math.random() * queue.length);
        } else {
            nextIdx = (idx + 1) % queue.length;
        }
        loadAndPlay(queue[nextIdx]);
    }, [queue, currentTrack, playMode, loadAndPlay]);

    const prev = useCallback(() => {
        if (queue.length === 0 || !currentTrack) return;
        const audio = audioRef.current;
        // If more than 3s into the song, restart it
        if (audio && audio.currentTime > 3) {
            audio.currentTime = 0;
            return;
        }
        const idx = queue.findIndex(t => t.id === currentTrack.id);
        let prevIdx: number;
        if (playMode === "shuffle") {
            prevIdx = Math.floor(Math.random() * queue.length);
        } else {
            prevIdx = (idx - 1 + queue.length) % queue.length;
        }
        loadAndPlay(queue[prevIdx]);
    }, [queue, currentTrack, playMode, loadAndPlay]);

    const seek = useCallback((time: number) => {
        const audio = audioRef.current;
        const maxDuration = Number.isFinite(audio?.duration) && audio!.duration > 0
            ? audio!.duration
            : duration;
        const clamped = Math.max(0, Math.min(time, maxDuration > 0 ? maxDuration : time));
        setCurrentTime(clamped);
        if (audio) audio.currentTime = clamped;
    }, [duration]);

    const setVolume = useCallback((vol: number) => {
        const clamped = Math.max(0, Math.min(1, vol));
        setVolumeState(clamped);
        if (audioRef.current) audioRef.current.volume = clamped;
    }, []);

    const stop = useCallback(() => {
        takePlayTurn();
        unplayedRef.current = null;
        stoppedRef.current = true;
        const audio = audioRef.current;
        if (audio) {
            audio.pause();
            audio.currentTime = 0;
        }
        cleanupBlobUrl();
        setCurrentTrack(null);
        setIsPlaying(false);
        setCurrentTime(0);
        setDuration(0);
        setShowFullPlayer(false);
    }, [cleanupBlobUrl]);

    const removeFromQueue = useCallback((trackId: string) => {
        setQueueRaw(prev => {
            const next = prev.filter(t => t.id !== trackId);
            persistQueue(next);
            return next;
        });
    }, []);

    const dismissFloat = useCallback(() => {
        takePlayTurn();
        audioRef.current?.pause();
        setFloatDismissed(true);
    }, []);

    const openFullPlayer = useCallback(() => { setFloatDismissed(false); setShowFullPlayer(true); }, []);
    const closeFullPlayer = useCallback(() => setShowFullPlayer(false), []);

    const playResolvedTrack = useCallback(async (track: MusicTrack): Promise<PlayResult> => {
        setFloatDismissed(false);
        setQueueRaw(prev => prev.some(item => item.id === track.id) ? prev : [track, ...prev].slice(0, QUEUE_MAX_SIZE));

        if (track.id.startsWith("netease_")) {
            const turn = takePlayTurn();
            const nid = parseInt(track.id.replace("netease_", ""), 10);
            const info = await getNeteasePlayInfo(nid);
            if (playTurnPassed(turn)) return REPLACED;
            const url = info.url;
            if (!url) return { ok: false, message: info.reason || "沒有找到可播放的音樂" };
            const [detail, lyr] = await Promise.all([
                getNeteaseSongDetail(nid).catch(() => null),
                getNeteaseLyricsWithTranslation(nid),
            ]);
            if (playTurnPassed(turn)) return REPLACED;
            const resolvedTrack: MusicTrack = {
                ...track,
                title: detail?.name || track.title,
                artist: detail?.artists || track.artist,
                coverUrl: detail?.coverUrl || track.coverUrl,
                lyrics: lyr.lyrics || track.lyrics,
                tlyric: lyr.tlyric || track.tlyric,
            };
            return startUrl(url, resolvedTrack);
        }

        return loadAndPlay(track);
    }, [loadAndPlay, startUrl]);

    const playByQuery = useCallback(async (query: string, artist?: string): Promise<PlayResult> => {
        const turn = takePlayTurn();
        const found = await findPlayableMatch(query, artist);
        if (playTurnPassed(turn)) return REPLACED;
        if (!found) return { ok: false, message: "沒有找到可播放的音樂" };
        const { result, playUrl: onlineUrl } = found;
        if (result.source === "local" && result.localTrack) {
            return playResolvedTrack(result.localTrack);
        }
        if (result.source === "netease" && result.neteaseResult && onlineUrl) {
            const r = result.neteaseResult;
            const [detail, lyr] = await Promise.all([
                getNeteaseSongDetail(r.id).catch(() => null),
                getNeteaseLyricsWithTranslation(r.id),
            ]);
            if (playTurnPassed(turn)) return REPLACED;
            const track: MusicTrack = {
                id: `netease_${r.id}`,
                title: detail?.name || r.name,
                artist: detail?.artists || r.artists,
                duration: r.duration / 1000,
                coverUrl: detail?.coverUrl || r.coverUrl,
                lyrics: lyr.lyrics,
                tlyric: lyr.tlyric,
                liked: false,
                addedAt: new Date().toISOString(),
            };
            setFloatDismissed(false);
            setQueueRaw(prev => prev.some(item => item.id === track.id) ? prev : [track, ...prev].slice(0, QUEUE_MAX_SIZE));
            return startUrl(onlineUrl, track);
        }
        return { ok: false, message: "沒有找到可播放的音樂" };
    }, [playResolvedTrack, startUrl]);

    const addToQueue = useCallback(async (
        tracksToAdd: MusicTrack[],
        options?: { replace?: boolean; playFirst?: boolean },
    ): Promise<{ ok: boolean; message: string; queue: MusicTrack[] }> => {
        const cleanTracks = tracksToAdd.filter(track => track.id && track.title);
        if (cleanTracks.length === 0) return { ok: false, message: "沒有可加入播放列表的歌曲", queue };

        const base = options?.replace ? [] : queue;
        const seen = new Set(base.map(track => track.id));
        const merged = [...base];
        for (const track of cleanTracks) {
            if (seen.has(track.id)) continue;
            seen.add(track.id);
            merged.push(track);
        }
        const nextQueue = merged.slice(0, QUEUE_MAX_SIZE);
        setQueueRaw(nextQueue);

        // 照真的放進去的算：重複的只算一次，超過上限的說清楚
        const inQueue = new Set(nextQueue.map(track => track.id));
        const wanted = new Set(cleanTracks.map(track => track.id));
        const kept = [...wanted].filter(id => inQueue.has(id)).length;
        const full = `播放列表最多 ${QUEUE_MAX_SIZE} 首`;
        const message = kept === 0
            ? `${full}，已經滿了，沒有加進去`
            : `${options?.replace ? "已替換" : "已加入"}播放列表，共 ${kept} 首${kept < wanted.size ? `；${full}，其餘 ${wanted.size - kept} 首沒加進去` : ""}`;
        const played = options?.playFirst ? await playResolvedTrack(cleanTracks[0]) : null;

        return {
            ok: kept > 0 || Boolean(played?.ok),
            message: played && (kept === 0 || !played.ok) ? (kept === 0 ? played.message : `${message}；${played.message}`) : message,
            queue: nextQueue,
        };
    }, [playResolvedTrack, queue]);

    useEffect(() => {
        registerMusicControlBridge({
            getState: () => ({
                currentTrack,
                isPlaying,
                currentTime,
                duration,
                playMode,
                queue,
                volume,
            }),
            playTrack: playResolvedTrack,
            playByQuery,
            addToQueue,
            pause,
            resume,
            stop,
            next,
            prev,
            setPlayMode,
        });
        return () => registerMusicControlBridge(null);
    }, [
        currentTrack, isPlaying, currentTime, duration, playMode, queue, volume,
        playResolvedTrack, playByQuery, addToQueue, pause, resume, stop, next, prev, setPlayMode,
    ]);

    const controlsValue = useMemo<MusicControlsValue>(() => ({
        currentTrack, isPlaying, duration, playMode, queue, volume, showFullPlayer, floatDismissed,
        playTrack, playUrl, pause, resume, togglePlay, next, prev, seek,
        setPlayMode, setQueue, removeFromQueue, setVolume, stop, dismissFloat, openFullPlayer, closeFullPlayer,
    }), [
        currentTrack, isPlaying, duration, playMode, queue, volume, showFullPlayer, floatDismissed,
        playTrack, playUrl, pause, resume, togglePlay, next, prev, seek,
        setQueue, removeFromQueue, setVolume, stop, dismissFloat, openFullPlayer, closeFullPlayer,
    ]);

    const value = useMemo<MusicContextValue>(() => ({
        ...controlsValue,
        currentTime,
    }), [controlsValue, currentTime]);

    return (
        <MusicControlsContext.Provider value={controlsValue}>
            <MusicContext.Provider value={value}>
                {children}
            </MusicContext.Provider>
        </MusicControlsContext.Provider>
    );
}
