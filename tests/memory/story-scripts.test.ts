// 劇本、故事檔案、他那邊、結局：假模型，不打真的 API。
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { calls, newChar, setModel } from "./helpers/memory-kit";
import { addStoryFileItem, asOpenQuestion, buildStoryFile, buildStoryFilePrompt, editStoryFileItem, extractStoryExtras, firstKey, isStoryAside, parseStoryFileOps, splitStoryAsides, storyCanEnd, storyEndingIndex, storyFileForPrompt, type StoryFileOp } from "../../lib/story-file";
import { rollStoryDice, STORY_SCRIPT_BOOKS, storyScriptCover, storyScriptPrompt } from "../../lib/story-scripts";
import { createOrGetStorySession, deleteStoryMessage, deleteStoryMessagesFrom, deleteStorySessions, editStoryMessage, loadStoryMessages, loadStorySessions, pushStoryMessage, replaceStoryMessages, updateStorySession, type StoryMessage } from "../../lib/story-storage";

let n = 0;
const newId = () => `f${++n}`;
const names = { char: "阿澈", user: "小滿" };
const none = { shown: [], canEnd: false, newId };
const body = "<content>\n他把傘收起來。\n\n「進來吧。」\n</content>\n<summary>\n兩人到了門口。\n</summary>";
const turn = (block: string, shown = storyFileForPrompt([])) => ({ role: "assistant", ...extractStoryExtras(`${body}\n<story_file>\n${block}\n</story_file>`, { shown, canEnd: false, newId }) });
const texts = (items: ReturnType<typeof buildStoryFile>, kind: string) => items.filter(item => item.kind === kind).map(item => item.text);
const pause = () => new Promise(resolve => setTimeout(resolve, 3));

test("寫全了：正文原樣，檔案、他那邊、結局各自拆開", () => {
  const raw = `<think>要寫 <his_side> 和 <story_file> 日子｜想錯的</think>${body}\n<his_side>\n他在樓下站了一會兒。\n</his_side>\n<story_ending>\n結局：《門口的燈》\n燈一直亮著。\n沒有人去關。\n</story_ending>\n<story_file>\n人物｜阿澈，二十七歲\n- 日子｜四月十二日，搬回來\n說過｜阿澈答應留一盞燈\n未解｜那封信後來怎麼了\n以為｜她只是暫時回來｜她不打算走了\n第一次｜牽手｜過馬路的時候\n</story_file>`;
  const out = extractStoryExtras(raw, { ...none, canEnd: true });
  assert.ok(out.text.endsWith("</summary>") && out.text.includes("他把傘收起來") && !/story_file>\n人物|<\/his_side>|story_ending/.test(out.text));
  assert.equal(out.hisSide, "他在樓下站了一會兒。");
  assert.deepEqual(out.ending, { title: "門口的燈", text: "燈一直亮著。\n沒有人去關。" });
  assert.equal(out.fileOps?.length, 6);
  const items = buildStoryFile([{ role: "assistant", ...out }]);
  assert.deepEqual(texts(items, "date"), ["四月十二日，搬回來", "第一次牽手，過馬路的時候"]);
  assert.deepEqual(texts(items, "open"), ["那封信後來怎麼了？"]);
  assert.equal(items.find(item => item.kind === "belief")?.truth, "她不打算走了");
  assert.equal(extractStoryExtras(raw, none).ending, undefined, "還不能走到結局時不收");
});

test("漏寫、寫壞、寫到一半斷掉：正文照常，檔案維持上一版", () => {
  const before = turn("日子｜四月十二日，搬回來");
  for (const tail of ["", "\n<story_file>\n無\n</story_file>", "\n<story_file>", "\n<story_file>\n日子｜五月", "\n<his_side>\n他走到", "\n<story_file>\n{\"a\":1}\n亂寫｜一行\n更新｜99｜不存在\n解開｜abc\n日子｜\n</story_file>", "\n</story_file>"]) {
    const out = extractStoryExtras(body + tail, none);
    assert.equal(out.text, body, JSON.stringify(tail));
    assert.deepEqual([out.fileOps, out.hisSide, out.ending], [undefined, undefined, undefined]);
    assert.deepEqual(texts(buildStoryFile([before, { role: "assistant", ...out }]), "date"), ["四月十二日，搬回來"]);
  }
  // 放錯位置、沒收尾：只拿掉欄位，後面的摘要還在
  const odd = extractStoryExtras("<content>\n他坐下。\n</content>\n<story_file>\n日子｜五月\n<summary>\n坐下。\n</summary>", none);
  assert.match(odd.text, /他坐下[\s\S]*<summary>\n坐下。/);
  assert.ok(!odd.text.includes("五月"));
});

test("還沒解開的事只收問題，寫出答案的不收", () => {
  assert.equal(asOpenQuestion("那封信後來怎麼了"), "那封信後來怎麼了？");
  assert.equal(asOpenQuestion("車站那天，他有沒有去？"), "車站那天，他有沒有去？");
  for (const bad of ["車站那天，他其實有去", "他去了車站", "他為什麼走？因為生病", "原來信在他那裡？", ""]) assert.equal(asOpenQuestion(bad), "", bad);
});

test("使用者改過、刪過、補過的，之後的回覆蓋不掉", () => {
  const first = turn("人物｜阿澈，二十七歲，修船\n日子｜四月十二日，搬回巷口\n說過｜阿澈答應薄荷活著就不換鎖");
  let edits = [] as ReturnType<typeof editStoryFileItem>;
  const [who, day, said] = buildStoryFile([first]);
  edits = editStoryFileItem(edits, who, "阿澈，二十八歲，修船");
  edits = editStoryFileItem(edits, said, null);
  edits = addStoryFileItem(edits, "open", "鑰匙在哪裡");
  const shown = storyFileForPrompt(buildStoryFile([first], edits));
  const at = (id: string) => shown.findIndex(item => item.id === id) + 1;
  const later = turn(`更新｜${at(who.id)}｜阿澈，三十歲\n更新｜${at(day.id)}｜四月十三日，搬回巷口\n人物｜阿澈，三十歲，在碼頭修船\n說過｜阿澈答應過薄荷活著就不換鎖`, shown);
  const items = buildStoryFile([first, later], edits);
  assert.deepEqual(texts(items, "person"), ["阿澈，二十八歲，修船"]);
  assert.deepEqual(texts(items, "date"), ["四月十三日，搬回巷口"], "沒改過的照樣會更新");
  assert.deepEqual(texts(items, "said"), [], "刪掉的換個說法也不會回來");
  assert.deepEqual(texts(items, "open"), ["鑰匙在哪裡"]);
  // 再改一次、把原本那段刪掉，她寫的都還在
  const again = editStoryFileItem(edits, items.find(item => item.kind === "person")!, "阿澈，二十九歲");
  assert.deepEqual(texts(buildStoryFile([later], again), "person"), ["阿澈，二十九歲"]);
  assert.equal(editStoryFileItem(again, items.find(item => item.kind === "open")!, null).some(edit => edit.kind === "open"), false, "自己補的刪掉就沒了");
  assert.match(buildStoryFilePrompt({ turns: [first], edits, names }).text, /阿澈，二十八歲，修船（使用者寫定，照這條，禁止改）/);
});

test("他以為的改觀：舊的劃掉、留下原因；解開的問題劃掉", () => {
  const one = turn("以為｜她只是暫時回來｜她不打算走\n未解｜那封信後來怎麼了");
  const shown = storyFileForPrompt(buildStoryFile([one]));
  const two = turn("更新｜2｜她這次不走了｜看見行李箱收起來以後\n解開｜1", shown);
  const items = buildStoryFile([one, two]);
  const belief = items.find(item => item.kind === "belief")!;
  assert.deepEqual([belief.text, belief.old, belief.truth], ["她這次不走了", { text: "她只是暫時回來", why: "看見行李箱收起來以後" }, undefined]);
  assert.equal(items.find(item => item.kind === "open")?.done, true);
  assert.deepEqual(texts(buildStoryFile([two]), "belief"), ["她這次不走了"], "原本那段刪掉，留現在這版");
});

test("同一件事不另開一條；已經知道真相的劃掉、不再送；只有時間的不算重要的日子；人物不記當下的動作", () => {
  const { text } = buildStoryFilePrompt({ turns: [], names });
  assert.match(text, /同一件事，禁止另開一條，只能用「更新」或「得知」/);
  assert.match(text, /人物｜.*禁止寫這一段的動作或心情/);
  assert.match(text, /日子｜.*只有時間、沒有發生什麼的禁止寫/);
  // 得知：劃掉，下一輪不送
  const one = turn("以為｜那封信是寄給她的｜其實寄錯了\n以為｜她明天就走｜她改了車票");
  const two = turn("得知｜1", storyFileForPrompt(buildStoryFile([one])));
  const known = buildStoryFile([one, two]);
  assert.deepEqual(known.map(item => Boolean(item.done)), [true, false]);
  assert.deepEqual(storyFileForPrompt(known).map(item => item.text), ["她明天就走"]);
  // 以前存的：讀的時候看成已經知道，原本那段資料不動
  const old = [{ role: "assistant", fileOps: [
    { t: "add", id: "a", kind: "belief", text: "匣子裡裝著首飾" },
    { t: "add", id: "b", kind: "belief", text: "以為紅匣子是赴宴的行頭" },
    { t: "set", target: "a", kind: "belief", text: "原本以為紅匣子是赴宴的行頭，現在得知是說親的物件" },
    { t: "add", id: "c", kind: "belief", text: "以為她只是順路" },
    { t: "add", id: "d", kind: "date", text: "初冬傍晚" },
    { t: "add", id: "e", kind: "date", text: "初冬傍晚，兩人在渡口重逢" },
    { t: "add", id: "f", kind: "date", text: "中秋" },
  ] as StoryFileOp[] }];
  const before = JSON.stringify(old);
  const items = buildStoryFile(old);
  assert.deepEqual(items.filter(item => item.kind === "belief").map(item => Boolean(item.done)), [true, true, false]);
  assert.deepEqual(texts(items, "date"), ["初冬傍晚，兩人在渡口重逢", "中秋"]);
  assert.equal(JSON.stringify(old), before);
  // 她改過的照她的
  const mine = buildStoryFile(old, [{ id: "b", kind: "belief", text: "以為紅匣子是赴宴的行頭" }, { id: "d", kind: "date", text: "初冬傍晚" }]);
  assert.equal(mine.find(item => item.id === "b")?.done, undefined);
  assert.ok(mine.some(item => item.id === "d"));
  for (const time of ["第二天清晨", "3月12日晚上", "週末", "隔天中午"]) assert.equal(buildStoryFile([turn(`日子｜${time}`)]).length, 0, time);
  for (const day of ["生日", "冬至", "四月十二日，搬回來", "春節", "她的生日，十二月三日"]) assert.equal(buildStoryFile([turn(`日子｜${day}`)]).length, 1, day);
});

test("第一次只記一次，之後禁止再寫成第一次", () => {
  const items = buildStoryFile([turn("第一次｜親吻｜在門口"), turn("第一次｜接吻｜在車站\n第一次｜告白｜晚上")]);
  assert.deepEqual(items.map(item => item.first), ["親吻", "告白"]);
  assert.match(items[0].text, /在門口/);
  const { text } = buildStoryFilePrompt({ turns: [turn("第一次｜親吻｜在門口")], names });
  assert.match(text, /已經有過第一次的：親吻。.*禁止再寫成第一次/);
});

test("場外補充：整行括號才算，跟她說的話分得開", () => {
  assert.ok(isStoryAside("（跳到隔天早上）") && isStoryAside(" (skip) "));
  assert.ok(!isStoryAside("我笑了（很小聲）") && !isStoryAside("（一）然後（二）"));
  assert.deepEqual(splitStoryAsides("我把窗關上。\n\n（跳到隔天）"), [{ aside: false, text: "我把窗關上。" }, { aside: true, text: "（跳到隔天）" }]);
  const ask = (rawContent: string) => buildStoryFilePrompt({ turns: [{ role: "user", rawContent }], names }).text;
  assert.match(ask("（跳到隔天）"), /寫在括號裡的是給你的場外指示/);
  assert.doesNotMatch(ask("我把窗關上。"), /場外指示/);
});

test("結局：要夠長才准寫，不預告；寫過就是之後的日子；自由開始的沒有結局", () => {
  const script = { bookId: "second-chance", answers: {}, pace: "fast" as const };
  const turns = Array.from({ length: 9 }, () => ({ role: "assistant" }));
  assert.equal(storyCanEnd(turns.slice(1), script), false);
  assert.equal(storyCanEnd(turns, script), true);
  assert.equal(storyCanEnd(turns), false);
  assert.match(buildStoryFilePrompt({ turns: turns.slice(1), script, names }).text, /禁止收尾、預告結局/);
  assert.match(buildStoryFilePrompt({ turns, script, names }).text, /- <story_ending>/);
  const ended = [...turns, { role: "assistant", ending: { title: "燈", text: "亮著" } }];
  assert.equal(storyEndingIndex(ended), 9);
  assert.match(buildStoryFilePrompt({ turns: ended, script, names }).text, /之後的日子/);
  assert.doesNotMatch(buildStoryFilePrompt({ turns: ended, script, names }).text, /- <story_ending>/);
  assert.doesNotMatch(buildStoryFilePrompt({ turns, names }).text, /結局|劇本/);
});

test("十二本：圖都在、欄位齊、畫面上的例子不進提示詞；沒填的列出來讓模型補", () => {
  assert.equal(STORY_SCRIPT_BOOKS.length, 12);
  for (const book of STORY_SCRIPT_BOOKS) {
    for (const dark of [false, true]) assert.ok(existsSync(`public${storyScriptCover(book.id, dark)}`), book.id);
    const text = storyScriptPrompt({ bookId: book.id, answers: { [book.fields[0].id]: "一起長大" }, pace: "slow", dice: rollStoryDice(() => 0) }, names);
    for (const field of book.fields) assert.ok(!text.includes(field.hint), field.hint);
    assert.match(text, /一起長大/);
    assert.match(text, new RegExp(`沒寫的由你.*${book.fields[1].label.replace(/我們/g, "兩人").replace(/他/g, "阿澈").replace(/我/g, "小滿")}`));
  }
});

test("聊再長，送出去的檔案不會一直變大", () => {
  const turns = Array.from({ length: 200 }, (_, i) => ({ role: "assistant", fileOps: [
    { t: "add", id: `d${i}`, kind: "date", text: `第${i}號事件${"甲乙丙丁戊己庚辛壬癸"[i % 10]}${i * 7919}` },
    { t: "add", id: `b${i}`, kind: "belief", text: `${i * 104729}想法${i}` },
  ] as StoryFileOp[] }));
  const at = Date.now();
  const { text, shown } = buildStoryFilePrompt({ turns, names });
  assert.ok(Date.now() - at < 400);
  assert.ok(shown.length <= 22 && text.length < 3000, `${shown.length} ${text.length}`);
});

const reply = (tail: string) => `${body}\n${tail}`;
const story = (over: Record<string, unknown> = {}) => {
  const { id } = newChar();
  const session = createOrGetStorySession(id, { branchId: `b-${id}`, independentStory: true, ...over });
  const send = async (words: string) => {
    const { generateStoryCompletion } = await import("../../lib/story-engine");
    pushStoryMessage({ sessionId: session.id, role: "user", rawContent: words });
    await pause();
    const now = loadStorySessions().find(item => item.id === session.id)!;
    const result = await generateStoryCompletion(id, loadStoryMessages(session.id), { script: now.script, fileEdits: now.fileEdits, storyMemory: { independent: true } });
    const saved = pushStoryMessage({ sessionId: session.id, role: "assistant", rawContent: result.rawText, renderedContent: result.renderedText, storySummary: result.storySummary, ...(result.cut ? { cut: result.cut } : {}), ...(result.fileOps ? { fileOps: result.fileOps } : {}), ...(result.hisSide ? { hisSide: result.hisSide } : {}), ...(result.ending ? { ending: result.ending } : {}) });
    await pause();
    return saved;
  };
  const file = () => buildStoryFile(loadStoryMessages(session.id), loadStorySessions().find(item => item.id === session.id)?.fileEdits);
  return { id, session, send, file };
};

test("一輪只打一次 API；漏寫也不重打；存下來的正文不帶欄位", async () => {
  const s = story();
  setModel(() => reply("<his_side>\n他沒有走遠。\n</his_side>\n<story_file>\n日子｜四月，搬回來\n</story_file>"));
  const a = await s.send("我站在門口。");
  assert.equal(calls.length, 1);
  assert.ok(!/his_side|story_file/.test(a.rawContent) && a.renderedContent?.includes("他把傘收起來"));
  assert.equal(a.hisSide, "他沒有走遠。");
  setModel(() => body);
  const b = await s.send("我走進去。");
  assert.equal(calls.length, 1);
  assert.equal(b.fileOps, undefined);
  assert.deepEqual(s.file().map(item => item.text), ["四月，搬回來"]);
  // 正文寫完、只斷在後面的欄位：不說「還沒寫完」
  setModel(() => ({ truncated: reply("<story_file>\n日子｜五") }));
  assert.equal((await s.send("然後呢？")).cut, undefined);
  setModel(() => ({ truncated: "<content>\n他把傘" }));
  assert.equal((await s.send("然後呢？")).cut, "length");
});

test("刪一段、重寫一段、失敗放回來、刪劇情：檔案跟著對", async () => {
  const s = story();
  setModel(() => reply("<story_file>\n日子｜四月，搬回來\n</story_file>")); await s.send("一");
  setModel(() => reply("<story_file>\n第一次｜牽手｜過馬路\n更新｜1｜四月十二日，搬回來\n</story_file>")); const two = await s.send("二");
  const both = ["四月十二日，搬回來", "第一次牽手，過馬路"];
  assert.deepEqual(s.file().map(item => item.text), both);
  // 重寫：先拿掉那段（跟畫面同一條路），新的一版沒牽手
  const kept = loadStoryMessages(s.session.id);
  deleteStoryMessagesFrom(s.session.id, two.id);
  assert.deepEqual(s.file().map(item => item.text), ["四月，搬回來"]);
  replaceStoryMessages(s.session.id, kept);
  assert.deepEqual(s.file().map(item => item.text), both, "沒寫成就放回來");
  editStoryMessage(two.id, "<content>\n我改過字\n</content>");
  assert.deepEqual(s.file().map(item => item.text), both, "只改字不影響檔案");
  deleteStoryMessage(two.id);
  assert.deepEqual(s.file().map(item => item.text), ["四月，搬回來"]);
  updateStorySession(s.session.id, { fileEdits: addStoryFileItem([], "said", "她寫的") });
  deleteStorySessions([s.session.id]);
  assert.equal(loadStorySessions().some(item => item.id === s.session.id) || loadStoryMessages(s.session.id).length > 0, false);
});

test("舊存檔照常：沒有新欄位的段落、寫在正文裡的舊格式都不用轉", async () => {
  const s = story({ independentStory: false });
  const old = pushStoryMessage({ sessionId: s.session.id, role: "assistant", rawContent: body, renderedContent: "他把傘收起來。" });
  assert.deepEqual(s.file(), []);
  setModel(() => body);
  await s.send("我進去。");
  assert.equal(calls.length, 1);
  assert.deepEqual(loadStoryMessages(s.session.id)[0], old as StoryMessage);
  assert.equal(loadStorySessions().find(item => item.id === s.session.id)?.script, undefined);
});

test("送出去的有劇本、檔案和規矩；「實際」只給模型、線上和夢境碰不到", async () => {
  const s = story({ script: { bookId: "second-chance", answers: { secret: "我回來是為了找他" }, pace: "normal" } });
  let sent = "";
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: { body: string }) => { sent = JSON.parse(init.body).messages.map((m: { content: string }) => m.content).join("\n"); return new Response(JSON.stringify({ choices: [{ message: { content: reply("<story_file>\n以為｜她不想回信｜信沒有寄到\n</story_file>") }, finish_reason: "stop" }] })); }) as never;
  try { await s.send("（下雨）\n我站在巷口。"); await s.send("我看著他。"); } finally { globalThis.fetch = real; }
  for (const part of ["# 劇本《破鏡重圓》", "只有", "我回來是為了找他", "她不想回信（實際：信沒有寄到。", "心結不會因為一次道歉就解開", "改觀的事才會變。", "禁止替", "惡毒女配", "<story_slip>"]) assert.ok(sent.includes(part), part);
  for (const file of ["lib/dream-engine.ts", "lib/chat-engine.ts", "lib/group-chat-engine.ts", "lib/cocreate-engine.ts"]) if (existsSync(file)) assert.ok(!/story-file|story-scripts/.test(readFileSync(file, "utf8")), file);
  // 畫面不顯示「實際」
  assert.ok(!/\.truth/.test(readFileSync("components/story/story-script-pages.tsx", "utf8")));
});

test("第一次：父親、親手、抱貓、抱怨不算親吻和擁抱，之後真的親吻和擁抱照算", () => {
  for (const name of ["第一次見父親", "母親", "親手做飯", "親自下廚", "相親", "抱貓", "抱著小貓", "抱怨", "牽掛", "擁有自己的家"]) {
    assert.doesNotMatch(firstKey(name), /^(親吻|擁抱|牽手)$/, name);
  }
  for (const name of ["親吻", "親了她一下", "親手背", "接吻", "親臉頰"]) assert.equal(firstKey(name), "親吻", name);
  for (const name of ["擁抱", "抱住她", "被他抱著"]) assert.equal(firstKey(name), "擁抱", name);
  let n = 0;
  const ops = parseStoryFileOps("第一次｜親手做飯｜週六\n第一次｜親吻｜週日\n第一次｜抱貓｜週一\n第一次｜擁抱｜週二", [], () => `f${n++}`);
  assert.deepEqual(buildStoryFile([{ role: "assistant", fileOps: ops }]).map(item => item.first), ["親手做飯", "親吻", "抱貓", "擁抱"]);
});

test("還沒解開的事：帶「因為」「原來」的真問句要留，寫出答案的照樣丟", () => {
  for (const text of ["他是因為什麼才離開的？", "他原來的名字是什麼？", "真相是什麼？", "他原來就認識她嗎？"]) assert.equal(asOpenQuestion(text), text);
  for (const text of ["他離開其實是因為生病？", "他是因為生病才離開的", "原來信是哥哥寄的", "其實誰也沒寄過那封信？", "他沒說是因為不知道怎麼開口？", "因為幾年前的事？"]) assert.equal(asOpenQuestion(text), "", text);
});

test("說過的話：只差一個詞的是兩個約定，換個說法的還是同一個", () => {
  const said = (...lines: string[]) => { let n = 0; return buildStoryFile([{ role: "assistant", fileOps: parseStoryFileOps(lines.map(line => `說過｜${line}`).join("\n"), [], () => `s${n++}`) }]).length; };
  assert.equal(said("週末去看海", "週末去看山"), 2);
  assert.equal(said("他答應六點來接她", "他答應七點來接她"), 2);
  assert.equal(said("週末去看海", "週末會去看海"), 1);
  assert.equal(said("他答應幫她修燈", "他答應過要幫她修燈"), 1);
  let n = 0;
  assert.equal(buildStoryFile([{ role: "assistant", fileOps: parseStoryFileOps("人物｜陳予安，28 歲，編輯\n人物｜陳予安，29 歲，編輯", [], () => `p${n++}`) }]).length, 1);
});
