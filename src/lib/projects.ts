/// <reference types="vite/client" />

export type ProjectCategory = 'Product' | 'Platform' | 'CLI';
export type ProjectStatus = 'Live' | 'Beta' | 'Alpha' | 'Sunset';

export interface ProjectMetric {
  label: string;
  value: string;
}

export interface ProjectAward {
  label: string;
  sublabel?: string;
  url: string;
}

export interface Project {
  slug: string;
  name: string;
  tagline: string;
  excerpt: string;
  category: ProjectCategory;
  status: ProjectStatus;
  year: string;
  stack: string[];
  liveUrl: string;
  codeUrl: string;
  ogImage: string;
  accent: string; // tailwind text color for the wordmark highlight
  metrics: ProjectMetric[];
  award?: ProjectAward;
}

/** Registry metadata plus the lazy-loaded long-form body. */
export interface LoadedProject extends Project {
  content: string;
}

const friday: Project = {
  slug: 'friday',
  name: 'FRIDAY',
  tagline: 'Immersive Engineering Visual Intelligence',
  excerpt:
    'Generative 3D engineering visualization engine. Turn voice commands, sketches, or prompts into interactive mechanical assemblies in real time.',
  category: 'Product',
  status: 'Live',
  year: '2026',
  stack: ['React 19', 'Three.js', 'Gemini 3.1 Pro', 'Gemini Live', 'Vercel'],
  liveUrl: 'https://friday.adityaai.dev',
  codeUrl: 'https://github.com/adi-IL/friday-visual-engine',
  ogImage: 'https://friday.adityaai.dev/og-image.png',
  accent: 'text-cyan-300',
  award: {
    label: 'Google DeepMind × Kaggle Winner',
    sublabel: 'Gemini 3 Pro Hackathon · Developer Tools',
    url: 'https://www.kaggle.com/competitions/gemini-3/writeups/new-writeup-1765520565551',
  },
  metrics: [
    { label: 'DeepMind × Kaggle', value: 'Winner' },
    { label: 'Components per scene', value: '20-30' },
    { label: 'Generation time', value: '45-60s' },
  ],
};

const sentinel: Project = {
  slug: 'sentinel',
  name: 'Sentinel',
  tagline: 'Autonomous Competitive Intelligence',
  excerpt:
    'Five Gemini agents chained in a state machine. Hunts the web, performs scored SWOT, compiles a C-level strategic brief in under a minute.',
  category: 'Platform',
  status: 'Live',
  year: '2026',
  stack: ['React 19', 'Gemini Pro Latest', 'Gemini Flash Latest', 'Google Search', 'Supabase', 'Vercel'],
  liveUrl: 'https://sentinel.adityaai.dev',
  codeUrl: 'https://github.com/adi-IL/sentinel',
  ogImage: 'https://sentinel.adityaai.dev/og-image.png',
  accent: 'text-blue-400',
  metrics: [
    { label: 'Agents in the chain', value: '5 + Chat' },
    { label: 'Scored dimensions', value: '5' },
    { label: 'Runtime per analysis', value: '~45s' },
  ],
};

const midsphere: Project = {
  slug: 'midsphere',
  name: 'MidSphere',
  tagline: 'Autonomous Context Circuit-Breaker for Data Platforms',
  excerpt:
    'Closed-loop autonomous circuit-breaker engine for enterprise catalogs. Audits schema drift and PII leaks, scores selective blast radius, and applies advisory quarantine to protect downstream AI agents.',
  category: 'Platform',
  status: 'Live',
  year: '2026',
  stack: ['Python', 'FastAPI', 'Google Antigravity SDK', 'Gemini', 'DataHub MCP', 'Cloud Run', 'React Flow'],
  liveUrl: 'https://midsphere.vercel.app',
  codeUrl: 'https://github.com/adi-IL/MidSphere',
  ogImage: 'https://midsphere.vercel.app/og-image.png',
  accent: 'text-emerald-400',
  metrics: [
    { label: 'Closed-loop stages', value: '5' },
    { label: 'Decision latency', value: '<4s' },
    { label: 'Upstream contribution', value: 'Skills #88' },
  ],
};

/** Listing metadata only - full markdown bodies are lazy-loaded per slug. */
export const projects: Project[] = [friday, sentinel, midsphere];

const contentLoaders = (() => {
  try {
    return import.meta.glob('/src/content/projects/*.md', {
      query: '?raw',
      import: 'default',
    }) as Record<string, () => Promise<string>>;
  } catch {
    return {} as Record<string, () => Promise<string>>;
  }
})();

function contentPathForSlug(slug: string): string {
  return `/src/content/projects/${slug}.md`;
}

export function getProjectBySlug(slug: string): Project | undefined {
  return projects.find((p) => p.slug === slug);
}

/** Lazy-load the full markdown body for a single project. */
export async function loadProject(slug: string): Promise<LoadedProject | null> {
  const meta = getProjectBySlug(slug);
  if (!meta) return null;

  const loader = contentLoaders[contentPathForSlug(slug)];
  if (loader) {
    try {
      return {
        ...meta,
        content: await loader(),
      };
    } catch {
      return null;
    }
  }

  if (typeof process !== 'undefined' && Boolean(process.versions?.node)) {
    try {
      const { readFile } = await import(/* @vite-ignore */ 'node:fs/promises');
      const { fileURLToPath } = await import(/* @vite-ignore */ 'node:url');
      // Keep the URL non-literal so Vite does not turn this Node-only fallback
      // into asset imports that get inlined into the client entry chunk.
      const relativePath = `../content/projects/${slug}.md`;
      const filePath = fileURLToPath(new URL(relativePath, import.meta.url));
      return {
        ...meta,
        content: await readFile(filePath, 'utf8'),
      };
    } catch {
      return null;
    }
  }

  return null;
}
