// lib/memory-request-cards.ts — 同一批工具結果裡，要她確認的記憶每一筆都要出現（群聊可能好幾位同時想記）。
import type { ToolResult } from "./tool-executor";

export function pendingMemoryRequests(results: readonly ToolResult[]): NonNullable<ToolResult["pendingRequest"]>[] {
  return results.flatMap(result => result.pendingApproval && result.pendingRequest ? [result.pendingRequest, ...(result.morePendingRequests ?? [])] : []);
}
