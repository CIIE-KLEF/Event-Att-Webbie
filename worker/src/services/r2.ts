import type { Env } from '../config';

export async function uploadToR2(
  bucket: R2Bucket,
  key: string,
  data: ArrayBuffer,
  contentType: string
): Promise<{ key: string; size: number; sha256: string }> {
  const body = new Blob([data], { type: contentType });
  await bucket.put(key, body, {
    httpMetadata: {
      contentType,
      cacheControl: contentType === 'application/pdf' ? 'private, no-store' : 'private, max-age=3600'
    }
  });
  const sha256 = await computeSha256(data);
  return { key, size: data.byteLength, sha256 };
}

export async function downloadFromR2(
  bucket: R2Bucket,
  key: string
): Promise<{ data: ArrayBuffer; contentType: string; size: number } | null> {
  const obj = await bucket.get(key);
  if (!obj) return null;
  const data = await obj.arrayBuffer();
  return { data, contentType: obj.httpMetadata?.contentType || 'application/octet-stream', size: obj.size };
}

export function deleteFromR2(bucket: R2Bucket, key: string): Promise<void> {
  return bucket.delete(key);
}

async function computeSha256(data: ArrayBuffer): Promise<string> {
  // Workers has crypto.subtle
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = new Uint8Array(hashBuffer);
  return Array.from(hashArray).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function isValidPdfMagicBytes(data: ArrayBuffer): boolean {
  // %PDF- header check (first 4 bytes)
  const header = new Uint8Array(data, 0, 4);
  return header[0] === 0x25 && header[1] === 0x50 && header[2] === 0x44 && header[3] === 0x46;
}

export function isValidImageMagicBytes(data: ArrayBuffer, mime: string): boolean {
  const bytes = new Uint8Array(data, 0, Math.min(12, data.byteLength));
  if (mime === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mime === 'image/webp') {
    // RIFF....WEBP
    const ascii = (start: number) => String.fromCharCode(...bytes.slice(start, start + 4));
    return bytes.length >= 12 && ascii(0) === 'RIFF' && ascii(8) === 'WEBP';
  }
  return false;
}
