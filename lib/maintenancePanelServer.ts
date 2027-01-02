import type { Db } from "mongodb";
import { engineHourSnapshotsCollection, enginesCollection, maintenanceTypesCollection } from "@/lib/dbCollections";
import { buildItems, type PanelItem } from "@/lib/status";
import type { MaintenanceType } from "@/lib/types";
import { latestExcelHourSnapshot } from "@/lib/engineHoursRules";

export type ServerPanelEngine = {
  _id: string;
  name: string;
  hours: number;
  load_kw?: number;
  forecast_daily_hours?: number;
  latest_excel_snapshot?: { date: string; hours: number } | null;
  excel_snapshots?: Array<{ date: string; hours: number }>;
};

export interface ServerPanelPayload {
  items: PanelItem[];
  engines: ServerPanelEngine[];
  types: MaintenanceType[];
}

type PanelCache = {
  payload: ServerPanelPayload;
  expiresAt: number;
};

const PANEL_CACHE_TTL_MS = 10_000;
let panelCache: PanelCache | null = null;

export function getMaintenancePanelServerCache(now = Date.now()): ServerPanelPayload | null {
  if (!panelCache || panelCache.expiresAt <= now) return null;
  return panelCache.payload;
}

export function setMaintenancePanelServerCache(payload: ServerPanelPayload, now = Date.now()): void {
  panelCache = { payload, expiresAt: now + PANEL_CACHE_TTL_MS };
}

export function invalidateMaintenancePanelServerCache(): void {
  panelCache = null;
}

/**
 * Dashboard ile aynı snapshot’ı kullanan salt-okunur server yolları için ortak veri kaynağı.
 * TTL kısa tutulur; mevcut mutation invalidation’ları cache’i ayrıca anında temizler.
 */
export async function getOrBuildMaintenancePanelServerPayload(db: Db, now = Date.now()): Promise<ServerPanelPayload> {
  const cachedPayload = getMaintenancePanelServerCache(now);
  if (cachedPayload) return cachedPayload;

  const [engines, types] = await Promise.all([
    enginesCollection(db).find({}, {
      projection: { _id: 1, name: 1, hours: 1, load_kw: 1, forecast_daily_hours: 1, history: 1 },
    }).toArray(),
    maintenanceTypesCollection(db).find({ is_deleted: { $ne: true } }, {
      projection: { _id: 1, key: 1, label: 1, default_period_hours: 1, engine_scope: 1, work_domains: 1, allow_electromechanical_support: 1, allow_electromechanical_responsible: 1, engine_states: 1 },
    }).toArray(),
  ]);
  const engineIds = engines.map((engine) => String(engine._id));
  const snapshots = await engineHourSnapshotsCollection(db).find(
    { engine_id: { $in: engineIds }, source: "excel" },
    { projection: { _id: 0, engine_id: 1, date: 1, hours: 1, source: 1 }, sort: { date: 1 } },
  ).toArray();
  const snapshotsByEngine = new Map<string, Array<{ date: string; hours: number }>>();
  for (const snapshot of snapshots) {
    const list = snapshotsByEngine.get(snapshot.engine_id) || [];
    list.push({ date: snapshot.date, hours: Number(snapshot.hours) });
    snapshotsByEngine.set(snapshot.engine_id, list);
  }
  const panelEngines = engines.map((engine) => ({
    _id: String(engine._id),
    name: engine.name,
    hours: engine.hours,
    load_kw: engine.load_kw,
    forecast_daily_hours: engine.forecast_daily_hours,
    latest_excel_snapshot: snapshotsByEngine.get(String(engine._id))?.at(-1) || latestExcelHourSnapshot(engine.history),
    excel_snapshots: snapshotsByEngine.get(String(engine._id)) || (Array.isArray(engine.history) ? engine.history : [])
      .filter((entry) => entry.source === "excel" && Number.isFinite(Number(entry.hours)) && Number.isFinite(new Date(entry.date).getTime()))
      .map((entry) => ({ date: String(entry.date), hours: Number(entry.hours) }))
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()),
  }));
  const payload: ServerPanelPayload = { items: buildItems(engines, types), engines: panelEngines, types };
  setMaintenancePanelServerCache(payload, now);
  return payload;
}
