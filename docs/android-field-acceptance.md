# AGM Bakım — Android/TWA saha kabul testi

Bu runbook yalnızca ayrı bir staging deployment ve test MongoDB veritabanında uygulanır. Production’da bakım kaydı oluşturma, upload, restore, offline queue veya login formu ile test yapılmaz. CI ve desktop-browser sonuçları saha kabulünün yerine geçmez.

## Kabul durumu

Aşağıdaki gerçek cihaz kontrolleri bu çalışma alanında **PENDING — fiziksel cihaz ve staging hesabıyla çalıştırılmadı** durumundadır. Hiçbir satırı, gerekli test kanıtı kaydedilmeden PASS olarak işaretlemeyin. Playwright tarayıcı testleri, geliştirici araçlarıyla taklit edilen çevrimdışı durum veya bu runbook’un gözden geçirilmesi fiziksel Android/TWA ya da ekran okuyucu kabulü sayılmaz.

## Test ön koşulları

Ayrı staging ortamında yönetici, teknisyen ve görüntüleyici test hesapları; test motoru; en az bir bakım türü; temiz bir test kaydı; küçük PDF, fotoğraf, video ve rapor eki hazırlanır. İlgili role ait staging hesabı test öncesi doğrulanır. Android cihazda uygulamanın TWA kurulum biçimi, Android, Chrome ve TWA sürümleri kaydedilir. Screen-reader kontrolü hangi cihaz ve işletim sisteminde yapıldıysa o platform ve TalkBack/VoiceOver sürümü kaydedilir. Gerçek parola, session cookie veya özel dosya içeriği loglanmaz.

## Pending gerçek cihaz kabul matrisi

Her satır başlangıçta **PENDING** durumundadır. “Kanıt” alanına test tarihi, test eden, commit SHA, kullanılan test hesabının rolü/rumuzu, test sonucu ve kanıtın güvenli konumu yazılmalıdır. Başarısız veya engellenmiş denemede beklenen/gerçekleşen sonuç ve hata/request ID de kaydedilir; parola, cookie ve kişisel veri eklenmez.

| ID | Durum | Cihaz / test | PASS ölçütü | Kanıt |
|---|---|---|---|---|
| MOB-01 | PENDING | Gerçek Android cihazda kurulu TWA’da uçak modu ve kayıt kuyruğa alma | Bağlantı gerçekten kapalıyken staging test kullanıcısı bakım kaydını kuyruğa alır; uygulama bekleyen işi gösterir; sunucuda çevrimdışıyken kayıt oluşmaz ve medya yükleme başarılıymış gibi görünmez. | Aşağıdaki cihaz/commit/test kaydı |
| MOB-02 | PENDING | Uygulama sürecini kapatıp yeniden başlatma | MOB-01’de kuyruklanan iş ve medya cihazda kalır; TWA süreci Android’den gerçekten sonlandırılıp yeniden açıldığında aynı kullanıcı için iş hâlâ görünür ve veri kaybı olmaz. Yalnızca sayfayı yenilemek yeterli değildir. | Aşağıdaki cihaz/commit/test kaydı |
| MOB-03 | PENDING | Yeniden login ve online sync | Uygulama yeniden açıldıktan sonra aynı owner hesabıyla login edip bağlantıyı geri getirince iş sync olur, kuyruk temizlenir ve server’da aynı `client_request_id` için tam bir kayıt bulunur. Medya placeholder’larının her biri gerçek URL ile değiştirilir. Aynı sync’in tekrarı duplicate kayıt üretmez. | Aşağıdaki cihaz/commit/test kaydı |
| MOB-04 | PENDING | Owner değiştirerek login | A kullanıcısının kuyruk öğesi B kullanıcısına gösterilmez ve B tarafından sync edilemez; server owner kontrolü isteği reddeder. A tekrar login olduğunda yalnızca kendi işi sync olur. | A ve B rol rumuzlarıyla aşağıdaki cihaz/commit/test kaydı |
| A11Y-01 | PENDING | Android TalkBack ile kritik görevler | TalkBack açıkken login, bakım kaydı formu, form doğrulama hataları, offline/bekleyen/sync durumları ve temel navigasyon sırayla kullanılabilir. Kontrollerin adları ve durumları doğru duyulur; odak sırası anlamlıdır; kritik kontrol veya hata yalnızca renkle/ikonla aktarılmaz. | Aşağıdaki cihaz/commit/test kaydı |
| A11Y-02 | PENDING | Apple VoiceOver ile kritik görevler (iOS cihaz mevcutsa) | VoiceOver açıkken aynı kritik görevler kullanılabilir; kontrol adları, doğrulama ve sync durumları duyulur; odak sırası anlamlıdır. Sonuç Android kabulünden ayrı kaydedilir. | Aşağıdaki cihaz/commit/test kaydı |
| MOB-05 | PENDING | Auth logout ve relogin | Logout sonrası önceki kullanıcıya ait authenticated sayfa içeriği cache’ten gösterilmez. Aynı cihazda ikinci staging kullanıcıyla girişte önceki kullanıcının verisi veya çevrimdışı işi açığa çıkmaz. | Aşağıdaki cihaz/commit/test kaydı |

## Ek saha akışları

Bu maddeler de staging hesabı ve test verisiyle yapılır. Her biri için cihaz, OS, staging commit SHA, test zamanı, sonuç ve görülen request ID kaydedilir.

| Alan | Test | PASS ölçütü |
|---|---|---|
| Bakım formu | Motor, bakım türü, saat ve kontrol listesi seçimi | Alanlar taşma yapmadan açılır; gönderim sonrası kayıt bir kez oluşur. |
| Süre | Sorumlu/destek teknisyende `2 saat + 30 dakika` | API’ye 150 tam dakika gider; ondalık saat dönüşümü kullanılmaz. |
| Fotoğraf | Fotoğraf seç, yükle, kaydı aç | Preview görünür; kayıt detayında aynı dosya authenticated proxy üzerinden açılır. |
| Video | Kısa video yükle ve detayda aç | Chunk upload tamamlanır; video URL’si kayda bağlanır; retry duplicate üretmez. |
| PDF/Office | PDF, Excel, Word eki yükle/aç/indir | MIME, dosya adı ve authenticated attachment route korunur; PDF uygulama içinde açılır. |
| Offline medya | Offline fotoğraf/video/rapor placeholder’ı ile kuyruk | Online sonrası placeholder gerçek URL ile değiştirilir; hata durumunda retry sayısı ve mesaj korunur. |
| Lifecycle | Yükleme %50–70 iken ekranı kilitle/aç veya uygulamadan çık/geri dön | Uygulama kilitlenmez; desteklenen retry/resume davranışı gözlenir; sessiz veri kaybı yoktur. |
| Cache | A login → sayfaları aç → logout → B login veya offline açılış | A’nın authenticated document/RSC içeriği B’ye gösterilmez; public shell çalışır. |
| Rol | Teknisyen/görüntüleyici aynı sayfalara gider | API RBAC korunur; yalnızca izinli aksiyonlar görünür ve çalışır. |
| Bildirim | Staging cron veya manuel test refresh | Başarı/hatada structured log’da request ID ve sınırlı olay bilgisi bulunur. |

## Video özel kontrolü

100 MB sınırı tek başına yeterli kabul edilmemelidir. 720p kısa video, yaklaşık 50–100 MB video ve cihaz depolamasını zorlayan senaryolar ayrı ayrı denenmelidir. 4K veya uzun videonun cihazı zorladığı gözlenirse uygulama davranışı kaydedilmeli; ürün kararı verilmeden yeni otomatik süre/çözünürlük limiti eklenmemelidir.

## Test kanıtı kaydı

Her kabul maddesi için aşağıdaki kaydı kopyalayıp doldurun. Her test ve cihaz/OS bileşimi için ayrı kayıt tutulur. PASS için bütün zorunlu alanlar ve kanıt konumu dolu olmalıdır.

```text
Test ID / sonuç (PENDING | PASS | FAIL | BLOCKED):
Tarih ve saat / saat dilimi:
Test eden:
Cihaz üretici-modeli:
Fiziksel cihaz mı? (evet/hayır):
OS ve sürüm:
Chrome sürümü:
TWA sürümü ve kurulum kaynağı:
Ekran okuyucu / sürüm (uygulanıyorsa):
Staging deployment / environment:
Staging commit SHA:
Test hesabı rolü ve rumuzu (parola/cookie yazmayın):
Test adımları ve görülen sonuç:
PASS ölçütü sağlandı mı? (evet/hayır):
Request ID / test kayıt client_request_id (uygulanıyorsa):
Kanıt konumu (ekran kaydı/log/test raporu; hassas veri içermeyen):
Hata veya engel:
Test verisi temizlendi mi? (evet/hayır/uygulanamaz):
```

## Bu çalışma alanındaki kanıt sınırı

Bu çalışma alanında fiziksel Android cihaz, TWA kurulumu ve ayrı staging hesabı yoktur. MOB-01–MOB-05 ve A11Y-01–A11Y-02 bu nedenle PENDING durumundadır; bu dosyada henüz saha sonucu veya cihaz kanıtı kaydı bulunmaz. Yerel/browser testleri yalnızca kendi kapsamları için raporlanmalıdır. Saha testleri tamamlandığında doldurulmuş kayıtlar ilgili commit ile birlikte saklanmalı, PASS yalnızca ölçüt ve kanıt gözden geçirildikten sonra verilmelidir.
