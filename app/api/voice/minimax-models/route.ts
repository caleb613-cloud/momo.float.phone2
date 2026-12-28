import { NextResponse } from "next/server";
import { proxyFetch } from "@/lib/proxy-fetch";

export const runtime = "nodejs";
export const maxDuration = 15;

// 只轉送到 Minimax 自己的兩個網址，金鑰不送去別處
const MINIMAX_BASE_URLS = ["https://api.minimaxi.com/v1", "https://api.minimax.io/v1"];

/** 代問 Minimax 有哪些模型；原樣回傳編號，挑語音的在前端做（lib/voice-models.ts） */
export async function POST(request: Request) {
    const body = await request.json().catch(() => ({}));
    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    const baseUrl = String(body.baseUrl || MINIMAX_BASE_URLS[0]).replace(/\/$/, "");
    if (!apiKey) return NextResponse.json({ error: "missing_api_key" }, { status: 400 });
    if (!MINIMAX_BASE_URLS.includes(baseUrl)) return NextResponse.json({ error: "invalid_base_url" }, { status: 400 });
    try {
        const response = await proxyFetch(`${baseUrl}/models`, { headers: { Authorization: `Bearer ${apiKey}` } });
        const data = await response.json().catch(() => null) as { data?: Array<{ id?: unknown }>; base_resp?: { status_code?: number } } | null;
        if (!response.ok || data?.base_resp?.status_code) return NextResponse.json({ error: "list_models_failed" }, { status: response.ok ? 502 : response.status });
        return NextResponse.json({ data: Array.isArray(data?.data) ? data.data.map(item => ({ id: item?.id })) : [] });
    } catch {
        return NextResponse.json({ error: "list_models_failed" }, { status: 502 });
    }
}
