import { ChevronLeft } from "lucide-react";

/** 標題列左上角的返回：每個 App 同一個大小、粗細（styles/components.css 的 .ui-back-icon）。顏色跟著按鈕 */
export function BackIcon() {
  return <ChevronLeft className="ui-back-icon" aria-hidden="true" />;
}
