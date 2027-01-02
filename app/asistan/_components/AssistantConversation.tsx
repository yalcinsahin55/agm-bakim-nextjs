"use client";

import Link from "next/link";
import AssistantExportPanel from "@/components/AssistantExportPanel";
import AssistantResultDetails, { detailHref } from "@/components/AssistantResultDetails";

export interface AssistantMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  title?: string;
  data?: Record<string, unknown>;
  intent?: string;
  period?: string;
  dateRange?: { from: string; to: string } | null;
  generatedAt?: string;
  error?: boolean;
  exportQuery?: Record<string, string>;
  question?: string;
}

function formatDate(value: unknown): string {
  if (!value) return "—";
  const date = new Date(String(value));
  if (!Number.isFinite(date.getTime())) return "—";
  return date.toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short" });
}

function formatDateOnly(value: unknown): string {
  const match = typeof value === "string" ? value.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  return match ? `${match[3]}.${match[2]}.${match[1]}` : "—";
}

function AppliedFilters({ data, dateRange }: { data: Record<string, unknown>; dateRange?: { from: string; to: string } | null }) {
  const filters = data.filters && typeof data.filters === "object" ? data.filters as Record<string, unknown> : {};
  const items: string[] = [];
  if (dateRange) items.push(`${formatDateOnly(dateRange.from)} – ${formatDateOnly(dateRange.to)}`);
  if (typeof filters.engine === "string" && filters.engine) items.push(`Motor: ${filters.engine}`);
  if (typeof filters.maintenance_type === "string" && filters.maintenance_type) items.push(`Tür: ${filters.maintenance_type}`);
  if (typeof filters.target_year === "number") items.push(`Plan yılı: ${filters.target_year}`);
  const excludedTypeLabels = Array.isArray(data.excluded_type_labels) ? data.excluded_type_labels.filter((value): value is string => typeof value === "string") : [];
  if (excludedTypeLabels.length) items.push(`Hariç: ${excludedTypeLabels.join(", ")}`);
  if (typeof filters.maintenance_period_hours === "number") items.push(`Periyot: ${filters.maintenance_period_hours.toLocaleString("tr-TR")} saat`);
  if (filters.role === "responsible") items.push("Rol: Sorumlu");
  if (filters.role === "support") items.push("Rol: Yardımcı");
  if (filters.source === "internal") items.push("Kaynak: İç ekip");
  if (filters.source === "external_service") items.push("Kaynak: Dış hizmet");
  if (typeof filters.service === "string" && filters.service) items.push(`Servis: ${filters.service}`);
  const evidenceLabels: Record<string, string> = { photo: "Fotoğraf", video: "Video", note: "Not", checklist: "Kontrol listesi" };
  const statusLabels: Record<string, string> = { overdue: "Gecikmiş", critical: "Kritik", upcoming: "Yaklaşan", normal: "Normal" };
  if (typeof filters.evidence === "string" && filters.evidence) items.push(`Kanıt: ${evidenceLabels[filters.evidence] || filters.evidence}`);
  if (typeof filters.status === "string" && filters.status) items.push(`Durum: ${statusLabels[filters.status] || filters.status}`);
  const recordLabels: Record<string, string> = { backdated: "Geriye dönük kayıt", missing_time: "Eksik başlangıç/bitiş", unconfirmed: "Yönetici teyidi bekliyor" };
  const recordFilters = Array.isArray(filters.record_filters) ? filters.record_filters.filter((value): value is string => typeof value === "string") : [];
  recordFilters.forEach((filter) => items.push(recordLabels[filter] || filter));
  if (filters.team_only === true) items.push("Ekip çalışması");
  const hourRange = filters.hour_range && typeof filters.hour_range === "object" ? filters.hour_range as Record<string, unknown> : null;
  const durationRange = filters.duration_range && typeof filters.duration_range === "object" ? filters.duration_range as Record<string, unknown> : null;
  if (hourRange && (hourRange.min !== undefined || hourRange.max !== undefined)) items.push(`Motor saati: ${hourRange.min ?? "…"}–${hourRange.max ?? "…"}`);
  if (durationRange && (durationRange.min !== undefined || durationRange.max !== undefined)) items.push(`Süre: ${durationRange.min ?? "…"}–${durationRange.max ?? "…"}`);
  if (!items.length) return null;
  return <div className="mt-2 flex min-w-0 max-w-full flex-wrap gap-1.5" aria-label="Uygulanan filtreler"><span className="text-[9px] font-bold uppercase tracking-wide text-faint">Filtreler:</span>{items.map((item) => <span key={item} className="rounded-full border border-border bg-panel2 px-2 py-0.5 text-[9px] text-muted">{item}</span>)}</div>;
}

export default function AssistantConversation({ messages, sending, canManageLogo, onForecastExcludedTypesChange }: {
  messages: AssistantMessage[];
  sending: boolean;
  canManageLogo: boolean;
  onForecastExcludedTypesChange: (messageId: string, excludedTypes: string[]) => void;
}) {
  return <section aria-label="Asistan konuşması" className="flex min-w-0 max-w-full flex-col gap-3">
    {messages.map((message) => {
      const detailLink = detailHref(message.intent);
      return <div key={message.id} id={message.id} className={`scroll-mt-24 flex min-w-0 max-w-full ${message.role === "user" ? "justify-end" : "justify-start"}`}>
        <div className={`assistant-result min-w-0 w-full max-w-full rounded-card border p-3.5 ${message.role === "user" ? "border-amber/30 bg-amber/10 sm:max-w-xl" : message.error ? "border-red/30 bg-red/5" : "border-border bg-panel"}`}>
          <div className="flex items-center justify-between gap-2">
            <div className="text-[10px] font-bold uppercase tracking-wide text-faint">{message.role === "user" ? "Sen" : message.title || "Bakım Asistanı"}</div>
            {message.role === "assistant" && message.intent && <span className="text-[9px] text-faint">{message.dateRange ? `${formatDateOnly(message.dateRange.from)} – ${formatDateOnly(message.dateRange.to)}` : message.period === "month" ? "Bu ay" : message.period === "3months" ? "Son 3 ay" : message.period === "year" ? "Bu yıl" : "Tümü"}</span>}
          </div>
          <div className="mt-1.5 whitespace-pre-wrap text-[12px] leading-5 text-text">{message.text}</div>
          {message.role === "assistant" && message.question && !message.error && message.data && message.intent && <AssistantExportPanel question={message.question} intent={message.intent} data={message.data} exportQuery={message.exportQuery} canManageLogo={canManageLogo} />}
          {message.data && message.intent && <AppliedFilters data={message.data} dateRange={message.dateRange} />}
          {message.data && message.intent && <AssistantResultDetails data={message.data} intent={message.intent} onForecastExcludedTypesChange={message.intent === "maintenance_forecast" ? (excludedTypes) => onForecastExcludedTypesChange(message.id, excludedTypes) : undefined} />}
          {message.role === "assistant" && message.intent && detailLink && <Link href={detailLink} className="mt-3 inline-flex text-[10px] font-bold text-amber hover:underline">Detay raporunu aç →</Link>}
          {message.generatedAt && <div className="mt-2 text-[9px] text-faint">Rapor verisi: {formatDate(message.generatedAt)}</div>}
        </div>
      </div>;
    })}
    {sending && <div className="flex justify-start"><div className="rounded-card border border-border bg-panel px-3.5 py-3 text-[11px] text-muted">Raporlar okunuyor...</div></div>}
  </section>;
}
