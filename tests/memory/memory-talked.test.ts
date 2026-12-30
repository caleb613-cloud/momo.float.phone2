// 第一次聊到、最近一次聊到：照訊息的時間記，連聊三個月還是一條；給他看的字、群聊不寫、舊資料不猜；用量紀錄只記真的送出去的
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { formatLongTermMemories } from "../../lib/memory-injector";
import { loadMemoryEntries } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { talkedNote, talkedOf, withTalk } from "../../lib/memory-talked";
import type { MemoryEntry } from "../../lib/memory-types";
import { readFileSync } from "node:fs";

const DAY = 86_400_000, TZ = "Asia/Taipei";
const at = (day: string, time = "20:00") => new Date(`${day}T${time}:00+08:00`).toISOString();
const entry = (over: Partial<MemoryEntry> = {}) => ({ id: "m", characterId: "c", sourceApp: "chat", type: "long_term", content: "我接受了雜誌專訪。", importance: .5, createdAt: at("2026-09-28"), updatedAt: at("2026-09-28"), ...over }) as MemoryEntry;
const now = Date.parse(at("2026-12-30"));
const show = (item: MemoryEntry, options = {}) => formatLongTermMemories([item], { now, timeZone: TZ, ...options });

test("連續三個月一直重提：還是一條、字沒變長，第一次和最近一次照聊天那天", async () => {
    const { id, sid } = newChar(), start = Date.now() - 92 * DAY, days = [0, 5, 12, 30, 45, 61, 80, 91];
    let content = "";
    for (const [i, day] of days.entries()) {
        const said = i ? "我又提起那次雜誌專訪，說我不後悔" : "我接受了雜誌專訪，說喜歡的人就在身邊";
        // 同一天講好幾次
        ["專訪", "嗯", said, "嗯嗯"].forEach((text, n) => pushChatMessage({ sessionId: sid, role: n % 2 ? "user" : "assistant", content: text, createdAt: new Date(start + day * DAY + n * 600_000).toISOString() } as never));
        setModel(p => JSON.stringify([{ content: said, importance: 3, category: "experience", tags: ["專訪"], room: "bond", ...(i ? { repeat_of: p.match(/\[(M\d+)\]/)?.[1], new_fact: "" } : {}) }]));
        assert.ok((await runSummarizationPipeline(id, "阿澈") as { success: boolean }).success); assert.equal(calls.length, 1);
        const all = (await loadMemoryEntries(id)).filter(item => item.type === "long_term");
        assert.equal(all.length, 1, `第 ${day} 天`); content ||= all[0].content; assert.equal(all[0].content, content);
    }
    const [kept] = await loadMemoryEntries(id), talked = talkedOf(kept, TZ)!;
    const near = (iso: string, day: number) => Math.abs(Date.parse(iso) - (start + day * DAY)) < 3_600_000;
    assert.ok(near(talked.first, 0) && near(talked.last, 91), JSON.stringify(talked)); assert.equal(talked.days, 8);
});

test("同一天只算一次，照角色那邊的日子；補整理以前的不多算、最近一次不倒退", () => {
    let item = entry({ metadata: { talked: { first: at("2026-09-28"), last: at("2026-09-28"), days: 1 } } });
    item = withTalk(item, [at("2026-09-28", "23:50")], TZ); assert.equal(talkedOf(item, TZ)!.days, 1);
    item = withTalk(item, [at("2026-09-29", "00:10")], TZ); assert.equal(talkedOf(item, TZ)!.days, 2);
    // 同樣兩個時間，在倫敦是同一天
    assert.equal(withTalk(entry({ metadata: { talked: { first: at("2026-09-28", "23:50"), last: at("2026-09-28", "23:50"), days: 1 } } }), [at("2026-09-29", "00:10")], "Europe/London").metadata!.talked!["days" as never], 1);
    const back = withTalk(item, [at("2026-08-01")], TZ); assert.deepEqual([talkedOf(back, TZ)!.first, talkedOf(back, TZ)!.last, talkedOf(back, TZ)!.days], [at("2026-08-01"), at("2026-09-29", "00:10"), 3]);
    assert.equal(withTalk(item, [], TZ), item);
});

test("給他看的字：兩天以上才寫，跟事情發生的日期分開，常聊到不報次數；群聊不寫", () => {
    const talked = (first: string, last: string, days: number) => entry({ metadata: { eventAt: at("2026-09-20"), timeSpan: `${at("2026-09-20")} ~ ${at("2026-09-20")}`, talked: { first: at(first), last: at(last), days } } });
    assert.equal(show(talked("2026-09-28", "2026-12-29", 6)), "- 3 個月前（9/20） 我接受了雜誌專訪。〔跟對方聊到這件事：第一次 3 個月前（9/28），最近一次 昨天（12/29），常聊到〕");
    assert.ok(show(talked("2026-12-20", "2026-12-30", 2)).endsWith("〔跟對方聊到這件事：第一次 1 週前（12/20），最近一次 今天（12/30）〕"));
    assert.ok(!show(talked("2026-12-29", "2026-12-29", 1)).includes("聊到")); assert.ok(!/\d+\s*次/.test(show(talked("2026-09-28", "2026-12-29", 40)).replace(/第一次|最近一次/g, "")));
    assert.ok(!show(talked("2026-09-28", "2026-12-29", 6), { talked: false }).includes("聊到"));
    assert.match(readFileSync("lib/group-chat-engine.ts", "utf8"), /formatLongTermMemories\(results, \{ talked: false \}\)/);
});

test("以前存的：用存下和又被提到的時間；沒有、手動加的、搬來的都不寫", () => {
    assert.ok(show(entry({ metadata: { confirmed: 5, confirmedAt: at("2026-12-29") } })).endsWith("〔跟對方聊到這件事：第一次 3 個月前（9/28），最近一次 昨天（12/29）〕"));
    assert.ok(!show(entry()).includes("聊到")); assert.ok(!show(entry({ metadata: { confirmed: 5 } })).includes("聊到")); assert.ok(!show(entry({ metadata: { confirmedAt: "壞掉" } })).includes("聊到"));
    for (const origin of ["user_manual", "import"]) assert.equal(talkedNote(entry({ metadata: { origin, confirmedAt: at("2026-12-29") } }), TZ, iso => iso), "", origin);
});

test("用量紀錄的「最近一次送出」：預覽和離線備稿組好提示詞不寫，真的送私聊才寫", () => {
    const code = readFileSync("lib/chat-engine.ts", "utf8");
    assert.equal(code.split("savePromptSplit(").length - 1, 1); assert.equal(code.split("notePromptSent(llmMessages);").length - 1, 2);
    for (const name of ["export async function previewPromptPayload", "export async function previewPromptRequestSnapshot"]) { const from = code.indexOf(name); assert.ok(from > 0, name); assert.ok(!code.slice(from, from + 4000).includes("notePromptSent"), name); }
    assert.ok(!readFileSync("lib/push-bailout-client.ts", "utf8").includes("PromptSplit"));
});
