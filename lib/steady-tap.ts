import type { MouseEvent } from "react";

/**
 * 掛在輸入列的外框上。打字時底部不留橫條的位置，按下按鈕的瞬間輸入框失去焦點，
 * 整列會往上跳，第一下就按空。按下時先不搶焦點，按到了再收鍵盤。
 */
export const steadyTap = {
  onMouseDown(event: MouseEvent<HTMLElement>): void {
    if ((event.target as Element).closest("button")) event.preventDefault();
  },
  onClick(event: MouseEvent<HTMLElement>): void {
    if (!(event.target as Element).closest("button")) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.matches("textarea, input") && event.currentTarget.contains(active)) active.blur();
  },
};
