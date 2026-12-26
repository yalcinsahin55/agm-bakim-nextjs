const TRACKED_MENUS: Record<string, string> = {
  "/araliklar": "Bakım Aralıkları",
  "/asistan": "Bakım Asistanı",
  "/audit-log": "İşlem Geçmişi",
  "/bakim-trendleri": "Bakım Trendleri",
  "/bakim-turleri": "Bakım Türleri",
  "/bakim-turu-yonetimi": "Bakım Türü Yönetimi",
  "/bildirimler": "Bildirimler",
  "/dashboard": "Özet",
  "/diger": "Diğer Menüler",
  "/excel": "Excel",
  "/gelismis-raporlar": "Gelişmiş Raporlar",
  "/hesap": "Hesap ve Şifre",
  "/istatistik": "İstatistikler",
  "/karter-basinci": "Karter Basıncı",
  "/kayitlar": "Bakım Kayıtları",
  "/kullanicilar": "Kullanıcılar",
  "/motor-bilgi": "Motor Bilgi Kartları",
  "/motorlar": "Motorlar",
  "/qr-etiketleri": "QR Etiketleri",
  "/rapor": "Raporlar",
  "/saat-gecmisi": "Saat Geçmişi",
  "/saat-guncelle": "Saat Güncelleme",
  "/tahmin": "Bakım Tahmini",
  "/takvim": "Bakım Takvimi",
  "/tamamla": "Bakım Tamamlama",
  "/teknisyen-raporu": "Teknisyen Raporu",
  "/teknisyen-yetkilendirme": "Teknisyen Yetkilendirme",
  "/veri-kalitesi": "Veri Kalitesi",
  "/yag-analizleri": "Yağ Analizleri",
  "/yedekleme": "Yedekleme",
};

export function normalizeTrackedMenuPath(value: unknown): { path: string; label: string } | null {
  if (typeof value !== "string" || value.length > 200 || !value.startsWith("/")) return null;
  const pathname = value.split(/[?#]/, 1)[0].replace(/\/$/, "") || "/";
  const route = Object.keys(TRACKED_MENUS)
    .filter((candidate) => pathname === candidate || pathname.startsWith(`${candidate}/`))
    .sort((left, right) => right.length - left.length)[0];
  if (!route) return null;
  return { path: route, label: TRACKED_MENUS[route] };
}
