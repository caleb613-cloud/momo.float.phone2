// 預設條目拖曳排序：畫面上有折疊行和展開組的標題行，它們不是條目，要換算成完整順序裡的位置。

export type DragRow<T> =
  | { type: "item"; prompt: T }
  | { type: "collapsed"; prompts: T[] }
  | { type: "collapse-header"; count: number };

/**
 * 落在折疊行或組標題上時的目標位置。
 * 往下拖越過折疊行：落在這組後面；往上拖，或落在組標題上：落在這組第一條前面。
 * 回傳值照條目拖曳的約定：目標在拖動的條目後面，表示放到它後面；在前面，表示放到它前面。
 * 這組裡沒有能當落點的條目就回 -1。
 */
export function resolveGroupDrop<T extends { identifier: string }>(
  rows: readonly DragRow<T>[],
  fromRow: number,
  toRow: number,
  ordered: readonly T[],
  fromIndex: number,
  isMoving: (prompt: T) => boolean,
): number {
  const target = rows[toRow];
  if (!target || target.type === "item") return -1;
  const members = target.type === "collapsed"
    ? target.prompts
    : rows.slice(toRow + 1, toRow + 1 + target.count).flatMap(row => (row.type === "item" ? [row.prompt] : []));
  const at = members
    .filter(prompt => !isMoving(prompt))
    .map(prompt => ordered.findIndex(entry => entry.identifier === prompt.identifier))
    .filter(index => index >= 0);
  if (at.length === 0) return -1;
  if (target.type === "collapsed" && toRow > fromRow) {
    const last = Math.max(...at);
    return last > fromIndex ? last : last + 1;
  }
  const first = Math.min(...at);
  return first < fromIndex ? first : first - 1;
}
