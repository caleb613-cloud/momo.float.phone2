"use client";

import type { ReactNode } from "react";
import { ALL_HIDDEN_MESSAGE, SHOW_HIDDEN_MESSAGE } from "@/lib/provider-error-text";
import { ErrorText } from "./error-text";

/** 選單裡沒有人：真的還沒有角色，用那一頁原本的話；有人只是都隱藏了，就說清楚，後面接一顆按鈕到「角色顯示」。 */
export function NoOneHere({ hidden, titled, children }: { hidden: boolean; /** 上面的標題已經寫了隱藏 */ titled?: boolean; children?: ReactNode }) {
  return hidden ? <ErrorText text={titled ? SHOW_HIDDEN_MESSAGE : ALL_HIDDEN_MESSAGE} comeBack /> : <>{children}</>;
}
