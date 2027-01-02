import type { ClientSession, Db } from "mongodb";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  engineHourSnapshotsCollection,
  enginesCollection,
  equipmentInfoCollection,
  maintenanceTypesCollection,
  oilAnalysesCollection,
  pressureReadingsCollection,
  recordsCollection,
  usersCollection,
} from "@/lib/dbCollections";
import { getCurrentUser } from "@/lib/auth";
import { isAdmin } from "@/lib/permissions";
import { getDb, getMongoClient } from "@/lib/mongodb";
import { supportsMongoTransactions, requiresMongoTransactions } from "@/lib/mongoTransactions";
import { appendEngineHistoryEntry } from "@/lib/engineHistory";
import { getEngineDeletionBlocker, engineUpdateSchema } from "@/lib/engineMutation";
import { invalidateMaintenancePanelServerCache } from "@/lib/maintenancePanelServer";
import { enforceApiRateLimit } from "@/lib/apiRateLimit";
import { writeAuditLog } from "@/lib/audit";
import { MAX_SMALL_JSON_REQUEST_BYTES, parseJsonBodyLimited } from "@/lib/requestLimits";
import { isSafeMongoPathSegment } from "@/lib/mongoSecurity";
import type { EngineDocument } from "@/lib/dbTypes";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };
type SessionOptions = { session?: ClientSession };

async function withMutationTransaction<T>(db: Db, operation: (options: SessionOptions) => Promise<T>): Promise<T> {
  const client = await getMongoClient();
  const session = client.startSession();
  try {
    if (await supportsMongoTransactions(db)) {
      let result!: T;
      await session.withTransaction(async () => {
        result = await operation({ session });
      });
      return result;
    }
    if (requiresMongoTransactions()) throw new Error("ENGINE_MUTATION_TRANSACTION_REQUIRED");
    return await operation({});
  } finally {
    await session.endSession();
  }
}

function transactionUnavailable(error: unknown): boolean {
  return error instanceof Error && error.message === "ENGINE_MUTATION_TRANSACTION_REQUIRED";
}

async function patchEngine(req: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    if (!isSafeMongoPathSegment(id)) return NextResponse.json({ error: "Geçersiz motor kimliği." }, { status: 400 });

    const db = await getDb();
    const user = await getCurrentUser(req, usersCollection(db));
    if (!user) return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
    if (!isAdmin(user.role)) return NextResponse.json({ error: "Bu işlem için yönetici yetkisi gerekir." }, { status: 403 });
    const rateLimited = await enforceApiRateLimit(req, "engine-update", 60, 10 * 60 * 1000, user._id);
    if (rateLimited) return rateLimited;

    const bodyResult = await parseJsonBodyLimited(req, MAX_SMALL_JSON_REQUEST_BYTES);
    if (!bodyResult.ok) {
      return NextResponse.json(
        { error: bodyResult.tooLarge ? "Motor isteği izin verilen boyutu aşıyor." : "Geçersiz motor verisi." },
        { status: bodyResult.tooLarge ? 413 : 400 },
      );
    }
    const parsed = engineUpdateSchema.safeParse(bodyResult.value);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Geçersiz motor verisi." }, { status: 400 });
    const input = parsed.data;

    const response = await withMutationTransaction(db, async (options) => {
      const enginesCol = enginesCollection(db);
      const engine = await enginesCol.findOne({ _id: id }, options);
      if (!engine) return NextResponse.json({ error: "Motor bulunamadı." }, { status: 404 });

      if (input.name && input.name !== engine.name) {
        const duplicate = await enginesCol.findOne({
          _id: { $ne: id },
          $or: [{ _id: input.name }, { name: input.name }],
        }, options);
        if (duplicate) return NextResponse.json({ error: "Bu isimde başka bir motor zaten var." }, { status: 409 });
      }

      const nextName = input.name ?? engine.name;
      const nextHours = input.hours ?? engine.hours;
      const nextLoad = input.load_kw ?? engine.load_kw;
      const nextForecastDailyHours = input.forecast_daily_hours ?? engine.forecast_daily_hours;
      const nameChanged = nextName !== engine.name;
      const hoursChanged = nextHours !== engine.hours;
      const loadChanged = nextLoad !== engine.load_kw;
      const forecastDailyHoursChanged = input.forecast_daily_hours !== undefined && input.forecast_daily_hours !== engine.forecast_daily_hours;
      if (!nameChanged && !hoursChanged && !loadChanged && !forecastDailyHoursChanged) return NextResponse.json({ ok: true, engine });

      const now = new Date();
      const set: Partial<EngineDocument> = { updated_at: now };
      if (nameChanged) set.name = nextName;
      if (hoursChanged) set.hours = nextHours;
      if (loadChanged) set.load_kw = nextLoad;
      if (forecastDailyHoursChanged) set.forecast_daily_hours = nextForecastDailyHours;

      let correction: { date: string; hours: number; load_kw: number; source: "manual" } | undefined;
      if (hoursChanged || loadChanged) {
        correction = { date: now.toISOString(), hours: nextHours, load_kw: nextLoad, source: "manual" };
        await appendEngineHistoryEntry(db, id, correction, options.session);
      }

      await enginesCol.updateOne(
        { _id: id },
        {
          $set: set,
          ...(correction ? { $push: { history: { $each: [correction], $slice: -250 } } } : {}),
        },
        options,
      );

      if (nameChanged) {
        const rename = { $set: { engine_name: nextName } };
        await recordsCollection(db).updateMany({ engine_id: id }, rename, options);
        await oilAnalysesCollection(db).updateMany({ engine_id: id }, rename, options);
        await pressureReadingsCollection(db).updateMany({ engine_id: id }, rename, options);
        await equipmentInfoCollection(db).updateMany({ $or: [{ _id: id }, { engine_name: engine.name }] }, rename, options);
      }

      const updated: EngineDocument = {
        ...engine,
        ...set,
        ...(correction ? { history: [...(Array.isArray(engine.history) ? engine.history : []), correction].slice(-250) } : {}),
      };
      await writeAuditLog(db, {
        user,
        action: "update",
        entity: "engine",
        entityId: id,
        summary: `${engine.name} motor bilgileri güncellendi${nameChanged ? ` (${engine.name} → ${nextName})` : ""}`,
        before: { name: engine.name, hours: engine.hours, load_kw: engine.load_kw, ...(engine.forecast_daily_hours !== undefined ? { forecast_daily_hours: engine.forecast_daily_hours } : {}) },
        after: { name: updated.name, hours: updated.hours, load_kw: updated.load_kw, ...(updated.forecast_daily_hours !== undefined ? { forecast_daily_hours: updated.forecast_daily_hours } : {}) },
        session: options.session,
      });
      return NextResponse.json({ ok: true, engine: updated });
    });

    if (response.status < 400) invalidateMaintenancePanelServerCache();
    return response;
  } catch (error) {
    if (transactionUnavailable(error)) {
      return NextResponse.json({ error: "Motor bilgileri güvenli işlem desteği olmadan değiştirilemez. Lütfen daha sonra tekrar deneyin." }, { status: 503 });
    }
    console.error("Motor güncellenirken hata:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Motor bilgileri güncellenirken bir hata oluştu." }, { status: 500 });
  }
}

async function deleteEngine(req: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    if (!isSafeMongoPathSegment(id)) return NextResponse.json({ error: "Geçersiz motor kimliği." }, { status: 400 });

    const db = await getDb();
    const user = await getCurrentUser(req, usersCollection(db));
    if (!user) return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
    if (!isAdmin(user.role)) return NextResponse.json({ error: "Bu işlem için yönetici yetkisi gerekir." }, { status: 403 });
    const rateLimited = await enforceApiRateLimit(req, "engine-delete", 20, 10 * 60 * 1000, user._id);
    if (rateLimited) return rateLimited;

    const response = await withMutationTransaction(db, async (options) => {
      const enginesCol = enginesCollection(db);
      const engine = await enginesCol.findOne({ _id: id }, options);
      if (!engine) return NextResponse.json({ error: "Motor bulunamadı." }, { status: 404 });

      const maintenanceRecords = await recordsCollection(db).countDocuments({ engine_id: id }, options);
      const oilAnalyses = await oilAnalysesCollection(db).countDocuments({ engine_id: id }, options);
      const pressureReadings = await pressureReadingsCollection(db).countDocuments({ engine_id: id }, options);
      const equipmentInfo = await equipmentInfoCollection(db).find({ $or: [{ _id: id }, { engine_name: engine.name }] }, options).toArray();
      const blocker = getEngineDeletionBlocker({ maintenanceRecords, oilAnalyses, pressureReadings });
      if (blocker) return NextResponse.json({ error: blocker }, { status: 409 });

      const result = await enginesCol.deleteOne({ _id: id }, options);
      if (result.deletedCount !== 1) return NextResponse.json({ error: "Motor bulunamadı." }, { status: 404 });
      await engineHourSnapshotsCollection(db).deleteMany({ engine_id: id }, options);
      await equipmentInfoCollection(db).deleteMany({ $or: [{ _id: id }, { engine_name: engine.name }] }, options);
      await maintenanceTypesCollection(db).updateMany(
        { [`engine_states.${id}`]: { $exists: true } },
        { $unset: { [`engine_states.${id}`]: "" } },
        options,
      );
      await writeAuditLog(db, {
        user,
        action: "delete",
        entity: "engine",
        entityId: id,
        summary: `${engine.name} motoru silindi`,
        before: {
          engine: { name: engine.name, hours: engine.hours, load_kw: engine.load_kw },
          equipment_info: equipmentInfo,
        },
        session: options.session,
      });
      return NextResponse.json({ ok: true, deleted: id });
    });

    if (response.status < 400) invalidateMaintenancePanelServerCache();
    return response;
  } catch (error) {
    if (transactionUnavailable(error)) {
      return NextResponse.json({ error: "Motor güvenli işlem desteği olmadan silinemez. Lütfen daha sonra tekrar deneyin." }, { status: 503 });
    }
    console.error("Motor silinirken hata:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Motor silinirken bir hata oluştu." }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  return patchEngine(req, context);
}

export async function DELETE(req: NextRequest, context: RouteContext) {
  return deleteEngine(req, context);
}
