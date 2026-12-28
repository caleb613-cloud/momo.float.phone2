import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import { kvRemove } from "../../lib/kv-db";
import * as look from "../../lib/reading-appearance";
import { pageFromOldCount, pageOfSpot, readSpot, spotOfPage } from "../../lib/reading-spot";
import { createBackupBlob, importBackupBlob } from "../../lib/data-management/backup";
import { DATA_MODULES } from "../../lib/data-management/modules";

(globalThis as { FileReader?: unknown }).FileReader ??= class {
    onload: ((event: { target: { result: ArrayBuffer } }) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then((result) => this.onload?.({ target: { result } }), (error) => this.onerror?.(error)); }
};
(window as { location?: unknown }).location ??= { origin: "http://test" };

const KEY = "ai_phone_reading_appearance_v1";

test("舊存檔沒有段距、邊距：照現在畫面上的，翻頁 20、捲動和直排 14、邊距 16", () => {
    const old = look.normalizeAppearance({ fontFamily: "song", fontSize: 22, lineHeight: 2.6, textColor: "#222222", writingMode: "vertical" });
    assert.equal(old.paragraphGap, undefined);
    assert.equal(old.pageMargin, 16);
    assert.equal(look.shownParagraphGap(old, false), 20);
    assert.equal(look.shownParagraphGap(old, true), 14);
    // 原本就超出滑桿範圍的行距不改
    assert.equal(old.lineHeight, 2.6);
});

test("段距可以調到 0，亂的數字退回原本，超出的收回範圍", () => {
    assert.equal(look.normalizeAppearance({ paragraphGap: 0 }).paragraphGap, 0);
    assert.equal(look.normalizeAppearance({ paragraphGap: "3" as never, pageMargin: NaN }).paragraphGap, undefined);
    assert.equal(look.normalizeAppearance({ pageMargin: NaN }).pageMargin, 16);
    assert.equal(look.normalizeAppearance({ pageMargin: 999, paragraphGap: 999 }).pageMargin, 44);
    assert.equal(look.normalizeAppearance({ paragraphGap: 999 }).paragraphGap, 40);
});

test("320 寬、最大邊距、最大字，一行還放得下 9 個字", () => {
    const r = look.READING_LAYOUT_RANGE;
    assert.ok(Math.floor((320 - r.pageMargin.max * 2) / (r.fontSize.max * 0.9)) >= 9);
});

test("存了再讀、備份還原都帶得到段距和邊距", async () => {
    look.saveReadingAppearance({ ...look.DEFAULT_READING_APPEARANCE, paragraphGap: 30, pageMargin: 24 });
    const both = () => { const { paragraphGap, pageMargin } = look.loadReadingAppearance(); return [paragraphGap, pageMargin]; };
    assert.deepEqual(both(), [30, 24]);
    const home = DATA_MODULES.find((m) => JSON.stringify(m.sources).includes(KEY))!;
    const { blob } = await createBackupBlob([home.id]);
    kvRemove(KEY);
    assert.deepEqual(both(), [undefined, 16]);
    await importBackupBlob(blob, [home.id]);
    assert.deepEqual(both(), [30, 24]);
});

test("書架和看書時共用的那組：五項都有，拉了只回那一項", () => {
    const got: unknown[] = [];
    const ui = mountFile("components/reading/reading-layout-controls.tsx", "ReadingLayoutControls", { "@/lib/reading-appearance": look, "@/components/ui/form": { Slider: "slider" }, "./reading-layout-controls.module.css": { default: {} } });
    const draw = (value: object, scrolls = false) => ui.render({ value: { ...look.DEFAULT_READING_APPEARANCE, ...value }, scrolls, onChange: (next: unknown) => got.push(next) });
    let all = draw({});
    const slider = (label: string) => all.find((el) => el.type === "slider" && el.props.label === label)!;
    assert.deepEqual(all.filter((el) => el.type === "slider").map((el) => `${el.props.label} ${el.props.displayValue}`), ["字的大小 20px", "行距 2.3", "段距 20px", "邊距 16px"]);
    slider("段距").props.onChange({ target: { value: "0" } });
    all.filter((el) => el.props.role === "radio")[1].props.onClick();
    assert.deepEqual(got, [{ paragraphGap: 0 }, { writingMode: "vertical" }]);
    all = draw({}, true);
    assert.equal(slider("段距").props.displayValue, "14px");
    all = draw({ writingMode: "vertical", lineHeight: 2.8 });
    assert.equal(slider("段距").props.displayValue, "14px");
    assert.equal(slider("行距").props.max, 2.8);
});

const line = (paragraphIndex: number, charStart: number) => ({ kind: "line", chapterIndex: 1, paragraphIndex, charStart });
const slip = (paragraphIndex: number, id: string) => ({ kind: "annotation", chapterIndex: 1, paragraphIndex, annotation: { id } });
const gap = (paragraphIndex: number) => ({ kind: "gap", chapterIndex: 1, paragraphIndex });

test("換排版後照字找頁：同一個字放大縮小來回，回到原頁", () => {
    const small = [[line(0, 0), line(0, 20), gap(0), line(1, 0)], [line(1, 20), line(1, 40), slip(1, "a")], [line(2, 0)]];
    const big = [[line(0, 0), line(0, 10)], [line(0, 20), line(0, 30)], [line(1, 0), line(1, 10)], [line(1, 20), line(1, 30)], [line(1, 40)], [slip(1, "a")], [line(2, 0)]];
    const spot = spotOfPage(small[1])!;
    assert.deepEqual(spot, { chapterIndex: 1, paragraphIndex: 1, offset: 20 });
    assert.equal(pageOfSpot(big, spot), 3);
    assert.equal(pageOfSpot(small, spot), 1);
    // 落在一行中間也找得到
    assert.equal(pageOfSpot(small, { ...spot, offset: 35 }), 1);
    // 那一頁最前面是批註
    const onSlip = spotOfPage(big[5])!;
    assert.equal(pageOfSpot(big, onSlip), 5);
    assert.equal(pageOfSpot(small, onSlip), 1);
    // 批註刪掉了：停在那一段的結尾
    assert.equal(pageOfSpot([[line(1, 0)], [line(1, 9)], [line(2, 0)]], onSlip), 1);
    assert.equal(spotOfPage([]), null);
});

test("舊進度只有第幾頁：總頁數沒變照原頁，變了照比例", () => {
    assert.equal(pageFromOldCount(7, 15, 15), 7);
    assert.equal(pageFromOldCount(7, 15, 30), 14);
    assert.equal(pageFromOldCount(14, 15, 5), 4);
    assert.equal(pageFromOldCount(7, undefined, 30), 7);
    assert.equal(pageFromOldCount(7, 1, 30), 7);
});

test("進度裡的位置壞掉或那一段不在了，就當沒有", () => {
    const book = [{ paragraphs: ["a", "b"] }];
    assert.equal(readSpot(undefined, book), null);
    assert.equal(readSpot({ chapterIndex: 0, paragraphIndex: 9, offset: 0 }, book), null);
    assert.equal(readSpot({ chapterIndex: 0, paragraphIndex: 1, offset: "x" }, book), null);
    assert.deepEqual(readSpot({ chapterIndex: 0, paragraphIndex: 1, offset: 3, shift: -4 }, book), { chapterIndex: 0, paragraphIndex: 1, offset: 3, shift: -4 });
});
