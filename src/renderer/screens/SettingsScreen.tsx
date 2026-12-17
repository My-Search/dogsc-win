/**
 * Settings screen: recording defaults, appearance and shortcuts.
 */

import type { JSX } from 'react';
import { useState } from 'react';

import type { AppSettings } from '../../shared/ipc';

interface SettingsScreenProps {
  settings: AppSettings | null;
  onSave: (settings: AppSettings) => Promise<void>;
  onBack: () => void;
}

export function SettingsScreen({ settings, onSave, onBack }: SettingsScreenProps): JSX.Element {
  const [draft, setDraft] = useState<AppSettings | null>(settings);
  const [saved, setSaved] = useState(false);

  if (!draft) {
    return (
      <div className="home scroll-y">
        <div className="empty-state">正在读取设置…</div>
      </div>
    );
  }

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]): void => {
    setDraft({ ...draft, [key]: value });
    setSaved(false);
  };

  const commit = async (): Promise<void> => {
    await onSave(draft);
    setSaved(true);
  };

  return (
    <div className="home scroll-y">
      <div className="settings-page">
        <div className="row gap-8">
          <h2 className="t-title">设置</h2>
          <span className="spacer" />
          {saved && <span className="t-caption">已保存</span>}
          <button className="btn btn-ghost btn-sm" onClick={onBack}>
            返回
          </button>
          <button className="btn btn-primary btn-sm" onClick={commit}>
            保存
          </button>
        </div>

        <section className="section">
          <div className="section-title">录制</div>
          <div className="panel">
            <div className="panel-body">
              <Row label="默认帧率">
                <div className="segmented">
                  {[30, 60].map((fps) => (
                    <button
                      key={fps}
                      data-active={draft.defaultFrameRate === fps}
                      onClick={() => update('defaultFrameRate', fps as 30 | 60)}
                    >
                      {fps} FPS
                    </button>
                  ))}
                </div>
              </Row>
              <Row label="默认画质">
                <div className="segmented">
                  {(['compact', 'high', 'maximum'] as const).map((quality) => (
                    <button
                      key={quality}
                      data-active={draft.defaultQuality === quality}
                      onClick={() => update('defaultQuality', quality)}
                    >
                      {quality === 'compact' ? '体积优先' : quality === 'high' ? '高质量' : '极致'}
                    </button>
                  ))}
                </div>
              </Row>
              <Row label="录制编码">
                <div className="segmented">
                  {(['h264', 'hevc'] as const).map((codec) => (
                    <button
                      key={codec}
                      data-active={draft.defaultCodec === codec}
                      onClick={() => update('defaultCodec', codec)}
                    >
                      {codec === 'h264' ? 'H.264' : 'HEVC'}
                    </button>
                  ))}
                </div>
              </Row>
              <Row label="录制系统声音">
                <Switch
                  on={draft.recordsSystemAudio}
                  onChange={(value) => update('recordsSystemAudio', value)}
                />
              </Row>
              <Row label="录制麦克风">
                <Switch
                  on={draft.recordsMicrophone}
                  onChange={(value) => update('recordsMicrophone', value)}
                />
              </Row>
              <Row label="录制摄像头">
                <Switch
                  on={draft.recordsCamera}
                  onChange={(value) => update('recordsCamera', value)}
                />
              </Row>
              <Row label="录制时隐藏 DogSC 窗口">
                <Switch on={draft.hidesSelf} onChange={(value) => update('hidesSelf', value)} />
              </Row>
              <Row label="开始前倒计时">
                <Switch
                  on={draft.countdownEnabled}
                  onChange={(value) => update('countdownEnabled', value)}
                />
              </Row>
              {draft.countdownEnabled && (
                <Row label="倒计时秒数">
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={10}
                    value={draft.countdownSeconds}
                    onChange={(event) =>
                      update('countdownSeconds', Math.min(Math.max(Number(event.target.value) || 3, 1), 10))
                    }
                  />
                </Row>
              )}
            </div>
          </div>
        </section>

        <section className="section">
          <div className="section-title">光标</div>
          <div className="panel">
            <div className="panel-body">
              <Row label="光标大小">
                <input
                  className="slider"
                  type="range"
                  min={0.5}
                  max={3}
                  step={0.05}
                  value={draft.cursorSize}
                  onChange={(event) => update('cursorSize', Number(event.target.value))}
                />
                <span className="t-mono t-caption">{draft.cursorSize.toFixed(2)}×</span>
              </Row>
              <Row label="点击特效">
                <Switch
                  on={draft.cursorClickEffect}
                  onChange={(value) => update('cursorClickEffect', value)}
                />
              </Row>
              <Row label="自动运镜">
                <Switch
                  on={draft.autoZoomEnabled}
                  onChange={(value) => update('autoZoomEnabled', value)}
                />
              </Row>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="section-title">保存位置</div>
          <div className="panel">
            <div className="panel-body">
              <Row label="默认保存目录">
                <input className="input input-mono" value={draft.defaultSaveDir} readOnly />
                <button
                  className="btn btn-sm"
                  onClick={async () => {
                    const dir = await window.dogsc.openDirDialog({ title: '选择默认保存目录' });
                    if (dir) update('defaultSaveDir', dir);
                  }}
                >
                  选择…
                </button>
              </Row>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }): JSX.Element {
  return (
    <div className="settings-row">
      <div className="t-label settings-row-label">{label}</div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}

function Switch({ on, onChange }: { on: boolean; onChange: (value: boolean) => void }): JSX.Element {
  return (
    <button
      className="switch"
      data-on={on}
      onClick={() => onChange(!on)}
      role="switch"
      aria-checked={on}
    />
  );
}
