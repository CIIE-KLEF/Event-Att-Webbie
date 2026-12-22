import QRCode from 'qrcode';
import jsQR from 'jsqr';

export interface GeneratedQr {
  dataUrl: string;
  blob: Blob;
  /** True when decoding the image gives back exactly the intended URL. */
  verified: boolean;
  decodedText: string | null;
}

// Build a QR image for the official link, then decode it again to prove that
// the image points to the right address.
export async function makeQrPng(url: string, size = 320): Promise<GeneratedQr> {
  const dataUrl = await QRCode.toDataURL(url, { width: size, margin: 2 });
  const img = new Image();
  img.src = dataUrl;
  await img.decode().catch(() => undefined);
  let verified = false;
  let decodedText: string | null = null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || size;
    canvas.height = img.naturalHeight || size;
    const ctx = canvas.getContext('2d');
    if (ctx && img.naturalWidth > 0) {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(image.data, image.width, image.height);
      decodedText = decoded?.data ?? null;
      verified = decodedText === url;
    }
  } catch {
    verified = false;
  }
  const blob = await (await fetch(dataUrl)).blob();
  return { dataUrl, blob, verified, decodedText };
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
