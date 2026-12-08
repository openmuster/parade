import { defineConfig } from 'vitest/config'

// The page itself, driven in Chromium under `next dev` on a board in a temporary folder.
// Once: pnpm exec playwright install chromium. Stop `pnpm dev` first: Next runs one dev server per folder.
export default defineConfig({
  test: { include: ['browser/**/*.test.ts'], testTimeout: 60_000, hookTimeout: 180_000, pool: 'forks', fileParallelism: false },
})
