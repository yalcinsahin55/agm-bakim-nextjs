import { enginesCollection, maintenanceTypesCollection, usersCollection } from "@/lib/dbCollections";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getDb } from "@/lib/mongodb";
import { getCurrentUser } from "@/lib/auth";
import { normalizeWorkDomains } from "@/lib/technicians";
import { enforceApiRateLimit } from "@/lib/apiRateLimit";
import { invalidateMaintenancePanelServerCache } from "@/lib/maintenancePanelServer";
import type { MaintenanceTypeDocument } from "@/lib/dbTypes";
import { isSafeMongoPathSegment } from "@/lib/mongoSecurity";
import { writeAuditLog } from "@/lib/audit";
import { MAX_SMALL_JSON_REQUEST_BYTES, parseJsonBodyLimited } from "@/lib/requestLimits";
import { isNonNegativeFiniteNumber } from "@/lib/inputValidation";

export const dynamic = "force-dynamic";

function slugifyKey(label: string): string {
  const trMap: Record<string, string> = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u" };
  let s = label.toLowerCase().replace(/[çğıöşü]/g, (ch) => trMap[ch] || ch);
  s = s.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return s;
}

export async function GET(req: NextRequest) {
  try {
    const db = await getDb();
    const usersCol = usersCollection(db);
    const user = await getCurrentUser(req, usersCol);
    if (!user) return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });

    const rateLimited = await enforceApiRateLimit(req, "maintenance-type-list", 120, 10 * 60 * 1000, user._id);
    if (rateLimited) return rateLimited;
    const includeDeleted = req.nextUrl.searchParams.get("include_deleted") === "true";
    const canIncludeDeleted = includeDeleted && user.role === "yonetici";
    const typeFilter = canIncludeDeleted ? {} : { is_deleted: { $ne: true } };
    const types = await maintenanceTypesCollection(db).find(typeFilter, {
      projection: { _id: 1, key: 1, label: 1, default_period_hours: 1, engine_scope: 1, work_domains: 1, allow_electromechanical_support: 1, allow_electromechanical_responsible: 1, engine_states: 1, is_deleted: 1, deleted_at: 1 },
    }).toArray();
    return NextResponse.json(types);
  } catch (error) {
    console.error("Bakım türleri getirilirken hata:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Bakım türleri yüklenirken bir hata oluştu." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const db = await getDb();
    const usersCol = usersCollection(db);
    const user = await getCurrentUser(req, usersCol);
    if (!user) return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
    if (user.role !== "yonetici") {
      return NextResponse.json({ error: "Bu işlem yalnızca yöneticiler içindir." }, { status: 403 });
    }
    const rateLimited = await enforceApiRateLimit(req, "maintenance-type-create", 30, 10 * 60 * 1000, user._id);
    if (rateLimited) return rateLimited;

    const bodyResult = await parseJsonBodyLimited(req, MAX_SMALL_JSON_REQUEST_BYTES);
    if (!bodyResult.ok) {
      return NextResponse.json(
        { error: bodyResult.tooLarge ? "Bakım türü isteği izin verilen boyutu aşıyor." : "Geçersiz bakım türü verisi." },
        { status: bodyResult.tooLarge ? 413 : 400 },
      );
    }
    const body = bodyResult.value;
    const input = typeof body === "object" && body !== null && !Array.isArray(body)
      ? body as Record<string, unknown>
      : {};
    const label = typeof input.label === "string" ? input.label.trim() : "";
    const default_period_hours = input.default_period_hours;
    const apply_to_all = input.apply_to_all === true;
    const engine_states = input.engine_states;
    if (default_period_hours !== undefined && !isNonNegativeFiniteNumber(default_period_hours)) {
      return NextResponse.json({ error: "Varsayılan bakım aralığı negatif olmayan geçerli bir sayı olmalıdır." }, { status: 400 });
    }
    if (engine_states !== undefined) {
      if (typeof engine_states !== "object" || engine_states === null || Array.isArray(engine_states)) {
        return NextResponse.json({ error: "Motor bakım değerleri geçersiz." }, { status: 400 });
      }
      for (const rawState of Object.values(engine_states as Record<string, unknown>)) {
        if (typeof rawState !== "object" || rawState === null || Array.isArray(rawState)) {
          return NextResponse.json({ error: "Motor bakım değerleri geçersiz." }, { status: 400 });
        }
        const state = rawState as Record<string, unknown>;
        if (["last_maintenance_hour", "period_hours"].some((field) => state[field] !== undefined && !isNonNegativeFiniteNumber(state[field]))) {
          return NextResponse.json({ error: "Motor saati ve bakım aralığı negatif olmayan geçerli sayılar olmalıdır." }, { status: 400 });
        }
      }
    }
    const work_domains = input.work_domains;
    const allow_electromechanical_support = input.allow_electromechanical_support;
    const allow_electromechanical_responsible = input.allow_electromechanical_responsible;
    const normalizedWorkDomains = normalizeWorkDomains(work_domains, "mekanik");
    if (!label) {
      return NextResponse.json({ error: "Bakım türü adı gerekli." }, { status: 400 });
    }

    const key = slugifyKey(label);
    if (!key) {
      return NextResponse.json({ error: "Geçersiz isim. Lütfen Türkçe karakterler ve harfler kullanın." }, { status: 400 });
    }

    const typesCol = maintenanceTypesCollection(db);
    const existing = await typesCol.findOne({ _id: key });
    if (existing) {
      return NextResponse.json({ error: "Bu veya çok benzer isimde bir bakım türü zaten var." }, { status: 409 });
    }

    // Motor bazlı durumlar (yeni özellik) — yoksa eski apply_to_all davranışı
    let engineStates: Record<string, { last_maintenance_hour: number; period_hours: number; tracking_source: "manual" }> = {};
    if (engine_states && typeof engine_states === "object") {
      Object.entries(engine_states as Record<string, unknown>).forEach(([engId, rawState]) => {
        if (!isSafeMongoPathSegment(engId)) return;
        const state = rawState && typeof rawState === "object" ? rawState as { last_maintenance_hour?: unknown; period_hours?: unknown } : {};
        engineStates[engId] = {
          last_maintenance_hour: Number(state.last_maintenance_hour) || 0,
          period_hours: Number(state.period_hours) || 0,
          tracking_source: "manual",
        };
      });
    } else if (apply_to_all) {
      const engines = await enginesCollection(db).find({}, { projection: { _id: 1, hours: 1 } }).toArray();
      engines.forEach((e) => {
        if (isSafeMongoPathSegment(e._id)) engineStates[e._id] = { last_maintenance_hour: e.hours, period_hours: Number(default_period_hours) || 0, tracking_source: "manual" };
      });
    }

    const doc: MaintenanceTypeDocument = {
      _id: key,
      key,
      label,
      default_period_hours: Number(default_period_hours) || 0,
      engine_scope: apply_to_all ? "all" : "explicit",
      work_domains: normalizedWorkDomains,
      allow_electromechanical_support: allow_electromechanical_support === true,
      allow_electromechanical_responsible: allow_electromechanical_responsible === true,
      engine_states: engineStates,
    };
    await typesCol.insertOne(doc);
    await writeAuditLog(db, {
      user,
      action: "create",
      entity: "maintenance_type",
      entityId: key,
      summary: `${doc.label} bakım türü oluşturuldu`,
      after: { key: doc.key, label: doc.label, default_period_hours: doc.default_period_hours, engine_scope: doc.engine_scope, work_domains: doc.work_domains },
    });
    invalidateMaintenancePanelServerCache();
    return NextResponse.json(doc);
  } catch (error) {
    console.error("Bakım türü eklenirken hata:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json({ error: "Bakım türü eklenirken bir hata oluştu." }, { status: 500 });
  }
}
