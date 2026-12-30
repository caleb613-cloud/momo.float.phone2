/** 彈窗開著時的標題列。
 *  平常整個捲動區在標題列下面淡掉；彈窗長在捲動區裡，遮罩得拿掉，不然彈窗也被切、玻璃看不到後面。
 *  所以彈窗開著時，改成後面每一塊各自切在標題列下緣，彈窗不受影響。樣式在 styles/home-glass.css 的 [data-hg-cut]。 */
const OVER = ".modal-overlay, .viewport-log-overlay, .fixed";
/** 淡出那一段的高度，跟平常的遮罩一樣 */
const FADE = 19;

/** 彈窗後面、碰得到標題列的每一塊，和它自己從哪裡開始看得到（離自己上緣幾 px） */
export function behindDialog(body: Element, headBottom: number): Map<HTMLElement, number> {
  const cuts = new Map<HTMLElement, number>();
  const walk = (parent: Element) => {
    for (const child of parent.children as Iterable<HTMLElement>) {
      if (child.matches(OVER)) continue;
      if (child.querySelector(OVER)) { walk(child); continue; }
      const { top, bottom } = child.getBoundingClientRect();
      if (bottom > top && top < headBottom + FADE) cuts.set(child, Math.round(headBottom - top));
    }
  };
  if (body.querySelector(OVER)) walk(body);
  return cuts;
}

/** 彈窗開著的時候跟著捲動、轉向一直算；關掉就全部還原 */
export function cutBehindDialogs(shell: HTMLElement): () => void {
  let marked = new Set<HTMLElement>();
  const sync = () => {
    const next = new Set<HTMLElement>();
    for (const body of shell.querySelectorAll<HTMLElement>(".page-shell > .page-body")) {
      const head = body.parentElement?.querySelector<HTMLElement>(":scope > .page-header");
      if (!head) continue;
      for (const [part, cut] of behindDialog(body, head.getBoundingClientRect().bottom)) {
        next.add(part);
        part.dataset.hgCut = "";
        part.style.setProperty("--hg-cut", `${cut}px`);
      }
    }
    for (const part of marked) if (!next.has(part)) { delete part.dataset.hgCut; part.style.removeProperty("--hg-cut"); }
    marked = next;
  };
  // 彈窗出現的同一刻就算好，不會先閃一下
  const observer = new MutationObserver(sync);
  observer.observe(shell, { childList: true, subtree: true });
  const moved = () => { if (marked.size || shell.querySelector(`.page-body :is(${OVER})`)) sync(); };
  shell.addEventListener("scroll", moved, { capture: true, passive: true });
  window.addEventListener("resize", moved);
  sync();
  return () => {
    observer.disconnect();
    shell.removeEventListener("scroll", moved, { capture: true });
    window.removeEventListener("resize", moved);
    for (const part of marked) { delete part.dataset.hgCut; part.style.removeProperty("--hg-cut"); }
  };
}
