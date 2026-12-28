// lib/memory-proof-runner.ts — 把核對沒過的一條加回去：她按了就當成她親手寫的，之後整理都照留
import { loadUnproven, removeUnproven } from "./memory-proof";
import { loadMemoryConfig, saveMemoryEntry } from "./memory-storage";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";
import { resolveAuxiliaryApiConfig } from "./settings-storage";

export async function keepUnproven(characterId: string, id: string): Promise<boolean> {
  const item = loadUnproven(characterId).find(entry => entry.id === id);
  if (!item) return false;
  const api = loadMemoryConfig().vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
  let embedding: number[] | undefined;
  // 跟手動新增一樣補向量；算不出來也照存，靠關鍵字想起
  if (api && resolveEmbeddingModel(api)) try { embedding = (await generateEmbedding(item.entry.content, api, { timeoutMs: 15000 })) ?? undefined; } catch { /* 先不帶 */ }
  const now = new Date().toISOString();
  if (!(await saveMemoryEntry({ ...item.entry, embedding, createdAt: now, updatedAt: now, metadata: { ...(item.entry.metadata ?? {}), origin: "user_manual" } }))) return false;
  removeUnproven(characterId, id);
  return true;
}
