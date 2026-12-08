import type { NextConfig } from 'next'

const config: NextConfig = {
  // muster opens a SQLite file with node:sqlite: it runs on the server, never in a bundle.
  serverExternalPackages: ['@openmuster/muster'],
  allowedDevOrigins: ['127.0.0.1', ...(process.env.ALLOW_HOSTS ?? '').split(',').map((name) => name.trim()).filter(Boolean)],
  devIndicators: false,
}
export default config
