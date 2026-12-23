/** Yasal metnin bölümleri; yasal sayfada ve onay ekranındaki pencerede aynı görünür. */
import type { LegalDocument } from './legal-content'

export function LegalText({ sections }: { sections: LegalDocument['sections'] }) {
  return (
    <div className="space-y-5 text-sm leading-relaxed text-slate-700">
      {sections.map((section) => (
        <section key={section.heading} className="space-y-2">
          <h2 className="text-base font-semibold text-slate-900">{section.heading}</h2>
          {section.paragraphs?.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
          {section.items && (
            <ul className="list-disc space-y-1 pl-5">
              {section.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  )
}
