import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { buildProofPdf, proofFileError, MAX_PROOF_BYTES } from '../frontend/src/lib/proof';

async function makePdf(pages: number): Promise<File> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage();
  return new File([await doc.save()], 'doc.pdf', { type: 'application/pdf' });
}

describe('proof upload rules', () => {
  it('refuses other types and files over 3 MB', () => {
    expect(proofFileError(new File(['x'], 'a.txt', { type: 'text/plain' }))).toMatch(/not a PDF, JPG or PNG/);
    const big = new File([new Uint8Array(MAX_PROOF_BYTES + 1)], 'big.pdf', { type: 'application/pdf' });
    expect(proofFileError(big)).toMatch(/Maximum is 3 MB/);
    expect(proofFileError(new File(['x'], 'ok.png', { type: 'image/png' }))).toBeNull();
  });

  it('sends a single PDF as it is', async () => {
    const pdf = await makePdf(1);
    expect(await buildProofPdf([pdf])).toBe(pdf);
  });

  it('merges several PDFs into one PDF', async () => {
    const merged = await buildProofPdf([await makePdf(1), await makePdf(2)]);
    expect(merged.name).toBe('proof.pdf');
    const doc = await PDFDocument.load(await merged.arrayBuffer());
    expect(doc.getPageCount()).toBe(3);
  });
});
