import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { equipmentInfoCollection, usersCollection } from "@/lib/dbCollections";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/mongodb";
import { enforceApiRateLimit } from "@/lib/apiRateLimit";
import { getPdfFontPaths } from "@/lib/pdfFonts";
import { escapeSpreadsheetValue } from "@/lib/spreadsheetSecurity";
import { engineSortKey } from "@/lib/status";
import { withApiTiming } from "@/lib/performance";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type FieldKey = "kaver_tipi" | "hava_filtresi" | "krankcase" | "esanjor_tipi" | "dungs" | "radyator_tipi" | "alternator_tipi" | "not";
const FIELDS: Array<[FieldKey, string]> = [
  ["kaver_tipi", "Kaver Tipi"],
  ["hava_filtresi", "Hava Filtresi"],
  ["krankcase", "Krankcase"],
  ["esanjor_tipi", "Eşanjör Tipi"],
  ["dungs", "Dungs"],
  ["radyator_tipi", "Radyatör Tipi"],
  ["alternator_tipi", "Alternatör Tipi"],
  ["not", "Not"],
];

type EquipmentCard = { _id: string; engine_name?: string; [key: string]: unknown };

function exportValue(card: EquipmentCard, key: FieldKey): string {
  return typeof card[key] === "string" && card[key].trim() ? card[key].trim() : "Belirtilmemiş";
}

function makeExcel(cards: EquipmentCard[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "AGM Bakım Merkezi";
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Motor Bilgi Kartları");
  const columns = ["Motor", ...FIELDS.map(([, label]) => label)];
  sheet.mergeCells(1, 1, 1, columns.length);
  const title = sheet.getCell(1, 1);
  title.value = "TOPLU MOTOR BİLGİ KARTLARI";
  title.font = { bold: true, size: 16, color: { argb: "FFFFFFFF" } };
  title.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F766E" } };
  sheet.getRow(1).height = 30;
  sheet.addRow(["Rapor tarihi", new Date().toLocaleDateString("tr-TR")]);
  sheet.addRow(columns);
  sheet.getRow(3).font = { bold: true, color: { argb: "FF111827" } };
  sheet.getRow(3).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
  for (const card of cards) {
    const row = [card.engine_name || card._id, ...FIELDS.map(([key]) => exportValue(card, key))];
    sheet.addRow(row.map((value) => escapeSpreadsheetValue(value)));
  }
  sheet.columns = columns.map((label, index) => ({ width: index === 0 ? 20 : label === "Not" ? 56 : 24 }));
  sheet.views = [{ state: "frozen", ySplit: 3 }];
  sheet.autoFilter = { from: "A3", to: `${String.fromCharCode(64 + columns.length)}${cards.length + 3}` };
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber > 3) row.alignment = { vertical: "top", wrapText: true };
  });
  return workbook.xlsx.writeBuffer().then((value) => Buffer.from(value as ArrayBuffer));
}

function createPdf(cards: EquipmentCard[]): Promise<Buffer> {
  const { regular, bold } = getPdfFontPaths();
  const doc = new PDFDocument({ size: "A4", margins: { top: 38, bottom: 38, left: 42, right: 42 }, font: regular, bufferPages: true });
  const chunks: Buffer[] = [];
  const completed = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const left = doc.page.margins.left;
  const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const pageBottom = doc.page.height - doc.page.margins.bottom;

  function pageHeading() {
    doc.font(bold).fontSize(15).fillColor("#0f766e").text("TOPLU MOTOR BİLGİ KARTLARI", left, 38, { width });
    doc.font(regular).fontSize(8.5).fillColor("#64748b").text(`Rapor tarihi: ${new Date().toLocaleDateString("tr-TR")} · Motor sayısı: ${cards.length}`, left, 62, { width });
    doc.moveTo(left, 80).lineTo(left + width, 80).lineWidth(0.8).strokeColor("#cbd5e1").stroke();
    doc.y = 92;
  }

  function addPage() {
    doc.addPage();
    pageHeading();
  }

  pageHeading();
  cards.forEach((card, cardIndex) => {
    const engineName = card.engine_name || card._id;
    doc.font(bold).fontSize(12);
    const engineNameHeight = doc.heightOfString(engineName, { width: width - 24 });
    if (doc.y + engineNameHeight + 22 > pageBottom) addPage();
    const titleTop = doc.y;
    doc.roundedRect(left, titleTop, width, engineNameHeight + 18, 5).fill("#e6fffb");
    doc.font(bold).fontSize(12).fillColor("#115e59").text(engineName, left + 12, titleTop + 8, { width: width - 24 });
    doc.y = titleTop + engineNameHeight + 26;

    FIELDS.forEach(([key, label], fieldIndex) => {
      const value = exportValue(card, key);
      doc.font(bold).fontSize(8.5);
      const labelHeight = doc.heightOfString(label.toLocaleUpperCase("tr-TR"), { width: width - 20 });
      doc.font(regular).fontSize(10);
      const valueHeight = doc.heightOfString(value, { width: width - 20 });
      const blockHeight = labelHeight + valueHeight + 17;
      if (doc.y + blockHeight > pageBottom) addPage();
      const top = doc.y;
      if (fieldIndex % 2 === 0) doc.roundedRect(left, top, width, blockHeight, 4).fill("#f8fafc");
      doc.font(bold).fontSize(8.5).fillColor("#64748b").text(label.toLocaleUpperCase("tr-TR"), left + 10, top + 6, { width: width - 20 });
      doc.font(regular).fontSize(10).fillColor("#111827").text(value, left + 10, top + 6 + labelHeight + 2, { width: width - 20 });
      doc.y = top + blockHeight + 4;
    });
    if (cardIndex < cards.length - 1) doc.y += 5;
  });

  const range = doc.bufferedPageRange();
  for (let pageIndex = range.start; pageIndex < range.start + range.count; pageIndex += 1) {
    doc.switchToPage(pageIndex);
    doc.font(regular).fontSize(7.5).fillColor("#94a3b8").text(
      `${pageIndex + 1} / ${range.count} · AGM Bakım Merkezi`,
      left,
      doc.page.height - 26,
      { width, align: "right", lineBreak: false },
    );
  }
  doc.end();
  return completed;
}

async function exportEquipmentInfo(req: NextRequest): Promise<Response> {
  try {
    const db = await getDb();
    const user = await getCurrentUser(req, usersCollection(db));
    if (!user) return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
    const rateLimited = await enforceApiRateLimit(req, "equipment-info-export-bulk", 20, 10 * 60 * 1000, user._id);
    if (rateLimited) return rateLimited;

    const format = new URL(req.url).searchParams.get("format");
    if (format !== "xlsx" && format !== "pdf") {
      return NextResponse.json({ error: "Dosya biçimi xlsx veya pdf olmalıdır." }, { status: 400 });
    }

    const cards = await equipmentInfoCollection(db).find({}, {
      projection: { _id: 1, engine_name: 1, kaver_tipi: 1, hava_filtresi: 1, krankcase: 1, esanjor_tipi: 1, dungs: 1, radyator_tipi: 1, alternator_tipi: 1, not: 1 },
    }).toArray() as EquipmentCard[];
    cards.sort((leftCard, rightCard) => engineSortKey(leftCard.engine_name || leftCard._id) - engineSortKey(rightCard.engine_name || rightCard._id));
    if (cards.length === 0) return NextResponse.json({ error: "İndirilecek motor bilgi kartı bulunamadı." }, { status: 404 });

    const filename = `AGM_Tum_Motor_Bilgi_Kartlari_${new Date().toISOString().slice(0, 10)}.${format}`;
    const contentType = format === "xlsx"
      ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      : "application/pdf";
    const buffer = format === "xlsx" ? await makeExcel(cards) : await createPdf(cards);
    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Toplu motor bilgi kartı dışa aktarım hatası:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Motor bilgi kartları indirilemedi." }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  return withApiTiming("GET /api/equipment-info/export", () => exportEquipmentInfo(req), { request: req });
}
