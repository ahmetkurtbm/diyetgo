import type { Food } from '@diyetgo/shared'
import { expect, it } from 'vitest'
import { foodsMatching } from './foods-matching'

it('yazılan kelimeyle başlayan besinleri bulur; kelimenin ortası eşleşmez', () => {
  const foods = ['Süt (yarım yağlı)', 'Sütlaç', 'İnek sütü', 'Kesüt', 'IZGARA balık', 'Elma'].map((name) => ({ name }) as Food)
  expect(foodsMatching(foods, 'süt, BALIK').map((f) => f.name)).toEqual(['Süt (yarım yağlı)', 'Sütlaç', 'İnek sütü', 'IZGARA balık'])
  expect(foodsMatching(foods, ' , e')).toEqual([])
})
