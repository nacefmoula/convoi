import { StreamableFile } from '@nestjs/common';

export const pdfResponse = ({ filename, content }: { filename: string; content: Buffer }) =>
  new StreamableFile(content, {
    type: 'application/pdf',
    length: content.length,
    disposition: `inline; filename="${filename}"`,
  });
