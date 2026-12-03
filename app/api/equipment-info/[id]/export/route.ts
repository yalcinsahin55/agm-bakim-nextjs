import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { equipmentInfoCollection, usersCollection } from "@/lib/dbCollections";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/mongodb";
import { enforceApiRateLimit } from "@/lib/apiRateLimit";
import { getPdfFontPaths } from "@/lib/pdfFonts";
import { isSafeMongoPathSegment } from "@/lib/mongoSecurity";
import { escapeSpreadsheetValue } from "@/lib/spreadsheetSecurity";
import { withApiTiming } from "@/lib/performance";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type FieldKey = "kaver_tipi" | "hava_filtresi" | "krankcase" | "esanjor_tipi" | "dungs" | "radyator_tipi" | "not";
const FIELDS: Array<[FieldKey, string]> = [
  ["kaver_tipi", "Kaver Tipi"],
  ["hava_filtresi", "Hava Filtresi"],
  ["krankcase", "Krankcase"],
  ["esanjor_tipi", "Eşanjör Tipi"],
  ["dungs", "Dungs"],
  ["radyator_tipi", "Radyatör Tipi"],
  ["not", "Not"],
];

type RouteContext = { params: Promise<{ id: string }> };
type EquipmentCard = { _id: string; engine_name?: string; [key: string]: unknown };

function safeFilenamePart(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 50) || "motor";
}

function responseHeaders(contentType: string, filename: string): HeadersInit {
  return {
    "Content-Type": contentType,
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "private, no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
  };
}

function makeExcel(card: EquipmentCard): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "AGM Bakım Merkezi";
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Motor Bilgi Kartı");
  const name = card.engine_name || card._id;
  sheet.mergeCells("A1:B1");
  sheet.getCell("A1").value = `${name} · MOTOR BİLGİ KARTI`;
  sheet.getCell("A1").font = { bold: true, size: 16, color: { argb: "FFFFFFFF" } };
  sheet.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F766E" } };
  sheet.getRow(1).height = 30;
  sheet.addRow(["Rapor tarihi", new Date().toLocaleDateString("tr-TR")]);
  sheet.addRow(["ALAN", "DEĞER"]);
  sheet.getRow(3).font = { bold: true, color: { argb: "FF111827" } };
  sheet.getRow(3).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
  for (const [key, label] of FIELDS) {
    const value = typeof card[key] === "string" && card[key].trim() ? card[key].trim() : "Belirtilmemiş";
    sheet.addRow([label, escapeSpreadsheetValue(value)]);
  }
  sheet.columns = [{ width: 26 }, { width: 72 }];
  sheet.views = [{ state: "frozen", ySplit: 3 }];
  sheet.autoFilter = { from: "A3", to: `B${3 + FIELDS.length}` };
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber > 3) row.alignment = { vertical: "top", wrapText: true };
  });
  return workbook.xlsx.writeBuffer().then((value) => Buffer.from(value as ArrayBuffer));
}

function createPdf(card: EquipmentCard): Promise<Buffer> {
  const { regular, bold } = getPdfFontPaths();
  const document = new PDFDocument({ size: "A4", margins: { top: 44, bottom: 42, left: 48, right: 48 }, font: regular });
  const chunks: Buffer[] = [];
  const completed = new Promise<Buffer>((resolve, reject) => {
    document.on("data", (chunk: Buffer) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);
  });

  const name = card.engine_name || card._id;
  const left = document.page.margins.left;
  const width = document.page.width - document.page.margins.left - document.page.margins.right;
  document.font(bold).fontSize(18).fillColor("#0f766e").text("MOTOR BİLGİ KARTI", left, 52, { width });
  document.moveDown(0.35);
  document.font(bold).fontSize(14).fillColor("#111827").text(name, left, document.y, { width });
  document.font(regular).fontSize(9).fillColor("#64748b").text(`Rapor tarihi: ${new Date().toLocaleDateString("tr-TR")}`, left, document.y + 4, { width });
  document.moveTo(left, document.y + 19).lineTo(left + width, document.y + 19).lineWidth(1).strokeColor("#cbd5e1").stroke();
  document.y += 32;

  for (const [key, label] of FIELDS) {
    const value = typeof card[key] === "string" && card[key].trim() ? card[key].trim() : "Belirtilmemiş";
    document.font(bold).fontSize(9);
    const labelHeight = document.heightOfString(label, { width });
    document.font(regular).fontSize(11);
    const valueHeight = document.heightOfString(value, { width });
    const blockHeight = labelHeight + valueHeight + 20;
    if (document.y + blockHeight > document.page.height - document.page.margins.bottom) document.addPage();
    const top = document.y;
    document.roundedRect(left, top, width, blockHeight, 6).fill("#f8fafc");
    document.font(bold).fontSize(9).fillColor("#64748b").text(label.toLocaleUpperCase("tr-TR"), left + 12, top + 9, { width: width - 24 });
    document.font(regular).fontSize(11).fillColor("#111827").text(value, left + 12, top + 9 + labelHeight + 3, { width: width - 24 });
    document.y = top + blockHeight + 8;
  }
  document.font(regular).fontSize(8).fillColor("#94a3b8").text("AGM Bakım Merkezi", left, document.page.height - 28, { width, align: "right" });
  document.end();
  return completed;
}

async function exportEquipmentInfo(req: NextRequest, context: RouteContext): Promise<Response> {
  try {
    const { id } = await context.params;
    if (!isSafeMongoPathSegment(id)) return NextResponse.json({ error: "Geçersiz motor bilgi kartı kimliği." }, { status: 400 });
    const format = new URL(req.url).searchParams.get("format");
    if (format !== "xlsx" && format !== "pdf") {
      return NextResponse.json({ error: "Dosya biçimi xlsx veya pdf olmalıdır." }, { status: 400 });
    }

    const db = await getDb();
    const user = await getCurrentUser(req, usersCollection(db));
    if (!user) return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
    const rateLimited = await enforceApiRateLimit(req, "equipment-info-export", 30, 10 * 60 * 1000, user._id);
    if (rateLimited) return rateLimited;

    const card = await equipmentInfoCollection(db).findOne({ _id: id }) as EquipmentCard | null;
    if (!card) return NextResponse.json({ error: "Motor bilgi kartı bulunamadı." }, { status: 404 });
    const filename = `AGM_Motor_Bilgi_Karti_${safeFilenamePart(card.engine_name || id)}_${new Date().toISOString().slice(0, 10)}.${format}`;
    if (format === "xlsx") {
      const buffer = await makeExcel(card);
      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: responseHeaders("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", filename),
      });
    }
    const buffer = await createPdf(card);
    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: responseHeaders("application/pdf", filename),
    });
  } catch (error) {
    console.error("Motor bilgi kartı dışa aktarım hatası:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Motor bilgi kartı indirilemedi." }, { status: 500 });
  }
}

export async function GET(req: NextRequest, context: RouteContext) {
  return withApiTiming("GET /api/equipment-info/[id]/export", () => exportEquipmentInfo(req, context), { request: req });
}
