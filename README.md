# Diyetgo

<p align="center"><img src="docs/diyetgo-logo.png" alt="Diyetgo logosu" width="480"></p>

Diyetisyenler için danışan, ölçüm, besin, beslenme planı, randevu ve beslenme hedefi yönetimi sunan bir web uygulaması.

**Canlı demo:** [diyetgo-kappa.vercel.app](https://diyetgo-kappa.vercel.app) (tarayıcıda çalışan demo modu, giriş gerektirmez)

> **Demo uyarısı:** Herkese açık sürüm (Vercel) yalnızca **demo modunda** çalışır; yerel PostgreSQL modu için bkz. [Yerel veritabanı ve backend](#yerel-veritabanı-ve-backend). Demo modunda tüm veriler **yalnızca kullandığınız tarayıcıda** (localStorage) tutulur; sunucuya gönderilmez, cihazlar arasında paylaşılmaz ve yedeklenmez. Örnek veriler **kurgusaldır**. **Gerçek kişisel veya sağlık verisi girmeyin.**

## Hangi sorunu çözüyor

**Sorun.** Diyetisyenler beslenme planını hazırlarken besin değerlerini elle toplar; danışan ölçümleri, randevular ve planlar Excel, not defteri ve mesajlaşma uygulamaları arasında dağılır. Danışana düzenli ilerleme raporu göndermek zaman alır.

**Çözüm.**
- Plan yazılırken günlük ve haftalık kalori/makro toplamları canlı hesaplanır; "8 yemek kaşığı pirinç pilavı" gibi serbest metin gram ve besine çevrilir.
- Seçenekli haftalık menü ve değişim sistemi, diyetisyenlerin gerçekte çalıştığı biçimde.
- Ölçüm geçmişi, hedefler ve randevular danışan sayfasında tek yerde; çakışan randevu engellenir.
- Danışana gönderilecek haftalık rapor görseli tek tıkla üretilir.

**Durum.** Arayüz tarayıcıda çalışan demo olarak yayında. Hesaplı sürüm (API ve PostgreSQL) deneme amacıyla yayında; barındırma ve KVKK süreçleri tamamlanmadan gerçek sağlık verisi kullanılmamalı.

### Teknik kararlar

- **Aynı sözleşme, iki uygulama.** Demo ve hesaplı sürüm aynı iş kurallarını kullanır ve aynı test senaryolarına karşı çalıştırılır; hesaplı sürümde her senaryodan sonra ikinci bir cihazın aynı kayıtları gördüğü de denetlenir.
- **Eşzamanlılık veritabanında.** Randevu çakışması ve hedef dönemi kontrolleri kilitli işlemlerde yapılır.
- **Zaman doğru.** Tarih hesapları `Europe/Istanbul` saat dilimine göre; testler makinenin saat diliminden bağımsız.
- **Yayına hazır PWA.** Telefona kurulur, çevrimdışı açılır, yeni sürümde formu kaybettirmeden güncellenir.

## Ekran görüntüleri

| Genel bakış | Beslenme planı |
|---|---|
| ![Genel bakış](docs/screenshots/genel-bakis.png) | ![Beslenme planı](docs/screenshots/plan.png) |

<img src="docs/screenshots/mobil.png" alt="Telefonda Diyetgo" width="260">

## İçindekiler

- [Özellikler](#özellikler)
- [Gereksinimler](#gereksinimler)
- [Kurulum ve çalıştırma](#kurulum-ve-çalıştırma)
- [Komutlar](#komutlar)
- [Ortam değişkenleri](#ortam-değişkenleri)
- [Yerel veritabanı ve backend](#yerel-veritabanı-ve-backend)
- [Demo modu](#demo-modu)
- [Mobil uygulama (PWA)](#mobil-uygulama-pwa)
- [Hesaplamalar ve sınırları](#hesaplamalar-ve-sınırları)
- [Proje yapısı](#proje-yapısı)
- [Durum ve planlanan işler](#durum-ve-planlanan-işler)

## Özellikler

- **Genel bakış:** Aktif danışan, bugünkü ve yaklaşan randevu, aktif plan özetleri; bugünün zaman çizelgesi ve son işlemler.
- **Danışanlar:** Ekleme, düzenleme, arama, arşivleme; ilişkili kaydı olmayan danışanı silme; danışanı bütün kayıtları ve sunucudaki geçmişiyle kalıcı silme (ad soyad yazılarak).
- **Ölçümler:** Boy, kilo, bel, kalça, uyluk (bacak) çevresi ve vücut yağ oranı; kilo değişim grafiği.
- **Sağlık bilgileri ve öneriler:** Danışanın kullandığı ilaç ve takviyeler, hastalıkları ve diyetisyenin tarihli önerileri. Kayıt amaçlıdır; uygulama ilaç etkileşimi veya tedavi önerisi üretmez.
- **Haftalık rapor:** Danışan detayından, danışana gönderilecek görsel bir özet (kilo grafiği ve değişimi, vücut ölçüleri, planın haftalık kalori ve makro ortalaması, sonraki randevu, diyetisyen notu). PNG olarak indirilir; telefonda doğrudan paylaşılabilir. Rapor kaydedilmez, her seferinde güncel veriden üretilir.
- **Besinler ve tarifler:** 100 g veya 100 ml başına enerji ve makro değerleri, porsiyon bilgisi, hazırlama yöntemi (çiğ, haşlama, ızgara, fırın, kızartma vb.), arşivleme. Tarif / yemek, malzemeleri (besin + miktar) ve pişmiş toplam ağırlığıyla girilir; 100 g değeri malzemelerden hesaplanır ve plana besin gibi eklenir.
- **Beslenme planları:** İki tür plan vardır, tür plan oluşturulurken seçilir:
  - *Günlük menü:* Göreli günler (1. gün = başlangıç tarihi), öğünler, porsiyonlar; günlük, öğün ve haftalık toplamlar.
  - *Seçenekli haftalık menü:* Her öğün türü için birkaç seçenek ve haftalık adet girilir (ör. haftada 3 kahvaltı, 4 ara öğün); danışan seçeneklerden birini seçer. Haftalık değerler, en düşük ve en yüksek kalorili seçeneklere göre aralık ve ortalama olarak gösterilir. API'de `kind: "options"` ve `weeklyQuotas: [{ mealTypeId, perWeek }]` alanlarıyla tutulur; öğünün `dayNumber` alanı seçenek numarasıdır. Öğünleri olan planın türü değiştirilemez.
  - *Serbest menü:* Besin eşleştirmesi ve değer hesabı olmadan, her gün ve öğün için tamamen elle yazılır (metin öğünün `notes` alanında tutulur). "Yazımı düzelt" boşluk ve noktalamayı, aralık yazımını ("7 - 8" → "7-8"), satır başı büyük harfi ve Türkçe karakteri eksik bilinen kelimeleri (yogurt → yoğurt) düzeltir; gerçek bir yazım denetimi değildir. Planın altındaki **Öneriler** alanına diyetisyen kendi önerilerini yazar (ör. "Günde 2-2,5 litre su için", "Haftada 2 gün balık"); PDF'te menünün altında, her satır konusuna uygun simgeyle (su damlası, balık, yaprak, baklagil, çiçek) şekilli bir bölüm olarak çıkar. "PDF ve Canva" penceresi belgeyi (danışan, tarih, diyetisyen adı, öğün sırası) beş tasarımdan biriyle (Pembe çiçek, Lavanta, Nane papatyası, Şeftali lale, Gökyüzü mavisi; her biri farklı renk, çiçek türü ve yan şerit deseni) A4 PDF olarak indirir; Canva için düz metin veya biçimli metin olarak kopyalar. PDF tarayıcıda üretilir (her sayfa bir görseldir, metin seçilemez).
  - Her iki türde plan kopyalama (aynı veya başka danışana), arşivleme ve silme.
  - **Değişim sistemi:** Öğüne besin yerine değişim girilebilir (ekmek, süt, et, sebze, meyve, yağ, kuru baklagil; "Değişim gir" ile adet olarak). Değişimler `baseUnit: "exchange"` olan besinlerdir: değerleri 1 değişim başınadır, plandaki miktar değişim sayısıdır. Başlangıç değerleri yaklaşıktır ve Besinler ekranından değiştirilebilir. Plan ekranı kullanılan değişimlerin eşdeğer örneklerini (ör. 1 ekmek değişimi = 1 ince dilim ekmek) gösterir.
  - **Gün ve öğün kopyalama:** Bir günün tüm öğünleri seçilen günlere, bir öğün başka günlere / öğün türlerine / seçeneklere kopyalanır. Hedefte öğün varsa besinler o öğünün sonuna eklenir.
  - **Metinden ekle:** Öğüne "8 yemek kaşığı pirinç pilavı" gibi satırlar yazılır; miktar (aralıkta ortalama), ölçü ve besin otomatik bulunur, gram karşılığı besinin porsiyonundan ya da varsayılan ev ölçülerinden (1 yemek kaşığı ≈ 15 g, 1 kase ≈ 200 g…) hesaplanır. Diyetisyen önizlemede düzeltip onaylar. Ölçüler ve yemek değerleri yaklaşıktır.
- **Yedek (demo modu):** Ayarlar'dan tüm veriler tek bir yedek dosyası olarak indirilir ve başka tarayıcıya/cihaza geri yüklenir. Tarayıcı izinsiz dosya indiremediği için yedek kendiliğinden alınmaz; son yedeğin üzerinden bir hafta geçince uygulama hatırlatır.
- **Hazır besin listesi (API modu):** Yeni hesap hazır besinlerle açılır. Temel besinlerin değeri [USDA FoodData Central](https://fdc.nal.usda.gov) kaynaklıdır (`shared/src/food-sources.ts`), yemekler ve yerel ürünler yaklaşıktır ve işaretlidir.
- **Plan PDF'i:** Üç plan türü de danışana PDF olarak verilir; enerji/makro toplamları ve notlar isteğe bağlıdır.
- **Verilerimi indir (API modu):** Tüm kayıtlar yedek dosyası olarak indirilir; aynı veya başka hesaba geri yüklenebilir.
- **Destek ve yasal metinler:** Destek sayfası, aydınlatma metni, kullanım şartları ve danışan rıza formu örneği. `VITE_OPERATOR_*` değişkenleri doluysa yasal metinler açılır ve ilk girişte onay istenir.
- **Verilerimi sil (API modu):** Ayarlar ekranından, e-posta adresi yazılarak; diyetisyenin tüm kayıtları kalıcı olarak silinir. Giriş hesabı auth projesindedir, burada silinmez. Demo modunda hesap yoktur.
- **Randevular:** Oluşturma, düzenleme, iptal, silme; çakışma kontrolü ve filtreler. İki cihaz çevrimdışıyken aynı saate randevu yazarsa eşitlemeden sonra uyarı gösterilir.
- **Sürüm ve güncelleme:** Ayarlar'daki "Sürüm" bölümü yüklü sürümü (derleme zamanı) gösterir, açılınca yeni sürümü kendiliğinden denetler: yeni sürüm varsa "Yeni sürüme güncelle" düğmesi, yoksa "Güncelsiniz" yazar. Alttaki "yeni sürüm hazır" önerisini kaçıran veya kapatan kullanıcı güncellemeyi buradan yapabilir. Güncelleme sayfayı yeniler; kayıtlı veriler korunur.
- **Randevu hatırlatıcıları:** Planlanmış her randevudan 1 saat önce ve randevu saatinde sistem bildirimi, ses (Web Audio ile üretilen kısa çan sesi) ve ekranda uyarı. Ayarlar'dan açılıp kapatılır, sesi denenir. Demo modunda hatırlatıcılar yalnızca uygulama açıkken çalışır. API modunda uygulama kapalıyken de telefona bildirim gelir (randevudan yaklaşık 1 saat önce, 15 dakika oynayabilir); bildirimde danışan adı yazmaz. iPhone/iPad'de sistem bildirimi için uygulamanın ana ekrana eklenmesi gerekir (iOS 16.4+).
- **Danışan ekranı (API modu):** Danışan, tek kullanımlık davet bağlantısıyla bağlanır; gösterilen planlarını, ölçümlerini ve randevularını görür (`/danisan`).
- **İnternetten randevu (API modu):** Diyetisyen çalışma saatlerini girer; bağlı danışan boş saat seçip istek gönderir, randevu diyetisyen onaylayınca oluşur.
- **Görüntülü görüşme (API modu):** Randevuya diyetisyenin kendi Meet veya Zoom bağlantısı eklenir; iki taraf da "Görüşmeye katıl" ile açar.
- **Yapay zekâ ile taslak (API modu):** Hedefe ve besin listesine göre 1-7 günlük liste taslağı. Yapay zekâ yalnızca listedeki besinlerden seçer, değerleri uygulama hesaplar; danışan bilgisi gönderilmez. Diyetisyen inceleyip eklemeden plana yazılmaz. Aylık hak: denemede 5, abonelikte 20; bütün hesaplar için toplam 300 (`services/ai-draft.ts`).
- **Abonelik ödemesi (API modu):** iyzico ile aylık abonelik, büyük pakete geçiş ve iptal. Kart ve fatura bilgisi saklanmaz; durum yalnızca iyzico'ya sorularak yazılır.
- **Hedefler:** Dönemli enerji ve makro hedefleri, geçmişin korunması, isteğe bağlı Mifflin-St Jeor tahmini.
- **Ayarlar:** Öğün türleri ve demo verilerini sıfırlama.

Tablolar sütun başlıklarından sıralanabilir; dar ekranlarda liste tabloları kart düzenine geçer.

## Gereksinimler

- **Node.js** `^20.19.0` veya `>=22.12.0` (Vite 8'in gereksinimi). Geliştirme Node 22.20 ile yapıldı.
- **npm** (npm workspaces kullanılır).
- **Docker** (Docker Compose ile): yalnızca yerel veritabanı ve backend için. Demo arayüzü Docker gerektirmez.

## Kurulum ve çalıştırma

```bash
git clone <depo-adresi> diyetgo
cd diyetgo
npm install
npm run dev
```

Geliştirme sunucusu varsayılan olarak <http://localhost:5173> adresinde açılır. İlk açılışta kurgusal örnek veriler tarayıcıya yüklenir.

## Komutlar

Tüm komutlar depo kökünden çalıştırılır.

| Komut | Açıklama |
|---|---|
| `npm run dev` | Web uygulamasının geliştirme sunucusunu başlatır (Vite). |
| `npm run build` | Web uygulamasını tip denetimiyle derler; çıktı `packages/web/dist/` dizinine yazılır. |
| `npm run preview -w @diyetgo/web` | Derlenmiş uygulamayı yerelde önizler (önce `npm run build`). |
| `npm run dev:server` | Express API'yi `http://127.0.0.1:3001/api` adresinde başlatır (dosya değişince yeniden başlar). |
| `npm run db:generate -- --name <ad>` | Şema değişikliğinden yeni migration dosyası üretir (Drizzle Kit). |
| `npm run db:migrate` | Bekleyen migration'ları `DATABASE_URL` veritabanına uygular; önce hedefi yazdırır. |
| `npm run db:seed` | Kurgusal örnek verileri `DATABASE_URL` veritabanına yükler; tekrar çalıştırılınca kayıt çoğaltmaz. |
| `npm test` | `shared`, `web` ve `server` paketlerinin testlerini çalıştırır (Vitest). `server` testleri çalışan PostgreSQL container'ı ister. |
| `npm run typecheck` | Tüm paketlerde TypeScript tip denetimi yapar. |
| `npm run lint` | Oxlint ile kod denetimi yapar. |

Tek bir paketin testleri için: `npm test -w @diyetgo/shared`, `npm test -w @diyetgo/web` veya `npm test -w @diyetgo/server`.

Testler makinenin saat diliminden bağımsızdır; tarih ve saat hesapları `Europe/Istanbul` saat dilimine göre yapılır ve testlerde sabit bir "şimdi" kullanılır.

## Ortam değişkenleri

| Değişken | Değerler | Varsayılan | Açıklama |
|---|---|---|---|
| `VITE_DATA_MODE` | `demo`, `api` | `demo` | Veri kaynağını seçer: `demo` tarayıcıdaki localStorage'ı, `api` Express API'yi kullanır. Başka bir değer verilirse uygulama açılışta bunu belirten bir hata ekranı gösterir. |

Demo için değişken tanımlamak gerekmez. Gerekirse `packages/web/.env.local` dosyasına yazılabilir; `.env` dosyaları Git'e eklenmez. `VITE_` önekli değişkenler tarayıcıya gönderilen koda gömülür, bu yüzden bunlara hiçbir gizli bilgi yazılmamalıdır.

Yerel veritabanı ve backend değişkenleri kökteki `.env` dosyasında tutulur; örnek değerler `.env.example` içindedir. Bunlar yalnızca Docker Compose ve `packages/server` tarafından okunur:

| Değişken | Açıklama |
|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | PostgreSQL container'ının kullanıcı, parola ve veritabanı adı. Yalnızca volume ilk oluşturulurken uygulanır. |
| `DATABASE_URL` | Geliştirme veritabanı (`diyetgo`). API, migration ve seed bunu kullanır. |
| `TEST_DATABASE_URL` | Test veritabanı (`diyetgo_test`). Testler yalnızca bunu kullanır; adı `_test` ile bitmezse testler başlamadan durur. |
| `PORT` | API portu (varsayılan `3001`). |
| `SIGNING_SECRET` | Yerelde boş bırakılır. Canlıda bu sitenin gate projesindeki `SIGNING_SECRET` ile aynı, en az 32 karakterlik değer; API yalnızca bununla imzalanmış isteği kabul eder. Her site için ayrı anahtar kullanılır. |
| `PLANS_OPEN` | `1` ise abonelik açıktır (paketler ve fiyatlar: `shared/src/plan.ts`), değilse kapalıdır. Açıkken her hesap 14 gün denemeyle başlar, süre bitince kayıtlar salt okunur olur ve silinmez. |
| `ANTHROPIC_API_KEY` | Yapay zekâ ile taslak. Boşsa düğme görünmez. |
| `IYZICO_API_KEY`, `IYZICO_SECRET_KEY` | İnternetten ödeme (`PLANS_OPEN=1` de gerekir). Boşsa kapalıdır. Ürün ve ödeme planları ilk ödemede iyzico'da kendiliğinden açılır. |
| `IYZICO_LIVE` | `1` yazılmadıkça iyzico'nun deneme ortamı kullanılır ve para çekilmez. |
| `IYZICO_TESTERS` | Canlı sitede deneme ortamını kullanabilecek e-postalar (virgülle). Deneme kartları herkesçe bilindiği için diğer hesaplarda ödeme kapalı görünür. |
| `VITE_OPERATOR_NAME`, `VITE_OPERATOR_ADDRESS`, `VITE_OPERATOR_EMAIL` | Web derlemesinde okunur: hizmeti veren kişi veya şirketin herkese görünen adı, adresi ve destek e-postası. Üçü de dolu değilse yasal metinler gösterilmez ve onay istenmez. |

## Yerel veritabanı ve backend

PostgreSQL 18, Docker Compose ile `diyetgo-db` adlı container'da çalışır. Yalnızca bu makineden erişilebilir (`127.0.0.1:5433`). Veriler `diyetgo_diyetgo-db-data` volume'ünde kalıcıdır. Container ilk başlatıldığında `diyetgo_test` veritabanı da oluşturulur.

```bash
cp .env.example .env        # ardından .env içindeki parolayı değiştirin
docker compose up -d --wait # PostgreSQL'i başlatır ve hazır olmasını bekler
npm run db:migrate          # tabloları oluşturur
npm run db:seed             # deneme hesabına kurgusal örnek verileri yükler
npm run dev:server          # API: http://127.0.0.1:3001/api
```

Arayüzü bu API ile açmak için `packages/web/.env.local` dosyasına `VITE_DATA_MODE=api` yazın ve ikinci bir terminalde `npm run dev` çalıştırın. Vite geliştirme sunucusu `/api` isteklerini kökteki `.env` dosyasındaki `PORT`'a (varsayılan `3001`) yönlendirir. API çalışmıyorsa arayüz "Sunucuya ulaşılamadı" hatası gösterir.

- **Giriş:** Uygulamanın kendi giriş ekranı yoktur; canlıda girişi önündeki gate projesi yapar ve kişinin kimliğini imzalı `x-gate-identity` başlığıyla iletir. Yerelde gate olmadığı için `SIGNING_SECRET` boşken herkes aynı deneme hesabını kullanır; seed de örnek verileri bu hesaba yükler. Kişinin hesabı ilk isteğinde varsayılan öğün türleriyle açılır. Her diyetisyen yalnızca kendi kayıtlarını görür.
- **Yedekten aktarma:** Demo modunda alınan yedek dosyası Ayarlar > "Yedekten aktar" ile hesaba eklenir (en çok 4 MB). Var olan kayıtlar değişmez; aynı dosya ikinci kez yüklenirse kayıt çoğalmaz.
- **Bağlantı kontrolü:** `curl http://127.0.0.1:3001/api/health` çağrısı `{"status":"ok","database":"ok"}` döndürmelidir. Container durumunu `docker compose ps` gösterir (`healthy`).
- **Migration'lar:** Şema `packages/server/src/db/schema.ts` içindedir. Değişiklikten sonra `npm run db:generate -- --name <anlamlı-ad>` ile yeni migration üretilir, `packages/server/drizzle/` altındaki SQL incelenir ve `npm run db:migrate` ile uygulanır. Uygulanmış migration dosyaları değiştirilmez; `drizzle-kit push` kullanılmaz. Uygulama açılışında migration çalışmaz.
- **Test veritabanı:** `npm test -w @diyetgo/server` önce `TEST_DATABASE_URL` adının `_test` ile bittiğini doğrular, sonra migration'ları test veritabanına uygular ve her testten önce tabloları boşaltır. Geliştirme veritabanına dokunmaz.
- **Durdurma:** `docker compose stop` container'ı durdurur, veriler korunur. `docker compose down -v` ise volume'ü ve **tüm veritabanı verisini siler**.
- **API uçları:**

  | Kaynak | Uçlar |
  |---|---|
  | Sağlık | `GET /api/health` (oturum gerektirmez) |
  | Hesap | `GET /api/me`, `DELETE /api/account` (tüm kayıtları siler, giriş hesabı auth'ta kalır), `POST /api/import` (yedek dosyası), `POST /api/terms` (şart onayı), `POST /api/foods/starter` (hazır besinler), `DELETE /api/clients/:id` (kalıcı silme) |
  | Eşitleme | `POST /api/sync` (cihazdaki değişiklikleri gönderir, yenileri alır), `GET /api/sync/snapshot` (bütün kayıtlar, sayfa sayfa) |
  | İlaçlar, hastalıklar, öneriler | `GET /api/clients/:id/medications` (`conditions`, `recommendations`); `POST /api/medications`, `PUT/DELETE /api/medications/:id` (aynı biçimde `conditions`, `recommendations`) |
  | Plan öğünleri ve içerikleri | `POST /api/plan-meals`, `PUT/DELETE /api/plan-meals/:id`; `POST /api/plan-meal-items`, `PUT/DELETE /api/plan-meal-items/:id` |

  Sağlık kontrolü dışındaki tüm uçlar giriş ister. Hatalar `{ "error": { "code", "message", "fieldErrors", "conflictingIds" } }` biçiminde döner: `validation` (400), `unauthorized` (401), `forbidden` (403; istek gate'ten gelmiyor), `not_found` (404; başka diyetisyenin kaydı da böyle görünür), `conflict` ve `restricted` (409). İlişkili kaydı olan danışan, besin veya öğün türü veritabanındaki `RESTRICT` kuralı nedeniyle silinemez. Randevu çakışması ve hedef dönemi kontrolleri, eşzamanlı istekler birbirini görecek şekilde kilitli işlemlerde yapılır.
- **İki modun aynı davranması:** `packages/web/src/data/repository-contract.ts` içindeki senaryolar hem demo implementasyonuna (`npm test -w @diyetgo/web`) hem de cihaz deposu, gerçek HTTP ve PostgreSQL ile hesaplı sürüme (`npm test -w @diyetgo/server`) karşı çalıştırılır.

`npm run dev:server` dış ağa açılmamalıdır: yalnızca `127.0.0.1` adresini dinler ve `Host` başlığı `localhost`, `127.0.0.1` veya `[::1]` olmayan istekleri `403` ile reddeder; böylece başka bir site DNS rebinding ile yerel API'ye erişemez.

## Demo modu

- Veriler tarayıcının localStorage alanında, tek bir `diyetgo:demo:v1` anahtarı altında tutulur. Başka bir tarayıcıda, cihazda veya gizli pencerede veriler görünmez.
- Tarayıcı depolaması kullanılamıyorsa (ör. engellenmişse) uygulama verileri yalnızca bellekte tutar ve bunu kırmızı bir uyarıyla belirtir; değişiklikler sayfa yenilenince kaybolur.
- Kayıtlı veri bozulmuşsa veya tanınmayan bir sürümdeyse uygulama verinin üzerine yazmaz; açılış ekranında sıfırlama seçeneği sunar.
- **Ayarlar → Demo verilerini sıfırla** yalnızca Diyetgo'ya ait (`diyetgo:` önekli) anahtarları siler ve örnek verileri yeniden yükler. Bu işlem geri alınamaz.
- Kaynağı olmayan besin değerleri **"Örnek veri – doğrulanmamış"** olarak işaretlidir; doğrulanmış değer olarak kullanılmamalıdır. USDA kaynaklı besinlerde kaynak yazar.
- Demo modu, veritabanındaki bütünlük kurallarını da uygular: ilişkili kaydı olan danışan, besin ve öğün türü silinemez (arşivlenebilir); arşivdeki danışana yeni plan veya randevu, arşivdeki besin yeni öğüne eklenemez.

## Mobil uygulama (PWA)

Diyetgo, telefonda ana ekrana eklenebilen bir web uygulamasıdır (PWA). Mağaza veya Android Studio gerekmez; kendi ikonuyla, adres çubuğu olmadan tam ekran açılır.

- **Android (Chrome):** Demo adresini açın → menü (⋮) → **Uygulamayı yükle** veya **Ana ekrana ekle**.
- **iPhone (Safari):** Demo adresini açın → Paylaş düğmesi → **Ana Ekrana Ekle**.

Notlar:

- Uygulama dosyaları önbelleğe alınır; ilk açılıştan sonra internet olmadan da açılır. Veriler önbelleğe alınmaz: demo modunda veriler zaten cihazdadır.
- Yeni sürüm yayınlandığında uygulama "Diyetgo'nun yeni sürümü hazır" bildirimi gösterir; **Yenile** ile güncellenir. Sayfa kendiliğinden yenilenmez, böylece yarım kalan form kaybolmaz.
- Demo verileri o cihazdaki tarayıcıya aittir. iPhone'da ana ekrandan açılan uygulama, Safari'den ayrı bir depolama kullanır; Safari'de girilen demo verileri orada görünmez.
- Service worker yalnızca derlenmiş uygulamada çalışır (`npm run build` ve `npm run preview -w @diyetgo/web`, ya da Vercel); `npm run dev` sırasında devre dışıdır.
- Yapılandırma `packages/web/vite.config.ts` (`vite-plugin-pwa`), ikonlar `packages/web/public/` içindedir.

## Hesaplamalar ve sınırları

- **Canlı besin değeri hesaplaması:** Besin değerleri 100 g veya 100 ml başına saklanır; plan, öğün ve gün toplamları her görüntülemede bu değerlerden **canlı** hesaplanır. Tariflerin değeri de malzemelerinden canlı hesaplanır: 100 g tarif = malzemelerin toplamı ÷ pişmiş toplam ağırlık × 100. Bir malzeme güncellenince tarif ve onu kullanan planlar da değişir. Tarif başka bir tarifin malzemesi olamaz; malzeme olarak kullanılan besin silinemez (arşivlenebilir). Bir besin düzenlendiğinde, o besini kullanan **tüm planların toplamları da değişir** (değerlerin anlık kopyası tutulmaz). Besin düzenleme ekranı, besini kullanan plan sayısını gösterir.
- **Enerji:** Kayıtlı enerji değeri ile makrolardan hesaplanan enerji (protein ve karbonhidrat 4, yağ 9 kcal/g) ayrı gösterilir.
- **Mifflin-St Jeor:** `BMR = 10 × kilo(kg) + 6,25 × boy(cm) − 5 × yaş + (erkek +5, kadın −161)`; günlük enerji = BMR × etkinlik katsayısı (1,2–2,5). Yalnızca **18 yaş ve üzeri** için kullanılır; yaş hedefin başlangıç gününe göre, kilo ve boy o gün veya öncesindeki en yeni ölçümden alınır.
- Hesaplamalar popülasyon ortalamalarına dayanan **tahminlerdir; teşhis veya tedavi önerisi değildir** ve uzman değerlendirmesinin yerini tutmaz. Gebelik, emzirme, sporcular ve bazı klinik durumlarda gerçek ihtiyaç farklı olabilir. Formdaki üst sınırlar yalnızca yazım hatalarını yakalamak içindir, klinik referans aralığı değildir.
- **Dönem kuralları:** Hedef dönemleri başlangıç ve bitiş günlerini kapsar ve aynı danışan için çakışamaz; yeni hedef, açık uçlu önceki hedefi bir gün önce kapatır. Randevular `[başlangıç, bitiş)` aralığıdır; bitişik randevular çakışmaz, iptal edilenler yer tutmaz. Randevu formu aynı gün içinde biten randevuları destekler.

## Proje yapısı

```
diyetgo/
├── package.json        # npm workspaces kökü ve ortak komutlar
├── docker-compose.yml  # yalnızca PostgreSQL 18 (yerel)
├── .env.example        # örnek ortam değişkenleri (sahte değerler)
├── docker/postgres-init/ # ilk başlatmada diyetgo_test veritabanını oluşturur
└── packages/
    ├── shared/         # @diyetgo/shared: Zod şemaları, hesaplamalar, ortak kurallar, kurgusal seed verisi
    ├── server/         # @diyetgo/server: Express API, Drizzle şeması, migration'lar (drizzle/), seed; yalnızca yerelde çalışır
    └── web/            # @diyetgo/web: React + TypeScript + Vite + Tailwind CSS arayüzü
        └── src/
            ├── components/   # ortak arayüz bileşenleri ve uygulama kabuğu
            ├── data/         # repository arayüzleri; local/ (ortak iş kuralları), demo/ (localStorage), sync/ (cihazdaki kopya ve eşitleme), api/ (HTTP)
            ├── features/     # ekranlar (danışanlar, besinler, planlar, randevular, hedefler…)
            └── lib/          # biçimlendirme, etiketler, form yardımcıları
```

Bileşenler veriye yalnızca `packages/web/src/data/repositories.ts` içindeki repository arayüzleri üzerinden erişir. Ortak iş kuralları (randevu çakışması, hedef dönemleri, plan günleri) ve saat dilimi dönüşümleri `packages/shared` içindedir.

## Güvenlik ve sınırlar

- Canlıda API, gate'in imzalamadığı her isteği `403` ile reddeder; `DATABASE_URL` ya da `SIGNING_SECRET` eksikse hiçbir isteğe cevap vermez (`503`). Köken (CSRF) denetimi ve hız sınırı gate'tedir.
- Beklenmeyen veritabanı hatalarında sunucu günlüğüne kayıt içeriği yazılmaz, yalnızca hata kodu yazılır. Liste uçlarında `limit` vardır (varsayılan 500, en fazla 1000) ve Express gövdesi 100 kB ile sınırlıdır.
- Vercel'deki statik demoda güvenlik başlıkları tanımlıdır; veri yalnızca ziyaretçinin tarayıcısındadır.

## Durum ve planlanan işler

Tamamlanmayan işler:

- **Çevrimdışı çalışma ve eşitleme (API modu):** Kayıtların bir kopyası cihazda (IndexedDB) durur. Her değişiklik önce oraya yazılır, sonra sunucuya gönderilir; internet yoksa bağlantı gelince gider.
  - Aynı kayıt iki cihazda değişirse sonra yapılan geçerlidir. Plana öğün veya tarife malzeme eklemek, başka cihazda değişen başlığı ya da adı geri almaz. Eski hâli 90 gün `record_changes` tablosunda kalır; bunu gösteren bir ekran yoktur.
  - Başka cihazda değişen veya kullanılan kayıt silinmez. Silinmiş bir plana başka cihazda çevrimdışı eklenenler ise plana dönmez.
  - İki cihaz çevrimdışıyken aynı saate randevu verebilir; ikisi de kalır.
  - Çıkış yapınca cihazdaki kopya silinir. Çıkış yapılmamış cihazda kayıtlar tarayıcıda durur.
  - Bir cihazda ilk açılış internet ister.
- **Yayına alma ve KVKK:** Hesaplı sürüm deneme amacıyla yayında, veritabanı her gece yedekleniyor. Metinler, onay ve işlem kayıtları hazır; ancak metinler hukukçu onayından geçmedi ve barındırma yurt dışında. Bu yüzden gerçek kişisel veya sağlık verisi kullanılmamalıdır.
- **Gerçek ödeme:** iyzico bağlantısı yalnızca sahte sunucuyla denendi; önce deneme ortamı anahtarlarıyla, sonra şirket kurulunca canlı anahtarlarla denenmelidir.

## Yayın

**Demo:** Vercel yalnızca `@diyetgo/web` paketini `VITE_DATA_MODE=demo` ile derler ve `packages/web/dist` dizinini yayınlar (bkz. `vercel.json`). Demo backend, veritabanı ya da gizli bilgi gerektirmez; tüm adresler `index.html`'e yönlendirildiği için `/clients` gibi sayfalar yenilendiğinde de açılır.

**Hesaplı sürüm:** Aynı depodan ikinci bir Vercel projesiyle yayınlanır; web ve API tek adrestedir. Ziyaretçi bu adrese değil, önündeki gate'in adresine gelir.

1. Kök dizini (Root Directory) `packages/server` olan bir Vercel projesi oluşturun; derlemeyi `packages/server/vercel.json` ayarlar.
2. Projeye Neon veritabanı bağlayın (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`) ve `SIGNING_SECRET` ekleyin. Bu değerleri yalnızca Production ortamına verin; önizlemeler gerçek veriye bağlanmasın.
3. Bu siteye ait gate projesinde `WEB_URL` ve `API_URL` olarak bu projenin adresini, aynı `SIGNING_SECRET` ile tanımlayın.
4. Siteyi auth projesinde Siteler sayfasına ekleyin.

Migration'lar yalnızca production derlemesinde kendiliğinden uygulanır. Paketi yerelde denemek için `npm run build:vercel -w @diyetgo/server` çalıştırın; çıktı `packages/server/.vercel/output` dizinindedir.
