/**
 * Inspector: edits the selected clip, or the project defaults when nothing is
 * selected. Sections mirror the macOS inspector (画布 / 摄像头 / 光标 / 运镜).
 */

import type { JSX } from 'react';
import { useState } from 'react';

import {
  type RecorderProject,
  type ZoomClip,
  ASPECT_RATIO_LABELS,
  CANVAS_ASPECT_RATIOS,
  CANVAS_RESOLUTIONS,
  RESOLUTION_LABELS,
  EXPORT_CODEC_LABELS,
  EXPORT_QUALITY_LABELS,
  SCREEN_MOTION_LABELS,
  CURSOR_MOTION_LABELS,
  ZOOM_EASING_LABELS,
  PACE_MODE_LABELS,
  type CanvasAspectRatio,
  type CanvasResolution,
  type ExportVideoCodec,
  type ExportQuality,
  type ScreenMotionStyle,
  type CursorMotionStyle,
  type ZoomEasingPreset,
  type MotionPaceMode,
} from '../../core/project';

interface InspectorPanelProps {
  project: RecorderProject;
  selectedClip: ZoomClip | null;
  onUpdate: (mutate: (draft: RecorderProject) => void) => void;
  onSelectClip: (id: string | null) => void;
}

type Tab = 'canvas' | 'motion' | 'export';

export function InspectorPanel({
  project,
  selectedClip,
  onUpdate,
  onSelectClip,
}: InspectorPanelProps): JSX.Element {
  const [tab, setTab] = useState<Tab>('canvas');

  return (
    <div className="inspector">
      <div className="panel-header">
        <div className="segmented">
          {(
            [
              ['canvas', '画布'],
              ['motion', '运镜'],
              ['export', '导出'],
            ] as [Tab, string][]
          ).map(([key, label]) => (
            <button key={key} data-active={tab === key} onClick={() => setTab(key)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="panel-body scroll-y">
        {tab === 'canvas' && <CanvasSection project={project} onUpdate={onUpdate} />}
        {tab === 'motion' && (
          <MotionSection
            project={project}
            selectedClip={selectedClip}
            onUpdate={onUpdate}
            onSelectClip={onSelectClip}
          />
        )}
        {tab === 'export' && <ExportSection project={project} onUpdate={onUpdate} />}
      </div>
    </div>
  );
}

function CanvasSection({
  project,
  onUpdate,
}: {
  project: RecorderProject;
  onUpdate: InspectorPanelProps['onUpdate'];
}): JSX.Element {
  const canvas = project.canvas;
  return (
    <>
      <Field label="画面比例">
        <select
          className="select"
          value={canvas.aspectRatio}
          onChange={(event) =>
            onUpdate((draft) => {
              draft.canvas.aspectRatio = event.target.value as CanvasAspectRatio;
            })
          }
        >
          {CANVAS_ASPECT_RATIOS.map((ratio) => (
            <option key={ratio} value={ratio}>
              {ASPECT_RATIO_LABELS[ratio]}
            </option>
          ))}
        </select>
      </Field>

      <Field label="留白">
        <input
          className="slider"
          type="range"
          min={0}
          max={0.3}
          step={0.005}
          value={canvas.padding}
          onChange={(event) =>
            onUpdate((draft) => {
              draft.canvas.padding = Number(event.target.value);
            })
          }
        />
        <span className="t-mono t-caption">{Math.round(canvas.padding * 100)}%</span>
      </Field>

      <Field label="圆角">
        <input
          className="slider"
          type="range"
          min={0}
          max={80}
          step={1}
          value={canvas.cornerRadius}
          onChange={(event) =>
            onUpdate((draft) => {
              draft.canvas.cornerRadius = Number(event.target.value);
            })
          }
        />
        <span className="t-mono t-caption">{Math.round(canvas.cornerRadius)}</span>
      </Field>

      <Field label="阴影">
        <input
          className="slider"
          type="range"
          min={0}
          max={1}
          step={0.02}
          value={canvas.shadowStrength}
          onChange={(event) =>
            onUpdate((draft) => {
              draft.canvas.shadowStrength = Number(event.target.value);
            })
          }
        />
        <span className="t-mono t-caption">{canvas.shadowStrength.toFixed(2)}</span>
      </Field>

      <Field label="背景">
        <select
          className="select"
          value={canvas.background.kind}
          onChange={(event) =>
            onUpdate((draft) => {
              draft.canvas.background.kind = event.target.value as typeof canvas.background.kind;
            })
          }
        >
          <option value="solid">纯色</option>
          <option value="gradient">渐变</option>
          <option value="wallpaper">壁纸</option>
          <option value="pattern">图案</option>
          <option value="dynamic">动态</option>
          <option value="blurredScreen">屏幕模糊</option>
        </select>
      </Field>

      <Field label="摄像头">
        <button
          className="switch"
          data-on={!project.camera.isHidden}
          onClick={() =>
            onUpdate((draft) => {
              draft.camera.isHidden = !draft.camera.isHidden;
            })
          }
        />
      </Field>
    </>
  );
}

function MotionSection({
  project,
  selectedClip,
  onUpdate,
  onSelectClip,
}: {
  project: RecorderProject;
  selectedClip: ZoomClip | null;
  onUpdate: InspectorPanelProps['onUpdate'];
  onSelectClip: InspectorPanelProps['onSelectClip'];
}): JSX.Element {
  return (
    <>
      <Field label="屏幕动效">
        <select
          className="select"
          value={project.motion.screen}
          onChange={(event) =>
            onUpdate((draft) => {
              draft.motion.screen = event.target.value as ScreenMotionStyle;
            })
          }
        >
          {(Object.keys(SCREEN_MOTION_LABELS) as ScreenMotionStyle[]).map((key) => (
            <option key={key} value={key}>
              {SCREEN_MOTION_LABELS[key]}
            </option>
          ))}
        </select>
      </Field>

      <Field label="光标动效">
        <select
          className="select"
          value={project.motion.cursor}
          onChange={(event) =>
            onUpdate((draft) => {
              draft.motion.cursor = event.target.value as CursorMotionStyle;
            })
          }
        >
          {(Object.keys(CURSOR_MOTION_LABELS) as CursorMotionStyle[]).map((key) => (
            <option key={key} value={key}>
              {CURSOR_MOTION_LABELS[key]}
            </option>
          ))}
        </select>
      </Field>

      <Field label="默认缩放">
        <input
          className="slider"
          type="range"
          min={1}
          max={3}
          step={0.05}
          value={project.motion.defaultZoomScale ?? 1.6}
          onChange={(event) =>
            onUpdate((draft) => {
              draft.motion.defaultZoomScale = Number(event.target.value);
            })
          }
        />
        <span className="t-mono t-caption">{(project.motion.defaultZoomScale ?? 1.6).toFixed(2)}×</span>
      </Field>

      <div className="section-title" style={{ marginTop: 16 }}>
        运镜片段
      </div>
      {project.timeline.zoomClips.length === 0 ? (
        <p className="t-caption">还没有运镜片段。在时间线上点「+ 运镜」添加。</p>
      ) : (
        <div className="clip-list">
          {project.timeline.zoomClips.map((clip) => (
            <button
              key={clip.id}
              className="clip-row"
              data-selected={selectedClip?.id === clip.id}
              onClick={() => onSelectClip(clip.id)}
            >
              <span className="t-mono t-caption">
                {clip.startTime.toFixed(1)}s – {clip.endTime.toFixed(1)}s
              </span>
              <span className="t-caption">{clip.scale.toFixed(2)}×</span>
            </button>
          ))}
        </div>
      )}

      {selectedClip && (
        <>
          <Field label="缩放">
            <input
              className="slider"
              type="range"
              min={1}
              max={4}
              step={0.05}
              value={selectedClip.scale}
              onChange={(event) =>
                onUpdate((draft) => {
                  const clip = draft.timeline.zoomClips.find((c) => c.id === selectedClip.id);
                  if (clip) clip.scale = Number(event.target.value);
                })
              }
            />
            <span className="t-mono t-caption">{selectedClip.scale.toFixed(2)}×</span>
          </Field>

          <Field label="节奏">
            <select
              className="select"
              value={selectedClip.paceMode}
              onChange={(event) =>
                onUpdate((draft) => {
                  const clip = draft.timeline.zoomClips.find((c) => c.id === selectedClip.id);
                  if (clip) clip.paceMode = event.target.value as MotionPaceMode;
                })
              }
            >
              {(Object.keys(PACE_MODE_LABELS) as MotionPaceMode[]).map((key) => (
                <option key={key} value={key}>
                  {PACE_MODE_LABELS[key]}
                </option>
              ))}
            </select>
          </Field>

          <Field label="缓动">
            <select
              className="select"
              value={selectedClip.easing}
              onChange={(event) =>
                onUpdate((draft) => {
                  const clip = draft.timeline.zoomClips.find((c) => c.id === selectedClip.id);
                  if (clip) clip.easing = event.target.value as ZoomEasingPreset;
                })
              }
            >
              {(Object.keys(ZOOM_EASING_LABELS) as ZoomEasingPreset[]).map((key) => (
                <option key={key} value={key}>
                  {ZOOM_EASING_LABELS[key]}
                </option>
              ))}
            </select>
          </Field>

          <button
            className="btn btn-danger btn-sm"
            onClick={() => {
              onUpdate((draft) => {
                draft.timeline.zoomClips = draft.timeline.zoomClips.filter(
                  (c) => c.id !== selectedClip.id,
                );
              });
              onSelectClip(null);
            }}
          >
            删除片段
          </button>
        </>
      )}
    </>
  );
}

function ExportSection({
  project,
  onUpdate,
}: {
  project: RecorderProject;
  onUpdate: InspectorPanelProps['onUpdate'];
}): JSX.Element {
  const settings = project.exportSettings;
  return (
    <>
      <Field label="帧率">
        <div className="segmented">
          {[30, 60].map((fps) => (
            <button
              key={fps}
              data-active={settings.frameRate === fps}
              onClick={() =>
                onUpdate((draft) => {
                  draft.exportSettings.frameRate = fps as 30 | 60;
                })
              }
            >
              {fps} FPS
            </button>
          ))}
        </div>
      </Field>

      <Field label="分辨率">
        <select
          className="select"
          value={settings.resolution}
          onChange={(event) =>
            onUpdate((draft) => {
              draft.exportSettings.resolution = event.target.value as CanvasResolution;
            })
          }
        >
          {CANVAS_RESOLUTIONS.map((resolution) => (
            <option key={resolution} value={resolution}>
              {RESOLUTION_LABELS[resolution]}
            </option>
          ))}
        </select>
      </Field>

      <Field label="编码">
        <select
          className="select"
          value={settings.videoCodec}
          onChange={(event) =>
            onUpdate((draft) => {
              draft.exportSettings.videoCodec = event.target.value as ExportVideoCodec;
            })
          }
        >
          {(Object.keys(EXPORT_CODEC_LABELS) as ExportVideoCodec[]).map((key) => (
            <option key={key} value={key}>
              {EXPORT_CODEC_LABELS[key]}
            </option>
          ))}
        </select>
      </Field>

      <Field label="质量">
        <select
          className="select"
          value={settings.quality}
          onChange={(event) =>
            onUpdate((draft) => {
              draft.exportSettings.quality = event.target.value as ExportQuality;
            })
          }
        >
          {(Object.keys(EXPORT_QUALITY_LABELS) as ExportQuality[]).map((key) => (
            <option key={key} value={key}>
              {EXPORT_QUALITY_LABELS[key]}
            </option>
          ))}
        </select>
      </Field>
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }): JSX.Element {
  return (
    <div className="field">
      <div className="field-label t-caption">{label}</div>
      <div className="field-control">{children}</div>
    </div>
  );
}
