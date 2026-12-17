/**
 * App shell: routes between the library (home), the recorder, the editor and
 * the settings page. Navigation is a tiny state machine — no router dependency,
 * because the app has exactly four screens and no deep links.
 */

import type { JSX } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { bridge } from './bridge';
import { HomeScreen } from './screens/HomeScreen';
import { EditorScreen } from './screens/EditorScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { RecorderOverlay } from './screens/RecorderOverlay';
import type { AppSettings, ProjectSummary, RecordingProgress } from '../shared/ipc';
import { type RecorderProject, createProject as newProject } from '../core/project';

export type Route =
  | { name: 'home' }
  | { name: 'editor'; dir: string; project: RecorderProject }
  | { name: 'settings' };

export function App(): JSX.Element {
  const [route, setRoute] = useState<Route>({ name: 'home' });
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [recording, setRecording] = useState<RecordingProgress | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const refreshProjects = useCallback(async () => {
    const list = await bridge.projectList();
    setProjects(list);
  }, []);

  useEffect(() => {
    void (async () => {
      setSettings(await bridge.getSettings());
      await refreshProjects();
    })();
  }, [refreshProjects]);

  useEffect(() => {
    const off = bridge.onRecordingProgress((progress) => {
      setRecording(progress);
      if (progress.phase === 'error') {
        setToast(progress.message ?? '录制失败');
      }
    });
    return off;
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const openProject = useCallback(async (dir: string) => {
    setBusy('正在打开项目…');
    try {
      const project = await bridge.projectOpen(dir);
      if (!project) {
        setToast('项目文件已损坏或不存在');
        return;
      }
      setRoute({ name: 'editor', dir, project });
    } finally {
      setBusy(null);
    }
  }, []);

  const createProject = useCallback(async () => {
    setBusy('正在创建项目…');
    try {
      const dir = await bridge.openDirDialog({ title: '选择项目保存位置' });
      if (!dir) return;
      const project = newProject('未命名项目');
      await bridge.projectCreate(dir, project);
      await refreshProjects();
      setRoute({ name: 'editor', dir, project });
    } finally {
      setBusy(null);
    }
  }, [refreshProjects]);

  const startRecording = useCallback(async () => {
    if (!settings) return;
    setBusy('正在准备录制…');
    try {
      const result = await bridge.recordingStart({
        sourceId: 'screen:primary',
        area: null,
        displayId: null,
        frameRate: settings.defaultFrameRate,
        systemAudio: settings.recordsSystemAudio,
        microphoneDeviceId: null,
        cameraDeviceId: null,
        hidesSelf: settings.hidesSelf,
        countdown: settings.countdownEnabled ? settings.countdownSeconds : 0,
      });
      setRoute({ name: 'home' });
      void result;
    } catch (error) {
      setToast(String((error as Error)?.message ?? error));
    } finally {
      setBusy(null);
    }
  }, [settings]);

  const stopRecording = useCallback(async () => {
    setBusy('正在保存录制…');
    try {
      const result = await bridge.recordingStop();
      setRecording(null);
      if (!result) {
        setToast('录制未产生文件');
        return;
      }
      await refreshProjects();
      const project = await bridge.projectOpen(result.projectDir);
      if (project) setRoute({ name: 'editor', dir: result.projectDir, project });
    } finally {
      setBusy(null);
    }
  }, [refreshProjects]);

  const cancelRecording = useCallback(async () => {
    await bridge.recordingCancel();
    setRecording(null);
  }, []);

  const saveSettings = useCallback(async (next: AppSettings) => {
    setSettings(next);
    await bridge.saveSettings(next);
  }, []);

  const content = useMemo(() => {
    switch (route.name) {
      case 'home':
        return (
          <HomeScreen
            projects={projects}
            settings={settings}
            onOpenProject={openProject}
            onCreateProject={createProject}
            onStartRecording={startRecording}
            onOpenSettings={() => setRoute({ name: 'settings' })}
            onRefresh={refreshProjects}
            onDeleteProject={async (dir) => {
              await bridge.projectDelete(dir);
              await refreshProjects();
            }}
            onRevealProject={(dir) => bridge.projectReveal(dir)}
          />
        );
      case 'editor':
        return (
          <EditorScreen
            dir={route.dir}
            initialProject={route.project}
            settings={settings}
            onBack={() => {
              setRoute({ name: 'home' });
              void refreshProjects();
            }}
          />
        );
      case 'settings':
        return (
          <SettingsScreen
            settings={settings}
            onSave={saveSettings}
            onBack={() => setRoute({ name: 'home' })}
          />
        );
    }
  }, [
    route,
    projects,
    settings,
    openProject,
    createProject,
    startRecording,
    refreshProjects,
    saveSettings,
  ]);

  return (
    <div className="app-shell">
      <TitleBar
        title={route.name === 'editor' ? '编辑器' : route.name === 'settings' ? '设置' : 'DogSC'}
        onBack={route.name === 'home' ? undefined : () => setRoute({ name: 'home' })}
      />
      <div className="app-content">{content}</div>

      {recording && (
        <RecorderOverlay
          progress={recording}
          onStop={stopRecording}
          onCancel={cancelRecording}
        />
      )}
      {busy && (
        <div className="busy-overlay">
          <div className="busy-card">
            <div className="spinner" />
            <span>{busy}</span>
          </div>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function TitleBar({ title, onBack }: { title: string; onBack?: () => void }): JSX.Element {
  return (
    <header className="titlebar">
      <div className="titlebar-left no-drag">
        {onBack && (
          <button className="btn btn-ghost btn-icon" onClick={onBack} title="返回">
            ←
          </button>
        )}
      </div>
      <div className="titlebar-title">{title}</div>
      <div className="titlebar-right no-drag">
        <button className="btn btn-ghost btn-icon" onClick={() => bridge.minimize()} title="最小化">
          ─
        </button>
        <button className="btn btn-ghost btn-icon" onClick={() => bridge.maximize()} title="最大化">
          ▢
        </button>
        <button className="btn btn-ghost btn-icon" onClick={() => bridge.close()} title="关闭">
          ✕
        </button>
      </div>
    </header>
  );
}
