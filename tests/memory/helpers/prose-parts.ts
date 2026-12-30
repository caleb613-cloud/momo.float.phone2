// 長文寫法的每一塊現在送出的樣子（文筆整理的對照表用）；名字跟 fixtures/prose-tidy-map.json 的 from、to 一樣
import * as bridge from "../../../lib/chat-offline-bridge";
import { PROSE_DEFAULTS } from "../../../lib/house-prose";
import { LONG_TURN_LINES } from "../../../lib/writing-habits";
import { STORY_NOVEL_PROSE_STYLE_SCHEMES } from "../../../lib/story-storage";
import { DREAM_STYLE_FOCUS, dreamStyleReminder } from "../../../lib/dream-story";
import { DREAM_PEEK_STYLE_FOCUS } from "../../../lib/dream-theatre";

const names = { charName: "{{char}}", userName: "{{user}}" };
const own = (text: string) => { const turn = LONG_TURN_LINES.join("\n"); return text.replace(turn, "").split("\n").filter(Boolean).join("\n"); };
export const proseParts = (): Record<string, string> => ({
  "內建・共用": PROSE_DEFAULTS.common, "內建・線下和劇情": PROSE_DEFAULTS.fiction, "內建・日記和信": PROSE_DEFAULTS.first, "內建・專訪": PROSE_DEFAULTS.interview, "內建・共創": PROSE_DEFAULTS.cocreate,
  "每輪・長文共用": LONG_TURN_LINES.join("\n"),
  "每輪・線下": own(bridge.buildOfflineTurnReminder({ ...names, novel: true, met: "{{char}}", rand: () => 0 })),
  "每輪・劇情": own(bridge.buildStoryTurnReminder({ ...names, allowInner: true, length: { minChars: 800, maxChars: 1500 } })),
  "線下格式": [bridge.OFFLINE_CONTENT_RULE_NOVEL, ...bridge.OFFLINE_NOVEL_RULES, bridge.OFFLINE_CONCRETE_RULE, bridge.offlineStyleTokenText("inner"), bridge.OFFLINE_WRITING_RULES[3], ...("NOT_FOR_USER_RULE" in bridge ? [bridge.NOT_FOR_USER_RULE] : [(bridge as { OFFLINE_WRITING_RULES: string[] }).OFFLINE_WRITING_RULES[1]])].join("\n"),
  "線下格式・動作": bridge.offlineStyleTokenText("action").split("\n").filter(line => /側重|配角/.test(line)).join("\n"),
  "群聊線下": [bridge.GROUP_OFFLINE_CONTENT_RULE_NOVEL, bridge.GROUP_OFFLINE_NOVEL_RULE, ...Object.values(bridge.GROUP_OFFLINE_STYLE_RULES), bridge.GROUP_OFFLINE_PERSON_RULES[0]].join("\n"),
  "劇情文風": STORY_NOVEL_PROSE_STYLE_SCHEMES.map(item => item.prompt).join("\n"),
  "夢境側重": [...Object.values(DREAM_STYLE_FOCUS), dreamStyleReminder("inner", "{{char}}"), dreamStyleReminder("inner", "{{char}}", true), dreamStyleReminder("action", "{{char}}"), dreamStyleReminder("action", "{{char}}", true), ...DREAM_PEEK_STYLE_FOCUS.inner, ...DREAM_PEEK_STYLE_FOCUS.action].join("\n"),
});
