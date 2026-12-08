import { remarkMdxMermaid } from 'fumadocs-core/mdx-plugins'
import { defineConfig, defineDocs } from 'fumadocs-mdx/config'
import { DOCS_DIR, remarkParade } from './lib/markdown'

// The pages are parade's own docs, read where they live: docs/ at the repository's root, plain markdown
// that reads as files too. Each page also keeps its Markdown after our remark rules have run (links
// already pointing at site routes), so an agent can read it as text: see lib/llms.ts.
export const docs = defineDocs({
  dir: `../../${DOCS_DIR}`,
  docs: { postprocess: { includeProcessedMarkdown: true } },
})

export default defineConfig({
  mdxOptions: {
    remarkPlugins: [[remarkParade, { docsDir: DOCS_DIR }], remarkMdxMermaid],
  },
})
