/**
 * Export dialog: output path, quality summary and the range option.
 */

import type { JSX } from 'react';
import { useState } from 'react';

import { bridge } from '../bridge';
import {
  type RecorderProject,
  EXPORT_CODEC_LABELS,
  EXPORT_QUALITY_LABELS,
  exportBitrate,
  outputDimensions,
  canvasPixelDimensions,
} from '../../core/project';
import { formatDuration } from '../../core/primitives';

interface ExportDialogProps {
  project: RecorderProject;
  totalDuration: number;
  onCancel: () => void;
  onConfirm: (outputPath: string, range: { start: number; end: number } | null) => void;
}

export function ExportDialog({
  project,
  totalDuration,
  onCancel,
  onConfirm,
}: ExportDialogProps): JSX.Element {
  const [outputPath, setOutputPath] = useState<string | null>(null);
  const [useRange, setUseRange] = useState(false);
  const [rangeStart, setRangeStart] = useState(0);
  const [rangeEnd, setRangeEnd] = useState(totalDuration);

  const settings = project.exportSettings;
  const requested = canvasPixelDimensions(project.canvas, settings.resolution, null, null);
  const size = outputDimensions(settings, requested);
  const bitrate = exportBitrate(settings, size);
  const duration = useRange ? Math.max(rangeEnd - rangeStart, 0) : totalDuration;
  const estimatedBytes = (bitrate / 8) * duration;

  const pickPath = async (): Promise<void> => {
    const target = await bridge.saveFileDialog({
      title: '导出视频',
      defaultPath: `${project.title}.mp4`,
      filters: [{ name: 'MP4 视频', extensions: ['mp4'] }],
    });
    if (target) setOutputPath(target);
  };

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal-card modal-wide" onClick={(event) => event.stopPropagation()}>
        <h3 className="t-title">导出视频</h3>

        <div className="export-summary">
          <SummaryRow label="分辨率" value={`${size.width} × ${size.height}`} />
          <SummaryRow label="帧率" value={`${settings.frameRate} FPS`} />
          <SummaryRow label="编码" value={EXPORT_CODEC_LABELS[settings.videoCodec]} />
          <SummaryRow label="画质" value={EXPORT_QUALITY_LABELS[settings.quality]} />
          <SummaryRow label="时长" value={formatDuration(duration)} />
          <SummaryRow label="预估大小" value={`${(estimatedBytes / 1024 / 1024).toFixed(1)} MB`} />
        </div>

        <label className="checkbox">
          <input
            type="checkbox"
            checked={useRange}
            onChange={(event) => setUseRange(event.target.checked)}
          />
          <span className="t-caption">只导出片段</span>
        </label>

        {useRange && (
          <div className="row gap-8">
            <input
              className="input"
              type="number"
              min={0}
              max={totalDuration}
              step={0.1}
              value={rangeStart}
              onChange={(event) => setRangeStart(Number(event.target.value))}
            />
            <span className="t-caption">→</span>
            <input
              className="input"
              type="number"
              min={0}
              max={totalDuration}
              step={0.1}
              value={rangeEnd}
              onChange={(event) => setRangeEnd(Number(event.target.value))}
            />
            <span className="t-caption">秒</span>
          </div>
        )}

        <div className="row gap-8">
          <button className="btn btn-sm" onClick={pickPath}>
            选择保存位置
          </button>
          <span className="t-caption export-path" title={outputPath ?? ''}>
            {outputPath ?? '尚未选择'}
          </span>
        </div>

        <div className="row gap-8" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" onClick={onCancel}>
            取消
          </button>
          <button
            className="btn btn-accent"
            disabled={!outputPath}
            onClick={() => outputPath && onConfirm(outputPath, useRange ? { start: rangeStart, end: rangeEnd } : null)}
          >
            开始导出
          </button>
        </div>
      </div>
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="export-summary-row">
      <span className="t-caption">{label}</span>
      <span className="t-mono t-caption">{value}</span>
    </div>
  );
}
