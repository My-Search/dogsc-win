/**
 * Project folder layout and persistence.
 *
 * A project is a directory:
 *
 *   <title>/
 *     project.json          persisted RecorderProject
 *     media/screen.mp4      recorded screen (or imported video)
 *     media/camera.mp4      optional camera track
 *     media/microphone.wav  optional microphone track
 *     media/pointer.json    pointer event track
 *     media/<assets…>       stickers / imported media
 *     poster.jpg            library thumbnail
 *
 * Media is referenced by project-relative path so a project folder can be
 * moved or copied without breaking.
 */

import { app } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';

import type { ProjectSummary } from '../src/shared/ipc';
import { type RecorderProject, createProject, timelineDuration } from '../src/core/project';

export const PROJECT_FILE = 'project.json';
export const MEDIA_DIR = 'media';
export const POSTER_FILE = 'poster.jpg';

export function projectsRoot(): string {
  return path.join(app.getPath('videos'), 'DogSC');
}

/** Filesystem-safe folder name from a project title. */
export function sanitizeTitle(title: string): string {
  const cleaned = title
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 80) : '未命名录制';
}

/** Allocates a unique project directory for `title`. */
export async function allocateProjectDir(title: string, root = projectsRoot()): Promise<string> {
  await fs.mkdir(root, { recursive: true });
  const base = sanitizeTitle(title);
  let candidate = path.join(root, base);
  let counter = 2;
  while (existsSync(candidate)) {
    candidate = path.join(root, `${base} ${counter}`);
    counter += 1;
  }
  await fs.mkdir(path.join(candidate, MEDIA_DIR), { recursive: true });
  return candidate;
}

export async function writeProject(dir: string, project: RecorderProject): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  await fs.mkdir(path.join(dir, MEDIA_DIR), { recursive: true });
  const payload = JSON.stringify(project, null, 2);
  // Write to a temp file then rename so a crash cannot truncate the project.
  const target = path.join(dir, PROJECT_FILE);
  const temp = `${target}.tmp`;
  await fs.writeFile(temp, payload, 'utf8');
  await fs.rename(temp, target);
}

export async function readProject(dir: string): Promise<RecorderProject | null> {
  try {
    const raw = await fs.readFile(path.join(dir, PROJECT_FILE), 'utf8');
    return JSON.parse(raw) as RecorderProject;
  } catch {
    return null;
  }
}

export async function deleteProject(dir: string): Promise<void> {
  await fs.rm(dir, { recursive: true, force: true });
}

/** Lists every project folder under the projects root, newest first. */
export async function listProjects(root = projectsRoot()): Promise<ProjectSummary[]> {
  let entries: string[];
  try {
    entries = await fs.readdir(root);
  } catch {
    return [];
  }

  const summaries: ProjectSummary[] = [];
  for (const entry of entries) {
    const dir = path.join(root, entry);
    const project = await readProject(dir);
    if (!project) continue;
    let updatedAt = project.createdAt;
    try {
      const stat = await fs.stat(path.join(dir, PROJECT_FILE));
      updatedAt = stat.mtime.toISOString();
    } catch {
      /* keep createdAt */
    }
    const posterPath = path.join(dir, POSTER_FILE);
    summaries.push({
      dir,
      title: project.title,
      createdAt: project.createdAt,
      updatedAt,
      duration: timelineDuration(project, project.media?.screen.sourceEndTime ?? 0),
      posterPath: existsSync(posterPath) ? posterPath : null,
      width: 0,
      height: 0,
    });
  }
  summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return summaries;
}

/** Creates a fresh project folder and returns both the dir and the project. */
export async function createProjectFolder(
  title: string,
  root = projectsRoot(),
): Promise<{ dir: string; project: RecorderProject }> {
  const dir = await allocateProjectDir(title, root);
  const project = createProject(title);
  await writeProject(dir, project);
  return { dir, project };
}
