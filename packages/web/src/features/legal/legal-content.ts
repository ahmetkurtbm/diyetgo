/**
 * Yasal metinler. Uygulamanın gerçekten yaptığını anlatır; saklama süresi, barındırma yeri veya
 * hizmet sağlayıcı değişirse metin de değişmeli ve `TERMS_VERSION` artırılmalıdır (kullanıcılara
 * yeniden onaylatılır).
 */
export type Operator = { name: string; address: string; email: string }
export type LegalDocument = {
  slug: 'kvkk' | 'kullanim-sartlari' | 'riza-formu'
  title: string
  summary: string
  updatedOn: string
  sections: { heading: string; paragraphs?: string[]; items?: string[] }[]
}

function readOperator(): Operator | null {
  const name = import.meta.env.VITE_OPERATOR_NAME?.trim()
  const address = import.meta.env.VITE_OPERATOR_ADDRESS?.trim()
  const email = import.meta.env.VITE_OPERATOR_EMAIL?.trim()
  return name && address && email ? { name, address, email } : null
}

/** Hizmeti veren kişi veya şirket. Bilgiler eksikse metinler gösterilmez ve onay istenmez. */
export const operator: Operator | null = readOperator()

export const TERMS_VERSION = '2026-12-23'

const { name, address, email } = operator ?? { name: '', address: '', email: '' }

export const legalDocuments: LegalDocument[] = [
  {
    slug: 'kvkk',
    title: 'Kişisel verilerin korunması aydınlatma metni',
    summary: 'Hangi verileri neden işlediğimiz, nerede ve ne kadar tuttuğumuz, haklarınız.',
    updatedOn: TERMS_VERSION,
    sections: [
      {
        heading: '1. Veri sorumlusu',
        paragraphs: [
          `Bu metin, 6698 sayılı Kişisel Verilerin Korunması Kanunu'nun (KVKK) 10. maddesi uyarınca Diyetgo kullanıcısı diyetisyenleri bilgilendirmek için hazırlanmıştır.`,
          `Hesap bilgileriniz bakımından veri sorumlusu: ${name}. Adres: ${address}. E-posta: ${email}.`,
          'Danışanlarınıza ait kayıtlar bakımından veri sorumlusu sizsiniz. Diyetgo bu kayıtları yalnızca hizmeti size sunmak için, sizin adınıza işler (veri işleyen).',
        ],
      },
      {
        heading: '2. İşlenen veriler',
        items: [
          'Hesap bilgileri: ad soyad, e-posta adresi, giriş ve oturum bilgileri. Google veya GitHub ile girerseniz bu hizmetlerin ilettiği ad ve e-posta.',
          'Abonelik bilgileri: paket, deneme ve abonelik bitiş tarihleri. Ödeme sırasında yazdığınız ad, telefon, T.C. kimlik numarası ve fatura adresi ödeme kuruluşuna iletilir, Diyetgo\'da saklanmaz. Kart bilgilerinizi yalnızca ödeme kuruluşu görür.',
          'Bildirim açarsanız cihazınızın bildirim adresi.',
          'İşlem kayıtları: şartların onaylanması, kayıtların bir cihaza indirilmesi, yedek yüklenmesi ve silme işlemlerinin türü ve zamanı.',
          'Sizin girdiğiniz danışan kayıtları: kimlik ve iletişim bilgileri, doğum tarihi, cinsiyet, ölçümler, hastalık ve ilaç bilgileri, hedefler, beslenme planları, randevular ve notlar. Bunların bir bölümü sağlık verisidir ve özel nitelikli kişisel veri sayılır.',
        ],
      },
      {
        heading: '3. İşleme amaçları ve hukuki sebepler',
        items: [
          'Hesabınızı açmak, girişinizi sağlamak ve hizmeti sunmak: sözleşmenin kurulması ve ifası (KVKK m. 5/2-c).',
          'Hizmetin güvenliğini sağlamak ve işlem kaydı tutmak: hukuki yükümlülük ve meşru menfaat (KVKK m. 5/2-ç ve f).',
          'Yasal başvurulara ve uyuşmazlıklara cevap vermek: bir hakkın tesisi, kullanılması veya korunması (KVKK m. 5/2-e).',
          'Danışan kayıtları: veri sorumlusu olarak sizin talimatınızla. Bu kayıtların hukuki sebebini (gerektiğinde danışanın açık rızasını) sağlamak size aittir.',
        ],
      },
      {
        heading: '4. Verilerin toplanması',
        paragraphs: ['Veriler, giriş ve kayıt ekranları, uygulamadaki formlar ve yüklediğiniz yedek dosyaları aracılığıyla elektronik ortamda toplanır. Reklam veya izleme çerezi kullanılmaz; yalnızca oturum için gerekli çerezler kullanılır.'],
      },
      {
        heading: '5. Aktarım ve barındırma',
        paragraphs: [
          'Verileriniz satılmaz ve reklam amacıyla paylaşılmaz. Hizmetin çalışması için şu altyapı sağlayıcıları kullanılır: uygulama sunucusu (Vercel), veritabanı (Neon), yedeklerin saklanması (GitHub), hesap e-postalarının gönderilmesi (Google), telefon bildirimlerinin iletilmesi (tarayıcınızın sağlayıcısı: Google, Apple, Mozilla veya Microsoft), abonelik ödemesi (iyzico), yapay zekâ ile liste taslağı (Anthropic).',
          'Yapay zekâya yalnızca enerji ve makro hedefi, öğün adları ve besin listesi gönderilir; danışanın adı, iletişim ve sağlık bilgileri gönderilmez. Bildirimlerde danışan adı yer almaz.',
          'Bu sağlayıcıların sunucuları yurt dışında bulunabilir. Yurt dışına aktarım, KVKK\'nın 9. maddesindeki koşullara tabidir. Yetkili kamu kurumlarının hukuka uygun talepleri dışında veriler başka kimseye verilmez.',
        ],
      },
      {
        heading: '6. Cihazınızda tutulan kopya',
        paragraphs: ['Uygulama internetsiz de çalışabilsin diye kayıtlarınızın bir kopyası kullandığınız tarayıcıda saklanır. Çıkış yaptığınızda bu kopya silinir. Ortak kullanılan cihazlarda işiniz bitince mutlaka çıkış yapın.'],
      },
      {
        heading: '7. Saklama süresi',
        items: [
          'Kayıtlarınız, siz silene veya hesabınızı kapatana kadar tutulur.',
          'Değiştirilen veya tek tek silinen kayıtların önceki hâli, cihazlar arası eşitleme için yaklaşık 90 gün tutulur.',
          'Bir danışanı "bütün kayıtlarıyla kalıcı olarak sil" seçeneğiyle silerseniz kayıtları ve önceki hâlleri canlı sistemden hemen silinir.',
          '"Verilerimi sil" seçeneği, bütün danışan ve çalışma kayıtlarınızı canlı sistemden hemen siler.',
          'Silinen veriler, yedeklerin süresi dolana kadar en fazla 90 gün yedeklerde kalabilir.',
          'İşlem kayıtları iki yıl tutulur; içinde danışan bilgisi bulunmaz. Şartları onayladığınıza ilişkin kayıt ve deneme/abonelik tarihleri, hizmet ilişkisi ve doğabilecek uyuşmazlıklar için gerekli olduğu sürece tutulur.',
        ],
      },
      {
        heading: '8. Haklarınız',
        paragraphs: ["KVKK'nın 11. maddesi uyarınca şu haklara sahipsiniz:"],
        items: [
          'Kişisel verinizin işlenip işlenmediğini öğrenme ve buna ilişkin bilgi isteme.',
          'İşlenme amacını ve amacına uygun kullanılıp kullanılmadığını öğrenme.',
          'Yurt içinde veya yurt dışında aktarıldığı üçüncü kişileri bilme.',
          'Eksik veya yanlış işlenmişse düzeltilmesini, koşulları oluşmuşsa silinmesini veya yok edilmesini isteme ve bunun aktarılan kişilere bildirilmesini isteme.',
          'Münhasıran otomatik sistemlerle yapılan analiz sonucu aleyhinize bir sonuç doğmasına itiraz etme.',
          'Kanuna aykırı işleme nedeniyle zarara uğrarsanız zararın giderilmesini isteme.',
        ],
      },
      {
        heading: '9. Başvuru',
        paragraphs: [
          `Başvurunuzu ${email} adresine e-postayla veya yukarıdaki adrese yazılı olarak iletebilirsiniz. Başvurular en geç otuz gün içinde sonuçlandırılır. Cevabı yeterli bulmazsanız Kişisel Verileri Koruma Kurulu'na şikâyette bulunabilirsiniz.`,
          'Danışanlar, kayıtlarıyla ilgili başvurularını öncelikle kendi diyetisyenlerine yapmalıdır.',
        ],
      },
    ],
  },
  {
    slug: 'kullanim-sartlari',
    title: 'Kullanım şartları',
    summary: 'Hizmetin kapsamı, abonelik, sorumluluklar ve danışan verilerinin sizin adınıza işlenmesi.',
    updatedOn: TERMS_VERSION,
    sections: [
      {
        heading: '1. Taraflar ve konu',
        paragraphs: [`Bu şartlar, Diyetgo hizmetini sunan ${name} (${address}) ile hizmeti mesleği kapsamında kullanan diyetisyen arasındadır. Onayladığınızda yürürlüğe girer.`],
      },
      {
        heading: '2. Hizmet',
        paragraphs: [
          'Diyetgo; danışan, ölçüm, hedef, beslenme planı ve randevu kaydı tutmanızı sağlayan bir çalışma aracıdır. Tıbbi cihaz değildir, tanı veya tedavi önermez.',
          'Hazır listedeki temel besinlerin değerleri ABD Tarım Bakanlığı’nın USDA FoodData Central veritabanından alınmıştır; yemekler ve yerel ürünler yaklaşık değerlerdir ve listede işaretlidir. Yapay zekâ ile hazırlanan listeler taslaktır ve hatalı olabilir. Taslakları, hesaplanan enerji ve besin değerlerini kullanmadan önce kontrol etmek ve danışana verilecek plana karar vermek sizin mesleki sorumluluğunuzdadır.',
        ],
      },
      {
        heading: '3. Hesap',
        items: ['Hesap bilgilerinizin doğru olması ve parolanızın gizli kalması sizin sorumluluğunuzdadır.', 'Hesabınızı başkasına kullandıramazsınız. Yetkisiz kullanım fark ederseniz hemen bildirmelisiniz.', 'Hizmeti hukuka aykırı amaçla kullanamaz, işleyişini bozacak girişimde bulunamazsınız.'],
      },
      {
        heading: '4. Deneme ve abonelik',
        items: [
          'Yeni hesaplar 14 günlük ücretsiz denemeyle başlar. Deneme için kart bilgisi istenmez.',
          'Paketler ve güncel aylık ücretler Ayarlar sayfasında gösterilir. Paketin danışan sınırı yalnızca aktif danışanları sayar. Abonelik siz başlatmadıkça ücret alınmaz.',
          'Abonelik iyzico üzerinden ödenir ve siz iptal edene kadar her ay yenilenir. Ayarlar sayfasından istediğiniz zaman iptal edebilirsiniz; ödenmiş sürenin sonuna kadar kullanmaya devam edersiniz.',
          'Deneme veya abonelik bitince kayıtlarınız silinmez: görüntüleyebilir, indirebilir ve silebilirsiniz; yeni kayıt ekleyemez ve düzenleyemezsiniz.',
          'Ücret değişiklikleri önceden bildirilir ve yalnızca sonraki dönem için geçerlidir.',
        ],
      },
      {
        heading: '5. Danışan verilerinin sizin adınıza işlenmesi',
        paragraphs: ['Danışan kayıtlarında veri sorumlusu sizsiniz, hizmeti sunan ise veri işleyendir. Bu bölüm, taraflar arasındaki veri işleme koşullarıdır.'],
        items: [
          'Danışanlarınızı aydınlatmak ve sağlık verileri için gereken açık rızayı veya başka bir hukuki sebebi sağlamak size aittir. Örnek form uygulamada bulunur; kendi çalışmanıza göre uyarlamalısınız.',
          'Hizmeti sunan, danışan kayıtlarını yalnızca hizmeti sağlamak için ve talimatlarınıza göre işler; kendi amacı için kullanmaz ve satmaz.',
          'Kayıtlar her diyetisyen için ayrı tutulur, bağlantı şifrelidir ve erişim oturumla sınırlıdır. Hizmeti sunan, kayıtların içeriğine yalnızca destek talebiniz, güvenlik veya yasal zorunluluk hâlinde ve gerektiği kadar erişir; öğrendiklerini gizli tutar.',
          'Kayıtları etkileyen bir güvenlik ihlali öğrenilirse size gecikmeden bildirilir.',
          'Hizmetin çalışması için kullanılan altyapı sağlayıcıları aydınlatma metninde sayılmıştır. Bu liste değişirse bildirilir.',
          'Danışan başvurularını yanıtlayabilmeniz için kayıtları indirme ve kalıcı silme araçları sunulur. Hizmet sona erdiğinde kayıtlarınızı indirebilir veya silebilirsiniz.',
        ],
      },
      {
        heading: '6. Süreklilik ve yedek',
        paragraphs: ['Hizmetin kesintisiz çalışması için makul özen gösterilir, ancak bakım veya altyapı arızası nedeniyle kesinti olabilir. Veritabanı günlük olarak yedeklenir. Kendi kopyanızı Ayarlar sayfasından istediğiniz zaman indirebilirsiniz.'],
      },
      {
        heading: '7. Sorumluluk',
        paragraphs: ['Taraflar, kendi kusurlarından doğan zararlardan genel hükümlere göre sorumludur. Kast ve ağır kusur ile kanunen sınırlanamayan sorumluluk hâlleri saklıdır. Mesleki kararlardan ve danışana verilen planlardan diyetisyen sorumludur.'],
      },
      {
        heading: '8. Sona erme ve değişiklik',
        paragraphs: [
          'Hizmeti istediğiniz zaman bırakabilirsiniz. Şartların ağır biçimde ihlal edilmesi hâlinde hesap askıya alınabilir; bu durumda da kayıtlarınızı almanız için makul süre tanınır.',
          'Şartlarda önemli bir değişiklik olursa yeni sürüm uygulamada onayınıza sunulur.',
        ],
      },
      {
        heading: '9. Uygulanacak hukuk ve iletişim',
        paragraphs: [`Türkiye Cumhuriyeti hukuku uygulanır. Sorularınız için: ${email}.`],
      },
    ],
  },
  {
    slug: 'riza-formu',
    title: 'Danışan aydınlatma ve açık rıza formu (örnek)',
    summary: 'Danışanınıza imzalatmak için uyarlayabileceğiniz örnek.',
    updatedOn: TERMS_VERSION,
    sections: [
      {
        heading: 'Kullanmadan önce',
        paragraphs: ['Bu bir örnektir. Kendi unvanınızı, adresinizi ve çalışma biçiminizi ekleyin; gerekirse bir hukukçuya danışın. Aydınlatma ile rıza ayrı ayrı alınmalıdır: rıza vermemek, bilgilendirilmeyi engellemez.'],
      },
      {
        heading: 'A. Aydınlatma',
        paragraphs: [
          'Veri sorumlusu: ………………………………… (diyetisyenin adı soyadı veya unvanı), adres: …………………………………, iletişim: …………………………………',
          'Size beslenme danışmanlığı verebilmek için kimlik ve iletişim bilgileriniz, doğum tarihiniz, cinsiyetiniz, ölçümleriniz, beslenme alışkanlıklarınız ile paylaştığınız hastalık, ilaç ve tahlil bilgileriniz işlenir.',
          'Bilgiler sizden sözlü, yazılı veya elektronik olarak alınır; beslenme planı hazırlamak, gelişiminizi izlemek ve randevuları yürütmek için kullanılır.',
          'Kayıtlar Diyetgo adlı uygulamada tutulur. Uygulamaya davetle bağlanırsanız planlarınızı, ölçümlerinizi ve randevularınızı kendi hesabınızdan görürsünüz. Uygulamanın kullandığı sunucular yurt dışında bulunabilir. Bilgileriniz, kanunun gerektirdiği hâller dışında başka kimseyle paylaşılmaz.',
          "KVKK'nın 11. maddesindeki haklarınızı (bilgi isteme, düzeltme, silme, itiraz ve diğerleri) yukarıdaki iletişim adresine başvurarak kullanabilirsiniz.",
        ],
      },
      {
        heading: 'B. Açık rıza',
        paragraphs: [
          'Yukarıdaki bilgilendirmeyi okudum. Sağlık verilerimin beslenme danışmanlığı amacıyla işlenmesine:',
          '☐ Açık rıza veriyorum      ☐ Vermiyorum',
          'Rızamı istediğim zaman geri alabileceğimi biliyorum.',
          'Ad soyad: …………………………………    Tarih: …… / …… / ………    İmza: …………………………………',
          '18 yaşından küçük danışan için veli veya vasi: …………………………………    İmza: …………………………………',
        ],
      },
    ],
  },
]
