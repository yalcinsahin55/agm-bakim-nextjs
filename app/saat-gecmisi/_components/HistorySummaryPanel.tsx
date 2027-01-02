import MiniLineChart from "./MiniLineChart";
import type { HistoryEntry } from "../_lib/types";
import AppIcon from "@/components/ui/AppIcon";

interface HistorySummaryPanelProps {
  history: HistoryEntry[];
  totalDelta: number;
  avgPerDay: number;
  observedAvgPerDay: number;
  firstReading: HistoryEntry | null;
  lastReading: HistoryEntry | null;
  historyTotal: number;
  hasLoadData: boolean;
}

export default function HistorySummaryPanel({ history, totalDelta, avgPerDay, observedAvgPerDay, firstReading, lastReading, historyTotal, hasLoadData }: HistorySummaryPanelProps) {
  const pointLabel = (date: string) => new Date(date).toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const readingContext = (reading: HistoryEntry) => `${pointLabel(reading.date)} · ${reading.hours.toLocaleString("tr-TR")} sa`;
  return (
    <>
      <div className="grid grid-cols-3 gap-2 mb-4">
        <div className="bg-panel border border-border rounded-card p-2.5 hover:border-borderlt transition-all hover:-translate-y-0.5">
          <div className="flex items-center gap-1.5">
            <AppIcon name="arrowUp" size={15} className="text-teal" />
            <div className="text-[9px] text-faint uppercase font-bold">Toplam Artış</div>
          </div>
          <div className="font-mono text-[15px] font-bold text-text mt-1">{totalDelta.toLocaleString("tr-TR")} sa</div>
        </div>
        <div className="bg-panel border border-border rounded-card p-2.5 hover:border-borderlt transition-all hover:-translate-y-0.5">
          <div className="flex items-center gap-1.5">
            <AppIcon name="clock" size={15} className="text-amber" />
            <div className="text-[9px] text-faint uppercase font-bold">Günlük Ort.</div>
          </div>
          <div className="font-mono text-[15px] font-bold text-amber mt-1">{avgPerDay.toFixed(1)} sa</div>
        </div>
        <div className="bg-panel border border-border rounded-card p-2.5 hover:border-borderlt transition-all hover:-translate-y-0.5">
          <div className="flex items-center gap-1.5">
            <AppIcon name="records" size={15} className="text-text" />
            <div className="text-[9px] text-faint uppercase font-bold">Kayıt Sayısı</div>
          </div>
          <div className="font-mono text-[15px] font-bold text-text mt-1">{historyTotal}</div>
        </div>
      </div>

      {observedAvgPerDay > 24 && (
        <div role="alert" className="mb-4 rounded-card border border-red-500/40 bg-red-500/10 p-3 text-xs text-text">
          <p className="font-bold text-red-400">Anomali uyarısı: Gözlenen günlük ortalama {observedAvgPerDay.toFixed(1)} sa/gün ile 24 sa/gün sınırını aşıyor.</p>
          <p className="mt-1 text-muted">Karttaki değer 24 sa/gün ile sınırlandırılmıştır; kaynak kayıtlar değiştirilmemiştir. Kayıtları doğrulayın.</p>
          {firstReading && lastReading && (
            <p className="mt-1 text-faint">İlk kayıt: {readingContext(firstReading)} · Son kayıt: {readingContext(lastReading)}</p>
          )}
        </div>
      )}

      <div className="mb-4">
            <MiniLineChart points={history.map((entry) => ({ y: entry.hours, label: pointLabel(entry.date) }))} color="#e8952f" label="Çalışma Saati" />
      </div>

      {hasLoadData && (
        <div className="mb-4">
            <MiniLineChart points={history.filter((entry) => typeof entry.load_kw === "number").map((entry) => ({ y: entry.load_kw as number, label: pointLabel(entry.date) }))} color="#3fb5c4" label="Yük (kW)" />
        </div>
      )}
    </>
  );
}
