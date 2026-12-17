/**
 * Build script.
 *
 * Three bundles, all esbuild:
 * - main process  → dist/main/main.js          (node, cjs)
 * - preloads      → dist/preload/*.js          (node, cjs)
 * - renderer      → dist/renderer/*.js + .html (browser, esm)
 *
 * The renderer bundles are plain ESM loaded from `file://`, so no dev server is
 * needed for production and `npm start` works offline.
 */

import { build, context } from 'esbuild';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const watch = process.argv.includes('--watch');

const shared = {
  bundle: true,
  sourcemap: true,
  logLevel: 'info',
  define: {
    'process.env.NODE_ENV': JSON.stringify(watch ? 'development' : 'production'),
  },
};

/** Main process + preloads: Node, CommonJS. */
const nodeTargets = [
  { entry: 'electron/main.ts', out: 'dist/main/main.js' },
  { entry: 'electron/preload.ts', out: 'dist/preload/preload.js' },
  { entry: 'electron/preload-recorder.ts', out: 'dist/preload/recorder.js' },
  { entry: 'electron/preload-exporter.ts', out: 'dist/preload/exporter.js' },
];

/** Renderer pages: browser, ESM. */
const rendererTargets = [
  { entry: 'src/renderer/main.tsx', out: 'dist/renderer/main.js' },
  { entry: 'src/recorder/recorder.ts', out: 'dist/renderer/recorder.js' },
  { entry: 'src/exporter/exporter.ts', out: 'dist/renderer/exporter.js' },
];

async function buildNode() {
  for (const target of nodeTargets) {
    await build({
      ...shared,
      entryPoints: [path.join(root, target.entry)],
      outfile: path.join(root, target.out),
      platform: 'node',
      format: 'cjs',
      target: 'node20',
      external: ['electron', 'uiohook-napi'],
    });
  }
}

async function buildRenderer() {
  for (const target of rendererTargets) {
    await build({
      ...shared,
      entryPoints: [path.join(root, target.entry)],
      outfile: path.join(root, target.out),
      platform: 'browser',
      format: 'esm',
      target: 'chrome120',
      jsx: 'automatic',
      loader: { '.otf': 'file', '.png': 'file' },
      assetNames: 'assets/[name]-[hash]',
    });
  }
}

/** Copies the static HTML shells and the font/icon resources. */
async function copyStatic() {
  const rendererDir = path.join(dist, 'renderer');
  await mkdir(rendererDir, { recursive: true });

  const pages = [
    { file: 'index.html', script: 'main.js', title: 'DogSC' },
    { file: 'recorder.html', script: 'recorder.js', title: 'DogSC Recorder' },
    { file: 'exporter.html', script: 'exporter.js', title: 'DogSC Exporter' },
  ];

  for (const page of pages) {
    const html = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'self' file: data: blob:; script-src 'self' 'unsafe-inline' file:; style-src 'self' 'unsafe-inline' file:; img-src 'self' data: blob: file:; media-src 'self' blob: file:; font-src 'self' file: data:; connect-src 'self' file: data: blob:"
    />
    <title>${page.title}</title>
    <link rel="stylesheet" href="./main.css" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./${page.script}"></script>
  </body>
</html>
`;
    await writeFile(path.join(rendererDir, page.file), html, 'utf8');
  }

  // Fonts and icon travel with the app so the UI never falls back to a system
  // font on a machine without Alibaba PuHui Ti installed.
  const resources = path.join(root, 'resources');
  if (existsSync(resources)) {
    await cp(resources, path.join(dist, 'resources'), { recursive: true });
  }
}

async function main() {
  if (!watch) {
    await rm(dist, { recursive: true, force: true });
  }
  await mkdir(dist, { recursive: true });
  await buildNode();
  await buildRenderer();
  await copyStatic();
  console.log('build complete →', dist);
}

await main();
