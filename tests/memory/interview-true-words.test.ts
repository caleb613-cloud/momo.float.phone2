// 在場：主持人知道兩個人不在同一個世界、只拿得到公開資料；成刊的快問快答只留實錄裡真的說過的話（假 API）
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { composeInterviewArticle, previewInterviewMagazinePromptPayload } from "../../lib/interview-magazine-engine";
import { loadRealWorldSettings, saveRealWorldSettings } from "../../lib/real-world/types";
import { loadUserIdentities, saveUserIdentities } from "../../lib/settings-storage";

const line = (role: string, content: string, id = "") => ({ id: content, role, kind: role === "host" ? "question" : "answer", speakerCharacterId: id || undefined, content, createdAt: "" });

test("主持人、嘉賓、成刊都帶現實世界；使用者的簡介和補充設定不給主持人", async () => {
  const { id } = newChar(), settings = loadRealWorldSettings();
  saveRealWorldSettings({ ...settings, characters: { [id]: { ...(settings.characters[id] ?? {}), worldView: "parallel", meetMode: "no" } } } as never);
  saveUserIdentities([{ ...(loadUserIdentities()[0] ?? {}), id: "u1", name: "小雨", occupation: "設計師", bio: "養了兩隻貓，夜貓子", customSettings: "常叫外送" }] as never);
  const transcript = [line("host", "最想完成什麼？"), line("character", "想去看海。", id), line("user", "我也是。")] as never;
  for (const mode of ["opening", "host", "answer", "article"] as const) {
    const sent = (await previewInterviewMagazinePromptPayload({ theme: "未完成的願望", characterIds: id, userIdentityId: "u1", mode, transcript, question: "最想完成什麼？" })).messages.map(m => String(m.content)).join("\n");
    assert.match(sent, /### 現實世界[\s\S]*另一個真實世界/, mode);
    assert.match(sent, /就是各住各的：禁止寫成同居/, mode);
    if (mode === "answer") continue;
    assert.doesNotMatch(sent, /兩隻貓|夜貓子|外送/, mode);
    assert.match(sent, /設計師/, mode);
    assert.match(sent, /還沒在 <transcript> 裡說出口的，一律禁止當成已知的事/, mode);
  }
});

test("成刊：沒人說過的問答和引語不刊，原話精簡過的留著", async () => {
  const { id } = newChar();
  const transcript = [line("host", "最想完成什麼？"), line("character", "想找一天把船停好，陪她去看一次海。", id), line("host", "妳呢？"), line("user", "我想跟他一起去，帶一條毯子。")] as never;
  setModel(() => JSON.stringify({ title: "看海", subtitle: "一趟還沒出發的路", body: ["兩個人說起海。"], pullQuote: "她半夜回來的腳步聲我都聽得見，只是裝睡。", qa: [
    { q: "最想完成什麼？", a: "把船停好，陪她去看一次海。" }, { q: "誰比較會叫外送？", a: "寧可餓著肚子叫外送也不會吵醒你。" }, { q: "妳呢？", a: "一起去，帶一條毯子。" }], memorySummary: "聊到看海。" }));
  const { article } = await composeInterviewArticle({ theme: "願望", characterIds: id, transcript, issueNumber: 1 });
  assert.deepEqual(article.qa.map(item => item.a), ["把船停好，陪她去看一次海。", "一起去，帶一條毯子。"]);
  assert.equal(article.pullQuote, "");
});
