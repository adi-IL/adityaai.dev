import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { getProjectBySlug, loadProject, projects } from '../src/lib/projects.ts';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('project bodies stay out of the registry', () => {
  it('keeps listing metadata free of long-form content', () => {
    for (const project of projects) {
      assert.equal('content' in project, false, `${project.slug} embeds markdown`);
    }
  });

  it('lazy-loads each body from src/content/projects via the Node fallback', async () => {
    for (const project of projects) {
      const loaded = await loadProject(project.slug);
      assert.ok(loaded, `missing body for ${project.slug}`);
      assert.match(loaded.content, /^## Overview/m);
      assert.ok(loaded.content.length > 1000, `short body for ${project.slug}`);
    }
  });

  it('returns null for an unknown slug', async () => {
    assert.equal(await loadProject('not-a-project'), null);
    assert.equal(getProjectBySlug('not-a-project'), undefined);
  });
});

describe('home backdrop stays off the Three.js path', () => {
  it('renders CSS only and keeps three/vanta out of the dependency tree', () => {
    const app = read('src/App.tsx');
    assert.doesNotMatch(app, /from ['"](?:three|vanta)/);
    assert.doesNotMatch(app, /AtmosphericBackground|NetworkBackground/);

    const pkg = JSON.parse(read('package.json')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    for (const dep of ['three', 'vanta', '@types/three']) {
      assert.equal(pkg.dependencies?.[dep], undefined, `${dep} in dependencies`);
      assert.equal(pkg.devDependencies?.[dep], undefined, `${dep} in devDependencies`);
    }
  });
});

describe('portraits ship from the site', () => {
  const files = [
    'src/pages/Home.tsx',
    'src/components/Footer.tsx',
    'src/pages/ArticleDetail.tsx',
    'src/pages/ProjectDetail.tsx',
  ];

  it('ships public/assets/aditya-gaurav.webp on disk', () => {
    assert.equal(existsSync(new URL('../public/assets/aditya-gaurav.webp', import.meta.url)), true);
  });

  for (const file of files) {
    it(`${file} uses the local portrait`, () => {
      const source = read(file);
      assert.match(source, /src="\/assets\/aditya-gaurav\.webp"/);
      assert.doesNotMatch(source, /res\.cloudinary\.com[^"]*Screenshot_2026-01-198/);
    });
  }
});
