/** Les polices standard du PDF ne connaissent que l'alphabet occidental. */
export const printable = (text: string) =>
  text
    .replace(/[ŁłĐđı]/g, (c) => ({ Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', ı: 'i' })[c]!)
    .replace(/[\u202f\u2009]/g, ' ')
    // eslint-disable-next-line no-control-regex -- tout l'alphabet occidental, tabulations et retours à la ligne compris
    .replace(/[^\u0000-ÿ€œŒ’‘“”–—…•Ÿ]/g, (c) => c.normalize('NFD').replace(/[^\u0000-ÿ]/g, '') || '?');

export function toBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}
