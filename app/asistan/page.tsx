"use client";

import { FormEvent, KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import TopBar from "@/components/TopBar";
import BottomNav from "@/components/BottomNav";
import { useCurrentUser } from "@/lib/useCurrentUser";
import AssistantConversation, { type AssistantMessage } from "./_components/AssistantConversation";
import AssistantVoiceInput from "./_components/AssistantVoiceInput";

const QUICK_QUESTIONS = [
  "Bu ay kaç bakım yapıldı?",
  "Hangi bakımlar gecikmiş?",
  "Geriye dönük bakım kayıtları hangileri?",
  "Başlangıç veya bitiş saati eksik bakımlar hangileri?",
  "Yönetici teyidi bekleyen bakımlar hangileri?",
  "Bakım istatistiklerinin özeti nedir?",
  "En çok hangi teknisyen görev aldı?",
  "Bu ay fotoğraflı bakımlar hangileri?",
  "Kritik bakımlar hangileri?",
  "Dış servisten hizmet alınan motorlar ve bakımlar hangileri?",
  "İç ekip tarafından yapılan ekip bakımları hangileri?",
  "Gelecek yıl hangi bakımlar gelecek? Gecikmişleri de göster.",
  "Kaç 9000 saatlik bakım var? Motorları ve tahmini tarihleri göster.",
  "Tüm motorların çalışma saatleri ve yükleri nasıl?",
  "Bakım türleri ve periyotları neler?",
  "Son karter basınç ölçümleri neler?",
  "Son yağ analizleri neler?",
  "Motor teknik bilgi kartları neler?",
  "Aktif teknisyenler kimler?",
  "Okunmamış bildirimlerim hangileri?",
  "Motor bakım sağlığı ve kalan saatler nasıl?",
  "AGM 7 için yapılan bakımlar ve raporları göster.",
  "AGM 7 için bu ay yapılan tüm bakımları göster.",
  "AGM 7'nin Yağ Değişimi bakımı için kaç saat kaldı ve son bakımda ne kadar çalışıldı?",
  "AGM 7 için tüm bakım türlerinde kalan ve çalışılan süreleri göster.",
];


function localDateString(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function periodDateQuery(period?: string): Record<string, string> {
  if (!period || period === "all") return {};
  const now = new Date();
  const start = period === "month" ? new Date(now.getFullYear(), now.getMonth(), 1) : period === "3months" ? new Date(now.getFullYear(), now.getMonth() - 2, 1) : new Date(now.getFullYear(), 0, 1);
  return { from: localDateString(start), to: localDateString(now) };
}

function buildExportQuery(intent: string | undefined, period: string | undefined, dateRange: { from: string; to: string } | null | undefined, data: Record<string, unknown> | undefined): Record<string, string> {
  const exportableIntents = new Set(["summary", "technician_performance", "external_service", "engine_history", "maintenance_forecast", "engine_data", "maintenance_health"]);
  if (!intent || !exportableIntents.has(intent)) return {};
  const query = dateRange ? { from: dateRange.from, to: dateRange.to } : periodDateQuery(period);
  const filters = data?.filters && typeof data.filters === "object" ? data.filters as Record<string, unknown> : {};
  if (intent === "maintenance_forecast") {
    query.forecast = "1";
    if (typeof filters.target_year === "number") query.target_year = String(filters.target_year);
    if (typeof filters.maintenance_period_hours === "number") query.maintenance_period_hours = String(filters.maintenance_period_hours);
    if (typeof filters.engine_id === "string" && filters.engine_id) query.engine_id = filters.engine_id;
    if (typeof filters.maintenance_type === "string" && filters.maintenance_type) query.type_label = filters.maintenance_type;
    if (typeof filters.status === "string" && filters.status) query.status = filters.status;
    const excludedTypes = Array.isArray(data?.excluded_type_labels) ? data.excluded_type_labels.filter((value): value is string => typeof value === "string") : [];
    if (excludedTypes.length) query.exclude_type_label = excludedTypes.join(",");
    return query;
  }
  if (intent === "external_service") query.source = "external_service";
  if (intent === "technician_performance") {
    const selected = data?.selected_technician as Record<string, unknown> | null | undefined;
    if (selected?.id) query.technician_id = String(selected.id);
    if (filters.role === "responsible" || filters.role === "support") query.technician_role = String(filters.role);
  }
  if (intent === "engine_history" && data?.engine_id) query.engine_id = String(data.engine_id);
  if (typeof filters.engine_id === "string" && filters.engine_id) query.engine_id = filters.engine_id;
  if (typeof filters.maintenance_type === "string" && filters.maintenance_type) query.type_label = filters.maintenance_type;
  if (typeof filters.service === "string" && filters.service) query.service = filters.service;
  if (typeof filters.evidence === "string" && filters.evidence) query.evidence = filters.evidence;
  if (typeof filters.status === "string" && filters.status) query.status = filters.status;
  const recordFilters = Array.isArray(filters.record_filters) ? filters.record_filters.filter((value): value is string => typeof value === "string") : [];
  if (recordFilters.length) query.record_filter = recordFilters.join(",");
  if (filters.team_only === true) query.team_only = "true";
  const hourRange = filters.hour_range && typeof filters.hour_range === "object" ? filters.hour_range as Record<string, unknown> : null;
  if (hourRange?.min !== undefined) query.hour_min = String(hourRange.min);
  if (hourRange?.max !== undefined) query.hour_max = String(hourRange.max);
  const durationRange = filters.duration_range && typeof filters.duration_range === "object" ? filters.duration_range as Record<string, unknown> : null;
  if (durationRange?.min !== undefined) query.duration_min = String(durationRange.min);
  if (durationRange?.max !== undefined) query.duration_max = String(durationRange.max);
  return query;
}


export default function AssistantPage() {
  const { user, loading } = useCurrentUser();
  const searchParams = useSearchParams();
  const initialQuestion = searchParams.get("question")?.trim() || "";
  const shouldAutoSend = searchParams.get("auto") === "1";
  const autoSentQuestionRef = useRef("");
  const pendingAnswerIdRef = useRef<string | null>(null);
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<AssistantMessage[]>([
    { id: "welcome", role: "assistant", text: "Merhaba. AGM Bakım raporlarından salt okunur özetler hazırlayabilirim. Kayıt oluşturamam, değiştiremem veya silemem.", title: "Bakım Asistanı" },
  ]);

  const canAsk = useMemo(() => Boolean(user) && !sending, [sending, user]);
  const ask = useCallback(async (value: string) => {
    const nextQuestion = value.trim();
    if (!nextQuestion || !canAsk) return;
    const answerId = `a-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    pendingAnswerIdRef.current = answerId;
    setQuestion("");
    setSending(true);
    const userMessage: AssistantMessage = { id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, role: "user", text: nextQuestion };
    setMessages((current) => [...current, userMessage]);
    try {
      const response = await fetch("/api/assistant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: nextQuestion }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) {
        setMessages((current) => [...current, { id: answerId, role: "assistant", text: payload.message || payload.error || "Asistan şu anda yanıt veremiyor.", error: true }]);
        return;
      }
      setMessages((current) => [...current, { id: answerId, role: "assistant", text: payload.summary || "Sonuç hazırlandı.", title: payload.title, data: payload.data, intent: payload.meta?.intent, question: nextQuestion, period: payload.meta?.period, dateRange: payload.meta?.date_range, generatedAt: payload.meta?.generated_at, exportQuery: buildExportQuery(payload.meta?.intent, payload.meta?.period, payload.meta?.date_range, payload.data) }]);
    } catch {
      setMessages((current) => [...current, { id: answerId, role: "assistant", text: "Asistan isteği tamamlanamadı. Bağlantınızı kontrol edip tekrar deneyin.", error: true }]);
    } finally {
      setSending(false);
    }
  }, [canAsk]);

  useEffect(() => {
    if (sending || !pendingAnswerIdRef.current) return;
    const answerId = pendingAnswerIdRef.current;
    const target = document.getElementById(answerId);
    if (!target) return;
    pendingAnswerIdRef.current = null;
    const frame = window.requestAnimationFrame(() => target.scrollIntoView({ behavior: "smooth", block: "start" }));
    return () => window.cancelAnimationFrame(frame);
  }, [messages, sending]);

  useEffect(() => {
    if (!initialQuestion || initialQuestion.length > 300) return;
    if (shouldAutoSend) {
      if (user && !loading && autoSentQuestionRef.current !== initialQuestion) {
        autoSentQuestionRef.current = initialQuestion;
        void ask(initialQuestion);
      }
      return;
    }
    setQuestion((current) => current || initialQuestion);
  }, [ask, initialQuestion, loading, shouldAutoSend, user]);

  function updateForecastExcludedTypes(messageId: string, excludedTypes: string[]) {
    setMessages((current) => current.map((message) => {
      if (message.id !== messageId || !message.data || message.intent !== "maintenance_forecast") return message;
      const nextData = { ...message.data, excluded_type_labels: [...new Set(excludedTypes)] };
      return { ...message, data: nextData, exportQuery: buildExportQuery(message.intent, message.period, message.dateRange, nextData) };
    }));
  }


  function submit(event: FormEvent) {
    event.preventDefault();
    void ask(question);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      void ask(question);
    }
  }

  if (loading) return <div className="min-h-screen bg-bg p-4 text-sm text-muted">Bakım Asistanı yükleniyor...</div>;

  return <div className="assistant-shell min-h-screen min-w-0 max-w-full overflow-x-hidden pb-20"><TopBar title="Bakım Asistanı" subtitle="Salt okunur rapor yardımcısı" /><main className="mx-auto flex min-w-0 w-full max-w-4xl flex-col gap-4 px-4 py-4"><div className="rounded-card border border-amber/30 bg-gradient-to-br from-panel to-panel2 p-4"><div className="flex items-start justify-between gap-3"><div><div className="text-base font-extrabold text-text">Raporlarını sor</div><p className="mt-1 max-w-2xl text-[11px] leading-5 text-muted">Asistan AGM Bakım’daki rapor, motor saati/yükü, bakım planları, karter basıncı, yağ analizleri, teknik kartlar, teknisyenler ve kendi bildirimlerin gibi güvenli verileri okur. Kayıt oluşturmaz, düzenlemez, silmez ve teknisyen atamaz.</p></div><span className="flex-shrink-0 rounded-full border border-green/30 bg-green/10 px-2.5 py-1 text-[9px] font-bold text-green">SALT OKUNUR</span></div></div><section aria-label="Hızlı sorular"><div className="mb-2 text-[10px] font-bold uppercase tracking-wide text-faint">Hızlı sorular</div><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{QUICK_QUESTIONS.map((item) => <button key={item} type="button" onClick={() => void ask(item)} disabled={!canAsk} className="flex min-h-[52px] w-full items-center justify-start rounded-control border border-border bg-panel px-3 py-2.5 text-left text-[10px] font-semibold leading-4 text-muted transition hover:border-amber/50 hover:text-text disabled:cursor-not-allowed disabled:opacity-50">{item}</button>)}</div></section><AssistantConversation messages={messages} sending={sending} canManageLogo={user?.role === "yonetici"} onForecastExcludedTypesChange={updateForecastExcludedTypes} /><form onSubmit={submit} className="assistant-question-bar sticky bottom-16 z-10 min-w-0 max-w-full rounded-card border border-border bg-bg/95 p-2 shadow-xl backdrop-blur"><div className="flex gap-2"><AssistantVoiceInput disabled={!canAsk} onTranscript={(text) => setQuestion((current) => `${current.trim()}${current.trim() ? " " : ""}${text.trim()}`.slice(0, 300))} /><input value={question} onChange={(event) => setQuestion(event.target.value)} onKeyDown={handleKeyDown} maxLength={300} disabled={!canAsk} placeholder="Örn. Bu ay kaç bakım yapıldı?" aria-label="Bakım asistanına soru yazın" className="min-w-0 flex-1 rounded-control border border-border bg-panel px-3 py-2.5 text-[12px] text-text outline-none placeholder:text-faint focus:border-amber/60" /><button type="submit" disabled={!canAsk || !question.trim()} className="rounded-control bg-amber px-4 py-2.5 text-[11px] font-bold text-bg transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50">{sending ? "..." : "Sor"}</button></div><div className="mt-1 px-1 text-right text-[9px] text-faint">{question.length}/300 · Yalnızca rapor okuma</div></form></main><BottomNav /></div>;
}
