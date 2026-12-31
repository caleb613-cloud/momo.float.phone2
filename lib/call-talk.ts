// lib/call-talk.ts — 語音、視訊通話（私聊、群聊、圍觀群）怎麼說話：禁止的事只講一次，放在最新訊息旁邊的「這一輪照做」。
// 每一條跟打字私聊同一份（private-talk）；打字才有的長短、則數、忙不忙不套用，句數照通話格式。私聊格式自己帶進來、通話原本沒有的冠封號不加。
// 自訂 App 借用群聊通話時不用這份。原本在哪、現在在哪：docs/slim-talk/call.md（測試照同一份對）。
import { PRIVATE_LENGTH_LINE, PRIVATE_TURN_LINES } from "./private-talk";
import { OWN_LIMITS } from "./writing-habits";

const TITLES = ["禁止因為對方提到某件事就冠封號，禁止無故叫大當家、老大、大科學家、大工程師、大小姐", "禁止無故叫大當家、老大、大科學家、大小姐"] as const;
/** 打字才有的兩條：則數快慢跟著心情和忙不忙走、一則大約幾個字 */
const typedOnly = (line: string) => line === PRIVATE_LENGTH_LINE || line.startsWith("- 則數、快慢照個性");

export const CALL_ONCE_LINES: readonly string[] = [
  ...PRIVATE_TURN_LINES.filter(line => !typedOnly(line)).map(line => line.replace(...TITLES)),
  `- 像平常講電話，口語，沒說完也行，說完就停；一次說幾句照上面的通話格式。${OWN_LIMITS}`,
];
