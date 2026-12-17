/**
 * Library screen: recent projects, a big record button and the entry points to
 * settings. This is the app's landing page.
 */

import type { JSX } from 'react';
import { useEffect, useState } from 'react';

import { bridge } from '../bridge';
import type { AppSettings, ProjectSummary } from '../../shared/ipc';
import { formatDuration } from '../../core/primitives';

interface HomeScreenProps {
  projects: ProjectSummary[];
  settings: AppSettings | null;
  onOpenProject: (dir: string) => void;
  onCreateProject: () => void;
  onStartRecording: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
  onDeleteProject: (dir: string) => void;
  onRevealProject: (dir: string) => void;
}

export function HomeScreen(props: HomeScreenProps): JSX.Element {
  const { projects, onOpenProject, onCreateProject, onStartRecording } = props;
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  return (
    <div className="home scroll-y">
      <div className="home-hero">
        <div className="home-hero-text">
          <h1 className="t-display">录得清楚，剪得轻松</h1>
          <p className="t-caption home-subtitle">
            屏幕、摄像头、麦克风一次录完，自动运镜与光标特效，导出即成品。
          </p>
        </div>
        <div className="home-hero-actions">
          <button className="btn btn-accent btn-lg" onClick={onStartRecording}>
            <span className="rec-dot" />
            开始录制
          </button>
          <button className="btn btn-lg" onClick={onCreateProject}>
            新建项目
          </button>
        </div>
      </div>

      <div className="home-section">
        <div className="row gap-8">
          <h2 className="t-title">最近项目</h2>
          <span className="spacer" />
          <button className="btn btn-ghost btn-sm" onClick={props.onRefresh}>
            刷新
          </button>
          <button className="btn btn-ghost btn-sm" onClick={props.onOpenSettings}>
            设置
          </button>
        </div>

        {projects.length === 0 ? (
          <div className="empty-state">
            <div className="t-title">还没有项目</div>
            <p className="t-caption">点击「开始录制」录一段，或新建一个空项目导入素材。</p>
          </div>
        ) : (
          <div className="home-grid">
            {projects.map((project) => (
              <ProjectCard
                key={project.dir}
                project={project}
                onOpen={() => onOpenProject(project.dir)}
                onReveal={() => props.onRevealProject(project.dir)}
                onDelete={() => setConfirmDelete(project.dir)}
              />
            ))}
          </div>
        )}
      </div>

      {confirmDelete && (
        <div className="modal-backdrop" onClick={() => setConfirmDelete(null)}>
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            <h3 className="t-title">删除项目</h3>
            <p className="t-caption">
              将删除项目文件夹及其中的录制文件，此操作不可撤销。
            </p>
            <div className="row gap-8" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setConfirmDelete(null)}>
                取消
              </button>
              <button
                className="btn btn-danger"
                onClick={() => {
                  props.onDeleteProject(confirmDelete);
                  setConfirmDelete(null);
                }}
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ProjectCard(props: {
  project: ProjectSummary;
  onOpen: () => void;
  onReveal: () => void;
  onDelete: () => void;
}): JSX.Element {
  const { project } = props;
  const [poster, setPoster] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!project.posterPath) return;
      const url = await bridge.projectPoster(project.dir);
      if (!cancelled && url) setPoster(`file:///${url.replace(/\\/g, '/')}`);
    })();
    return () => {
      cancelled = true;
    };
  }, [project.dir, project.posterPath]);

  return (
    <div className="project-card" onDoubleClick={props.onOpen}>
      <div className="project-thumb" onClick={props.onOpen}>
        {poster ? <img src={poster} alt="" /> : <div className="project-thumb-empty">无预览</div>}
        <span className="badge project-duration">{formatDuration(project.duration)}</span>
      </div>
      <div className="project-meta">
        <div className="t-label project-title" title={project.title}>
          {project.title}
        </div>
        <div className="t-micro t-caption">{formatRelativeTime(project.updatedAt)}</div>
      </div>
      <div className="project-actions">
        <button className="btn btn-ghost btn-sm" onClick={props.onReveal}>
          打开位置
        </button>
        <button className="btn btn-ghost btn-sm" onClick={props.onDelete}>
          删除
        </button>
      </div>
    </div>
  );
}

function formatRelativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '';
  const diff = Date.now() - then;
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return new Date(iso).toLocaleDateString('zh-CN');
}
