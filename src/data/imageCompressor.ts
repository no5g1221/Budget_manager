// ===== レシート／見積書画像の圧縮＆EXIF自動除去サービス =====
// Canvas再描画を経由することで EXIF（GPS位置情報等）を自動的に完全除去する

export interface CompressedReceiptResult {
  mimeType: string;
  fullImage: Blob;
  thumbnailImage: Blob;
  byteSize: number;
}

const MAX_FULL_EDGE = 1280;
const MAX_THUMB_EDGE = 240;

function loadImageFromFile(file: File | Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("画像の読み込みに失敗しました。"));
    };
    img.src = url;
  });
}

function renderScaledCanvas(
  source: HTMLImageElement,
  maxEdge: number,
): HTMLCanvasElement {
  const srcW = source.naturalWidth || source.width;
  const srcH = source.naturalHeight || source.height;
  const scale = Math.min(1, maxEdge / Math.max(srcW, srcH, 1));
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("画像処理コンテキストの初期化に失敗しました。");
  }
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(source, 0, 0, targetW, targetH);
  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("画像のエンコードに失敗しました。"));
      },
      mimeType,
      quality,
    );
  });
}

// WebP対応ならWebP、非対応ブラウザはJPEGへ自動フォールバック
async function encodePreferred(canvas: HTMLCanvasElement, quality: number): Promise<{ blob: Blob; mimeType: string }> {
  try {
    const webp = await canvasToBlob(canvas, "image/webp", quality);
    if (webp.type === "image/webp") {
      return { blob: webp, mimeType: "image/webp" };
    }
  } catch {
    // JPEGへフォールバック
  }
  const jpeg = await canvasToBlob(canvas, "image/jpeg", quality);
  return { blob: jpeg, mimeType: "image/jpeg" };
}

export async function compressReceiptImage(file: File | Blob): Promise<CompressedReceiptResult> {
  if (!file.type.startsWith("image/")) {
    throw new Error("画像ファイル（JPEG / PNG / WebP等）を選択してください。");
  }

  const img = await loadImageFromFile(file);
  const fullCanvas = renderScaledCanvas(img, MAX_FULL_EDGE);
  const thumbCanvas = renderScaledCanvas(img, MAX_THUMB_EDGE);

  const fullEncoded = await encodePreferred(fullCanvas, 0.78);
  const thumbEncoded = await encodePreferred(thumbCanvas, 0.72);

  return {
    mimeType: fullEncoded.mimeType,
    fullImage: fullEncoded.blob,
    thumbnailImage: thumbEncoded.blob,
    byteSize: fullEncoded.blob.size + thumbEncoded.blob.size,
  };
}

// バックアップ出力用：Blob → Data URL
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("画像のシリアライズに失敗しました。"));
    reader.readAsDataURL(blob);
  });
}

// バックアップ復元用：Data URL → Blob
export function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(",");
  if (!header || !base64) {
    throw new Error("画像データの形式が不正です。");
  }
  const mimeMatch = header.match(/data:([^;]+);base64/);
  const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
