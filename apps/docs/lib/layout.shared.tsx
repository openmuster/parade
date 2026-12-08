import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared'
import { Logo } from '@/components/logo'

/** Where the site is served: links to a page (the page menu's, and the metadata's) name it. `SITE_URL` overrides it. */
export const SITE = process.env.SITE_URL ?? 'https://parade.openmuster.ai'

export function baseOptions(): BaseLayoutProps {
  return {
    nav: { title: <Logo /> },
    // One theme, so nothing to switch.
    themeSwitch: { enabled: false },
    // Docs and Guides are the page tree itself inside the docs, so the sidebar doesn't list them twice.
    links: [
      { text: 'Docs', url: '/docs', active: 'nested-url', on: 'nav' },
      { text: 'Guides', url: '/docs/guides/a-server', active: 'nested-url', on: 'nav' },
      { text: 'muster', url: 'https://openmuster.ai', on: 'nav' },
    ],
  }
}
