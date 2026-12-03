import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { enforceApiRateLimit } from "@/lib/apiRateLimit";
import { usersCollection } from "@/lib/dbCollections";
import { getPdfFontPaths } from "@/lib/pdfFonts";
import { hasPermission } from "@/lib/permissions";
import { withApiTiming } from "@/lib/performance";
import { escapeSpreadsheetRows } from "@/lib/spreadsheetSecurity";
import { getDb } from "@/lib/mongodb";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY_BYTES = 1_000_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const safeText = (max: number) => z.string().trim().min(1).max(max).refine((value) => !/[\u0000-\u001f\u007f]/.test(value));
const dateField = z.string().regex(DATE_ONLY).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});
const countValue = z.number().finite().int().min(0).max(10_000_000);
const durationValue = z.number().finite().min(0).max(1_000_000_000);
const technicianSchema = z.object({
  technician: safeText(160),
  technician_type_label: safeText(100).optional(),
  responsible_count: countValue,
  support_count: countValue,
  total_count: countValue,
  responsible_duration_minutes: durationValue,
  support_duration_minutes: durationValue,
  total_duration_minutes: durationValue,
  average_duration_minutes: durationValue,
}).strict();
const technicianTypeSchema = z.object({
  technician_type_label: safeText(100),
  technician_count: countValue,
  responsible_count: countValue,
  support_count: countValue,
  total_count: countValue,
  total_duration_minutes: durationValue,
}).strict();
const requestSchema = z.object({
  periodLabel: safeText(120),
  from: dateField.optional(),
  to: dateField.optional(),
  summary: z.object({
    periodTotal: countValue,
    periodDurationMinutes: durationValue,
    periodTechnicianDurationMinutes: durationValue,
    periodMissingDuration: durationValue,
    periodTechnicianTasks: countValue,
    byTechnician: z.array(technicianSchema).max(500),
    byTechnicianType: z.array(technicianTypeSchema).max(500),
  }).strict(),
}).strict().superRefine((value, context) => {
  if (value.from && value.to && value.from > value.to) {
    context.addIssue({ code: "custom", path: ["to"], message: "Bitiş tarihi başlangıçtan önce olamaz." });
  }
});

type TechnicianExport = z.infer<typeof requestSchema>;
type TechnicianRow = TechnicianExport["summary"]["byTechnician"][number];

function jsonError(error: string, status: number): Response {
  return Response.json({ error }, { status });
}

async function readBoundedJson(request: NextRequest): Promise<{ value?: unknown; tooLarge: boolean; invalid: boolean }> {
  const reader = request.body?.getReader();
  if (!reader) return { tooLarge: false, invalid: true };
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return { tooLarge: true, invalid: false };
      }
      chunks.push(value);
    }
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    return { value: JSON.parse(raw) as unknown, tooLarge: false, invalid: false };
  } catch {
    return { tooLarge: false, invalid: true };
  }
}

function formatNumber(value: number): string {
  return value.toLocaleString("tr-TR", { maximumFractionDigits: 2 });
}

function excelTableRows<T extends Record<string, unknown>>(rows: T[]): T[] {
  return escapeSpreadsheetRows(rows);
}

async function createExcel(payload: TechnicianExport): Promise<Response> {
  const { summary } = payload;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "AGM Bakım Merkezi";
  workbook.created = new Date();

  const summarySheet = workbook.addWorksheet("Rapor Özeti");
  summarySheet.columns = [{ width: 34 }, { width: 28 }];
  summarySheet.addRows(excelTableRows([
    { Alan: "Rapor", Değer: "Teknisyen Performans Raporu" },
    { Alan: "Periyot", Değer: payload.periodLabel },
    { Alan: "Başlangıç tarihi", Değer: payload.from ?? "Belirtilmedi" },
    { Alan: "Bitiş tarihi", Değer: payload.to ?? "Belirtilmedi" },
    { Alan: "Bakım toplamı", Değer: summary.periodTotal },
    { Alan: "Bakım süresi (dakika)", Değer: summary.periodDurationMinutes },
    { Alan: "Teknisyen katkı süresi (dakika)", Değer: summary.periodTechnicianDurationMinutes },
    { Alan: "Eksik süre (dakika)", Değer: summary.periodMissingDuration },
    { Alan: "Teknisyen görev sayısı", Değer: summary.periodTechnicianTasks },
  ]));
  summarySheet.getRow(1).font = { bold: true, size: 14, color: { argb: "FF0F766E" } };
  summarySheet.addRow([]);
  const typeTitle = summarySheet.addRow(["Teknisyen türü özeti"]);
  typeTitle.font = { bold: true, color: { argb: "FF0F766E" } };
  const typeHeaders = ["Teknisyen türü", "Teknisyen sayısı", "Sorumlu görev", "Destek görevi", "Toplam görev", "Toplam süre (dakika)"];
  summarySheet.addRow(typeHeaders).font = { bold: true, color: { argb: "FF111827" } };
  const typeRows = summary.byTechnicianType.map((row) => ({
    "Teknisyen türü": row.technician_type_label,
    "Teknisyen sayısı": row.technician_count,
    "Sorumlu görev": row.responsible_count,
    "Destek görevi": row.support_count,
    "Toplam görev": row.total_count,
    "Toplam süre (dakika)": row.total_duration_minutes,
  }));
  for (const row of excelTableRows(typeRows)) summarySheet.addRow(Object.values(row));
  summarySheet.views = [{ state: "frozen", ySplit: 1 }];
  summarySheet.autoFilter = { from: "A12", to: `F${Math.max(12, summarySheet.rowCount)}` };
  summarySheet.columns = [{ width: 34 }, { width: 24 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 27 }];

  const technicianSheet = workbook.addWorksheet("Teknisyenler");
  const technicianHeaders = ["Teknisyen", "Teknisyen türü", "Sorumlu görev", "Destek görevi", "Toplam görev", "Sorumlu süre (dakika)", "Destek süre (dakika)", "Toplam süre (dakika)", "Ortalama süre (dakika)"];
  technicianSheet.addRow(technicianHeaders).font = { bold: true, color: { argb: "FF111827" } };
  const technicianRows = summary.byTechnician.map((row: TechnicianRow) => ({
    Teknisyen: row.technician,
    "Teknisyen türü": row.technician_type_label ?? "Belirtilmedi",
    "Sorumlu görev": row.responsible_count,
    "Destek görevi": row.support_count,
    "Toplam görev": row.total_count,
    "Sorumlu süre (dakika)": row.responsible_duration_minutes,
    "Destek süre (dakika)": row.support_duration_minutes,
    "Toplam süre (dakika)": row.total_duration_minutes,
    "Ortalama süre (dakika)": row.average_duration_minutes,
  }));
  for (const row of excelTableRows(technicianRows)) technicianSheet.addRow(Object.values(row));
  technicianSheet.columns = [{ width: 28 }, { width: 22 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 23 }, { width: 22 }, { width: 22 }, { width: 23 }];
  technicianSheet.views = [{ state: "frozen", ySplit: 1 }];
  if (technicianRows.length > 0) technicianSheet.autoFilter = { from: "A1", to: `I${technicianRows.length + 1}` };
  for (const sheet of [summarySheet, technicianSheet]) {
    sheet.eachRow((row) => { row.alignment = { vertical: "middle", wrapText: true }; });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Response(new Uint8Array(buffer as ArrayBuffer), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="AGM_Teknisyen_Performans.xlsx"',
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function pdfBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.end();
  });
}

async function createPdf(payload: TechnicianExport): Promise<Response> {
  const { regular, bold } = getPdfFontPaths();
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margins: { top: 34, bottom: 34, left: 28, right: 28 }, font: regular });
  const left = doc.page.margins.left;
  const tableWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const widths = [145, 87, 67, 67, 67, 88, 80, 80, 82];
  const labels = ["Teknisyen", "Tür", "Sorumlu", "Destek", "Toplam", "Sorumlu dk", "Destek dk", "Toplam dk", "Ortalama dk"];
  const totalWidths = widths.reduce((sum, width) => sum + width, 0);
  const scale = tableWidth / totalWidths;
  const columnWidths = widths.map((width) => width * scale);
  const pageBottom = () => doc.page.height - doc.page.margins.bottom;

  function heading(includeMetrics: boolean) {
    doc.font(bold).fontSize(16).fillColor("#0f766e").text("TEKNİSYEN PERFORMANS RAPORU", left, 30, { width: tableWidth });
    doc.font(regular).fontSize(9).fillColor("#334155").text(`Periyot: ${payload.periodLabel}${payload.from ? ` · Başlangıç: ${payload.from}` : ""}${payload.to ? ` · Bitiş: ${payload.to}` : ""}`, left, 54, { width: tableWidth });
    doc.font(regular).fontSize(8).fillColor("#64748b").text(`Rapor tarihi: ${new Date().toLocaleDateString("tr-TR")}`, left, 68, { width: tableWidth });
    doc.moveTo(left, 83).lineTo(left + tableWidth, 83).strokeColor("#cbd5e1").lineWidth(0.8).stroke();
    doc.y = 94;
    if (includeMetrics) {
      const metrics = [
        `Bakım toplamı: ${formatNumber(payload.summary.periodTotal)}`,
        `Bakım süresi: ${formatNumber(payload.summary.periodDurationMinutes)} dk`,
        `Teknisyen katkı süresi: ${formatNumber(payload.summary.periodTechnicianDurationMinutes)} dk`,
        `Eksik süre: ${formatNumber(payload.summary.periodMissingDuration)} dk`,
        `Teknisyen görev sayısı: ${formatNumber(payload.summary.periodTechnicianTasks)}`,
      ];
      doc.font(regular).fontSize(9).fillColor("#111827").text(metrics.join("     ·     "), left, doc.y, { width: tableWidth, lineGap: 3 });
      doc.y += 27;
    }
  }

  function tableHeading() {
    const top = doc.y;
    doc.rect(left, top, tableWidth, 22).fill("#e2e8f0");
    let x = left;
    labels.forEach((label, index) => {
      doc.font(bold).fontSize(7).fillColor("#1f2937").text(label, x + 3, top + 7, { width: columnWidths[index] - 6, lineBreak: false });
      x += columnWidths[index];
    });
    doc.y = top + 22;
  }

  function drawRow(row: TechnicianRow, index: number) {
    const values = [
      row.technician,
      row.technician_type_label ?? "—",
      formatNumber(row.responsible_count),
      formatNumber(row.support_count),
      formatNumber(row.total_count),
      formatNumber(row.responsible_duration_minutes),
      formatNumber(row.support_duration_minutes),
      formatNumber(row.total_duration_minutes),
      formatNumber(row.average_duration_minutes),
    ];
    doc.font(regular).fontSize(7.2);
    const heights = values.map((value, i) => doc.heightOfString(value, { width: columnWidths[i] - 8 }));
    const rowHeight = Math.max(22, Math.min(52, Math.max(...heights) + 9));
    if (doc.y + rowHeight > pageBottom() - 8) {
      doc.addPage();
      heading(false);
      tableHeading();
    }
    const top = doc.y;
    if (index % 2 === 1) doc.rect(left, top, tableWidth, rowHeight).fill("#f8fafc");
    let x = left;
    values.forEach((value, i) => {
      doc.font(regular).fontSize(7.2).fillColor("#111827").text(value, x + 4, top + 5, { width: columnWidths[i] - 8, height: rowHeight - 7, ellipsis: true, lineGap: 1 });
      x += columnWidths[i];
    });
    doc.moveTo(left, top + rowHeight).lineTo(left + tableWidth, top + rowHeight).strokeColor("#d1d5db").lineWidth(0.35).stroke();
    doc.y = top + rowHeight;
  }

  heading(true);
  if (payload.summary.byTechnician.length === 0) {
    doc.font(regular).fontSize(10).fillColor("#64748b").text("Seçilen periyotta teknisyen performans kaydı bulunamadı.", left, doc.y + 8, { width: tableWidth });
  } else {
    tableHeading();
    payload.summary.byTechnician.forEach(drawRow);
  }
  const buffer = await pdfBuffer(doc);
  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="AGM_Teknisyen_Performans.pdf"',
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function postTechnicianExport(request: NextRequest): Promise<Response> {
  const db = await getDb();
  const user = await getCurrentUser(request, usersCollection(db));
  if (!user) return jsonError("Giriş gerekli", 401);
  if (!hasPermission(user.role, "reports:read")) return jsonError("Rapor görme yetkiniz yok.", 403);
  const rateLimited = await enforceApiRateLimit(request, "export-technician", 12, 10 * 60 * 1000, user._id);
  if (rateLimited) return rateLimited;

  const format = new URL(request.url).searchParams.get("format");
  if (format !== "xlsx" && format !== "pdf") return jsonError("Desteklenmeyen rapor formatı.", 400);

  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) return jsonError("İstek gövdesi çok büyük.", 413);
  const parsedBody = await readBoundedJson(request);
  if (parsedBody.tooLarge) return jsonError("İstek gövdesi çok büyük.", 413);
  if (parsedBody.invalid) return jsonError("Geçerli bir JSON rapor gövdesi gerekli.", 400);
  const validation = requestSchema.safeParse(parsedBody.value);
  if (!validation.success) return jsonError("Rapor alanları geçersiz veya desteklenen sınırların dışında.", 400);

  return format === "xlsx" ? createExcel(validation.data) : createPdf(validation.data);
}

export async function POST(request: NextRequest): Promise<Response> {
  return withApiTiming("POST /api/export/technician", () => postTechnicianExport(request), { request }).catch((error: unknown) => {
    const errorName = error instanceof Error ? error.name : "UnknownError";
    console.error("POST /api/export/technician başarısız:", JSON.stringify({ name: errorName }));
    return jsonError("Teknisyen raporu hazırlanırken bir hata oluştu.", 500);
  });
}
