/**
 * Recording overlay: the floating bar shown while a recording is running.
 * It stays on top of everything (the main window is hidden when `hidesSelf`).
 */

import type { JSX } from 'react';
import type { RecordingProgress } from '../../shared/ipc';
import { formatTimecode } from '../../core/primitives';

interface RecorderOverlayProps {
  progress: RecordingProgress;
  onStop: () => void;
  onCancel: () => void;
}

export function RecorderOverlay({ progress, onStop, onCancel }: RecorderOverlayProps): JSX.Element {
  const isCountdown = progress.phase === 'countdown';
  const isFinalizing = progress.phase === 'finalizing';

  return (
    <div className="recorder-overlay">
      <div className="recorder-bar">
        {isCountdown ? (
          <>
            <div className="recorder-countdown">{Math.ceil(progress.countdown)}</div>
            <div className="t-caption">即将开始录制</div>
          </>
        ) : (
          <>
            <span className="rec-dot" data-recording={progress.phase === 'recording'} />
            <span className="t-mono recorder-time">{formatTimecode(progress.elapsed, 60)}</span>
            <span className="t-caption recorder-meta">
              {isFinalizing ? '正在保存…' : `${formatBytes(progress.bytes)}`}
            </span>
            {progress.droppedFrames > 0 && (
              <span className="badge badge-accent">丢帧 {progress.droppedFrames}</span>
            )}
            <span className="spacer" />
            <button className="btn btn-sm" onClick={onCancel} disabled={isFinalizing}>
              取消
            </button>
            <button className="btn btn-accent btn-sm" onClick={onStop} disabled={isFinalizing}>
              停止录制
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value >= 100 || exponent === 0 ? Math.round(value) : value.toFixed(1)} ${units[exponent]}`;
}
