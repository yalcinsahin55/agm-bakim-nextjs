import { enginesCollection, recordsCollection, usersCollection } from "@/lib/dbCollections";
import { getPdfFontPaths } from "@/lib/pdfFonts";
import PDFDocument from "pdfkit";
import type { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { TECHNICIAN_TYPE_LABELS } from "@/lib/technicians";
import { ensureAppIndexes } from "@/lib/dbIndexes";
import { withApiTiming } from "@/lib/performance";
import { formatMaintenanceDuration, getMaintenanceRecordDate } from "@/lib/maintenanceTime";
import { buildMaintenanceRecordQuery } from "@/lib/reportFilterQuery";
import { buildForecastExportContext, forecastExportTitle, validUpcomingDays, type ForecastExportContext } from "@/lib/forecastExport";
import { enforceApiRateLimit } from "@/lib/apiRateLimit";
import { loadDefaultExportLogo } from "@/lib/exportBranding";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_ROWS = 5_000;
const COLUMN_WIDTHS = [38, 52, 64, 36, 46, 46, 42, 46, 46, 48, 59];
const COLUMN_LABELS = ["Tarih", "Motor", "Bakım Türü", "Saat", "Başlangıç", "Bitiş", "Süre", "Sorumlu", "Ekip", "Not", "Teyit"];

function pdfBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.end();
  });
}

function safeFilenamePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "rapor";
}

async function createForecastPdf(user: { full_name?: string | null }, context: ForecastExportContext): Promise<Response> {
  const { regular: fontRegular, bold: fontBold } = getPdfFontPaths();
  const doc = new PDFDocument({ size: "A4", margins: { top: 36, bottom: 36, left: 30, right: 30 }, font: fontRegular, autoFirstPage: true });
  const left = doc.page.margins.left;
  const columnWidths = [55, 80, 50, 50, 45, 52, 46, 60, 55];
  const columnLabels = ["Motor", "Bakım Türü", "Periyot", "Motor Saati", "Son Bakım", "Kalan/Gecikme", "Sa/Gün", "Tahmini Tarih", "Durum"];
  const tableWidth = columnWidths.reduce((sum, width) => sum + width, 0);
  const title = forecastExportTitle(context);
  const excluded = context.excludedTypeLabels.length ? context.excludedTypeLabels.join(", ") : "Yok";
  const logo = loadDefaultExportLogo();

  function pageHeading() {
    let headingLeft = left;
    let headingWidth = tableWidth;
    if (logo) {
      try {
        doc.image(logo.buffer, left, 28, { fit: [104, 24], valign: "center" });
        headingLeft += 116;
        headingWidth -= 116;
      } catch {
        // Keep the text header when the configured logo cannot be decoded.
      }
    }
    doc.font(fontBold).fontSize(14).fillColor("#111827").text("Avcıkoru Santrali Bakım Merkezi", headingLeft, 30, { width: headingWidth });
    doc.font(fontRegular).fontSize(10).fillColor("#4b5563").text(title, headingLeft, 50, { width: headingWidth });
    doc.font(fontRegular).fontSize(8).fillColor("#6b7280").text(`Rapor tarihi: ${new Date().toLocaleDateString("tr-TR")} · Satır: ${context.rows.length}${context.targetYear ? ` · Hedef yıl: ${context.targetYear}` : ""}${context.periodHours ? ` · Periyot: ${context.periodHours.toLocaleString("tr-TR")} saat` : ""}`, headingLeft, 67, { width: headingWidth });
    doc.font(fontRegular).fontSize(7.5).fillColor("#6b7280").text(`Tamamlanmamış: ${context.summary.overdue_count} · Aktif plan: ${context.summary.scheduled_count} · Hariç tutulan bakım türleri: ${excluded}`, headingLeft, 79, { width: headingWidth });
    doc.moveTo(left, 94).lineTo(left + tableWidth, 94).strokeColor("#9ca3af").lineWidth(0.7).stroke();
    doc.y = 106;
  }

  function tableHeading() {
    const top = doc.y;
    doc.rect(left, top, tableWidth, 22).fill("#e5e7eb");
    let x = left;
    columnLabels.forEach((label, index) => {
      doc.font(fontBold).fontSize(7.1).fillColor("#1f2937").text(label, x + 3, top + 7, { width: columnWidths[index] - 6, lineBreak: false });
      x += columnWidths[index];
    });
    doc.y = top + 22;
  }

  function drawRow(values: string[], shaded: boolean) {
    const availableHeights = values.map((value, index) => doc.heightOfString(value || "—", { width: columnWidths[index] - 6, lineGap: 1 }));
    const rowHeight = Math.max(24, Math.min(62, Math.max(...availableHeights) + 10));
    if (doc.y + rowHeight > doc.page.height - doc.page.margins.bottom - 14) {
      doc.addPage();
      pageHeading();
      tableHeading();
    }
    const top = doc.y;
    if (shaded) doc.rect(left, top, tableWidth, rowHeight).fill("#f9fafb");
    let x = left;
    values.forEach((value, index) => {
      doc.font(fontRegular).fontSize(7.2).fillColor("#111827").text(value || "—", x + 3, top + 5, { width: columnWidths[index] - 6, height: rowHeight - 7, lineGap: 1, ellipsis: true });
      x += columnWidths[index];
    });
    doc.moveTo(left, top + rowHeight).lineTo(left + tableWidth, top + rowHeight).strokeColor("#d1d5db").lineWidth(0.35).stroke();
    doc.y = top + rowHeight;
  }

  pageHeading();
  if (context.rows.length === 0) {
    doc.font(fontRegular).fontSize(10).fillColor("#4b5563").text("Seçilen tahmin filtrelerine uygun bakım bulunamadı.", left, doc.y + 12);
  } else {
    tableHeading();
    context.rows.forEach((row, index) => {
      const category = row.category === "overdue" ? "Tamamlanmamış" : row.category === "before_target_year" ? "Hedef yıldan önce" : context.targetYear ? `${row.forecast_year} planı` : "Tahmini plan";
      const remaining = row.category === "overdue" ? `${row.overdue_hours.toLocaleString("tr-TR")} saat gecikmiş` : `${row.remaining_hours.toLocaleString("tr-TR")} saat kaldı`;
      drawRow([
        row.engine,
        row.type,
        `${row.period_hours.toLocaleString("tr-TR")} saat`,
        row.current_hours.toLocaleString("tr-TR"),
        row.last_maintenance_hours.toLocaleString("tr-TR"),
        remaining,
        row.forecast_daily_hours.toLocaleString("tr-TR"),
        row.category === "overdue" ? "—" : row.estimated_date_label,
        category,
      ], index % 2 === 1);
    });
  }

  doc.font(fontRegular).fontSize(7.5).fillColor("#6b7280").text(`Varsayım: satırdaki günlük saat oranı kullanılır; ayar yoksa 24 sa/gün. Oluşturan: ${user.full_name || "AGM Bakım Merkezi"}`, left, doc.page.height - 28, { width: tableWidth, align: "left" });
  const buffer = await pdfBuffer(doc);
  const suffix = context.upcomingDays
    ? `Yaklasan_Bakimlar_Onumuzdeki_${context.upcomingDays}_Gun`
    : context.periodHours ? `${context.periodHours}h` : context.targetYear ? String(context.targetYear) : "plan";
  const filename = `AGM_Bakim_Tahmin_Plani_${safeFilenamePart(suffix)}_${new Date().toISOString().slice(0, 10)}.pdf`;
  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(buffer.byteLength),
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function createPdf(req: NextRequest) {
  const db = await getDb();
  const user = await getCurrentUser(req, usersCollection(db));
  if (!user) return new Response(JSON.stringify({ error: "Giriş gerekli" }), { status: 401 });
  if (!hasPermission(user.role, "reports:read")) return new Response(JSON.stringify({ error: "Rapor görme yetkiniz yok." }), { status: 403 });
  const rateLimited = await enforceApiRateLimit(req, "export-pdf", 12, 10 * 60 * 1000, user._id);
  if (rateLimited) return rateLimited;
  await ensureAppIndexes(db);

  const { searchParams } = new URL(req.url);
  if (searchParams.get("forecast") === "1") {
    const upcomingDaysParam = searchParams.get("upcoming_days");
    if (upcomingDaysParam !== null && validUpcomingDays(upcomingDaysParam) === undefined) {
      return Response.json({ error: "upcoming_days yalnızca 30, 60 veya 90 olabilir." }, { status: 400 });
    }
    return createForecastPdf(user, await buildForecastExportContext(db, searchParams));
  }
  const engineFilter = searchParams.get("engine_id")?.trim() || null;
  const typeFilter = searchParams.get("type_label")?.trim() || null;
  const query = await buildMaintenanceRecordQuery(db, searchParams);

  const selectedEngine = engineFilter
    ? await enginesCollection(db).findOne(
      { $or: [{ _id: engineFilter }, { name: engineFilter }] },
      { projection: { _id: 1, name: 1 } },
    )
    : null;
  const recordsCol = recordsCollection(db);
  const [total, records] = await Promise.all([
    recordsCol.countDocuments(query),
    recordsCol.find(query, { projection: { photos_b64: 0, photos: 0, videos: 0 } }).sort({ maintenance_start_at: -1, created_at: -1, _id: -1 }).limit(MAX_ROWS).toArray(),
  ]);

  const { regular: fontRegular, bold: fontBold } = getPdfFontPaths();
  const logo = loadDefaultExportLogo();
  const doc = new PDFDocument({ size: "A4", margins: { top: 36, bottom: 36, left: 36, right: 36 }, font: fontRegular, autoFirstPage: true });
  const title = selectedEngine ? `${selectedEngine.name} Bakım Geçmişi` : "Tüm Motorların Bakım Geçmişi";
  const left = doc.page.margins.left;
  const tableWidth = COLUMN_WIDTHS.reduce((sum, width) => sum + width, 0);

  function pageHeading() {
    let headingLeft = left;
    let headingWidth = tableWidth;
    if (logo) {
      try {
        doc.image(logo.buffer, left, 28, { fit: [104, 24], valign: "center" });
        headingLeft += 116;
        headingWidth -= 116;
      } catch {
        // Keep the text header when the configured logo cannot be decoded.
      }
    }
    doc.font(fontBold).fontSize(15).fillColor("#111827").text("Avcıkoru Santrali Bakım Merkezi", headingLeft, 30, { width: headingWidth });
    doc.font(fontRegular).fontSize(10).fillColor("#4b5563").text(title, headingLeft, 51, { width: headingWidth });
    doc.font(fontRegular).fontSize(8).fillColor("#6b7280").text(`Rapor tarihi: ${new Date().toLocaleDateString("tr-TR")} · Filtrelenen kayıt: ${total}${total > MAX_ROWS ? ` · İlk ${MAX_ROWS} kayıt gösteriliyor` : ""}`, headingLeft, 68, { width: headingWidth });
    doc.moveTo(left, 86).lineTo(left + tableWidth, 86).strokeColor("#9ca3af").lineWidth(0.7).stroke();
    doc.y = 98;
  }

  function tableHeading() {
    const top = doc.y;
    doc.rect(left, top, tableWidth, 22).fill("#e5e7eb");
    let x = left;
    COLUMN_LABELS.forEach((label, index) => {
      doc.font(fontBold).fontSize(7.7).fillColor("#1f2937").text(label, x + 4, top + 7, { width: COLUMN_WIDTHS[index] - 8, lineBreak: false });
      x += COLUMN_WIDTHS[index];
    });
    doc.y = top + 22;
  }

  function drawRow(values: string[], shaded: boolean) {
    const availableHeights = values.map((value, index) => doc.heightOfString(value || "—", { width: COLUMN_WIDTHS[index] - 8, lineGap: 1 }));
    const rowHeight = Math.max(24, Math.min(68, Math.max(...availableHeights) + 10));
    if (doc.y + rowHeight > doc.page.height - doc.page.margins.bottom - 12) {
      doc.addPage();
      pageHeading();
      tableHeading();
    }
    const top = doc.y;
    if (shaded) doc.rect(left, top, tableWidth, rowHeight).fill("#f9fafb");
    let x = left;
    values.forEach((value, index) => {
      doc.font(fontRegular).fontSize(7.6).fillColor("#111827").text(value || "—", x + 4, top + 5, { width: COLUMN_WIDTHS[index] - 8, height: rowHeight - 7, lineGap: 1, ellipsis: true });
      x += COLUMN_WIDTHS[index];
    });
    doc.moveTo(left, top + rowHeight).lineTo(left + tableWidth, top + rowHeight).strokeColor("#d1d5db").lineWidth(0.35).stroke();
    doc.y = top + rowHeight;
  }

  pageHeading();
  if (records.length === 0) {
    doc.font(fontRegular).fontSize(10).fillColor("#4b5563").text("Seçilen filtrelere uygun bakım kaydı bulunamadı.", left, doc.y + 12);
  } else {
    tableHeading();
    const seenRecordGroups = new Set<string>();
    records.forEach((record, index) => {
      const groupKey = String(record.group_id || record._id);
      const isFirstGroupRow = !seenRecordGroups.has(groupKey);
      seenRecordGroups.add(groupKey);
      drawRow([
        getMaintenanceRecordDate(record.maintenance_start_at, record.created_at)?.toLocaleDateString("tr-TR") || "",
        record.engine_name || "",
        record.type_label || "",
        record.hour_at_completion !== undefined && record.hour_at_completion !== null ? Number(record.hour_at_completion).toLocaleString("tr-TR") : "",
        record.maintenance_start_at ? new Date(record.maintenance_start_at).toLocaleString("tr-TR") : "",
        record.maintenance_end_at ? new Date(record.maintenance_end_at).toLocaleString("tr-TR") : "",
        isFirstGroupRow ? formatMaintenanceDuration(record.maintenance_duration_minutes) : "Aynı ortak olay",
        record.technician_name ? `${record.technician_name}${record.technician_type ? ` · ${TECHNICIAN_TYPE_LABELS[record.technician_type as "mekanik" | "elektromekanik"] || "Mekanik"}` : ""}` : "",
        isFirstGroupRow
          ? Array.isArray(record.technician_contributions) ? record.technician_contributions.filter((contribution) => contribution.contribution_role === "support").map((contribution) => `${contribution.full_name} · ${formatMaintenanceDuration(contribution.duration_minutes)}`).join(", ") : Array.isArray(record.other_technicians) ? record.other_technicians.map((technician) => technician.full_name).join(", ") : ""
          : "Aynı ortak katkı",
        record.technician_note || "",
        record.manager_confirmation_status === "pending" ? "Bekliyor" : record.manager_confirmation_status === "confirmed" ? "Teyitli" : "Eski",
      ], index % 2 === 1);
    });
  }

  doc.font(fontRegular).fontSize(7.5).fillColor("#6b7280").text(`Oluşturan: ${user.full_name || "AGM Bakım Merkezi"}`, left, doc.page.height - 28, { width: tableWidth, align: "left" });
  const buffer = await pdfBuffer(doc);
  const filenameParts = [
    "AGM_Bakim_Gecmisi",
    selectedEngine?.name,
    typeFilter,
    searchParams.get("from"),
    searchParams.get("to"),
    new Date().toISOString().slice(0, 10),
  ].filter(Boolean).map((part) => safeFilenamePart(String(part)));
  const filename = `${filenameParts.join("_")}.pdf`;
  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(buffer.byteLength),
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

export async function GET(req: NextRequest) {
  return withApiTiming("GET /api/export/pdf", () => createPdf(req), { request: req });
}
