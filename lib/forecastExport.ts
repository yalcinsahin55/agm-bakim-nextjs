import type { Db } from "mongodb";
import { enginesCollection, maintenanceTypesCollection } from "@/lib/dbCollections";
import type { AssistantStatusFilter } from "@/lib/assistantPolicy";
import {
  buildMaintenanceForecastRows,
  summarizeMaintenanceForecast,
  turkeyDateKey,
  validForecastYear,
  validMaintenancePeriodHours,
  type MaintenanceForecastRow,
  type MaintenanceForecastSummary,
} from "@/lib/maintenanceForecast";

export interface ForecastExportContext {
  rows: MaintenanceForecastRow[];
  summary: MaintenanceForecastSummary;
  targetYear?: number;
  periodHours?: number;
  upcomingDays?: 30 | 60 | 90;
  engineName?: string;
  typeLabel?: string;
  excludedTypeLabels: string[];
  status?: AssistantStatusFilter;
}

function listParam(value: string | null): string[] {
  return [...new Set((value || "").split(",").map((item) => item.trim()).filter(Boolean))].slice(0, 100);
}

function statusParam(value: string | null): AssistantStatusFilter | undefined {
  return value === "overdue" || value === "critical" || value === "upcoming" || value === "normal" ? value : undefined;
}

function statusKey(status: AssistantStatusFilter): MaintenanceForecastRow["status"] {
  return status === "overdue" ? "gecikmis" : status === "critical" ? "kritik" : status === "upcoming" ? "yaklasiyor" : "normal";
}

export function validUpcomingDays(value: unknown): 30 | 60 | 90 | undefined {
  const parsed = typeof value === "number" ? value : Number(String(value ?? ""));
  return parsed === 30 || parsed === 60 || parsed === 90 ? parsed : undefined;
}

export function filterUpcomingForecastRows(
  rows: MaintenanceForecastRow[],
  upcomingDays: 30 | 60 | 90,
  now = new Date(),
): MaintenanceForecastRow[] {
  const start = turkeyDateKey(now);
  const endDate = new Date(`${start}T00:00:00.000Z`);
  endDate.setUTCDate(endDate.getUTCDate() + upcomingDays);
  const end = endDate.toISOString().slice(0, 10);
  return rows
    .filter((row) => row.category !== "overdue" && row.estimated_date >= start && row.estimated_date <= end)
    .sort((a, b) => a.estimated_date.localeCompare(b.estimated_date)
      || a.engine.localeCompare(b.engine, "tr")
      || a.type.localeCompare(b.type, "tr"));
}

export async function buildForecastExportContext(db: Db, searchParams: URLSearchParams): Promise<ForecastExportContext> {
  const upcomingDays = validUpcomingDays(searchParams.get("upcoming_days"));
  const targetYear = upcomingDays ? undefined : validForecastYear(searchParams.get("target_year"));
  const periodHours = validMaintenancePeriodHours(searchParams.get("maintenance_period_hours"));
  const engineId = searchParams.get("engine_id")?.trim() || undefined;
  const typeLabel = searchParams.get("type_label")?.trim() || undefined;
  const excludedTypeLabels = listParam(searchParams.get("exclude_type_label"));
  const status = statusParam(searchParams.get("status"));
  const [engines, types] = await Promise.all([
    enginesCollection(db).find({}, { projection: { _id: 1, name: 1, hours: 1, load_kw: 1, forecast_daily_hours: 1, updated_at: 1 } }).toArray(),
    maintenanceTypesCollection(db).find({ is_deleted: { $ne: true } }, { projection: { _id: 1, key: 1, label: 1, default_period_hours: 1, engine_scope: 1, engine_states: 1 } }).toArray(),
  ]);
  const selectedEngine = engineId ? engines.find((engine) => String(engine._id) === engineId || engine.name === engineId) : undefined;
  const rows = buildMaintenanceForecastRows(engines, types, {
    targetYear,
    maintenancePeriodHours: periodHours,
    engineId: selectedEngine ? String(selectedEngine._id) : engineId,
    typeLabel,
    excludedTypeLabels,
  });
  const scopedRows = upcomingDays ? filterUpcomingForecastRows(rows, upcomingDays) : rows;
  // Forecast responses intentionally keep backlog when “overdue” is present; other status filters are exact.
  const filteredRows = status && status !== "overdue" ? scopedRows.filter((row) => row.status === statusKey(status)) : scopedRows;
  return {
    rows: filteredRows,
    summary: summarizeMaintenanceForecast(filteredRows, targetYear),
    targetYear,
    periodHours,
    upcomingDays,
    engineName: selectedEngine?.name || (engineId ? engineId : undefined),
    typeLabel,
    excludedTypeLabels,
    status,
  };
}

export function forecastExportTitle(context: ForecastExportContext): string {
  if (context.upcomingDays) return `Yaklaşan Bakımlar · Önümüzdeki ${context.upcomingDays} gün`;
  if (context.periodHours) return `${context.periodHours.toLocaleString("tr-TR")} Saatlik Bakım Tahmin Raporu`;
  if (context.targetYear) return `${context.targetYear} Bakım Tahmin Planı`;
  return "Bakım Tahmin Planı";
}
