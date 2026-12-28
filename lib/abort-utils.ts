export function createAbortError(message = "Aborted"): DOMException {
  return new DOMException(message, "AbortError");
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw createAbortError();
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (error instanceof Error) {
    return error.name === "AbortError" || /aborted|abort/i.test(error.message);
  }
  return false;
}

export function attachAbortSignal(controller: AbortController, signal?: AbortSignal): () => void {
  if (!signal) return () => {};
  if (signal.aborted) {
    controller.abort();
    return () => {};
  }
  const onAbort = () => controller.abort();
  signal.addEventListener("abort", onAbort, { once: true });
  return () => signal.removeEventListener("abort", onAbort);
}

/**
 * 氣泡一條條出現的間隔。畫面看不到時不等：手機切到背景會凍結計時器，
 * 這時被系統關掉的話，還沒輪到的氣泡就不見了（整則回覆其實已經收到）。
 * skip：不等了，馬上往下走（跟 signal 不同，不算中止）。
 */
export function revealDelay(ms: number, signal?: AbortSignal, skip?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  if (skip?.aborted) return Promise.resolve();
  if (typeof document === "undefined" || typeof window === "undefined") return abortableDelay(ms, signal);
  if (document.visibilityState === "hidden") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = (settle: () => void) => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
      skip?.removeEventListener("abort", onLeave);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onLeave);
      window.removeEventListener("beforeunload", onLeave);
      settle();
    };
    const onAbort = () => finish(() => reject(createAbortError()));
    const onLeave = () => finish(resolve);
    const onHide = () => { if (document.visibilityState === "hidden") onLeave(); };
    const timeout = setTimeout(onLeave, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
    skip?.addEventListener("abort", onLeave, { once: true });
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onLeave);
    window.addEventListener("beforeunload", onLeave);
  });
}

export function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timeout);
      reject(createAbortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
