# DogSC for Windows

**录得清楚，剪得轻松，运镜自然。**

DogSC 的 Windows 移植版：Electron + React + TypeScript 的录屏与轻量剪辑工具。
核心模型（项目文件、时间线、运镜、指针轨迹、场景求值、Canvas 渲染）从 macOS 版
`RecorderCore` 逐条移植，保证同一份项目在两端预览与导出结果一致。

## 功能

- **录制**：整屏 / 单窗口 / 自选区域，系统声音 + 麦克风 + 摄像头，指针轨迹采样
- **剪辑**：时间线裁切、分割、变速、冻结帧、插入外部视频
- **运镜**：缩放片段（定格聚焦 / 缓缓推进）、3D 屏幕运镜、摄像头运镜、开场序列
- **叠加**：贴纸、画中画视频、马赛克（模糊 / 聚光）、字幕
- **导出**：OffscreenCanvas + WebCodecs 逐帧渲染，mp4 封装

## 开发

```bash
npm install
npm run typecheck   # tsc --noEmit
npm run build       # esbuild 打包 main / preload / renderer
npm start           # 构建后启动 Electron
```

## 打包 Windows 安装包

本地（Windows 或 Linux 交叉打包）：

```bash
npm run dist        # electron-builder --win nsis --x64 → release/
npm run dist:dir    # 只出免安装目录
```

推荐用 GitHub Actions 构建（见 `.github/workflows/build-windows.yml`）：
推送到 `main` / 打 `v*` 标签 / 手动触发，都会在 `windows-latest` 上产出
`DogSC-<version>-win-x64-setup.exe`，并作为 workflow artifact 上传。

## 目录结构

```
electron/          主进程：窗口、录制会话、导出会话、项目读写、指针采样
src/core/          平台无关核心：项目模型、时间线、运镜、指针、场景、渲染器
src/recorder/      录制页（隐藏窗口）
src/exporter/      导出页（隐藏窗口，WebCodecs）
src/renderer/      React UI：首页 / 编辑器 / 设置
src/shared/        IPC 契约
resources/         字体、图标、本地化字符串
scripts/build.mjs  esbuild 构建脚本
```

## 许可

MIT。字体为阿里巴巴普惠体（见 `resources/Fonts/LICENSE.txt`）。
