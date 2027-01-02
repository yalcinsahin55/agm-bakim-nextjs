import type { FormEvent } from "react";
import type { MotorEngine } from "../_lib/types";

interface EngineEditModalProps {
  engine: MotorEngine;
  name: string;
  hours: string;
  load: string;
  forecastDailyHours: string;
  saving: boolean;
  onNameChange: (value: string) => void;
  onHoursChange: (value: string) => void;
  onLoadChange: (value: string) => void;
  onForecastDailyHoursChange: (value: string) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export default function EngineEditModal({
  engine,
  name,
  hours,
  load,
  forecastDailyHours,
  saving,
  onNameChange,
  onHoursChange,
  onLoadChange,
  onForecastDailyHoursChange,
  onClose,
  onSubmit,
}: EngineEditModalProps) {
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
      <form
        onSubmit={onSubmit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="engine-edit-title"
        className="w-full max-w-md rounded-card border border-border bg-panel p-4 shadow-2xl"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 id="engine-edit-title" className="text-base font-extrabold text-text">Motor bilgilerini düzenle</h2>
            <p className="mt-1 text-[11px] text-muted">{engine.name} · Saat düzeltmesi geçmişe yeni bir ölçüm ekler.</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Düzenlemeyi kapat" className="rounded-lg border border-border px-2.5 py-1 text-muted hover:text-text disabled:opacity-50">Kapat</button>
        </div>
        <label className="mb-3 block text-[11px] font-bold text-muted">
          Motor adı
          <input required maxLength={120} value={name} onChange={(event) => onNameChange(event.target.value)} className="mt-1.5 w-full rounded-lg border border-border bg-panel2 px-3 py-2.5 text-sm text-text outline-none focus:border-teal" />
        </label>
        <div className="mb-4 grid grid-cols-2 gap-2">
          <label className="text-[11px] font-bold text-muted">
            Çalışma saati
            <input required type="number" min="0" max="5000000" step="any" value={hours} onChange={(event) => onHoursChange(event.target.value)} className="mt-1.5 w-full rounded-lg border border-border bg-panel2 px-3 py-2.5 font-mono text-sm text-text outline-none focus:border-teal" />
          </label>
          <label className="text-[11px] font-bold text-muted">
            Yük (kW)
            <input required type="number" min="0" max="5000000" step="any" value={load} onChange={(event) => onLoadChange(event.target.value)} className="mt-1.5 w-full rounded-lg border border-border bg-panel2 px-3 py-2.5 font-mono text-sm text-text outline-none focus:border-teal" />
          </label>
        </div>
        <label className="mb-4 block text-[11px] font-bold text-muted">
          Günlük tahmini motor çalışma saati (0–24)
          <input required type="number" min="0" max="24" step="0.1" value={forecastDailyHours} onChange={(event) => onForecastDailyHoursChange(event.target.value)} aria-describedby="engine-forecast-hours-help" className="mt-1.5 w-full rounded-lg border border-border bg-panel2 px-3 py-2.5 font-mono text-sm text-text outline-none focus:border-teal" />
          <span id="engine-forecast-hours-help" className="mt-1 block text-[10px] font-normal leading-relaxed text-faint">Takvim tahmini kalan motor saatini bu günlük ortalamaya göre tarihe çevirir. 0 girilirse bu motor için takvim tahmini yapılmaz. Eski motorlarda varsayılan 24 saattir.</span>
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="rounded-lg border border-border px-3 py-2 text-[12px] font-bold text-muted disabled:opacity-50">Vazgeç</button>
          <button type="submit" disabled={saving} className="rounded-lg bg-teal px-4 py-2 text-[12px] font-extrabold text-on-teal disabled:opacity-50">{saving ? "Kaydediliyor..." : "Değişiklikleri kaydet"}</button>
        </div>
      </form>
    </div>
  );
}
