/**
 * Editor screen: the docked studio layout.
 *
 *   ┌──────────────────────────────────────────────┐
 *   │ toolbar                                      │
 *   ├──────────┬───────────────────────┬───────────┤
 *   │ library  │ stage (canvas)        │ inspector │
 *   ├──────────┴───────────────────────┴───────────┤
 *   │ timeline                                     │
 *   └──────────────────────────────────────────────┘
 *
 * State lives in `useEditorState`; this file only wires the panels together.
 */

import type { JSX } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { bridge } from '../bridge';
import type { AppSettings, ExportProgress } from '../../shared/ipc';
import {
  type RecorderProject,
  type ZoomClip,
  timelineDuration,
} from '../../core/project';
import { buildZoomTrack } from '../../core/motion';
import { buildPointerTrack, prewarmSpring, type PointerEventRecord } from '../../core/pointer';
import { evaluateFrameScene, type FrameSceneInput } from '../../core/scene';
import { renderScene, type RenderSources } from '../../core/renderer';
import { sourceTimeAt } from '../../core/project';
import { formatTimecode } from '../../core/primitives';
import { InspectorPanel } from './InspectorPanel';
import { TimelinePanel } from './TimelinePanel';
import { ExportDialog } from './ExportDialog';

interface EditorScreenProps {
  dir: string;
  initialProject: RecorderProject;
  settings: AppSettings | null;
  onBack: () => void;
}

export function EditorScreen({ dir, initialProject, onBack }: EditorScreenProps): JSX.Element {
  const [project, setProject] = useState<RecorderProject>(initialProject);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [pointerEvents, setPointerEvents] = useState<PointerEventRecord[]>([]);
  const [sourceSize, setSourceSize] = useState({ width: 1920, height: 1080 });
  const [sourceDuration, setSourceDuration] = useState(0);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [showExport, setShowExport] = useState(false);
  const [dirty, setDirty] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTickRef = useRef<number>(0);

  const screenPath = useMemo(() => mediaPath(dir, project.media?.screen.relativePath), [dir, project.media]);
  const pointerPath = useMemo(
    () => mediaPath(dir, project.media?.pointerEvents?.relativePath),
    [dir, project.media],
  );

  const totalDuration = useMemo(
    () => timelineDuration(project, sourceDuration),
    [project, sourceDuration],
  );

  // --- load media metadata -------------------------------------------------
  useEffect(() => {
    if (!screenPath) return;
    const video = videoRef.current;
    if (!video) return;
    video.src = `file:///${screenPath.replace(/\\/g, '/')}`;
    const onMeta = () => {
      setSourceSize({ width: video.videoWidth, height: video.videoHeight });
      setSourceDuration(Number.isFinite(video.duration) ? video.duration : 0);
    };
    video.addEventListener('loadedmetadata', onMeta);
    return () => video.removeEventListener('loadedmetadata', onMeta);
  }, [screenPath]);

  useEffect(() => {
    if (!pointerPath) return;
    void (async () => {
      try {
        const response = await fetch(`file:///${pointerPath.replace(/\\/g, '/')}`);
        if (!response.ok) return;
        setPointerEvents((await response.json()) as PointerEventRecord[]);
      } catch {
        /* a project without a pointer track is still editable */
      }
    })();
  }, [pointerPath]);

  // --- derived tracks ------------------------------------------------------
  const zoomTrack = useMemo(() => buildZoomTrack(project.timeline.zoomClips), [project.timeline.zoomClips]);
  const pointerTrack = useMemo(
    () => prewarmSpring(buildPointerTrack(pointerEvents), project.motion),
    [pointerEvents, project.motion],
  );

  const sceneInputBase = useMemo<Omit<FrameSceneInput, 'time'>>(
    () => ({
      project,
      sourcePixelSize: sourceSize,
      sourceAspectRatio: sourceSize.width / Math.max(sourceSize.height, 1),
      zoomTrack,
      pointerTrack,
    }),
    [project, sourceSize, zoomTrack, pointerTrack],
  );

  // --- preview render ------------------------------------------------------
  const drawFrame = useCallback(
    (outputTime: number) => {
      const canvas = canvasRef.current;
      const video = videoRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const scene = evaluateFrameScene({ ...sceneInputBase, time: outputTime });
      if (canvas.width !== scene.size.width || canvas.height !== scene.size.height) {
        canvas.width = scene.size.width;
        canvas.height = scene.size.height;
      }
      const sources: RenderSources = {
        screen: video && video.readyState >= 2 ? video : null,
        camera: null,
        stickers: new Map(),
        videos: new Map(),
        cursors: new Map(),
      };
      renderScene(ctx, scene, sources);
    },
    [sceneInputBase],
  );

  // Redraw whenever the scene inputs or the playhead change.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const { sourceTime } = sourceTimeAt(project, time, sourceDuration);
    if (Math.abs(video.currentTime - sourceTime) > 0.02) {
      video.currentTime = sourceTime;
    }
    drawFrame(time);
  }, [time, project, sourceDuration, drawFrame]);

  // --- playback loop -------------------------------------------------------
  useEffect(() => {
    if (!playing) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      return;
    }
    lastTickRef.current = performance.now();
    const tick = (now: number) => {
      const delta = (now - lastTickRef.current) / 1000;
      lastTickRef.current = now;
      setTime((current) => {
        const next = current + delta;
        if (next >= totalDuration) {
          setPlaying(false);
          return totalDuration;
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [playing, totalDuration]);

  // --- mutations -----------------------------------------------------------
  const updateProject = useCallback((mutate: (draft: RecorderProject) => void) => {
    setProject((current) => {
      const next = structuredClone(current) as RecorderProject;
      mutate(next);
      return next;
    });
    setDirty(true);
  }, []);

  const save = useCallback(async () => {
    await bridge.projectSave(dir, project);
    setDirty(false);
  }, [dir, project]);

  // --- export --------------------------------------------------------------
  const startExport = useCallback(
    async (outputPath: string, range: { start: number; end: number } | null) => {
      setShowExport(false);
      setExportProgress({ phase: 'preparing', progress: 0, framesRendered: 0, totalFrames: 0 });
      const off = bridge.onExportProgress((progress) => {
        setExportProgress(progress);
        if (progress.phase === 'done' || progress.phase === 'error' || progress.phase === 'cancelled') {
          off();
        }
      });
      await bridge.exportStart({
        project,
        screenPath: screenPath ?? '',
        cameraPath: mediaPath(dir, project.media?.camera?.relativePath),
        microphonePath: mediaPath(dir, project.media?.microphone?.relativePath),
        pointerPath,
        sourceDuration,
        sourceWidth: sourceSize.width,
        sourceHeight: sourceSize.height,
        outputPath,
        range,
      });
    },
    [project, screenPath, pointerPath, dir, sourceDuration, sourceSize],
  );

  const selectedClip = useMemo(() => {
    if (!selectedClipId) return null;
    return project.timeline.zoomClips.find((clip) => clip.id === selectedClipId) ?? null;
  }, [project.timeline.zoomClips, selectedClipId]);

  const addZoomAtPlayhead = useCallback(() => {
    const clip: ZoomClip = {
      id: crypto.randomUUID(),
      startTime: time,
      endTime: Math.min(time + 3, Math.max(totalDuration, time + 1)),
      scale: project.motion.defaultZoomScale ?? 1.6,
      focus: { x: 0.5, y: 0.5 },
      origin: 'manual',
      paceMode: 'hold',
      easing: project.motion.defaultZoomEasing,
      customCurve: { x1: 0.65, y1: 0, x2: 0.35, y2: 1 },
      enterDuration: project.motion.defaultZoomTransitionDuration,
      exitDuration: project.motion.defaultZoomTransitionDuration,
      enterProgressOffset: 0,
      exitProgressOffset: 0,
      preferredEnterDuration: null,
      preferredExitDuration: null,
    };
    updateProject((draft) => {
      draft.timeline.zoomClips.push(clip);
    });
    setSelectedClipId(clip.id);
  }, [time, totalDuration, project.motion, updateProject]);

  return (
    <div className="editor">
      <div className="editor-toolbar">
        <button className="btn btn-ghost btn-sm" onClick={onBack}>
          ← 返回
        </button>
        <input
          className="input editor-title-input"
          value={project.title}
          onChange={(event) =>
            updateProject((draft) => {
              draft.title = event.target.value;
            })
          }
        />
        <span className="spacer" />
        {dirty && <span className="t-caption">未保存</span>}
        <button className="btn btn-sm" onClick={save} disabled={!dirty}>
          保存
        </button>
        <button className="btn btn-accent btn-sm" onClick={() => setShowExport(true)}>
          导出
        </button>
      </div>

      <div className="editor-body">
        <aside className="editor-library">
          <div className="panel-header">素材</div>
          <div className="panel-body scroll-y">
            <div className="t-caption">录制文件</div>
            <div className="library-item">{project.media?.screen.relativePath ?? '未关联录制'}</div>
            <div className="t-caption" style={{ marginTop: 12 }}>
              画布
            </div>
            <div className="t-mono t-caption">
              {sourceSize.width} × {sourceSize.height}
            </div>
          </div>
        </aside>

        <main className="editor-stage">
          <div className="stage-viewport">
            <div className="stage-canvas-wrap">
              <canvas ref={canvasRef} className="stage-canvas" />
            </div>
          </div>
          <div className="stage-transport">
            <button className="btn btn-ghost btn-icon" onClick={() => setTime(0)} title="回到开头">
              ⏮
            </button>
            <button
              className="btn btn-primary btn-icon"
              onClick={() => setPlaying((value) => !value)}
              title={playing ? '暂停' : '播放'}
            >
              {playing ? '⏸' : '▶'}
            </button>
            <span className="t-mono t-caption">
              {formatTimecode(time, project.exportSettings.frameRate)} /{' '}
              {formatTimecode(totalDuration, project.exportSettings.frameRate)}
            </span>
            <span className="spacer" />
            <button className="btn btn-sm" onClick={addZoomAtPlayhead}>
              + 运镜
            </button>
          </div>
        </main>

        <aside className="editor-inspector">
          <InspectorPanel
            project={project}
            selectedClip={selectedClip}
            onUpdate={updateProject}
            onSelectClip={setSelectedClipId}
          />
        </aside>
      </div>

      <div className="editor-timeline">
        <TimelinePanel
          project={project}
          time={time}
          totalDuration={totalDuration}
          selectedClipId={selectedClipId}
          onSeek={setTime}
          onSelectClip={setSelectedClipId}
          onUpdate={updateProject}
        />
      </div>

      <video ref={videoRef} style={{ display: 'none' }} muted preload="auto" />

      {showExport && (
        <ExportDialog
          project={project}
          totalDuration={totalDuration}
          onCancel={() => setShowExport(false)}
          onConfirm={startExport}
        />
      )}

      {exportProgress && exportProgress.phase !== 'done' && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3 className="t-title">正在导出</h3>
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{ width: `${Math.round(exportProgress.progress * 100)}%` }}
              />
            </div>
            <p className="t-caption">
              {exportProgress.framesRendered} / {exportProgress.totalFrames} 帧
              {exportProgress.message ? ` · ${exportProgress.message}` : ''}
            </p>
            <div className="row gap-8" style={{ justifyContent: 'flex-end' }}>
              <button className="btn btn-danger" onClick={() => void bridge.exportCancel()}>
                取消导出
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Resolves a project-relative media path to an absolute one. */
function mediaPath(dir: string, relative: string | undefined): string | null {
  if (!relative) return null;
  const normalized = relative.replace(/\\/g, '/');
  return `${dir.replace(/\\/g, '/')}/${normalized}`;
}
