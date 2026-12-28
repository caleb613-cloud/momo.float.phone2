"use client";

import type { ReactNode } from "react";
import { ALL_HIDDEN_MESSAGE } from "@/lib/provider-error-text";
import { ErrorText } from "./error-text";

/** 選單裡沒有人：真的還沒有角色，用那一頁原本的話；有人只是都隱藏了，就說清楚，後面接一顆按鈕到「角色顯示」。 */
export function NoOneHere({ hidden, children }: { hidden: boolean; children?: ReactNode }) {
  return hidden ? <ErrorText text={ALL_HIDDEN_MESSAGE} comeBack /> : <>{children}</>;
}
