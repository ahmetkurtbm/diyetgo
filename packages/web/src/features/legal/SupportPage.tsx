import { Card, CardHeader, PageHeader } from '../../components/ui/layout'
import { operator } from './legal-content'

const questions = [
  {
    question: 'İnternet yokken çalışabilir miyim?',
    answer: 'Evet. Daha önce açtığınız cihazda kayıtlar saklanır; çevrimdışı yaptığınız değişiklikler bağlantı gelince gönderilir. Demo sürümünde veriler zaten yalnızca tarayıcıda tutulur.',
  },
  {
    question: 'Beslenme planını PDF olarak nasıl alırım?',
    answer: 'Planı açıp “PDF ve Canva” düğmesine basın.',
  },
  {
    question: 'Verilerimi nasıl indiririm?',
    answer: 'Ayarlar sayfasındaki “Verilerimi indir” ile (demo sürümünde “Yedek al”). Dosyada danışanların sağlık bilgileri bulunur; güvenli bir yerde saklayın.',
  },
  {
    question: 'Bir danışanı nasıl silerim?',
    answer: 'Danışanın sayfasındaki çöp kutusu düğmesiyle. Kaydı olan danışan için “Bütün kayıtlarıyla kalıcı olarak sil” seçeneği vardır; geri alınamaz. Kayıtları saklamak istiyorsanız arşivleyin.',
  },
  {
    question: 'Uygulamayı telefona nasıl eklerim?',
    answer: 'iPhone ve iPad’de Safari’de “Paylaş”, ardından “Ana Ekrana Ekle”. Android’de tarayıcı menüsündeki “Uygulamayı yükle” veya “Ana ekrana ekle” seçeneğiyle.',
  },
  {
    question: 'Deneme süresi veya abonelik bitince ne olur?',
    answer: 'Kayıtlarınız silinmez. Görüntüleyebilir, indirebilir ve silebilirsiniz; yeni kayıt ekleyemez ve düzenleyemezsiniz.',
  },
]

export function SupportPage() {
  return (
    <>
      <PageHeader title="Destek" description="Sık sorulan sorular ve iletişim." />
      <div className="max-w-2xl space-y-6">
        {operator && (
          <Card>
            <CardHeader title="Bize ulaşın" />
            <p className="px-5 py-4 text-sm text-slate-700">
              Destek e-postası:{' '}
              <a href={`mailto:${operator.email}`} className="font-medium text-brand-700 hover:underline">
                {operator.email}
              </a>
            </p>
          </Card>
        )}
        <Card>
          <CardHeader title="Sık sorulan sorular" />
          <dl className="divide-y divide-slate-100 px-5">
            {questions.map(({ question, answer }) => (
              <div key={question} className="py-4">
                <dt className="text-sm font-semibold text-slate-900">{question}</dt>
                <dd className="mt-1 text-sm text-slate-600">{answer}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
    </>
  )
}
