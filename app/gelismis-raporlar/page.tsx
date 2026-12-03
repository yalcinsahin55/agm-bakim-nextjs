"use client";

import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import AppIcon, { type AppIconName } from "@/components/ui/AppIcon";
import BottomNav from "@/components/BottomNav";
import TopBar from "@/components/TopBar";
import { engineSortKey } from "@/lib/status";

type FileFormat = "excel" | "pdf";
type ExportKey = "history" | "type" | "technician" | "forecast" | "upcoming" | "engine-cards";
type BusyKey = `${ExportKey}-${FileFormat}`;
type ForecastStatus = "all" | "overdue" | "critical" | "upcoming" | "normal";

interface EngineOption {
  _id: string;
  name: string;
}

interface MaintenanceTypeOption {
  _id?: string;
  key?: string;
  label: string;
}

interface TechnicianRow {
  technician_id: string;
  technician: string;
  technician_type_label?: string;
  responsible_count: number;
  support_count: number;
  total_count: number;
  responsible_duration_minutes: number;
  support_duration_minutes: number;
  total_duration_minutes: number;
  average_duration_minutes: number;
}

interface TechnicianTypeRow {
  technician_type_label: string;
  technician_count: number;
  responsible_count: number;
  support_count: number;
  total_count: number;
  total_duration_minutes: number;
}

interface TechnicianAnalyticsResponse {
  periodTotal?: number;
  periodDurationMinutes?: number;
  periodTechnicianDurationMinutes?: number;
  periodMissingDuration?: number;
  periodTechnicianTasks?: number;
  byTechnician?: TechnicianRow[];
  byTechnicianType?: TechnicianTypeRow[];
}

interface TechnicianExportSummary {
  periodTotal: number;
  periodDurationMinutes: number;
  periodTechnicianDurationMinutes: number;
  periodMissingDuration: number;
  periodTechnicianTasks: number;
  byTechnician: Array<Omit<TechnicianRow, "technician_id">>;
  byTechnicianType: TechnicianTypeRow[];
}

function fileExtension(format: FileFormat): string {
  return format === "excel" ? "xlsx" : "pdf";
}

function dateLabel(value: string): string {
  if (!value) return "";
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return value;
  return new Date(year, month - 1, day).toLocaleDateString("tr-TR");
}

function getDateRangeLabel(from: string, to: string): string {
  if (from && to) return `${dateLabel(from)} – ${dateLabel(to)}`;
  if (from) return `${dateLabel(from)} ve sonrası`;
  if (to) return `${dateLabel(to)} tarihine kadar`;
  return "Tüm dönem";
}

async function getResponseError(response: Response): Promise<string> {
  const data = await response.json().catch(() => ({})) as { error?: string };
  return data.error || "Rapor hazırlanamadı.";
}

function saveDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
}

function ExportButtons({
  onDownload,
  busy,
  disabled = false,
}: {
  onDownload: (format: FileFormat) => void;
  busy: FileFormat | null;
  disabled?: boolean;
}) {
  return (
    <div className="mt-auto grid grid-cols-2 gap-2 pt-3">
      <button
        type="button"
        onClick={() => onDownload("excel")}
        disabled={disabled || busy !== null}
        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-teal/35 bg-teal/10 px-2.5 py-2.5 text-[11px] font-extrabold text-teal transition hover:bg-teal/15 active:scale-[.98] disabled:cursor-wait disabled:opacity-55"
      >
        <AppIcon name="download" size={15} />
        {busy === "excel" ? "Excel hazırlanıyor..." : "Excel indir"}
      </button>
      <button
        type="button"
        onClick={() => onDownload("pdf")}
        disabled={disabled || busy !== null}
        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-amber/40 bg-amber/10 px-2.5 py-2.5 text-[11px] font-extrabold text-amber transition hover:bg-amber/15 active:scale-[.98] disabled:cursor-wait disabled:opacity-55"
      >
        <AppIcon name="file" size={15} />
        {busy === "pdf" ? "PDF hazırlanıyor..." : "PDF indir"}
      </button>
    </div>
  );
}

function ReportCard({
  title,
  description,
  icon,
  accent = "teal",
  tags,
  children,
  onDownload,
  busy,
  disabled,
}: {
  title: string;
  description: string;
  icon: AppIconName;
  accent?: "teal" | "amber" | "green";
  tags: string[];
  children?: ReactNode;
  onDownload: (format: FileFormat) => void;
  busy: FileFormat | null;
  disabled?: boolean;
}) {
  const accentClass = accent === "amber"
    ? "border-amber/35 bg-amber/10 text-amber"
    : accent === "green"
      ? "border-green/35 bg-green/10 text-green"
      : "border-teal/35 bg-teal/10 text-teal";

  return (
    <section className="ui-card flex min-w-0 flex-col p-3.5 sm:p-4">
      <div className="flex items-start gap-3">
        <span className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-control border ${accentClass}`} aria-hidden="true">
          <AppIcon name={icon} size={19} />
        </span>
        <div className="min-w-0">
          <h2 className="text-[13px] font-extrabold text-text">{title}</h2>
          <p className="mt-1 text-[10.5px] leading-relaxed text-muted">{description}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Rapor kapsamı">
        {tags.map((tag) => <span key={tag} className="rounded-full border border-border px-2 py-1 text-[9px] font-semibold text-faint">{tag}</span>)}
      </div>
      {children}
      <ExportButtons onDownload={onDownload} busy={busy} disabled={disabled} />
    </section>
  );
}

export default function GelismisRaporlarPage() {
  const router = useRouter();
  const [engines, setEngines] = useState<EngineOption[]>([]);
  const [types, setTypes] = useState<MaintenanceTypeOption[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [engineId, setEngineId] = useState("");
  const [typeLabel, setTypeLabel] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [horizonDays, setHorizonDays] = useState<30 | 60 | 90>(30);
  const [targetYear, setTargetYear] = useState(String(new Date().getFullYear() + 1));
  const [forecastStatus, setForecastStatus] = useState<ForecastStatus>("all");
  const [busy, setBusy] = useState<BusyKey | null>(null);

  const dateRangeInvalid = Boolean(from && to && from > to);
  const dateRangeLabel = useMemo(() => getDateRangeLabel(from, to), [from, to]);
  const engineLabel = engines.find((engine) => engine._id === engineId)?.name || "Tüm motorlar";
  const maintenanceParams = useMemo(() => {
    const params = new URLSearchParams();
    if (engineId) params.set("engine_id", engineId);
    if (typeLabel) params.set("type_label", typeLabel);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    return params;
  }, [engineId, typeLabel, from, to]);

  async function loadCatalog() {
    setCatalogLoading(true);
    setCatalogError("");
    try {
      const [engineResponse, typeResponse] = await Promise.all([
        fetch("/api/engines", { credentials: "same-origin" }),
        fetch("/api/maintenance-types", { credentials: "same-origin" }),
      ]);
      if (engineResponse.status === 401 || typeResponse.status === 401) {
        router.push(`/login?redirect=${encodeURIComponent("/gelismis-raporlar")}`);
        return;
      }
      if (!engineResponse.ok || !typeResponse.ok) throw new Error("Rapor filtreleri yüklenemedi.");
      const [engineData, typeData] = await Promise.all([engineResponse.json(), typeResponse.json()]) as [unknown, unknown];
      const nextEngines = Array.isArray(engineData) ? (engineData as EngineOption[]).filter((item) => item?._id && item?.name).sort((a, b) => engineSortKey(a.name) - engineSortKey(b.name)) : [];
      const nextTypes = Array.isArray(typeData) ? (typeData as MaintenanceTypeOption[]).filter((item) => item?.label).sort((a, b) => a.label.localeCompare(b.label, "tr")) : [];
      setEngines(nextEngines);
      setTypes(nextTypes);
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : "Rapor filtreleri yüklenemedi.");
    } finally {
      setCatalogLoading(false);
    }
  }

  useEffect(() => { void loadCatalog(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function downloadResponse(response: Response, key: ExportKey, format: FileFormat): Promise<boolean> {
    if (response.status === 401) {
      router.push(`/login?redirect=${encodeURIComponent("/gelismis-raporlar")}`);
      return false;
    }
    if (!response.ok) throw new Error(await getResponseError(response));
    const blob = await response.blob();
    const filename = response.headers.get("content-disposition")?.match(/filename="?([^";]+)"?/i)?.[1]
      || `AGM_${key.replace(/-/g, "_")}.${fileExtension(format)}`;
    saveDownload(blob, filename);
    return true;
  }

  async function runDownload(key: ExportKey, format: FileFormat, task: () => Promise<Response>): Promise<void> {
    if (busy) return;
    setBusy(`${key}-${format}`);
    try {
      const saved = await downloadResponse(await task(), key, format);
      if (saved) toast.success(`${format === "excel" ? "Excel" : "PDF"} raporu indirildi.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Rapor indirilemedi.");
    } finally {
      setBusy(null);
    }
  }

  function exportHistory(format: FileFormat, key: "history" | "type" = "history") {
    const params = new URLSearchParams(maintenanceParams);
    const endpoint = format === "excel" ? "excel" : "pdf";
    const query = params.toString();
    void runDownload(key, format, () => fetch(`/api/export/${endpoint}${query ? `?${query}` : ""}`, { credentials: "same-origin" }));
  }

  function exportForecast(format: FileFormat) {
    const params = new URLSearchParams({ forecast: "1", target_year: targetYear });
    if (engineId) params.set("engine_id", engineId);
    if (typeLabel) params.set("type_label", typeLabel);
    if (forecastStatus !== "all") params.set("status", forecastStatus);
    const endpoint = format === "excel" ? "excel" : "pdf";
    void runDownload("forecast", format, () => fetch(`/api/export/${endpoint}?${params.toString()}`, { credentials: "same-origin" }));
  }

  function exportUpcoming(format: FileFormat) {
    const params = new URLSearchParams({ forecast: "1", upcoming_days: String(horizonDays) });
    if (engineId) params.set("engine_id", engineId);
    if (typeLabel) params.set("type_label", typeLabel);
    const endpoint = format === "excel" ? "excel" : "pdf";
    void runDownload("upcoming", format, () => fetch(`/api/export/${endpoint}?${params.toString()}`, { credentials: "same-origin" }));
  }

  async function exportTechnicians(format: FileFormat): Promise<Response> {
    const params = new URLSearchParams({ period: "all", scope: "technician-report" });
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    const analyticsResponse = await fetch(`/api/analytics/summary?${params.toString()}`, { credentials: "same-origin" });
    if (analyticsResponse.status === 401) return analyticsResponse;
    if (!analyticsResponse.ok) throw new Error(await getResponseError(analyticsResponse));
    const analytics = await analyticsResponse.json() as TechnicianAnalyticsResponse;
    const summary: TechnicianExportSummary = {
      periodTotal: Number(analytics.periodTotal || 0),
      periodDurationMinutes: Number(analytics.periodDurationMinutes || 0),
      periodTechnicianDurationMinutes: Number(analytics.periodTechnicianDurationMinutes || 0),
      periodMissingDuration: Number(analytics.periodMissingDuration || 0),
      periodTechnicianTasks: Number(analytics.periodTechnicianTasks || 0),
      byTechnician: (Array.isArray(analytics.byTechnician) ? analytics.byTechnician : []).map(({ technician_id: _id, ...item }) => ({
        technician: item.technician,
        technician_type_label: item.technician_type_label,
        responsible_count: Number(item.responsible_count || 0),
        support_count: Number(item.support_count || 0),
        total_count: Number(item.total_count || 0),
        responsible_duration_minutes: Number(item.responsible_duration_minutes || 0),
        support_duration_minutes: Number(item.support_duration_minutes || 0),
        total_duration_minutes: Number(item.total_duration_minutes || 0),
        average_duration_minutes: Number(item.average_duration_minutes || 0),
      })),
      byTechnicianType: (Array.isArray(analytics.byTechnicianType) ? analytics.byTechnicianType : []).map((item) => ({
        technician_type_label: item.technician_type_label,
        technician_count: Number(item.technician_count || 0),
        responsible_count: Number(item.responsible_count || 0),
        support_count: Number(item.support_count || 0),
        total_count: Number(item.total_count || 0),
        total_duration_minutes: Number(item.total_duration_minutes || 0),
      })),
    };
    return fetch(`/api/export/technician?format=${fileExtension(format)}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ periodLabel: dateRangeLabel, from: from || undefined, to: to || undefined, summary }),
    });
  }

  function exportEngineCards(format: FileFormat) {
    const params = new URLSearchParams({ format: fileExtension(format) });
    void runDownload("engine-cards", format, () => fetch(`/api/equipment-info/export?${params.toString()}`, { credentials: "same-origin" }));
  }

  function clearFilters() {
    setEngineId("");
    setTypeLabel("");
    setFrom("");
    setTo("");
  }

  const downloadingKey = busy?.split("-").slice(0, -1).join("-") as ExportKey | undefined;
  const downloadingFormat = busy?.endsWith("-excel") ? "excel" : busy?.endsWith("-pdf") ? "pdf" : null;
  const buttonBusy = (key: ExportKey): FileFormat | null => downloadingKey === key ? downloadingFormat : null;
  const reportDisabled = catalogLoading || Boolean(catalogError) || dateRangeInvalid;
  const yearOptions = Array.from({ length: 6 }, (_, index) => new Date().getFullYear() + index + 1);

  return (
    <div>
      <TopBar title="Gelişmiş Raporlar" subtitle="Raporları filtrele, seç ve indir" />
      <main className="app-page space-y-4 px-4 py-5 pb-24 sm:px-5 lg:px-6">
        <section className="rounded-card border border-teal/30 bg-teal/5 p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-control border border-teal/30 bg-teal/10 text-teal" aria-hidden="true"><AppIcon name="download" size={19} /></span>
            <div className="min-w-0">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-teal">Rapor merkezi</p>
              <h1 className="mt-1 font-display text-[18px] font-bold uppercase tracking-wide text-text sm:text-xl">İhtiyacın olan çıktıyı tek yerden al</h1>
              <p className="mt-1 max-w-3xl text-[11px] leading-relaxed text-muted">Motor bakımları, bakım türleri, teknisyen çalışmaları ve gelecek planlarını uygun filtrelerle Excel veya PDF olarak indir.</p>
            </div>
          </div>
        </section>

        {catalogError && <div className="rounded-card border border-red/40 bg-red/10 p-3 text-[11px] text-red" role="alert"><div className="font-bold">{catalogError}</div><button type="button" onClick={() => void loadCatalog()} className="mt-2 rounded-control bg-red px-3 py-2 text-[11px] font-bold text-white">Tekrar dene</button></div>}

        <section className="ui-card p-3.5 sm:p-4" aria-labelledby="report-filters-title">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div><h2 id="report-filters-title" className="font-display text-[13px] font-bold uppercase tracking-wide text-text">Ortak filtreler</h2><p className="mt-0.5 text-[10px] text-faint">Motor/tür bakım raporlarına; tarih seçimi ayrıca teknisyen raporuna uygulanır.</p></div>
            <button type="button" onClick={clearFilters} disabled={!engineId && !typeLabel && !from && !to} className="rounded-control border border-border px-3 py-2 text-[10px] font-bold text-muted transition hover:border-borderlt hover:text-text disabled:cursor-not-allowed disabled:opacity-40">Filtreleri temizle</button>
          </div>
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <label className="min-w-0 text-[10px] font-bold uppercase tracking-wide text-faint">Motor
              <select value={engineId} onChange={(event) => setEngineId(event.target.value)} disabled={catalogLoading || Boolean(catalogError)} className="mt-1 block h-11 w-full rounded-control border border-border bg-panel2 px-2.5 text-[11px] font-semibold normal-case tracking-normal text-text outline-none focus:border-teal disabled:opacity-60 sm:px-3 sm:text-[12px]">
                <option value="">Tüm motorlar</option>{engines.map((engine) => <option key={engine._id} value={engine._id}>{engine.name}</option>)}
              </select>
            </label>
            <label className="min-w-0 text-[10px] font-bold uppercase tracking-wide text-faint">Bakım türü
              <select value={typeLabel} onChange={(event) => setTypeLabel(event.target.value)} disabled={catalogLoading || Boolean(catalogError)} className="mt-1 block h-11 w-full rounded-control border border-border bg-panel2 px-2.5 text-[11px] font-semibold normal-case tracking-normal text-text outline-none focus:border-teal disabled:opacity-60 sm:px-3 sm:text-[12px]">
                <option value="">Tüm bakım türleri</option>{types.map((type) => <option key={type.key || type._id || type.label} value={type.label}>{type.label}</option>)}
              </select>
            </label>
            <label className="min-w-0 text-[10px] font-bold uppercase tracking-wide text-faint">Başlangıç tarihi
              <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="mt-1 block h-11 w-full rounded-control border border-border bg-panel2 px-2.5 text-[11px] font-semibold normal-case tracking-normal text-text outline-none focus:border-teal sm:px-3 sm:text-[12px]" />
            </label>
            <label className="min-w-0 text-[10px] font-bold uppercase tracking-wide text-faint">Bitiş tarihi
              <input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} className="mt-1 block h-11 w-full rounded-control border border-border bg-panel2 px-2.5 text-[11px] font-semibold normal-case tracking-normal text-text outline-none focus:border-teal sm:px-3 sm:text-[12px]" />
            </label>
          </div>
          {dateRangeInvalid && <p className="mt-2 text-[10px] font-semibold text-red" role="alert">Başlangıç tarihi bitiş tarihinden sonra olamaz.</p>}
          {catalogLoading && <p className="mt-2 text-[10px] text-faint" role="status">Motor ve bakım türleri yükleniyor...</p>}
        </section>

        <div className="flex flex-wrap items-end justify-between gap-2 pt-1">
          <div><p className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-amber">Rapor kataloğu</p><h2 className="mt-0.5 font-display text-[17px] font-bold uppercase tracking-wide text-text">İndirilebilir raporlar</h2></div>
          <span className="text-[10px] text-faint">{engineLabel}{typeLabel ? ` · ${typeLabel}` : ""}</span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <ReportCard
            title="Motor bakım geçmişi"
            description="Seçili motorların bakım kayıtlarını; tür ve tarih aralığıyla birlikte Excel veya PDF olarak dışa aktar."
            icon="engine"
            tags={[engineId ? engineLabel : "Tüm motorlar", typeLabel || "Tüm bakım türleri", dateRangeLabel]}
            onDownload={(format) => exportHistory(format, "history")}
            busy={buttonBusy("history")}
            disabled={reportDisabled || Boolean(busy)}
          />
          <ReportCard
            title="Bakım türü raporu"
            description="Bakım türü, motor ve seçilen kayıt tarihleri için filtrelenmiş çok sayfalı rapor."
            icon="tool"
            accent="amber"
            tags={[typeLabel || "Tüm bakım türleri", engineId ? engineLabel : "Tüm motorlar", dateRangeLabel]}
            onDownload={(format) => exportHistory(format, "type")}
            busy={buttonBusy("type")}
            disabled={reportDisabled || Boolean(busy)}
          />
          <ReportCard
            title="Teknisyen performansı"
            description="Sorumlu ve destek görevleriyle kayıtlı çalışma sürelerini seçilen tarih aralığında karşılaştır."
            icon="users"
            accent="green"
            tags={[dateRangeLabel, "Sorumlu + destek", "Süre özeti"]}
            onDownload={(format) => { void runDownload("technician", format, () => exportTechnicians(format)); }}
            busy={buttonBusy("technician")}
            disabled={dateRangeInvalid || Boolean(busy)}
          />
          <ReportCard
            title="Tahmini bakım planı"
            description="Seçilen hedef yıl için motor ve tür bazında tahminleri; durumlarıyla beraber indir."
            icon="hourglass"
            accent="amber"
            tags={[`${targetYear} planı`, engineId ? engineLabel : "Tüm motorlar", typeLabel || "Tüm türler"]}
            onDownload={exportForecast}
            busy={buttonBusy("forecast")}
            disabled={catalogLoading || Boolean(catalogError) || Boolean(busy)}
          >
            <div className="mt-3 grid grid-cols-2 gap-2">
              <label className="text-[9px] font-bold uppercase tracking-wide text-faint">Hedef yıl
                <select value={targetYear} onChange={(event) => setTargetYear(event.target.value)} className="mt-1 block h-10 w-full rounded-control border border-border bg-panel2 px-2.5 text-[11px] font-bold text-text outline-none focus:border-amber">
                  {yearOptions.map((year) => <option key={year} value={year}>{year}</option>)}
                </select>
              </label>
              <label className="text-[9px] font-bold uppercase tracking-wide text-faint">Durum
                <select value={forecastStatus} onChange={(event) => setForecastStatus(event.target.value as ForecastStatus)} className="mt-1 block h-10 w-full rounded-control border border-border bg-panel2 px-2.5 text-[11px] font-bold text-text outline-none focus:border-amber">
                  <option value="all">Tüm durumlar</option><option value="upcoming">Yaklaşan</option><option value="critical">Kritik</option><option value="overdue">Gecikmiş</option><option value="normal">Normal</option>
                </select>
              </label>
            </div>
            <p className="mt-2 text-[9.5px] leading-relaxed text-faint">Ortak tarih aralığı uygulanmaz; hedef yıl ve plan durumu kullanılır.</p>
          </ReportCard>
          <ReportCard
            title="Yaklaşan bakımlar"
            description="Beklenen bakım işlerini tahmini tarihe göre sırala; seçilen zaman ufkunda nelerin yaklaşacağını gör."
            icon="calendar"
            accent="green"
            tags={["Tahmini tarihe göre sıralı", engineId ? engineLabel : "Tüm motorlar", typeLabel || "Tüm türler"]}
            onDownload={exportUpcoming}
            busy={buttonBusy("upcoming")}
            disabled={catalogLoading || Boolean(catalogError) || Boolean(busy)}
          >
            <label className="mt-3 block text-[9px] font-bold uppercase tracking-wide text-faint">Tahmin ufku
              <select value={horizonDays} onChange={(event) => setHorizonDays(Number(event.target.value) as 30 | 60 | 90)} className="mt-1 block h-10 w-full rounded-control border border-border bg-panel2 px-2.5 text-[11px] font-bold text-text outline-none focus:border-teal">
                <option value={30}>Önümüzdeki 30 gün</option><option value={60}>Önümüzdeki 60 gün</option><option value={90}>Önümüzdeki 90 gün</option>
              </select>
            </label>
            <p className="mt-2 text-[9.5px] leading-relaxed text-faint">Tahminler mevcut motor saatlerinin günde 24 saat çalıştığı varsayımını kullanır.</p>
          </ReportCard>
          <ReportCard
            title="Toplu motor bilgi kartları"
            description="Tüm motorların teknik bilgi kartlarını tek dosyada birleştir; ortak bakım filtreleri bu rapora uygulanmaz."
            icon="file"
            tags={["Tüm motorlar", "Kaver · filtre · eşanjör", "Ortak filtre uygulanmaz"]}
            onDownload={exportEngineCards}
            busy={buttonBusy("engine-cards")}
            disabled={Boolean(busy)}
          />
        </div>

        <p className="text-center text-[9.5px] leading-relaxed text-faint">Büyük bakım geçmişlerinde mevcut export sınırları geçerlidir. Tahmini tarihler motorun günlük çalışma varsayımına göre hesaplanır.</p>
      </main>
      <BottomNav />
    </div>
  );
}
