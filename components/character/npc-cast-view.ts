// 匯入配角的那一刻，把他在攻略本先藏起來。只設這一次，之後照「設定 › 角色顯示」。
import { isHiddenIn, setHiddenIn, VIEW_APPS } from "@/lib/character-view";
import { GENERATED_NPC_TAG } from "@/lib/moments-autopost";
import { loadStrategyGames } from "@/lib/strategy-book";
import type { CastMember } from "@/lib/npc-import";

function shouldHide(member: CastMember): boolean {
  if (member.fresh) return true;
  // 本來就是配角：藏過了，或她已經改成要出現
  if (member.tags?.includes(GENERATED_NPC_TAG)) return false;
  // 在任何一個 App 調過他，就照她的；攻略本裡有他的紀錄也不藏
  return !VIEW_APPS.some(app => isHiddenIn(app.id, member.id)) && !loadStrategyGames().some(game => game.characterId === member.id);
}

/** 回傳這次藏了誰 */
export function hideNewCastInStrategy(members: readonly CastMember[]): CastMember[] {
  const hide = members.filter(shouldHide);
  for (const member of hide) setHiddenIn("strategy", member.id, true);
  return hide;
}
