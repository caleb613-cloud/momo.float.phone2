// 把測試的時鐘撥到指定的時刻再往下走：跟「今天」「幾點」有關的測試，半夜或過幾天再跑也一樣
const Real = Date;
export function setClock(at: number): void {
    const shift = at - Real.now();
    class Shifted extends Real {
        constructor(...args: unknown[]) { if (args.length === 0) super(Real.now() + shift); else super(...(args as [number])); }
        static now(): number { return Real.now() + shift; }
    }
    (globalThis as { Date: unknown }).Date = Shifted;
}
