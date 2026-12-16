/** Les polices standard du PDF ne connaissent que l'alphabet occidental. */
export const printable = (text: string) =>
  text
    .replace(/[ŁłĐđı]/g, (c) => ({ Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', ı: 'i' })[c]!)
    .replace(/[  ]/g, ' ')
    .replace(/[^\u0000-ÿ€œŒ’‘“”–—…•Ÿ]/g, (c) => c.normalize('NFD').replace(/[^\u0000-ÿ]/g, '') || '?');

export function toBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}
