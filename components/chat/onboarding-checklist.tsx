"use client";

import { isToolFlowMessage } from "@/lib/tool-flow-message";
import { useCallback, useEffect, useState } from "react";
import { Check } from "lucide-react";
import { kvGet, kvSet } from "@/lib/kv-db";
import { embeddingSetupUsable, resolveEmbeddingSetup } from "@/lib/embedding-setup";
import { openVectorSetup } from "@/lib/vector-setup-request";
import { isChatApiConfigReady, loadApiConfigs, loadBindingConfig } from "@/lib/settings-storage";
import { loadCharacters } from "@/lib/character-storage";
import { orderCharacters } from "@/lib/character-view";
import { CHAT_MESSAGE_PUSHED_EVENT, addChatContact, createOrGetSession, loadChatContacts, loadChatMessages, loadChatSessions, type ChatSession } from "@/lib/chat-storage";
import { mascotNavigate } from "@/lib/mascot-events";

export const ONBOARDING_DISMISSED_KEY = "float_onboarding_dismissed_v1";

/** 「設定向量記憶」按過跳過 */
export const ONBOARDING_VECTOR_SKIPPED_KEY = "float_onboarding_vector_skipped_v1";

/** vector 是選用的：沒設也算走完，不會讓清單一直掛著 */
type Progress = { api: boolean; vector: boolean; character: boolean; chat: boolean };

export function readProgress(): Progress {
  const characters = loadCharacters();
  const characterIds = new Set(characters.map(c => c.id));
  const chatted = loadChatSessions().some(
    s => !s.isGroup && characterIds.has(s.contactId) && loadChatMessages(s.id).some(m => m.role === "assistant" && !isToolFlowMessage(m) && Boolean(m.content?.trim() || m.mediaType)),
  );
  const apis = loadApiConfigs();
  return { api: apis.some(isChatApiConfigReady), vector: embeddingSetupUsable(resolveEmbeddingSetup(loadBindingConfig(), apis)), character: characters.length > 0, chat: chatted };
}

/** 新手清單：只在尚未完成且沒按「先不用」時顯示，放在聊天列表上方。 */
export function OnboardingChecklist({ onOpenSession }: { onOpenSession: (session: ChatSession) => void }) {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [dismissed, setDismissed] = useState(true);
  const [vectorSkipped, setVectorSkipped] = useState(() => kvGet(ONBOARDING_VECTOR_SKIPPED_KEY) === "1");

  const refresh = useCallback(() => {
    // 走完或按過「先不用」就不用再算
    if (kvGet(ONBOARDING_DISMISSED_KEY) !== "1") setProgress(prev => (prev?.api && prev.character && prev.chat ? prev : readProgress()));
  }, []);

  useEffect(() => {
    setDismissed(kvGet(ONBOARDING_DISMISSED_KEY) === "1");
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("settings-bindings-updated", refresh);
    // 收到第一則回覆就打勾，不用等重開
    window.addEventListener(CHAT_MESSAGE_PUSHED_EVENT, refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("settings-bindings-updated", refresh);
      window.removeEventListener(CHAT_MESSAGE_PUSHED_EVENT, refresh);
    };
  }, [refresh]);

  if (dismissed || !progress || (progress.api && progress.character && progress.chat)) return null;

  const openChat = () => {
    const first = orderCharacters(loadCharacters())[0];
    if (!first) return;
    if (!loadChatContacts().some(c => c.characterId === first.id)) addChatContact(first.id);
    onOpenSession(createOrGetSession(first.id));
  };

  const steps: { label: string; done: boolean; enabled: boolean; note?: string; onClick: () => void; onSkip?: () => void }[] = [
    { label: "設定 API", done: progress.api, enabled: true, onClick: () => mascotNavigate("settings", "api") },
    ...(vectorSkipped && !progress.vector ? [] : [{
      label: "設定向量記憶", done: progress.vector, enabled: true, note: "選用：讓他照意思想起舊事", onClick: openVectorSetup,
      onSkip: () => { kvSet(ONBOARDING_VECTOR_SKIPPED_KEY, "1"); setVectorSkipped(true); },
    }]),
    { label: "建立第一個角色", done: progress.character, enabled: true, onClick: () => mascotNavigate("characters") },
    { label: "開始聊天", done: progress.chat, enabled: progress.character, note: "「傳送」只送出訊息，再按旁邊的回覆鍵他才會回", onClick: openChat },
  ];

  return (
    <div className="chat-onboarding mb-3 rounded-2xl border border-[var(--c-card-border)] bg-[var(--c-card)] px-4 py-3">
      <div className="flex items-center justify-between">
        <span className="ts-14 text-[var(--c-text-title)]">開始使用</span>
        <button
          type="button"
          className="ts-12 text-[var(--c-icon)]"
          onClick={() => { kvSet(ONBOARDING_DISMISSED_KEY, "1"); setDismissed(true); }}
        >
          先不用
        </button>
      </div>
      <div className="mt-2 flex flex-col">
        {steps.map((step, index) => (
          <div key={step.label} className="flex items-center gap-2">
          <button
            type="button"
            disabled={!step.enabled || step.done}
            onClick={step.onClick}
            className="flex min-w-0 flex-1 items-center gap-3 py-2 text-left disabled:opacity-60"
          >
            <span
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--c-icon)] ts-12 text-[var(--c-icon)]"
              aria-hidden
            >
              {step.done ? <Check size={12} /> : index + 1}
            </span>
            <span className={`ts-14 ${step.done ? "text-[var(--c-icon)] line-through" : "text-[var(--c-text-title)]"}`}>
              {step.label}
              {step.note && !step.done && <span className="block ts-12 text-[var(--c-icon)]">{step.note}</span>}
            </span>
            <span className="sr-only">{step.done ? "已完成" : "未完成"}</span>
          </button>
          {step.onSkip && !step.done && <button type="button" className="ts-12 shrink-0 py-2 text-[var(--c-icon)]" aria-label={`跳過${step.label}`} onClick={step.onSkip}>跳過</button>}
          </div>
        ))}
      </div>
    </div>
  );
}
