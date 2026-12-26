import { engineHourSnapshotsCollection, enginesCollection, usersCollection } from "@/lib/dbCollections";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import type { Collection, Db } from "mongodb";
import { getDb } from "@/lib/mongodb";
import { getCurrentUser } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import { withApiTiming } from "@/lib/performance";
import { invalidateMaintenancePanelServerCache } from "@/lib/maintenancePanelServer";
import { enforceApiRateLimit } from "@/lib/apiRateLimit";
import type { EngineDocument } from "@/lib/dbTypes";
import { compareEngineHistoryEntries, readEngineHistory, replaceEngineHistory } from "@/lib/engineHistory";
import { MAX_SMALL_JSON_REQUEST_BYTES, parseJsonBodyLimited } from "@/lib/requestLimits";
import { isNonNegativeFiniteNumber } from "@/lib/inputValidation";

export const dynamic = "force-dynamic";

interface HistoryEntry {
  date: string;
  hours: number;
  load_kw?: number;
  source?: "excel" | "manual" | "record";
}

function parsePageParams(req: NextRequest) {
  const searchParams = new URL(req.url).searchParams;
  const requestedLimit = Number(searchParams.get("limit") || 250);
  const requestedPage = Number(searchParams.get("page") || 1);
  const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 250) : 250;
  const page = Number.isFinite(requestedPage) ? Math.max(Math.trunc(requestedPage), 1) : 1;
  return { limit, page, skip: (page - 1) * limit };
}

function isValidHistoryEntry(value: unknown): value is HistoryEntry {
  const entry = value as Partial<HistoryEntry> | null;
  return Boolean(
    entry &&
      typeof entry.date === "string" &&
      !Number.isNaN(new Date(entry.date).getTime()) &&
      isNonNegativeFiniteNumber(entry.hours) &&
      (entry.load_kw === undefined || (typeof entry.load_kw === "number" && Number.isFinite(entry.load_kw))),
  );
}

function sortHistory(history: HistoryEntry[]): HistoryEntry[] {
  return [...history].sort(compareEngineHistoryEntries);
}

function chronologyStages(engineId: string, descending = false) {
  const sourceOrderStage = { $addFields: { __source_order: { $switch: { branches: [{ case: { $eq: ["$source", "excel"] }, then: 0 }, { case: { $eq: ["$source", "manual"] }, then: 1 }, { case: { $eq: ["$source", "record"] }, then: 2 }], default: 9 } } } };
  return [
    {
      $lookup: {
        from: "maintenance_records",
        let: { snapshotEngine: engineId, snapshotHours: "$hours" },
        pipeline: [
          { $match: { $expr: { $and: [{ $eq: ["$engine_id", "$$snapshotEngine"] }, { $eq: ["$hour_at_completion", "$$snapshotHours"] }] } } },
          { $project: { _id: 0, __record_event_date: { $convert: { input: { $ifNull: ["$maintenance_start_at", "$created_at"] }, to: "date", onError: null, onNull: null } } } },
          { $sort: { __record_event_date: 1 } },
          { $limit: 1 },
        ],
        as: "__matching_records",
      },
    },
    { $addFields: { __event_date: { $ifNull: [{ $cond: [{ $and: [{ $eq: ["$source", "record"] }, { $gt: [{ $size: "$__matching_records" }, 0] }] }, { $arrayElemAt: ["$__matching_records.__record_event_date", 0] }, null] }, { $convert: { input: "$date", to: "date", onError: null, onNull: null } }] } } },
    sourceOrderStage,
    { $sort: descending ? { __event_date: -1, __source_order: -1, created_at: -1, _id: -1 } : { __event_date: 1, __source_order: 1, created_at: 1, _id: 1 } },
  ];
}

const historyProjection = { $project: { _id: 0, date: "$__event_date", hours: 1, load_kw: 1, source: 1 } };

async function persistHistory(enginesCol: Collection<EngineDocument>, engine: EngineDocument, history: HistoryEntry[], db: Db) {
  const sorted = sortHistory(history);
  const storedHistory = sorted.map((entry) => ({ date: entry.date, hours: entry.hours, load_kw: typeof entry.load_kw === "number" ? entry.load_kw : engine.load_kw, source: entry.source }));
  const update: Partial<EngineDocument> = { updated_at: new Date() };
  // Geçmişteki en güncel kayıt, motorun güncel çalışma saati ve yükünü de temsil eder.
  if (sorted.length > 0) {
    update.hours = storedHistory[storedHistory.length - 1].hours;
    update.load_kw = storedHistory[storedHistory.length - 1].load_kw;
  }
  await enginesCol.updateOne({ _id: engine._id }, { $set: update });
  await replaceEngineHistory(db, String(engine._id), storedHistory);
  return update;
}

async function getHistory(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const db = await getDb();
    const usersCol = usersCollection(db);
    const user = await getCurrentUser(req, usersCol);
    if (!user) return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
    const rateLimited = await enforceApiRateLimit(req, "engine-history-read", 120, 10 * 60 * 1000, user._id);
    if (rateLimited) return rateLimited;

    const { limit, page, skip } = parsePageParams(req);
    const enginesCol = enginesCollection(db);
    const engine = await enginesCol.findOne(
      { _id: id },
      { projection: { _id: 1, name: 1, hours: 1, load_kw: 1, history: 1 } },
    );
    if (!engine) return NextResponse.json({ error: "Motor bulunamadı." }, { status: 404 });

    const snapshotCollection = engineHourSnapshotsCollection(db);
    const snapshotTotal = await snapshotCollection.countDocuments({ engine_id: id });
    const fullHistory = snapshotTotal > 0 ? null : await readEngineHistory(db, id, engine.history);
    const total = snapshotTotal > 0 ? snapshotTotal : fullHistory?.length || 0;
    const data = snapshotTotal > 0
      ? await snapshotCollection.aggregate<HistoryEntry>([
          { $match: { engine_id: id } },
          ...chronologyStages(id),
          { $skip: skip },
          { $limit: limit },
          historyProjection,
        ]).toArray()
      : (fullHistory || []).slice(skip, skip + limit);
    const summary = snapshotTotal > 0
      ? { first: (await snapshotCollection.aggregate<HistoryEntry>([{ $match: { engine_id: id } }, ...chronologyStages(id), { $limit: 1 }, historyProjection]).toArray())[0] || null, last: (await snapshotCollection.aggregate<HistoryEntry>([{ $match: { engine_id: id } }, ...chronologyStages(id, true), { $limit: 1 }, historyProjection]).toArray())[0] || null, has_load: true }
      : { first: fullHistory?.[0], last: fullHistory?.at(-1), has_load: fullHistory?.some((entry) => typeof entry.load_kw === "number") || false };
    return NextResponse.json({
      engine: { _id: engine._id, name: engine.name, hours: engine.hours, load_kw: engine.load_kw },
      history: data as HistoryEntry[],
      total,
      page,
      limit,
      totalPages: total > 0 ? Math.ceil(total / limit) : 0,
      summary: {
        first: summary.first || null,
        last: summary.last || null,
        has_load: summary.has_load,
      },
    });
  } catch (error) {
    console.error("Motor saat geçmişi getirilirken hata:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Motor saat geçmişi yüklenirken bir hata oluştu." }, { status: 500 });
  }
}

async function patchHistory(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const db = await getDb();
    const usersCol = usersCollection(db);
    const user = await getCurrentUser(req, usersCol);
    if (!user) return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
    if (!isAdmin(user.role)) {
      return NextResponse.json({ error: "Bu işlem için yönetici yetkisi gerekir." }, { status: 403 });
    }
    const rateLimited = await enforceApiRateLimit(req, "engine-history-update", 120, 10 * 60 * 1000, user._id);
    if (rateLimited) return rateLimited;

    const bodyResult = await parseJsonBodyLimited(req, MAX_SMALL_JSON_REQUEST_BYTES);
    if (!bodyResult.ok) {
      return NextResponse.json(
        { error: bodyResult.tooLarge ? "Motor geçmişi isteği izin verilen boyutu aşıyor." : "Geçersiz motor geçmişi verisi." },
        { status: bodyResult.tooLarge ? 413 : 400 },
      );
    }
    const body = bodyResult.value && typeof bodyResult.value === "object" && !Array.isArray(bodyResult.value)
      ? bodyResult.value as Record<string, unknown>
      : {};
    const enginesCol = enginesCollection(db);
    const engine = await enginesCol.findOne({ _id: id });
    if (!engine) return NextResponse.json({ error: "Motor bulunamadı." }, { status: 404 });

    // Hedefli düzenleme/silme sırasında legacy alanları veya eski biçimleri sessizce düşürme.
    const currentHistory = await readEngineHistory(db, id, engine.history);
    let nextHistory: HistoryEntry[];

    if (Array.isArray(body.history)) {
      if (!body.history.every(isValidHistoryEntry)) {
        return NextResponse.json({ error: "Her kayıt için geçerli bir tarih ve saat gerekli." }, { status: 400 });
      }
      nextHistory = body.history as HistoryEntry[];
    } else if (Number.isInteger(body.entry_index)) {
      const index = Number(body.entry_index);
      if (index < 0 || index >= currentHistory.length) {
        return NextResponse.json({ error: "Geçmiş kaydı bulunamadı." }, { status: 404 });
      }

      if (body.delete === true) {
        nextHistory = currentHistory.filter((_, currentIndex) => currentIndex !== index);
      } else {
        const nextEntry = body.entry;
        if (!isValidHistoryEntry(nextEntry)) {
          return NextResponse.json({ error: "Geçerli bir tarih ve saat gerekli." }, { status: 400 });
        }
        nextHistory = currentHistory.map((entry, currentIndex) => currentIndex === index ? nextEntry : entry);
      }
    } else {
      return NextResponse.json({ error: "Geçersiz veri." }, { status: 400 });
    }

    const update = await persistHistory(enginesCol, engine, nextHistory, db);
    invalidateMaintenancePanelServerCache();
    return NextResponse.json({ ok: true, hours: update.hours ?? engine.hours });
  } catch (error) {
    console.error("Motor saat geçmişi güncellenirken hata:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Motor saat geçmişi güncellenirken bir hata oluştu." }, { status: 500 });
  }
}

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return withApiTiming("GET /api/engines/[id]/history", () => getHistory(req, context), { request: req });
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return withApiTiming("PATCH /api/engines/[id]/history", () => patchHistory(req, context), { request: req });
}
