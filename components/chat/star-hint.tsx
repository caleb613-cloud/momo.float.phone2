"use client";

import { useEffect, useMemo } from "react";
import type { ChatMessage } from "@/lib/chat-storage";
import { rememberStarLearned, starHintLearned, waitsForStar } from "@/lib/star-hint";

/**
 * 她傳了、他還沒回：最後一則下面一行小字。收過幾次回覆就不再出現。
 * 位置從她傳出去到他回來都一樣高：跟著她那一則一起排好，按了星星只是把字藏起來，捲動位置不會動。
 */
export function StarHint({ messages, quiet, unsaved }: { messages: readonly ChatMessage[]; quiet: boolean; unsaved: (id: string) => boolean }) {
  const waiting = waitsForStar(messages);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const learned = useMemo(() => !waiting || starHintLearned(), [waiting, messages.length]);
  useEffect(() => { if (waiting && learned) rememberStarLearned(); }, [waiting, learned]);
  if (!waiting || learned) return null;
  const hidden = quiet || unsaved(waiting.id);
  return <div className="chat-msg-rejected-note chat-star-hint" data-side="self" data-quiet={hidden ? "" : undefined} aria-hidden={hidden || undefined}>傳完按右下的星星，才會有回覆</div>;
}
