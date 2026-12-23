import type { Food } from '@diyetgo/shared'

const lower = (text: string) => text.toLocaleLowerCase('tr')

/** Yazılan kelimelerden biriyle başlayan sözcüğü olan besinler: "süt" yazınca "Süt" ve "Sütlaç" bulunur. */
export function foodsMatching(foods: Food[], text: string): Food[] {
  const words = lower(text).split(/[,;\n]+/).map((w) => w.trim()).filter((w) => w.length >= 2)
  return foods.filter((food) => words.some((word) => ` ${lower(food.name).replace(/[^\p{L}\p{N}]+/gu, ' ')}`.includes(` ${word}`)))
}
