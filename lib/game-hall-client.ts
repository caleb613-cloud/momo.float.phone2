"use client";

import { serverErrorText } from "./server-error-text";
import type { GameComment, GameTemplate } from "./game-types";
import { connectionErrorText } from "./connection-error-text";

type GameHallListResponse = { ok: boolean; games?: GameTemplate[]; error?: string };
type GameHallStateResponse = { ok: boolean; likedIds?: string[]; favoriteIds?: string[]; error?: string };
type GameHallMutationResponse = { ok: boolean; game?: GameTemplate; id?: string; liked?: boolean; favorited?: boolean; likeCount?: number; favoriteCount?: number; error?: string };
type GameHallCommentsResponse = { ok: boolean; comments?: GameComment[]; comment?: GameComment; deletedIds?: string[]; gameId?: string; commentCount?: number; error?: string };
type GameHallAssetResponse = { ok: boolean; url?: string; path?: string; error?: string };

/** 回 200 卻讀不懂或缺欄位（斷網頁面、代理頁）：不能當成空清單或成功 */
const BAD_REPLY_TEXT = "伺服器回的內容讀不懂，等一下再試";

async function readJson<T>(response: Response, valid: (data: T) => boolean): Promise<T> {
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.ok === false) throw new Error(serverErrorText(data?.error, response.status));
  if (!data || typeof data !== "object" || !valid(data as T)) throw new Error(BAD_REPLY_TEXT);
  return data as T;
}

async function fetchJson<T>(input: RequestInfo | URL, valid: (data: T) => boolean, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(input, { ...init, credentials: "include", signal: controller.signal });
    return await readJson<T>(response, valid);
  } catch (err) {
    const text = connectionErrorText(err);
    throw text ? new Error(text) : err;
  } finally { window.clearTimeout(timeout); }
}

const hasGames = (data: GameHallListResponse) => Array.isArray(data.games);
const hasGame = (data: GameHallMutationResponse) => Boolean(data.game?.id);

export async function fetchGameHallTemplates(_userId?: string): Promise<GameTemplate[]> {
  const [list, state] = await Promise.all([
    fetchJson<GameHallListResponse>("/api/game-hall/list", hasGames),
    fetchJson<GameHallStateResponse>("/api/game-hall/state", data => Array.isArray(data.likedIds) && Array.isArray(data.favoriteIds), { cache: "no-store" })
      .catch(() => null),
  ]);
  const games = list.games ?? [];
  // 讚和收藏沒查到時不知道就不要改，不能當成都沒按過
  if (!state) return games;
  const liked = new Set(state.likedIds);
  const favorited = new Set(state.favoriteIds);
  return games.map(game => ({ ...game, likedByMe: liked.has(game.id), favoritedByMe: favorited.has(game.id) }));
}

export async function fetchGameHallTemplate(gameId: string): Promise<GameTemplate> {
  const data = await fetchJson<GameHallMutationResponse>(`/api/game-hall/games?id=${encodeURIComponent(gameId)}`, hasGame, { cache: "no-store" });
  return data.game!;
}

export async function fetchInstalledGameHallTemplates(): Promise<GameTemplate[]> {
  const data = await fetchJson<GameHallListResponse>("/api/game-hall/games?installed=1", hasGames, { cache: "no-store" });
  return data.games!;
}

export async function publishGameTemplate(input: GameTemplate): Promise<GameTemplate> {
  const data = await fetchJson<GameHallMutationResponse>("/api/game-hall/games", hasGame, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  return data.game!;
}
export async function updateGameTemplate(input: GameTemplate): Promise<GameTemplate> {
  const data = await fetchJson<GameHallMutationResponse>("/api/game-hall/games", hasGame, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  return data.game!;
}
export async function deleteGameTemplate(input: { id: string; authorId: string }): Promise<string> {
  const data = await fetchJson<GameHallMutationResponse>("/api/game-hall/games", reply => typeof reply.id === "string" && reply.id !== "", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  return data.id!;
}
export async function toggleGameLike(input: { gameId: string; userId: string }): Promise<{ game?: GameTemplate; liked: boolean; likeCount: number }> {
  const data = await fetchJson<GameHallMutationResponse>("/api/game-hall/games", reply => typeof reply.liked === "boolean" && typeof reply.likeCount === "number", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: input.gameId, userId: input.userId, action: "toggle_like" }) });
  return { game: data.game, liked: data.liked!, likeCount: data.likeCount! };
}
export async function setGameFavorite(input: { gameId: string; userId: string; favorited: boolean }): Promise<{ game?: GameTemplate; favorited: boolean; favoriteCount: number }> {
  const data = await fetchJson<GameHallMutationResponse>("/api/game-hall/games", reply => typeof reply.favorited === "boolean" && typeof reply.favoriteCount === "number", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: input.gameId, userId: input.userId, action: input.favorited ? "favorite" : "unfavorite" }) });
  return { game: data.game, favorited: data.favorited!, favoriteCount: data.favoriteCount! };
}
export async function fetchGameComments(gameId: string): Promise<GameComment[]> {
  const data = await fetchJson<GameHallCommentsResponse>(`/api/game-hall/comments?gameId=${encodeURIComponent(gameId)}`, reply => Array.isArray(reply.comments), { cache: "no-store" });
  return data.comments!;
}
export async function postGameComment(input: { gameId: string; parentId?: string; authorId: string; authorName: string; authorAvatar: string; content: string }): Promise<{ comment: GameComment; commentCount: number }> {
  const data = await fetchJson<GameHallCommentsResponse>("/api/game-hall/comments", reply => Boolean(reply.comment?.id) && typeof reply.commentCount === "number", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  return { comment: data.comment!, commentCount: data.commentCount! };
}
export async function deleteGameComment(input: { commentId: string }): Promise<{ gameId: string; deletedIds: string[]; commentCount: number }> {
  const data = await fetchJson<GameHallCommentsResponse>("/api/game-hall/comments", reply => Boolean(reply.gameId) && Array.isArray(reply.deletedIds) && typeof reply.commentCount === "number", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  return { gameId: data.gameId!, deletedIds: data.deletedIds!, commentCount: data.commentCount! };
}
export async function uploadGameHallAsset(input: { file: Blob; filename: string; kind: "cover" | "avatar" }): Promise<{ url: string; path: string }> {
  const formData = new FormData(); formData.append("file", input.file, input.filename); formData.append("kind", input.kind);
  const data = await fetchJson<GameHallAssetResponse>("/api/game-hall/assets", reply => Boolean(reply.url), { method: "POST", body: formData });
  return { url: data.url!, path: data.path || "" };
}
