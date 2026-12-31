import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_VIDEO_FRAMES, VIDEO_FRAMES_MAX_BYTES, VIDEO_FRAME_CHOICES, checkVideoSend, formatClipTime, isLivePhotoClip, videoFrameLimit, videoFrameTimes } from "@/lib/video-clip";

test("可以選的張數：4、6、8，10 之後每 5 一級到 60；預設 8", () => {
    assert.deepEqual([...VIDEO_FRAME_CHOICES], [4, 6, 8, ...Array.from({ length: 11 }, (_, i) => 10 + i * 5)]);
    assert.equal(DEFAULT_VIDEO_FRAMES, 8);
});

test("抽的時間點平均、照順序、都在影片裡面", () => {
    for (const count of VIDEO_FRAME_CHOICES) {
        const times = videoFrameTimes(3, count);
        assert.equal(times.length, count);
        assert.ok(times[0] > 0 && times[count - 1] < 3);
        assert.ok(times.every((time, i) => i === 0 || time > times[i - 1]));
    }
    assert.deepEqual(videoFrameTimes(0, 8), []);
    assert.deepEqual(videoFrameTimes(Number.POSITIVE_INFINITY, 0), []);
});

test("超過這個 API 收的張數、或整包太大：送出前就擋；看不到圖、太長、張數多只提醒", () => {
    assert.equal(checkVideoSend({ count: 8, canSee: true, limit: 3 }).blocked, true);
    assert.equal(checkVideoSend({ count: 3, canSee: true, limit: 3 }).blocked, false);
    assert.equal(checkVideoSend({ count: 8, canSee: true, bytes: VIDEO_FRAMES_MAX_BYTES + 1 }).blocked, true);
    assert.match(checkVideoSend({ count: 8, canSee: false, limit: 3 }).note, /看不到畫面/);
    assert.match(checkVideoSend({ count: 8, canSee: true, seconds: 61 }).note, /超過一分鐘/);
    assert.match(checkVideoSend({ count: 60, canSee: true, seconds: 3 }).note, /貴/);
    assert.match(checkVideoSend({ count: 8, canSee: true, seconds: 3 }).note, /聽不到聲音/);
});

test("只認得官方寫明的上限；其他網址不亂猜", () => {
    assert.equal(videoFrameLimit({ baseUrl: "https://api.groq.com/openai/v1" }), 3);
    assert.equal(videoFrameLimit({ baseUrl: "https://notgroq.com/v1" }), undefined);
    assert.equal(videoFrameLimit(null), undefined);
});

test("認 Live Photo 的標記；時間寫法", async () => {
    assert.equal(await isLivePhotoClip(new Blob(["....com.apple.quicktime.content.identifier...."])), true);
    assert.equal(await isLivePhotoClip(new Blob(["一般影片"])), false);
    assert.equal(formatClipTime(2.8), "0:03");
    assert.equal(formatClipTime(200), "3:20");
});
