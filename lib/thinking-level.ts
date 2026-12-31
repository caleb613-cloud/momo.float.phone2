// lib/thinking-level.ts — 每組 API 的推理強度：自動＝什麼都不送（simpleLLMCall 只把輸出上限放寬，見 withThinkingRoom）；低、中、高照各家官方的欄位送。
// 官方文件（2026-12-28 查）：
//   Gemini    https://ai.google.dev/gemini-api/docs/thinking 、 /docs/openai#thinking（2.5 用 token 數，3 之後用等級）
//   OpenAI    https://platform.openai.com/docs/guides/reasoning
//   Anthropic https://platform.claude.com/docs/en/build-with-claude/effort
//   OpenRouter https://openrouter.ai/docs/guides/best-practices/reasoning-tokens 、 DeepSeek https://api-docs.deepseek.com/guides/thinking_mode
import type { LlmProviderKind } from "./llm-provider-adapter";
import type { ApiConfig, ThinkingLevel } from "./settings-types";

export const THINKING_LEVELS: ReadonlyArray<{ value: ThinkingLevel; label: string }> = [
  { value: "low", label: "低" }, { value: "medium", label: "中" }, { value: "high", label: "高" },
];
export const normalizeThinkingLevel = (value: unknown): ThinkingLevel | undefined => THINKING_LEVELS.find(item => item.value === value)?.value;
export const thinkingLevelLabel = (level: ThinkingLevel): string => THINKING_LEVELS.find(item => item.value === level)!.label;

type Family = "gemini-budget" | "gemini-level" | "openai" | "claude" | "deepseek" | "old" | "unknown";
type Target = Pick<ApiConfig, "provider" | "defaultModel">;

/** 看模型名稱認是哪一家；中轉站常在前面加字，所以不從頭比 */
function familyOf(model: string): Family {
  const name = model.toLowerCase();
  if (/embedding|tts|whisper|-image|nano-banana/.test(name)) return "old";
  const gemini = /gemini-(\d+(?:\.\d+)?)/.exec(name);
  if (gemini) return Number(gemini[1]) >= 3 ? "gemini-level" : Number(gemini[1]) >= 2.5 ? "gemini-budget" : "old";
  if (/gemini-/.test(name)) return "gemini-level";
  if (/claude/.test(name)) return /claude-(?:fable|mythos)|claude-opus-(?:4-[5-9]|[5-9])|claude-sonnet-(?:4-[6-9]|[5-9])|claude-haiku-(?:5-[5-9]|[6-9])/.test(name.replace(/(\d)\.(\d)/g, "$1-$2")) ? "claude" : "old";
  if (/deepseek/.test(name)) return "deepseek";
  if (/gpt-(?:[5-9]|\d{2})|gpt-oss|(?:^|\/)o\d/.test(name)) return /-chat\b/.test(name) ? "old" : "openai";
  return /gpt-/.test(name) ? "old" : "unknown";
}

/** 這組的這個等級送不送得出去；不能就回為什麼 */
export function thinkingLevelProblem({ provider, defaultModel }: Target, level: ThinkingLevel): string | null {
  if (!defaultModel.trim()) return "先選模型，才知道收不收";
  const family = familyOf(defaultModel);
  if (family === "old") return "這個模型沒有推理強度可以調，選了也不會送";
  if (family === "gemini-level" && /gemini-3-pro/i.test(defaultModel) && level === "medium") return "這個模型只有低和高，選中不會送";
  if (["Google", "OpenAI", "Anthropic", "DeepSeek", "OpenRouter", "Custom"].includes(provider)) return null;
  return "這家服務商怎麼調還沒確認過，選了也不會送";
}

/** 高的時候想得多，想的字也算在輸出上限裡：另外留位置，正文才不會被切掉 */
const ROOM: Record<ThinkingLevel, number> = { low: 1_024, medium: 8_192, high: 24_576 };
const OUTPUT_TOP = 64_000;
const widen = (cap: unknown, level: ThinkingLevel, share = 1) => {
  const now = Number(cap);
  return now > 0 && now < OUTPUT_TOP ? Math.min(OUTPUT_TOP, Math.max(now + ROOM[level], Math.ceil(now * share))) : cap;
};

/**
 * 自動時模型照樣會想，想的字也算在輸出上限裡：呼叫端給的上限只夠寫正文的，另外加中等的位置。
 * 真的會送低、中、高時由 withThinkingLevel 放寬，這裡不加；不會想的舊模型不加，認不出來的中轉模型要加。
 */
export function withThinkingRoom(cap: number | undefined, config: Target & Pick<ApiConfig, "thinkingLevel">): number | undefined {
  if (!cap || cap >= OUTPUT_TOP || familyOf(config.defaultModel) === "old") return cap;
  const level = normalizeThinkingLevel(config.thinkingLevel);
  return level && !thinkingLevelProblem(config, level) ? cap : Math.min(OUTPUT_TOP, cap + ROOM.medium);
}

/** 把推理強度加進要送的內容。自動、或這個模型不收：原封不動 */
export function withThinkingLevel(body: Record<string, unknown>, kind: LlmProviderKind, config: ApiConfig): Record<string, unknown> {
  const level = normalizeThinkingLevel(config.thinkingLevel);
  if (!level || thinkingLevelProblem(config, level)) return body;
  if (kind === "gemini") {
    const now = (body.generationConfig ?? {}) as Record<string, unknown>;
    return { ...body, generationConfig: {
      ...now,
      ...(now.maxOutputTokens ? { maxOutputTokens: widen(now.maxOutputTokens, level) } : {}),
      thinkingConfig: familyOf(config.defaultModel) === "gemini-budget" ? { thinkingBudget: ROOM[level] } : { thinkingLevel: level.toUpperCase() },
    } };
  }
  if (kind === "anthropic") return { ...body, max_tokens: widen(body.max_tokens, level), output_config: { effort: level } };
  if (config.provider === "OpenRouter") {
    // OpenRouter 照比例分：高的時候八成拿去想
    return { ...body, ...(body.max_tokens ? { max_tokens: widen(body.max_tokens, level, { low: 1.25, medium: 2, high: 5 }[level]) } : {}), reasoning: { effort: level } };
  }
  const next: Record<string, unknown> = { ...body, ...(body.max_tokens ? { max_tokens: widen(body.max_tokens, level) } : {}), reasoning_effort: level };
  if (config.provider === "OpenAI" && familyOf(config.defaultModel) === "openai" && (!config.baseUrl || /^https:\/\/api\.openai\.com(?:\/v1)?\/?$/i.test(config.baseUrl.trim()))) {
    // 官方：會推理的模型不收這些取樣參數，輸出上限也換了名字
    for (const key of ["temperature", "top_p", "frequency_penalty", "presence_penalty"]) delete next[key];
    if (next.max_tokens) { next.max_completion_tokens = next.max_tokens; delete next.max_tokens; }
  }
  return next;
}

/** 服務商因為推理強度拒絕（自動不會送這些欄位，所以一定是選了低、中、高） */
export function isThinkingRejection(status: number, text: string): boolean {
  return (status === 400 || status === 422) && /reasoning[_. ]?effort|thinking[_ ]?(?:level|budget|config)|output_config|\breasoning\b.{0,60}(?:support|unknown|invalid|unrecognized|permitted)|(?:support|unknown|invalid|unrecognized).{0,40}\breasoning\b|does(?:n't| not) support (?:thinking|(?:the )?effort)/i.test(text);
}
export const THINKING_REJECTED_TEXT = "這個模型不收現在的推理強度，到「API 設定」編輯這一組，把推理強度改回自動再試";
