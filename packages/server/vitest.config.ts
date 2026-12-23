import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globalSetup: ['./src/test/global-setup.ts'],
    // Test dosyaları aynı veritabanını kullandığı için sırayla çalışır.
    fileParallelism: false,
    // Bir test onlarca gerçek istek atar; yoğun makinede varsayılan 5 sn yetmeyebilir.
    testTimeout: 20_000,
  },
})
