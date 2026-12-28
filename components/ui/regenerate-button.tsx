"use client";

/** 失敗說明後面的「重新生成」：她按了才送。樣子跟失敗說明裡的「去設定」一樣，字型和顏色都用那一頁自己的 */
export function RegenerateButton({ onClick, disabled, children = "重新生成" }: { onClick: () => void; disabled?: boolean; children?: string }) {
  // 前面空一格：換到下一行時空格會不見，這顆就對齊那一行的開頭
  return (
    <>{" "}<button
      type="button"
      className="error-settings-link regen-link"
      disabled={disabled}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => { event.stopPropagation(); onClick(); }}
    >
      {children}
    </button></>
  );
}
