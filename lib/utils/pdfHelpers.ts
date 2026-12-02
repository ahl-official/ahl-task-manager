import { PDFDocument, PDFFont, RGB, rgb } from 'pdf-lib';

export function cleanPdfText(text: string): string {
  return String(text ?? '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '*')
    .replace(/\u2026/g, '...')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[^\x20-\x7E\t\n]/g, ' ');
}

export function wrapPdfTextLines(
  text: string,
  maxWidth: number,
  font: PDFFont,
  size: number,
): string[] {
  const paragraphs = cleanPdfText(text).split('\n');
  const result: string[] = [];

  for (const paragraph of paragraphs) {
    const trimmed = paragraph.trim();
    if (!trimmed) {
      if (result.length > 0) result.push('');
      continue;
    }

    const tokens = trimmed.split(/\s+/);
    const words: string[] = [];

    for (const token of tokens) {
      if (font.widthOfTextAtSize(token, size) <= maxWidth) {
        words.push(token);
      } else {
        let sub = '';
        for (const char of token) {
          if (font.widthOfTextAtSize(sub + char, size) <= maxWidth) {
            sub += char;
          } else {
            if (sub) words.push(sub);
            sub = char;
          }
        }
        if (sub) words.push(sub);
      }
    }

    let currentLine = '';
    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        currentLine = candidate;
      } else {
        if (currentLine) result.push(currentLine);
        currentLine = word;
      }
    }
    if (currentLine) result.push(currentLine);
  }

  return result.length > 0 ? result : [''];
}

export function drawPdfFooters(
  pdfDoc: PDFDocument,
  footerLabel: string,
  marginX: number,
  endX: number,
  font: PDFFont,
  color: RGB = rgb(0.4, 0.45, 0.52),
) {
  const pages = pdfDoc.getPages();
  const text = cleanPdfText(footerLabel);
  pages.forEach((page, pageIdx) => {
    page.drawText(text, {
      x: marginX,
      y: 20,
      size: 8.5,
      font,
      color,
    });
    const pageLabel = `Page ${pageIdx + 1} of ${pages.length}`;
    const labelWidth = font.widthOfTextAtSize(pageLabel, 8.5);
    page.drawText(pageLabel, {
      x: endX - labelWidth,
      y: 20,
      size: 8.5,
      font,
      color,
    });
  });
}
