import { BadRequestException } from '@nestjs/common';
import { PDFDocument as PdfLib } from 'pdf-lib';
import PDFDocument from 'pdfkit';
import { detectFileType } from '../files/upload';
import { printable, toBuffer } from './pdf-tools';

const MAX_PDF_PAGES = 20;

/**
 * Une page de lettre de voiture sera jointe à la facture : on vérifie dès l'envoi qu'elle s'y
 * intègre, plutôt que de bloquer la facturation plus tard.
 */
export async function checkScan(content: Buffer) {
  const { mimeType } = detectFileType(content, false);
  if (mimeType !== 'image/jpeg' && mimeType !== 'application/pdf') {
    throw new BadRequestException('Pages de la lettre de voiture : JPEG ou PDF uniquement');
  }
  let pages: number;
  try {
    pages = (await scanToPdf(content, mimeType, 'Contrôle')).getPageCount();
  } catch {
    throw new BadRequestException('Page illisible ou protégée : scannez-la de nouveau');
  }
  if (pages > MAX_PDF_PAGES) throw new BadRequestException(`PDF trop long (${MAX_PDF_PAGES} pages maximum)`);
}

/** Un PDF est repris tel quel ; une photo est placée sur une page A4 avec un titre. */
export async function scanToPdf(content: Buffer, mimeType: string, title: string): Promise<PdfLib> {
  if (mimeType === 'application/pdf') {
    const copy = await PdfLib.create();
    await appendPdf(copy, await PdfLib.load(content));
    return copy;
  }
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const output = toBuffer(doc);
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#123CA3').text(printable(title));
  // pdfkit redresse la photo selon l'orientation enregistrée par le téléphone
  doc.image(content, 40, 65, { fit: [515, 735], align: 'center' });
  doc.end();
  return PdfLib.load(await output);
}

export async function appendPdf(target: PdfLib, source: PdfLib) {
  for (const page of await target.copyPages(source, source.getPageIndices())) target.addPage(page);
}
