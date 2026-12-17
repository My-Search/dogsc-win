/**
 * Timeline: ruler, playhead, zoom clips and the source track.
 *
 * The timeline is drawn with DOM elements rather than a canvas so clips stay
 * keyboard-focusable and accessible. Zoom is a simple pixels-per-second scale
 * with a slider; clip drag/trim is handled with pointer events.
 */

import type { JSX } from 'react';
import { useCallback, useMemo, useRef, useState } from 'react';

import { type RecorderProject, type ZoomClip } from '../../core/project';
import { formatTimecode } from '../../core/primitives';

interface TimelinePanelProps {
  project: RecorderProject;
  time: number;
  totalDuration: number;
  selectedClipId: string | null;
  onSeek: (time: number) => void;
  onSelectClip: (id: string | null) => void;
  onUpdate: (mutate: (draft: RecorderProject) => void) => void;
}

const MIN_PIXELS_PER_SECOND = 8;
const MAX_PIXELS_PER_SECOND = 400;

export function TimelinePanel({
  project,
  time,
  totalDuration,
  selectedClipId,
  onSeek,
  onSelectClip,
  onUpdate,
}: TimelinePanelProps): JSX.Element {
  const [pixelsPerSecond, setPixelsPerSecond] = useState(60);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ clipId: string; mode: 'move' | 'trimStart' | 'trimEnd'; startX: number; original: ZoomClip } | null>(null);

  const duration = Math.max(totalDuration, 1);
  const trackWidth = Math.max(duration * pixelsPerSecond, 320);

  const ticks = useMemo(() => {
    const step = pixelsPerSecond >= 120 ? 0.5 : pixelsPerSecond >= 40 ? 1 : 5;
    const result: number[] = [];
    for (let t = 0; t <= duration + 0.001; t += step) result.push(Number(t.toFixed(3)));
    return result;
  }, [duration, pixelsPerSecond]);

  const seekFromEvent = useCallback(
    (clientX: number) => {
      const track = trackRef.current;
      if (!track) return;
      const rect = track.getBoundingClientRect();
      const x = clientX - rect.left + track.scrollLeft;
      onSeek(Math.min(Math.max(x / pixelsPerSecond, 0), duration));
    },
    [duration, onSeek, pixelsPerSecond],
  );

  const beginDrag = useCallback(
    (event: React.PointerEvent, clip: ZoomClip, mode: 'move' | 'trimStart' | 'trimEnd') => {
      event.stopPropagation();
      (event.target as Element).setPointerCapture(event.pointerId);
      dragRef.current = { clipId: clip.id, mode, startX: event.clientX, original: { ...clip } };
      onSelectClip(clip.id);
    },
    [onSelectClip],
  );

  const onPointerMove = useCallback(
    (event: React.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const deltaSeconds = (event.clientX - drag.startX) / pixelsPerSecond;
      onUpdate((draft) => {
        const clip = draft.timeline.zoomClips.find((c) => c.id === drag.clipId);
        if (!clip) return;
        const original = drag.original;
        if (drag.mode === 'move') {
          const span = original.endTime - original.startTime;
          const start = Math.max(original.startTime + deltaSeconds, 0);
          clip.startTime = start;
          clip.endTime = start + span;
        } else if (drag.mode === 'trimStart') {
          clip.startTime = Math.min(
            Math.max(original.startTime + deltaSeconds, 0),
            original.endTime - 0.2,
          );
        } else {
          clip.endTime = Math.max(original.endTime + deltaSeconds, original.startTime + 0.2);
        }
      });
    },
    [onUpdate, pixelsPerSecond],
  );

  const endDrag = useCallback(() => {
    dragRef.current = null;
  }, []);

  return (
    <div className="timeline">
      <div className="timeline-toolbar">
        <span className="t-label">时间线</span>
        <span className="t-mono t-caption">
          {formatTimecode(time, project.exportSettings.frameRate)} /{' '}
          {formatTimecode(duration, project.exportSettings.frameRate)}
        </span>
        <span className="spacer" />
        <span className="t-caption">缩放</span>
        <input
          className="slider timeline-zoom"
          type="range"
          min={MIN_PIXELS_PER_SECOND}
          max={MAX_PIXELS_PER_SECOND}
          step={1}
          value={pixelsPerSecond}
          onChange={(event) => setPixelsPerSecond(Number(event.target.value))}
        />
      </div>

      <div className="timeline-scroll" ref={trackRef}>
        <div
          className="timeline-content"
          style={{ width: trackWidth }}
          onPointerDown={(event) => seekFromEvent(event.clientX)}
        >
          <div className="timeline-ruler">
            {ticks.map((tick) => (
              <div
                key={tick}
                className="timeline-tick"
                style={{ left: tick * pixelsPerSecond }}
              >
                <span className="t-micro t-caption">{tick.toFixed(tick % 1 === 0 ? 0 : 1)}s</span>
              </div>
            ))}
          </div>

          <div className="timeline-track" data-track="zoom">
            {project.timeline.zoomClips.map((clip) => (
              <div
                key={clip.id}
                className="timeline-clip"
                data-selected={clip.id === selectedClipId}
                style={{
                  left: clip.startTime * pixelsPerSecond,
                  width: Math.max((clip.endTime - clip.startTime) * pixelsPerSecond, 12),
                }}
                onPointerDown={(event) => beginDrag(event, clip, 'move')}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
              >
                <span
                  className="timeline-handle timeline-handle-start"
                  onPointerDown={(event) => beginDrag(event, clip, 'trimStart')}
                />
                <span className="t-micro timeline-clip-label">{clip.scale.toFixed(2)}×</span>
                <span
                  className="timeline-handle timeline-handle-end"
                  onPointerDown={(event) => beginDrag(event, clip, 'trimEnd')}
                />
              </div>
            ))}
          </div>

          <div className="timeline-track" data-track="source">
            <div
              className="timeline-clip timeline-clip-source"
              style={{ left: 0, width: Math.max(duration * pixelsPerSecond, 12) }}
            >
              <span className="t-micro timeline-clip-label">录制</span>
            </div>
          </div>

          <div
            className="timeline-playhead"
            style={{ left: time * pixelsPerSecond }}
            onPointerDown={(event) => {
              event.stopPropagation();
              const move = (moveEvent: PointerEvent) => seekFromEvent(moveEvent.clientX);
              const up = () => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up);
            }}
          />
        </div>
      </div>
    </div>
  );
}
