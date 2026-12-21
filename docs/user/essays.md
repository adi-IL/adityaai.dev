# Essay shelf

The shelf is the markdown under `src/content/articles/`. It is not a chronological blog. Keep it small. Prefer updating an existing thesis over adding a near-duplicate.

The public URL is `/articles/<slug>` (`https://www.adityaai.dev/articles/<slug>`). The UI label is Essays.

## Forms

| Form | Meaning in this repo |
| --- | --- |
| Framework | Reusable decision model |
| Architecture | System maps and comparisons |
| Principle | Standing rule |

`featured: true` is the Home "Start here" set. Keep that list short.

## Current shelf

Thirteen files. Featured flags come from frontmatter.

| Slug | Form | Featured |
| --- | --- | --- |
| `shared-caches-beat-sandbox-walls` | Architecture | yes |
| `the-chat-template-trap` | Architecture | yes |
| `memory-stacks-for-agents` | Framework | yes |
| `inference-economics-for-agents` | Framework | yes |
| `software-3-architecting-ai` | Architecture | yes |
| `product-is-the-model` | Principle | yes |
| `the-verification-gap` | Principle | |
| `closed-loop-remediation-architecture` | Framework | |
| `sandboxing-architectures-for-agents` | Architecture | |
| `context-circuit-breakers` | Framework | |
| `mcp-security-paradox` | Framework | |
| `ai-systems-architecture-comparison` | Architecture | |
| `six-paradigm-shifts` | Architecture | |

## File format

Path: `src/content/articles/<slug>.md`

```markdown
---
form: Framework
date: 2026-08-05
topics: [agents, memory]
featured: false
---

# Title

*Optional italic lede. Used as the SEO excerpt when it is long enough.*

## Body
```

| Field | Required | Values |
| --- | --- | --- |
| `form` | Recommended | `Framework`, `Architecture`, or `Principle` (legacy alias `category`) |
| `date` | Recommended | `YYYY-MM-DD` |
| `topics` | Optional | List. Used by related-essay scoring |
| `featured` | Optional | `true` only for Start here |
| `title` / `excerpt` | Optional | Override auto extraction |
| `seoTitle` / `seoDescription` | Optional | Override prerendered `<title>` and meta description |

If neither frontmatter `date` nor `scripts/article-dates.json` has the slug, generation uses `2026-01-01`.

## Meta generation

```bash
npm run meta
```

Also runs on `npm run dev` and as `prebuild` before `npm run build`.

`scripts/generate-articles-meta.mjs`:

1. Reads every `.md` in `src/content/articles/`
2. Parses frontmatter, first heading, excerpt
3. Estimates reading time at about 220 words per minute
4. Sorts featured first, then newest `dateISO`, then alphabetical `slug`
5. Writes `scripts/articles-meta.json`

Do not hand-edit `articles-meta.json` or `public/llms.txt` for lasting changes. Edit the markdown and regenerate. `scripts/prerender.mjs` writes `llms.txt` with the full shelf. CI fails if those files drift from the committed copies.

## How the client loads it

| Data | How |
| --- | --- |
| List, cards, SEO fields | Eager import of `articles-meta.json` via `src/lib/articles.ts` |
| Full body | Lazy `import.meta.glob` of that one `.md?raw` on the detail page |

Related essays (`RelatedArticles`) score other posts by same `form` (+3), overlapping `topics` (+2 each), featured (+1), then newer date, and take three.

## Projects

Project metadata lives in `src/lib/projects.ts`: `slug`, `name`, `tagline`, `excerpt`, `category`, `status`, `year`, `stack`, `liveUrl`, `codeUrl`, `ogImage`, `accent`, `metrics`, and optional `award`. Long-form bodies live in `src/content/projects/<slug>.md`; the client loads one body lazily on the detail page via `loadProject(slug)`, while `scripts/prerender.mjs` and `lib/site-context.ts` read the markdown files at build time and for active chat context.

`scripts/prerender.mjs`, `lib/site-context.ts`, and `public/llms.txt` read `src/lib/projects.ts` automatically. The prerender step also reads each `src/content/projects/<slug>.md`. The lab guide's route and `navigateTo` allowlists derive from this registry, so a new project is navigable without editing the chat handler.

Canonical brand files for sibling sites:

1. `src/lib/projects.ts`
2. `src/components/BrandStamp.tsx`
3. `src/components/LabStrip.tsx`
4. `src/components/ProjectSignature.tsx`

## Adding an essay

1. Create `src/content/articles/your-slug.md` with frontmatter.
2. Optionally add `"your-slug": "YYYY-MM-DD"` to `scripts/article-dates.json`.
3. Run `npm run build` so both `scripts/articles-meta.json` and `public/llms.txt` regenerate.
4. Check `/articles` filters and the detail page.
5. Commit `scripts/articles-meta.json` and `public/llms.txt` with the markdown.
