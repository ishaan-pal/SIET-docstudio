/**
 * Reads an image file as a data URL, downscaling large images so a document
 * stays small enough to be saved in the browser's local storage.
 */
const MAX_WIDTH = 1200;
const KEEP_AS_IS_BYTES = 300_000;
const MAX_PNG_DATA_URL = 1_500_000;

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the image"));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("That file is not a valid image"));
    image.src = src;
  });
}

export async function fileToCompressedDataUrl(file: File): Promise<string> {
  const original = await readAsDataUrl(file);
  // Vector and animated images are kept untouched.
  if (file.type === "image/svg+xml" || file.type === "image/gif") return original;

  const image = await loadImage(original);
  const scale = Math.min(1, MAX_WIDTH / image.naturalWidth);
  if (scale === 1 && file.size <= KEEP_AS_IS_BYTES) return original;

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.naturalWidth * scale);
  canvas.height = Math.round(image.naturalHeight * scale);
  const context = canvas.getContext("2d");
  if (!context) return original;

  // Diagrams and screenshots (PNG) stay lossless unless they are still huge.
  if (file.type === "image/png") {
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL("image/png");
    if (png.length <= MAX_PNG_DATA_URL) return png;
  }

  // JPEG has no transparency, so paint a white background first.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
}
