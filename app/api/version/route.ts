// app/api/version/route.ts — 現在網站上是哪一次提交：更新 Float 之後用來看新版換好了沒（lib/float-update.ts）。
import { NextResponse } from "next/server";

export const dynamic = "force-static";

export function GET() {
  return NextResponse.json({ commit: process.env.NEXT_PUBLIC_FLOAT_COMMIT || "" });
}
