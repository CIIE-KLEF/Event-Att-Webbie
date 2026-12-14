// Shared rules for student document uploads: PDF, JPG or PNG, 3 MB each, sent as one PDF.
export const MAX_PROOF_BYTES = 3 * 1024 * 1024;
export const PROOF_ACCEPT = 'application/pdf,image/jpeg,image/png';
const PROOF_TYPES = PROOF_ACCEPT.split(',');

export const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);

// Returns the reason a single file is refused, or null when it is fine.
export function proofFileError(file: File): string | null {
  if (!PROOF_TYPES.includes(file.type)) return `${file.name} is not a PDF, JPG or PNG.`;
  if (file.size > MAX_PROOF_BYTES) return `${file.name} is ${mb(file.size)} MB. Maximum is 3 MB.`;
  return null;
}

// A single PDF is sent as it is. Several files, or any image, are merged into one PDF.
export async function buildProofPdf(files: File[]): Promise<File> {
  if (files.length === 1 && files[0].type === 'application/pdf') return files[0];
  const { PDFDocument } = await import('pdf-lib');
  const out = await PDFDocument.create();
  for (const file of files) {
    const bytes = await file.arrayBuffer();
    if (file.type === 'application/pdf') {
      const src = await PDFDocument.load(bytes).catch(() => {
        throw new Error(`${file.name} could not be read. Remove any password and try again.`);
      });
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach((page) => out.addPage(page));
    } else {
      const img = file.type === 'image/png' ? await out.embedPng(bytes) : await out.embedJpg(bytes);
      const page = out.addPage([img.width, img.height]);
      page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    }
  }
  const merged = new File([(await out.save()) as BlobPart], 'proof.pdf', { type: 'application/pdf' });
  if (merged.size > MAX_PROOF_BYTES) {
    throw new Error(`The merged PDF is ${mb(merged.size)} MB. Maximum is 3 MB. Remove a file or use a smaller scan.`);
  }
  return merged;
}
