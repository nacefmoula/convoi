import { PDFDocument as PdfLib } from 'pdf-lib';
import PDFDocument from 'pdfkit';
import { formatDay } from '../../common/dates';
import { BilledClient } from '../billing/document-pdf';
import { printable, toBuffer } from '../billing/pdf-tools';
import { appendPdf } from '../billing/scans';
import { Company } from '../settings/company';

interface FormalNotice {
  company: Company;
  client: BilledClient;
  day: Date;
  subject: string;
  body: string;
  /** Détail des sommes dues, tel que choisi par le bureau. */
  amounts: { label: string; value: string }[];
  invoiceNumber: string;
}

const LEFT = 60;
const WIDTH = 475;

/** Projet de mise en demeure : un courrier A4 prêt à relire et à signer, suivi de la copie de la facture. */
export async function renderFormalNotice(data: FormalNotice, invoicePdf: Buffer): Promise<Buffer> {
  const { company, client } = data;
  const doc = new PDFDocument({ size: 'A4', margin: LEFT, bufferPages: true, info: { Title: `Projet de mise en demeure - facture ${data.invoiceNumber}`, Author: company.name } });
  const output = toBuffer(doc);
  const text = (value: string, options: PDFKit.Mixins.TextOptions = {}) => doc.text(printable(value), { width: WIDTH, ...options });

  doc.font('Helvetica-Bold').fontSize(12).fillColor('#123CA3');
  doc.text(printable(company.name), LEFT, 50);
  doc.font('Helvetica').fontSize(9).fillColor('#111111');
  text([company.address, `${company.postalCode} ${company.city}`, `SIRET : ${company.siret}`, company.rcs].join('\n'), { lineGap: 1.5 });

  doc.font('Helvetica-Bold').fontSize(10);
  doc.text(printable(client.name), 320, 130, { width: 215 });
  doc.font('Helvetica');
  doc.text(printable([client.address, `${client.postalCode} ${client.city}`, client.country === 'FR' ? '' : client.country].filter(Boolean).join('\n')), 320, doc.y + 2, { width: 215, lineGap: 1.5 });

  doc.text(printable(`${company.city}, le ${formatDay(data.day)}`), 320, Math.max(doc.y + 24, 215), { width: 215 });
  doc.text(printable('Lettre recommandée avec accusé de réception'), LEFT, doc.y + 20);
  doc.font('Helvetica-Bold');
  text(`Objet : ${data.subject}`);
  doc.font('Helvetica').moveDown(1.5);
  text(data.body, { lineGap: 2.5, align: 'left' });

  doc.moveDown(1);
  doc.font('Helvetica-Bold');
  text('Détail des sommes dues');
  doc.font('Helvetica').moveDown(0.3);
  data.amounts.forEach(({ label, value }, i) => {
    const last = i === data.amounts.length - 1 && data.amounts.length > 1;
    doc.font(last ? 'Helvetica-Bold' : 'Helvetica');
    const y = doc.y;
    doc.text(printable(label), LEFT, y, { width: 350 });
    const next = doc.y;
    doc.text(printable(value), LEFT + 355, y, { width: 120, align: 'right' });
    doc.y = Math.max(next, doc.y) + 3;
  });
  doc.font('Helvetica');
  doc.text('', LEFT, doc.y + 24);
  text(`Pour ${company.name},\nNom, qualité et signature :`);
  doc.moveDown(3);
  doc.fontSize(8).fillColor('#666666');
  text(`Pièce jointe : copie de la facture ${data.invoiceNumber}.`);
  doc.end();

  const letter = await PdfLib.load(await output);
  await appendPdf(letter, await PdfLib.load(invoicePdf));
  return Buffer.from(await letter.save());
}
