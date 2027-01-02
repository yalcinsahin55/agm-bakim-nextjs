import { z } from "zod";

export const forecastDailyHoursSchema = z.number().finite().min(0, "Günlük tahmin saati 0'dan küçük olamaz.").max(24, "Günlük tahmin saati 24'ten büyük olamaz.");

function isSafeEngineName(value: string): boolean {
  return value.length > 0 && value.length <= 120 && !/[.$\0]/.test(value);
}

export const engineUpdateSchema = z.object({
  name: z.string().trim().min(1, "Motor adı gerekli.").max(120, "Motor adı en fazla 120 karakter olabilir.")
    .refine(isSafeEngineName, "Motor adında nokta, $, boş karakter veya geçersiz karakter kullanılamaz.")
    .optional(),
  hours: z.number().finite().min(0, "Motor saati negatif olamaz.").max(5_000_000, "Motor saati çok büyük.").optional(),
  load_kw: z.number().finite().min(0, "Motor yükü negatif olamaz.").max(5_000_000, "Motor yükü çok büyük.").optional(),
  forecast_daily_hours: forecastDailyHoursSchema.optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "En az bir motor alanı gönderilmelidir.");

export type EngineUpdateInput = z.infer<typeof engineUpdateSchema>;

export interface EngineUsageCounts {
  maintenanceRecords: number;
  oilAnalyses: number;
  pressureReadings: number;
}

export function getEngineDeletionBlocker(counts: EngineUsageCounts): string | null {
  const links: string[] = [];
  if (counts.maintenanceRecords > 0) links.push(`${counts.maintenanceRecords} bakım kaydı`);
  if (counts.oilAnalyses > 0) links.push(`${counts.oilAnalyses} yağ analizi`);
  if (counts.pressureReadings > 0) links.push(`${counts.pressureReadings} basınç ölçümü`);
  return links.length > 0
    ? `Bu motor geçmiş verilerle ilişkili (${links.join(", ")}); geçmiş verileri kaybetmemek için silinemez.`
    : null;
}
