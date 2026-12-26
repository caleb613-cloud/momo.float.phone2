export type FaceCrop = { x: number; y: number; size: number };

/**
 * 把臉部選區拉回圖內。x、y 是佔圖寬、圖高的比例，size 是佔短邊的比例（方框是正方形）。
 * 還不知道圖多大時原樣返回。
 */
export function clampFaceCrop(crop: FaceCrop, width: number, height: number): FaceCrop {
  if (!(width > 0 && height > 0)) return crop;
  const side = crop.size * Math.min(width, height);
  return {
    ...crop,
    x: Math.max(0, Math.min(Math.max(0, 1 - side / width), crop.x)),
    y: Math.max(0, Math.min(Math.max(0, 1 - side / height), crop.y)),
  };
}
