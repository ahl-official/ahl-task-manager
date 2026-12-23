import { PDFDocument, rgb, StandardFonts, PDFPage } from 'pdf-lib';
import type { RecurringTemplate } from '@/lib/cloudflare/recurring';
import type { TaskSerialized } from '@/types';
import { formatDate } from '@/lib/utils';
import { indiaDateKey, indiaDayOffset, indiaTodayKey } from '@/lib/utils/indiaDate';
import { cleanPdfText, drawPdfFooters, wrapPdfTextLines } from '@/lib/utils/pdfHelpers';

const WEEKDAY_NAMES: Record<number, string> = {
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
  7: 'Sunday',
};

function ordinalDay(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1: return `${day}st`;
    case 2: return `${day}nd`;
    case 3: return `${day}rd`;
    default: return `${day}th`;
  }
}

export function normalizeTemplateCategory(category?: string | null): 'Daily' | 'Weekly' | 'Monthly' {
  const normalized = String(category || '').trim().toLowerCase();
  if (normalized === 'weekly') return 'Weekly';
  if (normalized === 'monthly') return 'Monthly';
  return 'Daily';
}

export function formatRecurringSchedule(template: Pick<RecurringTemplate, 'category' | 'dayOfWeek' | 'dayOfMonth' | 'timeOfDay'>): string {
  const cat = normalizeTemplateCategory(template.category);
  const time = template.timeOfDay ? ` (${template.timeOfDay})` : '';

  if (cat === 'Weekly') {
    const dayName = template.dayOfWeek ? WEEKDAY_NAMES[template.dayOfWeek] || `Day ${template.dayOfWeek}` : 'Weekly';
    return `Every ${dayName}${time}`;
  }
  if (cat === 'Monthly') {
    const dayLabel = template.dayOfMonth ? `${ordinalDay(template.dayOfMonth)} of month` : 'Monthly';
    return `${dayLabel}${time}`;
  }
  return `Every Day${time}`;
}

export function getTemplateDisplayText(template: Pick<RecurringTemplate, 'title' | 'description'>): string {
  const title = (template.title || '').trim();
  const description = (template.description || '').trim();

  if (!description) return title || 'Untitled task';
  if (!title) return description;

  // Title is often a 100-char prefix of description; avoid repeating it.
  if (description.toLowerCase().startsWith(title.toLowerCase())) {
    return description;
  }
  if (title.toLowerCase() === description.toLowerCase()) {
    return description;
  }
  return `${title}\n${description}`;
}

export interface ChecklistTasklistPdfInput {
  userName: string;
  department?: string;
  scopeLabel: string;
  tasks: RecurringTemplate[];
}

export async function buildChecklistTasklistPdf(input: ChecklistTasklistPdfInput): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();

  // A4 Landscape: 841.89 x 595.28 pt
  const pageWidth = 841.89;
  const pageHeight = 595.28;
  const marginX = 34;
  const marginTop = 34;
  const marginBottom = 42;

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const slateDark = rgb(0.11, 0.14, 0.2);
  const slateMuted = rgb(0.4, 0.45, 0.52);
  const borderGray = rgb(0.78, 0.82, 0.87);
  const headerFill = rgb(0.95, 0.96, 0.98);
  const accentFill = rgb(0.93, 0.96, 1);
  const black = rgb(0.08, 0.08, 0.1);

  // Content width = 841.89 - 68 = 773.89 pt
  const colWidths = {
    srNo: 42,
    taskId: 76,
    category: 72,
    schedule: 144,
    description: 439.89,
  };

  const colX = {
    srNo: marginX,
    taskId: marginX + colWidths.srNo,
    category: marginX + colWidths.srNo + colWidths.taskId,
    schedule: marginX + colWidths.srNo + colWidths.taskId + colWidths.category,
    description: marginX + colWidths.srNo + colWidths.taskId + colWidths.category + colWidths.schedule,
    end: marginX + colWidths.srNo + colWidths.taskId + colWidths.category + colWidths.schedule + colWidths.description,
  };

  const fontSizeHeader = 9.5;
  const fontSizeBody = 9.5;
  const lineHeight = 13.5;
  const cellPadX = 7;
  const cellPadY = 7;

  const counts = { Daily: 0, Weekly: 0, Monthly: 0 };
  for (const t of input.tasks) {
    counts[normalizeTemplateCategory(t.category)]++;
  }

  let currentPage: PDFPage = pdfDoc.addPage([pageWidth, pageHeight]);
  let curY = pageHeight - marginTop;

  function drawDocumentHeader(page: PDFPage, startY: number): number {
    let y = startY;

    const titleText = cleanPdfText(`Task List (Recurring) - ${input.userName}`);
    page.drawText(titleText, {
      x: marginX,
      y: y - 16,
      size: 16,
      font: fontBold,
      color: slateDark,
    });

    const deptPart = input.department ? `Department: ${input.department}   |   ` : '';
    const subtitleText = cleanPdfText(
      `${deptPart}Selection: ${input.scopeLabel}   |   Generated: ${indiaTodayKey()}`
    );
    page.drawText(subtitleText, {
      x: marginX,
      y: y - 33,
      size: 9.5,
      font: fontRegular,
      color: slateMuted,
    });

    // Summary box
    y -= 44;
    const summaryHeight = 24;
    page.drawRectangle({
      x: marginX,
      y: y - summaryHeight,
      width: colX.end - marginX,
      height: summaryHeight,
      color: accentFill,
      borderColor: borderGray,
      borderWidth: 0.8,
    });

    const summaryText = cleanPdfText(
      `Total Tasks: ${input.tasks.length}     |     Daily: ${counts.Daily}     |     Weekly: ${counts.Weekly}     |     Monthly: ${counts.Monthly}`
    );
    page.drawText(summaryText, {
      x: marginX + 10,
      y: y - 15.5,
      size: 9.5,
      font: fontBold,
      color: slateDark,
    });

    return y - summaryHeight - 10;
  }

  function drawTableHeader(page: PDFPage, y: number): number {
    const h = 26;
    const bottomY = y - h;

    page.drawRectangle({
      x: marginX,
      y: bottomY,
      width: colX.end - marginX,
      height: h,
      color: headerFill,
      borderColor: borderGray,
      borderWidth: 0.9,
    });

    const dividers = [colX.taskId, colX.category, colX.schedule, colX.description];
    for (const x of dividers) {
      page.drawLine({ start: { x, y }, end: { x, y: bottomY }, color: borderGray, thickness: 0.8 });
    }

    const textY = y - 16.5;
    page.drawText('Sr.', { x: colX.srNo + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });
    page.drawText('Task ID', { x: colX.taskId + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });
    page.drawText('Frequency', { x: colX.category + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });
    page.drawText('Schedule', { x: colX.schedule + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });
    page.drawText('Task Description', { x: colX.description + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });

    return bottomY;
  }

  curY = drawDocumentHeader(currentPage, curY);
  curY = drawTableHeader(currentPage, curY);

  input.tasks.forEach((task, idx) => {
    const cat = normalizeTemplateCategory(task.category);
    const schedule = formatRecurringSchedule(task);
    const desc = getTemplateDisplayText(task);

    const idLines = wrapPdfTextLines(task.id || '-', colWidths.taskId - cellPadX * 2, fontRegular, fontSizeBody);
    const catLines = wrapPdfTextLines(cat, colWidths.category - cellPadX * 2, fontRegular, fontSizeBody);
    const scheduleLines = wrapPdfTextLines(schedule, colWidths.schedule - cellPadX * 2, fontRegular, fontSizeBody);
    const descLines = wrapPdfTextLines(desc, colWidths.description - cellPadX * 2, fontRegular, fontSizeBody);

    const maxLines = Math.max(idLines.length, catLines.length, scheduleLines.length, descLines.length, 1);
    let lineIdx = 0;

    while (lineIdx < maxLines) {
      const remainingHeight = curY - marginBottom;
      const linesFit = Math.floor((remainingHeight - cellPadY * 2) / lineHeight);

      if (linesFit <= 0) {
        currentPage = pdfDoc.addPage([pageWidth, pageHeight]);
        curY = pageHeight - marginTop;
        curY = drawTableHeader(currentPage, curY);
        continue;
      }

      const chunkLines = Math.min(maxLines - lineIdx, Math.max(1, linesFit));
      const rowHeight = chunkLines * lineHeight + cellPadY * 2;
      const rowBottomY = curY - rowHeight;

      currentPage.drawRectangle({
        x: marginX,
        y: rowBottomY,
        width: colX.end - marginX,
        height: rowHeight,
        borderColor: borderGray,
        borderWidth: 0.7,
      });

      const dividers = [colX.taskId, colX.category, colX.schedule, colX.description];
      for (const x of dividers) {
        currentPage.drawLine({ start: { x, y: curY }, end: { x, y: rowBottomY }, color: borderGray, thickness: 0.6 });
      }

      if (lineIdx === 0) {
        currentPage.drawText(String(idx + 1), {
          x: colX.srNo + cellPadX,
          y: curY - cellPadY - 9,
          size: fontSizeBody,
          font: fontRegular,
          color: slateMuted,
        });
      }

      for (let i = 0; i < chunkLines; i++) {
        const textIdx = lineIdx + i;
        const textY = curY - cellPadY - i * lineHeight - 9;

        if (idLines[textIdx]) {
          currentPage.drawText(idLines[textIdx], {
            x: colX.taskId + cellPadX,
            y: textY,
            size: fontSizeBody,
            font: fontBold,
            color: slateDark,
          });
        }
        if (catLines[textIdx]) {
          currentPage.drawText(catLines[textIdx], {
            x: colX.category + cellPadX,
            y: textY,
            size: fontSizeBody,
            font: fontRegular,
            color: slateDark,
          });
        }
        if (scheduleLines[textIdx]) {
          currentPage.drawText(scheduleLines[textIdx], {
            x: colX.schedule + cellPadX,
            y: textY,
            size: fontSizeBody,
            font: fontRegular,
            color: slateMuted,
          });
        }
        if (descLines[textIdx]) {
          currentPage.drawText(descLines[textIdx], {
            x: colX.description + cellPadX,
            y: textY,
            size: fontSizeBody,
            font: fontRegular,
            color: black,
          });
        }
      }

      lineIdx += chunkLines;
      curY = rowBottomY;
    }
  });

  drawPdfFooters(
    pdfDoc,
    `AHL Task Manager - ${input.userName} (${input.scopeLabel})`,
    marginX,
    colX.end,
    fontRegular,
    slateMuted,
  );

  return pdfDoc.save();
}

export interface ChecklistOccurrenceRow {
  taskId: string;
  userName: string;
  department?: string;
  category: 'Daily' | 'Weekly' | 'Monthly';
  dueDate: string | null;
  periodKey?: string;
  status: string;
  completed: boolean;
  isOnTime?: boolean;
  dead?: boolean;
  description?: string;
  title?: string;
}

export type ChecklistOccurrenceStatus = 'Completed' | 'Completed (Late)' | 'Overdue' | 'Pending' | 'Dead';

export function classifyChecklistOccurrence(
  row: Pick<ChecklistOccurrenceRow, 'completed' | 'status' | 'isOnTime' | 'dead' | 'dueDate' | 'periodKey'>,
  today = indiaTodayKey(),
): ChecklistOccurrenceStatus {
  if (row.dead || row.status === 'Dead') return 'Dead';
  if (row.completed || row.status === 'Verified' || row.status === 'Completed') {
    return row.isOnTime === false ? 'Completed (Late)' : 'Completed';
  }
  const due = (row.dueDate || row.periodKey || '').slice(0, 10);
  if (due && due < today) return 'Overdue';
  return 'Pending';
}

export interface ChecklistOccurrencesPdfInput {
  scopeLabel: string;
  department?: string;
  rows: ChecklistOccurrenceRow[];
}

export async function buildChecklistOccurrencesPdf(input: ChecklistOccurrencesPdfInput): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();

  // A4 Landscape: 841.89 x 595.28 pt
  const pageWidth = 841.89;
  const pageHeight = 595.28;
  const marginX = 34;
  const marginTop = 34;
  const marginBottom = 42;

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const slateDark = rgb(0.11, 0.14, 0.2);
  const slateMuted = rgb(0.4, 0.45, 0.52);
  const borderGray = rgb(0.78, 0.82, 0.87);
  const headerFill = rgb(0.95, 0.96, 0.98);
  const accentFill = rgb(0.93, 0.96, 1);
  const black = rgb(0.08, 0.08, 0.1);

  // Content width = 773.89 pt
  const colWidths = {
    srNo: 34,
    taskId: 68,
    assignee: 108,
    category: 60,
    dueDate: 76,
    status: 94,
    description: 333.89,
  };

  const colX = {
    srNo: marginX,
    taskId: marginX + colWidths.srNo,
    assignee: marginX + colWidths.srNo + colWidths.taskId,
    category: marginX + colWidths.srNo + colWidths.taskId + colWidths.assignee,
    dueDate: marginX + colWidths.srNo + colWidths.taskId + colWidths.assignee + colWidths.category,
    status:
      marginX + colWidths.srNo + colWidths.taskId + colWidths.assignee + colWidths.category + colWidths.dueDate,
    description:
      marginX +
      colWidths.srNo +
      colWidths.taskId +
      colWidths.assignee +
      colWidths.category +
      colWidths.dueDate +
      colWidths.status,
    end:
      marginX +
      colWidths.srNo +
      colWidths.taskId +
      colWidths.assignee +
      colWidths.category +
      colWidths.dueDate +
      colWidths.status +
      colWidths.description,
  };

  const fontSizeHeader = 9.5;
  const fontSizeBody = 9.5;
  const lineHeight = 13.5;
  const cellPadX = 7;
  const cellPadY = 7;
  const today = indiaTodayKey();

  const counts: Record<ChecklistOccurrenceStatus, number> = {
    Completed: 0,
    'Completed (Late)': 0,
    Overdue: 0,
    Pending: 0,
    Dead: 0,
  };
  for (const row of input.rows) counts[classifyChecklistOccurrence(row, today)]++;

  let currentPage: PDFPage = pdfDoc.addPage([pageWidth, pageHeight]);
  let curY = pageHeight - marginTop;

  function drawDocumentHeader(page: PDFPage, startY: number): number {
    let y = startY;

    const titleText = cleanPdfText('Checklist Task List');
    page.drawText(titleText, {
      x: marginX,
      y: y - 16,
      size: 16,
      font: fontBold,
      color: slateDark,
    });

    const deptPart = input.department ? `Department: ${input.department}   |   ` : '';
    const subtitleText = cleanPdfText(
      `${deptPart}Selection: ${input.scopeLabel}   |   Generated: ${today}`
    );
    page.drawText(subtitleText, {
      x: marginX,
      y: y - 33,
      size: 9.5,
      font: fontRegular,
      color: slateMuted,
    });

    y -= 44;
    const summaryHeight = 24;
    page.drawRectangle({
      x: marginX,
      y: y - summaryHeight,
      width: colX.end - marginX,
      height: summaryHeight,
      color: accentFill,
      borderColor: borderGray,
      borderWidth: 0.8,
    });

    const summaryText = cleanPdfText(
      `Total: ${input.rows.length}     |     Completed: ${counts.Completed}     |     Completed (Late): ${counts['Completed (Late)']}     |     Overdue: ${counts.Overdue}     |     Pending: ${counts.Pending}     |     Dead: ${counts.Dead}`
    );
    page.drawText(summaryText, {
      x: marginX + 10,
      y: y - 15.5,
      size: 9.5,
      font: fontBold,
      color: slateDark,
    });

    return y - summaryHeight - 10;
  }

  function drawTableHeader(page: PDFPage, y: number): number {
    const h = 26;
    const bottomY = y - h;

    page.drawRectangle({
      x: marginX,
      y: bottomY,
      width: colX.end - marginX,
      height: h,
      color: headerFill,
      borderColor: borderGray,
      borderWidth: 0.9,
    });

    const dividers = [colX.taskId, colX.assignee, colX.category, colX.dueDate, colX.status, colX.description];
    for (const x of dividers) {
      page.drawLine({ start: { x, y }, end: { x, y: bottomY }, color: borderGray, thickness: 0.8 });
    }

    const textY = y - 16.5;
    page.drawText('Sr.', { x: colX.srNo + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });
    page.drawText('Task ID', { x: colX.taskId + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });
    page.drawText('Assignee', { x: colX.assignee + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });
    page.drawText('Frequency', { x: colX.category + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });
    page.drawText('Due Date', { x: colX.dueDate + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });
    page.drawText('Status', { x: colX.status + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });
    page.drawText('Task Description', { x: colX.description + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });

    return bottomY;
  }

  curY = drawDocumentHeader(currentPage, curY);
  curY = drawTableHeader(currentPage, curY);

  input.rows.forEach((row, idx) => {
    const status = classifyChecklistOccurrence(row, today);
    const dueDate = row.dueDate ? formatDate(row.dueDate) : (row.periodKey ? formatDate(row.periodKey) : 'Not set');
    const desc = getTemplateDisplayText({ title: row.title || '', description: row.description || '' });

    const idLines = wrapPdfTextLines(row.taskId || '-', colWidths.taskId - cellPadX * 2, fontRegular, fontSizeBody);
    const assigneeLines = wrapPdfTextLines(row.userName || '-', colWidths.assignee - cellPadX * 2, fontRegular, fontSizeBody);
    const catLines = wrapPdfTextLines(row.category, colWidths.category - cellPadX * 2, fontRegular, fontSizeBody);
    const dueLines = wrapPdfTextLines(dueDate, colWidths.dueDate - cellPadX * 2, fontRegular, fontSizeBody);
    const statusLines = wrapPdfTextLines(status, colWidths.status - cellPadX * 2, fontRegular, fontSizeBody);
    const descLines = wrapPdfTextLines(desc, colWidths.description - cellPadX * 2, fontRegular, fontSizeBody);

    const maxLines = Math.max(
      idLines.length, assigneeLines.length, catLines.length, dueLines.length, statusLines.length, descLines.length, 1,
    );
    let lineIdx = 0;

    while (lineIdx < maxLines) {
      const remainingHeight = curY - marginBottom;
      const linesFit = Math.floor((remainingHeight - cellPadY * 2) / lineHeight);

      if (linesFit <= 0) {
        currentPage = pdfDoc.addPage([pageWidth, pageHeight]);
        curY = pageHeight - marginTop;
        curY = drawTableHeader(currentPage, curY);
        continue;
      }

      const chunkLines = Math.min(maxLines - lineIdx, Math.max(1, linesFit));
      const rowHeight = chunkLines * lineHeight + cellPadY * 2;
      const rowBottomY = curY - rowHeight;

      currentPage.drawRectangle({
        x: marginX,
        y: rowBottomY,
        width: colX.end - marginX,
        height: rowHeight,
        borderColor: borderGray,
        borderWidth: 0.7,
      });

      const dividers = [colX.taskId, colX.assignee, colX.category, colX.dueDate, colX.status, colX.description];
      for (const x of dividers) {
        currentPage.drawLine({ start: { x, y: curY }, end: { x, y: rowBottomY }, color: borderGray, thickness: 0.6 });
      }

      if (lineIdx === 0) {
        currentPage.drawText(String(idx + 1), {
          x: colX.srNo + cellPadX,
          y: curY - cellPadY - 9,
          size: fontSizeBody,
          font: fontRegular,
          color: slateMuted,
        });
      }

      for (let i = 0; i < chunkLines; i++) {
        const textIdx = lineIdx + i;
        const textY = curY - cellPadY - i * lineHeight - 9;

        if (idLines[textIdx]) {
          currentPage.drawText(idLines[textIdx], {
            x: colX.taskId + cellPadX,
            y: textY,
            size: fontSizeBody,
            font: fontBold,
            color: slateDark,
          });
        }
        if (assigneeLines[textIdx]) {
          currentPage.drawText(assigneeLines[textIdx], {
            x: colX.assignee + cellPadX,
            y: textY,
            size: fontSizeBody,
            font: fontRegular,
            color: slateDark,
          });
        }
        if (catLines[textIdx]) {
          currentPage.drawText(catLines[textIdx], {
            x: colX.category + cellPadX,
            y: textY,
            size: fontSizeBody,
            font: fontRegular,
            color: slateMuted,
          });
        }
        if (dueLines[textIdx]) {
          currentPage.drawText(dueLines[textIdx], {
            x: colX.dueDate + cellPadX,
            y: textY,
            size: fontSizeBody,
            font: fontRegular,
            color: slateMuted,
          });
        }
        if (statusLines[textIdx]) {
          currentPage.drawText(statusLines[textIdx], {
            x: colX.status + cellPadX,
            y: textY,
            size: fontSizeBody,
            font: fontRegular,
            color: slateDark,
          });
        }
        if (descLines[textIdx]) {
          currentPage.drawText(descLines[textIdx], {
            x: colX.description + cellPadX,
            y: textY,
            size: fontSizeBody,
            font: fontRegular,
            color: black,
          });
        }
      }

      lineIdx += chunkLines;
      curY = rowBottomY;
    }
  });

  drawPdfFooters(
    pdfDoc,
    `AHL Task Manager - Checklist (${input.scopeLabel})`,
    marginX,
    colX.end,
    fontRegular,
    slateMuted,
  );

  return pdfDoc.save();
}

export type OneTimeStatusGroup = 'pending' | 'completed' | 'dead' | 'shifted';

export function classifyOneTimeStatus(task: Pick<TaskSerialized, 'status'>): OneTimeStatusGroup {
  const lower = String(task.status || '').trim().toLowerCase();
  if (lower === 'shifted' || lower.startsWith('shifted (')) return 'shifted';
  if (lower === 'dead' || lower === 'dead requested') return 'dead';
  if (lower === 'completed' || lower === 'verified') return 'completed';
  return 'pending';
}

export function formatOneTimeDisplayStatus(
  task: Pick<TaskSerialized, 'status' | 'endDate'>,
  today = indiaTodayKey(),
): string {
  const isOverdue =
    task.status === 'Overdue' ||
    (Boolean(task.endDate) &&
      indiaDayOffset(today, indiaDateKey(task.endDate!)) < 0 &&
      ['Pending Accept', 'In Progress', 'Delay Requested', 'Pending'].includes(task.status));
  if (isOverdue) return 'Overdue';
  return task.status || 'Pending';
}

export interface OneTimeTasklistPdfInput {
  userName: string;
  department?: string;
  scopeLabel: string;
  tasks: TaskSerialized[];
}

export async function buildOneTimeTasklistPdf(input: OneTimeTasklistPdfInput): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();

  // A4 Landscape: 841.89 x 595.28 pt
  const pageWidth = 841.89;
  const pageHeight = 595.28;
  const marginX = 34;
  const marginTop = 34;
  const marginBottom = 42;

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const slateDark = rgb(0.11, 0.14, 0.2);
  const slateMuted = rgb(0.4, 0.45, 0.52);
  const borderGray = rgb(0.78, 0.82, 0.87);
  const headerFill = rgb(0.95, 0.96, 0.98);
  const accentFill = rgb(0.93, 0.96, 1);
  const black = rgb(0.08, 0.08, 0.1);

  // Content width = 773.89 pt
  const colWidths = {
    srNo: 38,
    taskId: 74,
    priority: 64,
    status: 102,
    dueDate: 88,
    description: 407.89,
  };

  const colX = {
    srNo: marginX,
    taskId: marginX + colWidths.srNo,
    priority: marginX + colWidths.srNo + colWidths.taskId,
    status: marginX + colWidths.srNo + colWidths.taskId + colWidths.priority,
    dueDate: marginX + colWidths.srNo + colWidths.taskId + colWidths.priority + colWidths.status,
    description:
      marginX +
      colWidths.srNo +
      colWidths.taskId +
      colWidths.priority +
      colWidths.status +
      colWidths.dueDate,
    end:
      marginX +
      colWidths.srNo +
      colWidths.taskId +
      colWidths.priority +
      colWidths.status +
      colWidths.dueDate +
      colWidths.description,
  };

  const fontSizeHeader = 9.5;
  const fontSizeBody = 9.5;
  const lineHeight = 13.5;
  const cellPadX = 7;
  const cellPadY = 7;
  const today = indiaTodayKey();

  const counts = { pending: 0, completed: 0, dead: 0, shifted: 0 };
  for (const t of input.tasks) {
    counts[classifyOneTimeStatus(t)]++;
  }

  let currentPage: PDFPage = pdfDoc.addPage([pageWidth, pageHeight]);
  let curY = pageHeight - marginTop;

  function drawDocumentHeader(page: PDFPage, startY: number): number {
    let y = startY;

    const titleText = cleanPdfText(`Task List (One Time) - ${input.userName}`);
    page.drawText(titleText, {
      x: marginX,
      y: y - 16,
      size: 16,
      font: fontBold,
      color: slateDark,
    });

    const deptPart = input.department ? `Department: ${input.department}   |   ` : '';
    const subtitleText = cleanPdfText(
      `${deptPart}Selection: ${input.scopeLabel}   |   Generated: ${today}`
    );
    page.drawText(subtitleText, {
      x: marginX,
      y: y - 33,
      size: 9.5,
      font: fontRegular,
      color: slateMuted,
    });

    y -= 44;
    const summaryHeight = 24;
    page.drawRectangle({
      x: marginX,
      y: y - summaryHeight,
      width: colX.end - marginX,
      height: summaryHeight,
      color: accentFill,
      borderColor: borderGray,
      borderWidth: 0.8,
    });

    const summaryText = cleanPdfText(
      `Total Tasks: ${input.tasks.length}     |     Pending: ${counts.pending}     |     Completed: ${counts.completed}     |     Dead: ${counts.dead}     |     Shifted: ${counts.shifted}`
    );
    page.drawText(summaryText, {
      x: marginX + 10,
      y: y - 15.5,
      size: 9.5,
      font: fontBold,
      color: slateDark,
    });

    return y - summaryHeight - 10;
  }

  function drawTableHeader(page: PDFPage, y: number): number {
    const h = 26;
    const bottomY = y - h;

    page.drawRectangle({
      x: marginX,
      y: bottomY,
      width: colX.end - marginX,
      height: h,
      color: headerFill,
      borderColor: borderGray,
      borderWidth: 0.9,
    });

    const dividers = [colX.taskId, colX.priority, colX.status, colX.dueDate, colX.description];
    for (const x of dividers) {
      page.drawLine({ start: { x, y }, end: { x, y: bottomY }, color: borderGray, thickness: 0.8 });
    }

    const textY = y - 16.5;
    page.drawText('Sr.', { x: colX.srNo + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });
    page.drawText('Task ID', { x: colX.taskId + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });
    page.drawText('Priority', { x: colX.priority + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });
    page.drawText('Status', { x: colX.status + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });
    page.drawText('Due Date', { x: colX.dueDate + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });
    page.drawText('Task Description', { x: colX.description + cellPadX, y: textY, size: fontSizeHeader, font: fontBold, color: slateDark });

    return bottomY;
  }

  curY = drawDocumentHeader(currentPage, curY);
  curY = drawTableHeader(currentPage, curY);

  input.tasks.forEach((task, idx) => {
    const status = formatOneTimeDisplayStatus(task, today);
    const dueDate = task.endDate ? formatDate(task.endDate) : 'Not set';
    const desc = task.description || 'Untitled task';

    const idLines = wrapPdfTextLines(task.taskId || '-', colWidths.taskId - cellPadX * 2, fontRegular, fontSizeBody);
    const priLines = wrapPdfTextLines(task.priority || '-', colWidths.priority - cellPadX * 2, fontRegular, fontSizeBody);
    const statusLines = wrapPdfTextLines(status, colWidths.status - cellPadX * 2, fontRegular, fontSizeBody);
    const dueLines = wrapPdfTextLines(dueDate, colWidths.dueDate - cellPadX * 2, fontRegular, fontSizeBody);
    const descLines = wrapPdfTextLines(desc, colWidths.description - cellPadX * 2, fontRegular, fontSizeBody);

    const maxLines = Math.max(idLines.length, priLines.length, statusLines.length, dueLines.length, descLines.length, 1);
    let lineIdx = 0;

    while (lineIdx < maxLines) {
      const remainingHeight = curY - marginBottom;
      const linesFit = Math.floor((remainingHeight - cellPadY * 2) / lineHeight);

      if (linesFit <= 0) {
        currentPage = pdfDoc.addPage([pageWidth, pageHeight]);
        curY = pageHeight - marginTop;
        curY = drawTableHeader(currentPage, curY);
        continue;
      }

      const chunkLines = Math.min(maxLines - lineIdx, Math.max(1, linesFit));
      const rowHeight = chunkLines * lineHeight + cellPadY * 2;
      const rowBottomY = curY - rowHeight;

      currentPage.drawRectangle({
        x: marginX,
        y: rowBottomY,
        width: colX.end - marginX,
        height: rowHeight,
        borderColor: borderGray,
        borderWidth: 0.7,
      });

      const dividers = [colX.taskId, colX.priority, colX.status, colX.dueDate, colX.description];
      for (const x of dividers) {
        currentPage.drawLine({ start: { x, y: curY }, end: { x, y: rowBottomY }, color: borderGray, thickness: 0.6 });
      }

      if (lineIdx === 0) {
        currentPage.drawText(String(idx + 1), {
          x: colX.srNo + cellPadX,
          y: curY - cellPadY - 9,
          size: fontSizeBody,
          font: fontRegular,
          color: slateMuted,
        });
      }

      for (let i = 0; i < chunkLines; i++) {
        const textIdx = lineIdx + i;
        const textY = curY - cellPadY - i * lineHeight - 9;

        if (idLines[textIdx]) {
          currentPage.drawText(idLines[textIdx], {
            x: colX.taskId + cellPadX,
            y: textY,
            size: fontSizeBody,
            font: fontBold,
            color: slateDark,
          });
        }
        if (priLines[textIdx]) {
          currentPage.drawText(priLines[textIdx], {
            x: colX.priority + cellPadX,
            y: textY,
            size: fontSizeBody,
            font: fontRegular,
            color: slateMuted,
          });
        }
        if (statusLines[textIdx]) {
          currentPage.drawText(statusLines[textIdx], {
            x: colX.status + cellPadX,
            y: textY,
            size: fontSizeBody,
            font: fontRegular,
            color: slateDark,
          });
        }
        if (dueLines[textIdx]) {
          currentPage.drawText(dueLines[textIdx], {
            x: colX.dueDate + cellPadX,
            y: textY,
            size: fontSizeBody,
            font: fontRegular,
            color: slateMuted,
          });
        }
        if (descLines[textIdx]) {
          currentPage.drawText(descLines[textIdx], {
            x: colX.description + cellPadX,
            y: textY,
            size: fontSizeBody,
            font: fontRegular,
            color: black,
          });
        }
      }

      lineIdx += chunkLines;
      curY = rowBottomY;
    }
  });

  drawPdfFooters(
    pdfDoc,
    `AHL Task Manager - ${input.userName} (${input.scopeLabel})`,
    marginX,
    colX.end,
    fontRegular,
    slateMuted,
  );

  return pdfDoc.save();
}
