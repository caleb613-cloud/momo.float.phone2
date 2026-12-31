// Gemini 的生圖模型一律走原生 generateContent：OpenAI 相容端點沒有 /images/edits，新模型在 /images/generations 也會回 404。
// Imagen 相反，只收相容端點的 /images/generations，也不收參考圖。
// 瀏覽器（直連、代理）和伺服器轉發共用這一份。
// 文件：https://ai.google.dev/api/generate-content、https://ai.google.dev/gemini-api/docs/openai
// 尺寸與比例：https://ai.google.dev/gemini-api/docs/generate-content/image-generation

/** 固定用官方主機和 v1beta，不管 Base URL 尾巴寫成 /v1beta/openai、/v1beta 還是 /images/generations */
export const GOOGLE_NATIVE_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export function isGoogleImageBaseUrl(baseUrl: string): boolean {
  try {
    return new URL(baseUrl.trim()).hostname === "generativelanguage.googleapis.com";
  } catch {
    return false;
  }
}

/** 「models/imagen-…」和「imagen-…」都算 */
const modelName = (model: string) => model.trim().replace(/^models\//i, "");
const isImagen = (model: string) => /^imagen/i.test(modelName(model));

/** 要不要走原生端點。Imagen 帶圖也算進來，由 buildGoogleImageRequest 說不支援 */
export function usesGoogleNativeImage(baseUrl: string, model: string, hasReference: boolean): boolean {
  return isGoogleImageBaseUrl(baseUrl) && (hasReference || !isImagen(model));
}

/** 每個 Gemini 生圖模型都收的比例 */
const ASPECT_RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"];

/** 「1024x1536」換成最接近的比例；auto 不送，由 Google 決定 */
export function googleAspectRatio(size?: string): string | undefined {
  const match = /^(\d+)\s*[x×*]\s*(\d+)$/i.exec(size?.trim() ?? "");
  if (!match || !Number(match[1]) || !Number(match[2])) return undefined;
  const target = Math.log(Number(match[1]) / Number(match[2]));
  const distance = (ratio: string) => {
    const [width, height] = ratio.split(":").map(Number);
    return Math.abs(Math.log(width / height) - target);
  };
  return ASPECT_RATIOS.reduce((best, ratio) => (distance(ratio) < distance(best) ? ratio : best));
}

export type GoogleImageRequest = { path: string; headers: Record<string, string>; body: string };

/** 沒有參考圖就只送文字；path 接在 GOOGLE_NATIVE_BASE_URL（或代理地址）後面。金鑰只放 header */
export function buildGoogleImageRequest(params: {
  apiKey: string;
  model: string;
  prompt: string;
  size?: string;
  /** 照這個順序送，提示詞裡的「第幾張」對的就是它 */
  referenceImageDataUrls: string[];
}): GoogleImageRequest {
  const model = modelName(params.model);
  if (isImagen(model)) {
    throw new Error(`「${model}」不收參考圖，到「影像生成 API」換成 Gemini 的生圖模型，或關掉這個角色的參考圖`);
  }
  const images = params.referenceImageDataUrls.map(dataUrl => {
    const image = /^data:([^;]+);base64,([\s\S]+)$/.exec(dataUrl);
    if (!image) throw new Error("參考圖格式無效");
    return { inlineData: { mimeType: image[1], data: image[2] } };
  });
  const aspectRatio = googleAspectRatio(params.size);
  return {
    path: `/models/${encodeURIComponent(model)}:generateContent`,
    headers: { "x-goog-api-key": params.apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: params.prompt }, ...images] }],
      generationConfig: {
        responseModalities: ["TEXT", "IMAGE"],
        // 設定頁的三種尺寸都是 1K 級，跟 Google 預設相同；2.5 Flash Image 也不收 imageSize，所以只送比例
        ...(aspectRatio ? { imageConfig: { aspectRatio } } : {}),
      },
    }),
  };
}

type GooglePart = { thought?: boolean; inlineData?: { mimeType?: string; data?: string }; inline_data?: { mime_type?: string; data?: string } };
type GoogleResponse = {
  candidates?: Array<{ finishReason?: string; content?: { parts?: GooglePart[] } }>;
  promptFeedback?: { blockReason?: string };
};

/** 從 generateContent 的回應拿圖；被擋下或沒有畫圖就丟出看得懂的說明 */
export function parseGoogleImageResponse(json: unknown): { b64: string; mimeType: string } {
  const data = (json ?? {}) as GoogleResponse;
  for (const candidate of data.candidates ?? []) {
    for (const part of candidate.content?.parts ?? []) {
      // thought 是模型思考時的草圖，不是成品
      if (part.thought) continue;
      const b64 = part.inlineData?.data ?? part.inline_data?.data;
      if (b64) return { b64, mimeType: part.inlineData?.mimeType ?? part.inline_data?.mime_type ?? "image/png" };
    }
  }
  const reason = data.promptFeedback?.blockReason ?? data.candidates?.[0]?.finishReason ?? "";
  if (/SAFETY|PROHIBITED|BLOCKLIST|RECITATION|SPII/.test(reason) || data.promptFeedback?.blockReason) {
    throw new Error(`Google 的內容審查擋下了這張圖，換個畫面描述或參考圖再試（${reason}）`);
  }
  throw new Error(`Google 有回應，但沒有給圖片，到「影像生成 API」檢查模型是不是能生圖的${reason ? `（${reason}）` : ""}`);
}
