import test from "node:test";
import assert from "node:assert/strict";
import { isCalendarDraftChanged, type CalendarEventDraft } from "../../components/calendar/event-edit-modal";

test("日曆編輯：有改過才擋點外面關閉，改回原樣或只補空欄位不算", () => {
  const opened: CalendarEventDraft = { date: "2026-01-02", startTime: "09:00", endTime: "10:00", location: "", title: "散步", emoji: "📌" };
  assert.equal(isCalendarDraftChanged(opened, { ...opened }), false);
  assert.equal(isCalendarDraftChanged(opened, { ...opened, endDate: "", kind: undefined }), false);
  assert.equal(isCalendarDraftChanged(opened, { ...opened, title: "寫到一半" }), true);
  assert.equal(isCalendarDraftChanged(opened, { ...opened, kind: "meetup" }), true);
  assert.equal(isCalendarDraftChanged({ ...opened, colorKey: "blue" }, { ...opened, colorKey: undefined }), true);
});
