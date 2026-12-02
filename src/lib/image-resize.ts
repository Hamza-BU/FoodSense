// Shrinks a photo in the browser before upload: longest side ~1600 px, JPEG.
// Phone photos are 3–12 MB; this makes them a few hundred KB, which uploads
// fast and is plenty for reading a receipt. scaledSize() is pure and tested;
// resizeImageToJpeg() needs a browser (canvas).

export const RECEIPT_MAX_SIDE = 1600;
export const RECEIPT_JPEG_QUALITY = 0.85;

/**
 * The size to draw an image at so its longest side is at most `maxSide`,
 * keeping the aspect ratio. Never upscales; at least 1 px each way.
 */
export function scaledSize(
  width: number,
  height: number,
  maxSide: number = RECEIPT_MAX_SIDE,
): { width: number; height: number } {
  if (!(width > 0 && height > 0 && maxSide > 0)) {
    throw new Error(`Invalid image size ${width}×${height}`);
  }
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

type Drawable = { source: CanvasImageSource; width: number; height: number; close: () => void };

/**
 * Decodes the file upright. createImageBitmap with imageOrientation
 * "from-image" applies the EXIF rotation (phones save portrait photos as
 * rotated landscape pixels + an EXIF tag). Older browsers fall back to an
 * <img>, which current browsers also draw upright.
 */
async function decodeUpright(file: Blob): Promise<Drawable> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // Fall through to <img> (e.g. formats createImageBitmap can't decode).
    }
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    close: () => URL.revokeObjectURL(url),
  };
}

/** Resizes an image file to a JPEG Blob (longest side ≤ maxSide). Browser only. */
export async function resizeImageToJpeg(
  file: Blob,
  { maxSide = RECEIPT_MAX_SIDE, quality = RECEIPT_JPEG_QUALITY } = {},
): Promise<Blob> {
  const image = await decodeUpright(file);
  try {
    const { width, height } = scaledSize(image.width, image.height, maxSide);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas isn't available.");
    // JPEG has no transparency: paint white first (screenshots, PNGs).
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image.source, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Couldn't encode the photo."))),
        "image/jpeg",
        quality,
      ),
    );
  } finally {
    image.close();
  }
}
