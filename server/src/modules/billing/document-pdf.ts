import { Prisma } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { Company } from '../settings/company';
import { printable, toBuffer } from './pdf-tools';
import { AmountLine, lineTotal, vatRatesOf } from './totals';

/** Client tel qu'il figure sur le document (figé à l'émission d'une facture). */
export interface BilledClient {
  name: string;
  address: string;
  postalCode: string;
  city: string;
  country: string;
  siret: string | null;
  vatNumber: string | null;
}

export const billedClient = ({ name, address, postalCode, city, country, siret, vatNumber }: BilledClient): BilledClient => ({
  name, address, postalCode, city, country, siret, vatNumber,
});

export interface BusinessDocument {
  title: 'DEVIS' | 'FACTURE' | 'AVOIR';
  number: string | null; // null = brouillon
  /** Dates et références, sous le titre. */
  details: [label: string, value: string][];
  company: Company;
  client: BilledClient;
  lines: (AmountLine & { designation: string; unit: string | null; loadingMeters?: Prisma.Decimal | null })[];
  /** TVA figée à l'émission, quand elle ne se déduit pas des lignes (avoir qui solde une facture). */
  vatRates?: Prisma.JsonValue | null;
  totals: { totalHt: Prisma.Decimal; totalVat: Prisma.Decimal; totalTtc: Prisma.Decimal };
  /** Paragraphes sous les totaux : conditions de règlement, mentions légales... */
  mentions: string[];
}

const BLUE = '#123CA3';
const RED = '#E51B24';
const BLACK = '#111111';
const GREY = '#666666';
const LEFT = 40;
const WIDTH = 515;
const BOTTOM = 770;

const COLUMNS = [
  { label: 'Désignation', x: 46, width: 219, align: 'left' },
  { label: 'Qté', x: 270, width: 60, align: 'right' },
  { label: 'PU HT', x: 335, width: 75, align: 'right' },
  { label: 'TVA', x: 415, width: 45, align: 'right' },
  { label: 'Total HT', x: 465, width: 84, align: 'right' },
] as const;

const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const money = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });

const euros = (value: Prisma.Decimal) => printable(money.format(value.toNumber()));
const decimal = (value: Prisma.Decimal.Value) => printable(number.format(Number(value)));

/** Mise en page commune des devis, factures et avoirs. */
export async function renderDocument(data: BusinessDocument): Promise<Buffer> {
  const { company, client } = data;
  const doc = new PDFDocument({
    size: 'A4',
    margin: LEFT,
    bufferPages: true,
    info: { Title: `${data.title} ${data.number ?? '(brouillon)'}`, Author: company.name },
  });
  const output = toBuffer(doc);
  const text = (value: string, x: number, y: number, options: PDFKit.Mixins.TextOptions = {}) =>
    doc.text(printable(value), x, y, options);

  // Émetteur
  doc.font('Helvetica-Bold').fontSize(20).fillColor(BLUE);
  text(company.name, LEFT, 40, { width: 280 });
  doc.font('Helvetica').fontSize(9).fillColor(BLACK);
  text(
    [
      `${company.legalForm} au capital de ${company.capital}`,
      company.address,
      `${company.postalCode} ${company.city}`,
      company.rcs,
      `SIRET : ${company.siret}`,
      `N° TVA : ${company.vatNumber}`,
      company.website,
    ].join('\n'),
    LEFT, doc.y + 4, { width: 280, lineGap: 1.5 },
  );
  const leftEnd = doc.y;

  // Titre, dates et références
  doc.font('Helvetica-Bold').fontSize(18).fillColor(data.number ? BLACK : RED);
  text(`${data.title} ${data.number ?? ''}`.trim(), 325, 40, { width: 230, align: 'right' });
  if (!data.number) {
    doc.fontSize(10);
    text('BROUILLON - sans valeur', 325, doc.y, { width: 230, align: 'right' });
  }
  doc.font('Helvetica').fontSize(9).fillColor(BLACK);
  text(data.details.map(([label, value]) => `${label} : ${value}`).join('\n'), 325, doc.y + 4, {
    width: 230, align: 'right', lineGap: 1.5,
  });

  // Client
  let y = Math.max(leftEnd, doc.y) + 18;
  const address = [
    client.address,
    `${client.postalCode} ${client.city}${client.country === 'FR' ? '' : ` (${client.country})`}`,
    client.siret && `SIRET : ${client.siret}`,
    client.vatNumber && `N° TVA : ${client.vatNumber}`,
  ].filter(Boolean);
  doc.fontSize(8).fillColor(GREY);
  text('CLIENT', 325, y);
  doc.font('Helvetica-Bold').fontSize(11).fillColor(BLACK);
  text(client.name, 325, doc.y + 2, { width: 230 });
  doc.font('Helvetica').fontSize(9);
  text(address.join('\n'), 325, doc.y + 2, { width: 230, lineGap: 1.5 });
  y = doc.y + 22;

  // Lignes
  const tableHeader = () => {
    doc.rect(LEFT, y, WIDTH, 20).fill(BLUE);
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#FFFFFF');
    for (const { label, x, width, align } of COLUMNS) text(label, x, y + 6, { width, align });
    doc.font('Helvetica').fillColor(BLACK);
    y += 20;
  };
  const newPage = () => {
    doc.addPage();
    y = LEFT;
  };
  tableHeader();
  for (const line of data.lines) {
    const cells = [
      line.loadingMeters ? `${line.designation}\nMètres de plancher : ${decimal(line.loadingMeters)} m` : line.designation,
      `${decimal(line.quantity)}${line.unit ? ` ${line.unit}` : ''}`,
      euros(new Prisma.Decimal(line.unitPriceHt)),
      `${decimal(line.vatRate)} %`,
      euros(lineTotal(line)),
    ];
    const height = Math.max(...cells.map((c, i) => doc.heightOfString(printable(c), { width: COLUMNS[i].width }))) + 10;
    if (y + height > BOTTOM) {
      newPage();
      tableHeader();
    }
    cells.forEach((cell, i) => text(cell, COLUMNS[i].x, y + 5, { width: COLUMNS[i].width, align: COLUMNS[i].align }));
    y += height;
    doc.moveTo(LEFT, y).lineTo(LEFT + WIDTH, y).lineWidth(0.5).strokeColor('#DDDDDD').stroke();
  }

  // Totaux, avec le détail de la TVA par taux
  const rates = vatRatesOf(data);
  if (y + 60 + rates.length * 15 > BOTTOM) newPage();
  y += 12;
  const total = (label: string, value: string) => {
    text(label, 300, y, { width: 160, align: 'right' });
    text(value, 465, y, { width: 84, align: 'right' });
    y += 15;
  };
  total('Total HT', euros(data.totals.totalHt));
  for (const { rate, base, vat } of rates) total(`TVA ${decimal(rate)} % sur ${euros(base)}`, euros(vat));
  doc.font('Helvetica-Bold').fontSize(11).fillColor(BLUE);
  total(data.title === 'AVOIR' ? 'Total avoir TTC' : 'Total TTC', euros(data.totals.totalTtc));

  // Mentions
  doc.font('Helvetica').fontSize(8).fillColor(BLACK);
  y += 14;
  for (const mention of data.mentions) {
    const height = doc.heightOfString(printable(mention), { width: WIDTH }) + 4;
    if (y + height > BOTTOM) newPage();
    text(mention, LEFT, y, { width: WIDTH });
    y += height;
  }

  // Pied de page, une fois le nombre de pages connu
  const { count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0; // sinon pdfkit ajoute une page
    doc.fontSize(7).fillColor(GREY);
    text(`${company.name} - ${company.rcs} - Page ${i + 1}/${count}`, LEFT, 805, { width: WIDTH, align: 'center' });
  }
  doc.end();
  return output;
}
