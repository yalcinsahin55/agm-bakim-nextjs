# AGM Bakım — Staging ve Son Kullanıcı Doğrulama Runbook’u

Bu belge, production verisini değiştirmeden kalan kalite işlerini doğrulamak için hazırlanmıştır. `npm run smoke:readonly` yalnızca GET istekleri gönderir. Restore, kayıt oluşturma/düzenleme/silme, dosya yükleme ve offline retry adımları yalnızca ayrı bir staging veritabanında, yönetici onayıyla ve test verileriyle çalıştırılmalıdır.

## 1. Read-only smoke

Staging URL’si ve test oturumu dışarıdan sağlanır; session cookie hiçbir zaman loglanmamalıdır. Komut cookie’yi yalnızca geçici environment variable’dan okur ve çıktıya yazmaz:

```bash
SMOKE_BASE_URL=https://staging.example.com \
SMOKE_COOKIE='session=STAGING_TEST_COOKIE' \
npm run smoke:readonly
```

Beklenen sonuç, sayfa GET’lerinde `200`, authenticated API GET’lerinde `200`, cookie gönderilmeyen API GET’lerinde ise `401` görülmesidir. Gerçek staging hostname’i ve test cookie’si olmadan production’a yönelik otomatik smoke çalıştırılmamalıdır.

## 2. Yetki ve API senaryoları

Aşağıdaki matris staging test hesaplarıyla doğrulanmalıdır. Bu çağrılar write içerdiğinden agent tarafından production’da çalıştırılmamıştır.

| Senaryo | Beklenen sonuç |
|---|---|
| Cookie olmadan protected GET | `401` |
| Görüntüleyici ile bakım kaydı POST/PATCH/DELETE | `403` |
| Teknisyen ile başka teknisyenin kaydını değiştirme | `403` veya ownership politikasına göre reddedilme |
| Teknisyen ile başka motorun kaydını değiştirme | `403` veya record ownership politikasına göre reddedilme |
| Teknisyenin yönetici kullanıcı endpointine erişimi | `403` |
| Yönetici ile geçerli bakım kaydı oluşturma | Başarılı; audit kaydı oluşmalı |
| Başarısız/tekrarlı `client_request_id` | İkinci çağrı duplicate olarak sonuçlanmalı; ikinci kayıt oluşmamalı |

Her testten sonra staging audit log’da kullanıcı, action, entity, entity ID ve gerekiyorsa before/after alanları kontrol edilmelidir.

## 3. Eşzamanlılık ve idempotency

Aynı staging motoru için iki ayrı yönetici hesabından aynı anda saat güncellemesi gönderilmelidir. Sonuçların deterministik olması, motor history’nin iki geçerli kaydı içermesi ve arayüzün hata vermemesi beklenir. Aynı `client_request_id` ile iki bakım create isteği gönderildiğinde unique sparse index nedeniyle yalnızca bir grup bakım kaydı oluşmalıdır.

Bir grouped maintenance isteğinde primary kayıt oluşturulduktan sonra istemci bağlantısı kesilerek retry denenmelidir. Retry’nin mevcut primary kaydı duplicate olarak tanıması, aynı media idempotency key’lerini yeniden kullanması ve ikinci bağımsız Blob nesnesi üretmemesi beklenir. Replica set veya sharded MongoDB’de grouped bakımın primary/extra kayıtları, bakım takip güncellemeleri ve motor çalışma saati güncellemesi tek transaction içinde uygulanır; transaction başarısız olursa bu DB yazılarının tamamı geri alınmalıdır. Standalone MongoDB yalnızca production dışı test/Preview fallback’i için desteklenir ve atomiklik sağlamaz; production’da transaction desteği yoksa yazma durdurulur. Audit ve bildirim yenileme transaction sonrasında çalıştığı için ayrıca doğrulanmalıdır.

## 4. Backup/restore round-trip

Staging’de önce yönetici hesabıyla backup export alınır ve JSON dosyası güvenli, lokal test klasöründe tutulur. Export’un v2 formatında ve `integrity.algorithm: "sha256"` alanı içerdiği; `password`, `password_hash`, token, VAPID secret ve legacy base64 dosya alanlarının bulunmadığı doğrulanır. Restore endpoint’ine `confirm: "RESTORE"`, aynı `collections` ve `integrity` ile gerçek yazma göndermeden önce `dry_run: true` gönderilir; checksum, `summary`, `skipped`, `mode: "dry-run"` ve `applied: false` kontrol edilir. Checksum eksik veya değiştirilmişse istek mutation yapmadan reddedilmelidir.

Round-trip testi için staging snapshot’ı alınmalı, test verisiyle kontrollü değişiklik yapılmalı, restore sonrası motorlar, bakım türleri, bakım kayıtları ve yağ analizleri sayıları karşılaştırılmalıdır. Restore route’u yalnızca allowlist’teki dört koleksiyona yazar; kullanıcılar, notification’lar ve audit log backup içinde olsa da restore edilmez. Production’da checksum doğrulamasından sonra restore tek MongoDB transaction içinde kontrollü merge olarak uygulanır; transaction başlatılamazsa işlem durdurulur. Preview/local/test ortamında batch merge davranışı test edilebilirlik için korunur. Production restore otomatik olarak bu runbook’tan çalıştırılmamalı; yalnızca ayrıca onaylanmış, gözlemlenebilir bir operasyon olarak yürütülmelidir.

## 5. Mobil cihaz kabul testi

Gerçek cihaz kabulü ayrı staging deployment, staging test hesapları ve aşağıdaki tabloda tanımlı kanıtlarla yapılmalıdır. Başlangıç durumu her satır için **PENDING**’dir. Browser E2E, Playwright `setOffline`, local contract testi veya sayfayı yenileme Android/TWA saha testi yerine geçmez. Ayrıntılı adımlar ve kayıt şablonu: [Android/TWA saha kabul testi](android-field-acceptance.md).

| ID | Durum | Fiziksel cihazda yapılacak kontrol | PASS ölçütü | Kanıt alanları |
|---|---|---|---|---|
| MOB-01 | PENDING | Android cihazdaki kurulu TWA’da uçak modunu açıp staging test hesabıyla bakım formunu kuyruğa al | Cihaz çevrimdışıyken iş bekleyen olarak görünür ve server’da kayıt oluşmaz. | Cihaz/model, Android, Chrome/TWA sürümü, staging commit SHA, hesap rol rumuzu, tarih, adım/sonuç, kayıt ID, ekran kaydı/log konumu |
| MOB-02 | PENDING | TWA sürecini gerçekten sonlandırıp yeniden aç | Kuyruk işi ve varsa medya korunur. Sadece sayfa yenileme bu kontrolü geçirmez. | MOB-01 alanları ve uygulama sürecinin nasıl sonlandırıldığı |
| MOB-03 | PENDING | Yeniden login olup bağlantıyı açarak queue sync çalıştır | Aynı `client_request_id` ile tam bir server kaydı oluşur, queue temizlenir ve tüm medya placeholder’ları gerçek URL olur; retry duplicate oluşturmaz. | MOB-01 alanları, sync sonucu, `client_request_id`, request ID ve server kayıt doğrulaması |
| MOB-04 | PENDING | A kullanıcısının bekleyen işi varken B hesabıyla login/sync denemesi | B işi göremez veya gönderemez; owner uyuşmazlığı reddedilir. A tekrar login olduğunda kendi işi sync olur. | Cihaz/OS/commit, A ve B rol rumuzları, istek sonucu ve kanıt konumu |
| MOB-05 | PENDING | Yönetici, teknisyen ve görüntüleyiciyle temel Android akışlarını dene: login/logout, liste, tamamlama, tarih-saat, teknisyenler, fotoğraf, Office/PDF ekleri, private dosya, bildirim ve filtreler | Her rol yalnızca izinli aksiyonları görür ve kullanır; authenticated dosyalar doğru açılır. QR kamera değil, mevcut QR etiket sayfasının yazdırılabilir çıktısı kontrol edilir. | Her cihaz/OS/commit ve rol için ayrı sonuç; kanıt konumu |
| A11Y-01 | PENDING | Android TalkBack açıkken login, bakım formu, hata mesajları, offline/queue/sync durumu ve temel navigasyon | Kontrol adı/durumu ve hatalar duyulur; odak sırası anlamlıdır; görevler ekran okuyucuyla tamamlanabilir. | Cihaz/model, Android ve TalkBack sürümü, commit SHA, test adımları/sonucu, hassas veri içermeyen kanıt konumu |
| A11Y-02 | PENDING | iOS cihaz varsa VoiceOver ile aynı kritik görevler | Kontrol adı/durumu ve hatalar duyulur; odak sırası anlamlıdır; görevler ekran okuyucuyla tamamlanabilir. Android sonucundan ayrı kaydedilir. | Cihaz/model, iOS ve VoiceOver sürümü, commit SHA, test adımları/sonucu, hassas veri içermeyen kanıt konumu |

Her satır için test eden ve tarih/saat de kaydedilmelidir. FAIL veya BLOCKED durumunda gerçekleşen sonuç, hata/request ID ve engel yazılmalıdır. PASS yalnızca gerçek cihaz/OS, staging commit SHA, test adımları, sonuç ve kanıt konumu kaydedildikten sonra verilir. Parola, session cookie veya özel dosya içeriği kaydedilmez. Üretim verisiyle test yapılmaz.

## 6. Performans ölçümü

Önce tek istek bazında `npm run smoke:readonly` süreleri kaydedilir. Daha sonra staging’de 39 motor ve production’a yakın sayıda bakım kaydıyla dashboard, records, engines, panel, unread-count ve engine report endpointleri ölçülür. Ölçümde p50/p95 süre, response status, Mongo Atlas query duration ve Vercel function duration birlikte tutulmalıdır.

Read-only route’larda önceki ölçümle karşılaştırma yapılır. `include_history=true` ana motor listesinin 250 history kaydıyla bounded kaldığı, paginated history endpointinin page size uyguladığı ve analytics/report tarih filtrelerinin modern Date kayıtlarıyla birlikte legacy string/number kayıtlarını da koruduğu kontrol edilmelidir. Gerçek yük testi production’a karşı çalıştırılmamalıdır.

## 7. Son kabul kriteri

Staging’de yetki matrisi, duplicate/idempotency, restore dry-run ve round-trip, media/PDF akışı, gerçek Android offline sync, TalkBack/uygulanıyorsa VoiceOver kontrolleri ve p95 performans ölçümü tamamlanıp kanıtlanmadan production için “tam E2E doğrulandı” ifadesi kullanılmamalıdır. MOB-01–MOB-05 ve A11Y-01–A11Y-02; cihaz, OS, commit SHA, test sonucu ve kanıt konumu Android saha kabul runbook’unda kaydedilene kadar PENDING kalır. Production’daki mevcut doğrulama GET-only smoke kapsamındadır; write ve upload sonuçları local/CI kontrollerinden ayrı kaydedilmelidir.
