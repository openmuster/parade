import { availableParallelism } from 'node:os'
import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

/**
 * The suites that start the real `mu`: a `mu serve` each, and `mu run`s with fixture agents. Run one file at a time,
 * beside the rest, so they don't starve each other of the CPU and time out under load.
 */
const REAL_MU = ['supervisor', 'stages', 'engine', 'job-cli', 'lead', 'serve', 'check-guard', 'lead-reply', 'job-start', 'jobs-api', 'propose'].map((name) => `test/${name}.test.ts`)

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  test: {
    pool: 'forks',
    // Half the CPUs, at least 2: every fork may start `mu` and git processes of its own.
    maxWorkers: Math.max(2, Math.floor(availableParallelism() / 2)),
    // Each test file gets a state folder and a muster config of its own: no test reads or writes the real ones.
    setupFiles: ['test/setup.ts'],
    projects: [
      { extends: true, test: { name: 'unit', include: ['test/**/*.test.ts'], exclude: REAL_MU, testTimeout: 30_000 } },
      { extends: true, test: { name: 'mu', include: REAL_MU, fileParallelism: false, testTimeout: 60_000, hookTimeout: 60_000 } },
    ],
  },
})
