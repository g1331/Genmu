<div align="center">

# 弦木 · Genmu

**开源原声钢弦指弹吉他打谱工坊与实时 Web Audio 原声引擎（`v0.2.4` · `wood228`）。**

[English](README.md) | **简体中文** | [**在线体验 Web / PWA 版 →**](https://g1331.github.io/Genmu/)

[![在线体验 Web / PWA](https://img.shields.io/badge/Web%20%2F%20PWA-%E5%9C%A8%E7%BA%BF%E4%BD%93%E9%AA%8C-orange.svg)](https://g1331.github.io/Genmu/)
[![CI](https://github.com/g1331/Genmu/actions/workflows/ci.yml/badge.svg)](.github/workflows/ci.yml)
[![License: MIT + CC0/CC-BY](https://img.shields.io/badge/License-MIT%20(Code)%20%2B%20CC0%2FCC--BY%20(Audio)-amber.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/g1331/Genmu?label=version&color=teal)](https://github.com/g1331/Genmu/releases/latest)

</div>

**弦木（Genmu）**将出版级**白纸所见即所得（WYSIWYG）六线谱 / 五线谱排版编辑器**与 **`wood228`** 实时钢弦原声引擎结合在一起。整个引擎只围绕真实钢弦木吉他、真实六弦泛音与 25 点位琴体打击发声构建，不包含任何合成鼓组、贝斯或键盘音色。弦木的核心目标是**让任何能够在真实原声吉他上完成的指弹演奏，都能在软件中被准确描述并忠实重现**，并通过一套离线优先核心同时服务桌面端、平板端与移动 Web/PWA 场景。

---

## 界面预览

| 主页工作台（Workbench） | 白纸所见即所得打谱视图（多轨总谱 + 混音器） |
| :---: | :---: |
| ![弦木主页工作台](docs/screenshots/home.png) | ![弦木白纸打谱视图](docs/screenshots/editor.png) |

![弦木日系指弹记号、双轴主题与虚拟指板变调夹](docs/screenshots/fingerstyle.png)

*日系指弹出版记号、多轨原声琴箱打击、中途/蜘蛛变调夹联动指板与双轴明暗主题。*

---

## 核心特性

### 1. 实时纯原声钢弦引擎（`wood228`）
- **同琴统一音色**：六弦钢弦实录采样配合 Round-Robin 轮询防机关枪效应，并已从活跃采样包剔除全部 192 条缺陷采样。
- **原生 7 层扩展低音**：真实 Drop C2 / C♯2 / D2 / E2 低音实录，避免低音移调失真。
- **降噪六弦真实泛音**：48 kHz Ogg/Opus MMSE-LSA 降噪六弦泛音配合基频跟踪滤波，完整覆盖自然泛音（`N.H.`）、人工泛音（`A.H.`）、拍泛音（`T.H.`）、点拍人工泛音（`T.A.H.`）与泛音轮扫（`Ras.◇`）。
- **完整指弹演奏技法**：拇指击弦（`TA`）、击弦闷音（`AM / AM↓`）、右手纵点（`RHT`）、拍板、25 点位琴体打击（5 个部位 × 5 种手部接触面）、掌根底鼓（`PM`）、掌闷、滑音、击勾弦连音、琴弦共鸣，以及同步 48 kHz 木屋卷积混响（IR）。
- **49 项技巧与音效全览页**：整页交互式技法图鉴，支持一键实时试听、循环试听、5×5 琴体打击矩阵（含 `PM` 与拍板）与原始采样试听。

### 2. 主页工作台与出版级白纸打谱排版
- **默认主页工作台**：打开软件即进入曲谱工作台，提供 5 张快捷模板卡片（标准空白谱、DADGAD 指弹草稿、独奏示范、三轨双吉他示范、音效全览）、可搜索本地曲谱库、存储位置提示、文件拖放导入与一键回到当前曲谱。
- **三种谱面排版模式**：支持 A4 **单页视图**、横向**双页摊开视图**与连续**流式视图**；支持直接点击音符选中、键盘 `0–24` 录品、拖拽选区、力度条编辑、和弦指法图、自由滚动脱钩与一键回到播放位，播放光标 O(1) 增量追踪。
- **拍数体检、缺拍红底高亮与 `F8` / `Shift+F8` 跳转**：缺拍或超拍小节直接在谱面上以红底高亮提示，完全空白小节保持为合法全小节休止不误报；按 **`F8`** / **`Shift+F8`** 直接跳至下一处或上一处异常小节，或展开拍数异常总览清单。
- **跨拍与跨小节延音（`L`）**：在有音拍按 **`L`** 切换 `Let Ring`；在紧随发声音符之后的空白拍或空白小节按 **`L`**，自动写入真正的跨拍 / 跨小节连音拍（`tie: true`）并绘制连音弧，同时保持小节拍数完整。
- **双记号风格实时切换**：工具栏一键切换**标准 GP 记号**与**日系指弹记号**（带降/升弦箭头调弦头、菱形泛音框、双声部符干、带圈二分/全音符与紧凑 `+` 掌击记号）。
- **可选高音五线谱（8vb）+ 六线谱**：可按工程切换五线谱 + 六线谱对照、多轨总谱视图以及 4 线琴体打击乐谱表。
- **双轴独立主题**：**界面壳体**（暗 / 亮 / 跟随系统）与**谱纸外观**（白纸 / 暖纸 / 暗夜）完全解耦组合，另配**专注读谱**与干净的 `@media print` / PDF 矢量打印（暗纸打印自动切黑墨白底）。
- **智能中英双语（`en` / `zh`）**：非中文系统自动默认英文，中文系统默认简体中文，界面、SVG 谱面、打印页脚、弹窗、技巧提示与无障碍标签全双语对齐，可通过 **`视图 → 语言`** 或 **`Ctrl+K`** 随时切换。
- **专业桌面信息架构（约 84% 谱面画布占比）**：标准二级桌面菜单栏（文件 / 编辑 / 曲谱 / 视图 / 工具 / 帮助）、单行冷静走带栏、可折叠手风琴 **49 键**指弹记号面板（`Ctrl+B`，含一键清技巧与再次点击取消）、上下文联动右侧属性栏（`Ctrl+I`）、统一底部抽屉（`Ctrl+J` 切换全曲概览 `G` / 多轨混音 `M` / 虚拟指板 `F` / 对照音轨），以及桌面端无边框原生标题栏。

### 3. 纯吉他多轨（`genmu2`）与变调夹系统
- **原声吉他合奏**：支持不限数量钢弦木吉他轨（每轨独立调弦与变调夹）+ 琴体打击轨，播放过程中切换轨道不中断播放。
- **原生中途换夹与蜘蛛变调夹**：支持小节级与小节内中途换夹并自动同步虚拟指板黄铜夹位置；内置蜘蛛变调夹预设（Drop-D Cut、Esus4、低音夹、高音夹、DADGAD、开放蜘蛛夹）与逐弦品位配置，支持相对品位 / 真实绝对品位视图切换。
- **100% 吉他琴体打击转译**：导入 Guitar Pro 打击乐/鼓组轨道时自动映射为真实吉他琴体击打声（`PM` 底鼓、拍板、敲木、箱体击打），绝不引入合成鼓。
- **底部停靠多轨混音器**：实时控制每轨静音（`M`）、独奏（`S`）、音量与立体声像。

### 4. 开放生态互通与透明本地库存储
- **软件内透明存储 + 显式导出**：
  - **桌面端（Tauri v2）**：曲谱库直接以明文 `.genmu.json` 保存在系统 `Documents/Genmu/Scores` 目录（一键打开文件夹、原子化原地 `Ctrl+S` 保存、系统原生“另存为”、严格 CSP 与 Rust 侧路径白名单沙箱）。
  - **Web / 单文件离线版**：无容量上限的 IndexedDB 本地曲谱库（`genmu_recent_v1`），`Ctrl+S` 静默保存不反复弹窗下载；崩溃草稿自动静默恢复（`genmu_draft_v1`）；支持浏览器文件系统 API 原地覆写，需要分享时通过导出生成文件。
- **导入**：Guitar Pro（`.gp3` / `.gp4` / `.gp5` / `.gpx` / `.gp7` / `.gp8` / `.gp`，基于 `alphaTab`）、MusicXML（`.musicxml` / `.xml` / `.mxl`）与 `.genmu.json`，支持 ZIP 炸弹预检、中途换夹连续轨自动合并与拖放导入。
- **导出**：
  - **原生 Guitar Pro 7/8（`.gp`）**：基于 `alphaTab.exporter.Gp7Exporter` 多轨导出；当曲谱包含弦木独有能力（蜘蛛变调夹、中途换夹、5×5 琴体打击、复合指弹技法或 `wood228` 声学参数）时，导出前会明确弹出**功能降级说明警告**。
  - **MusicXML 4.0（`.musicxml`）**：多轨六线谱 + 五线谱（兼容 Guitar Pro 8、MuseScore 4、Dorico）。
  - **标准多轨 MIDI（`.mid`，SMF Format 1）**：包含弯音与琴体打击通道。
  - **48 kHz 立体声 WAV**：全曲混音、选区导出、分轨 **Stems WAV** 与去混响干声分轨，支持实时进度与取消。
  - **打印 / 导出 PDF**：零页边距 `@page` 矢量排版样式（消除浏览器与 Tauri 页眉页脚 URL），从流式/双页模式打印时自动按 A4 分页。

### 5. 练琴、演出与创作辅助工具
- **玫瑰木节拍器与循环渐加速训练**：原声 Web Audio 节拍器、1 小节预备拍、百分比变速预设与自动循环渐加速（起始速度 → 目标速度）。
- **识谱吉他调音器**：实时 YIN 基频检测（`55–1100 Hz`，精度 `< 0.5¢`），自动对齐当前轨道调弦与变调夹目标音高，并支持 `wood228` 定音试听。
- **对照音轨（Audio Sync）**：载入本地 `MP3 / WAV / M4A / OGG / FLAC` 原曲音频，原生 `preservesPitch` 随谱面变速同步、毫秒级偏移微调与 A/B 混听平衡。
- **创作录屏谱条**：面向视频博主的横向滚动谱条覆盖层（白底 / 绿幕 `#00b140` / 暗底），支持原生 `MediaRecorder` 录制 `.webm`。
- **谱架防误触锁**：面向平板演出的只读防误触模式，支持蓝牙翻页踏板（`PageUp` / `PageDown`）。
- **命令面板**：`Ctrl+K` 模糊搜索直达编辑、排版、语言切换、导出与练琴功能。

### 6. AI 扒谱套件 — MCP Server 与无头 CLI（`packages/mcp/`、`packages/ai/`）
- **以合成校验分析（Analysis-by-Synthesis）闭环**：通过零外部依赖 stdio MCP Server（`npm run mcp`，11 个标准工具）或无头 CLI（`npm run cli` / `node tools/genmu-cli.cjs`）直连 Claude Desktop、Cursor、Codex、Antigravity 等 AI 客户端，内置工作区根目录边界（`--root` / `GENMU_MCP_ROOT`）并支持原生导出 `.gp` / `.musicxml` / `.genmu.json`。
- **事务式曲谱修补与指板物理校验**：小节/拍级原子 Patch 与失败自动回滚、左手跨品与蜘蛛变调夹可弹性质检、调弦/变调夹推断以及 Viterbi 动态规划指法优化。
- **纯 Node.js DSP 与无头 `wood228` 渲染**：WAV 编解码、参考音频分析、指法求解与声学差分全部在 **纯 Node.js** 完成（无 Python/FFmpeg 依赖）；离线 `wood228` 渲染复用单文件产物（`dist/genmu-standalone.html`）在常驻无头 Chromium 中运行（热渲染约 `175 ms`），可定位漏音、错音、漏 `PM` 底鼓与泛音偏差。详见 **[packages/mcp/README.md](packages/mcp/README.md)**。

---

## 三端分发架构（“一套核心，三种形态”）

| 分发形态 | 构建命令 | 产物 | 适用场景 |
| --- | --- | --- | --- |
| **桌面端应用（Tauri v2）** | `npm run fetch-banks && npm run build:app && cd desktop && npm ci --ignore-scripts && npm run build` | Windows / macOS / Linux 原生安装包 | 日常打谱与练琴、`Documents/Genmu/Scores` 明文曲谱库、系统 `.gp`/`.musicxml` 双击关联与原子 `Ctrl+S` |
| **极速离线 PWA** | `npm run fetch-banks && npm run build:app` | `dist/app/`（约 `43 KB` 壳 HTML + 拆包资源与缓存采样库） | 400 ms 级冷启、白名单离线 Service Worker、Web 部署与平板端 |
| **便携单文件 HTML** | `npm run fetch-banks && npm run build` | `dist/genmu-standalone.html` | 零安装单文件离线分享 |

> **平台音频解码说明**：活跃 `wood228` 采样库使用 **Ogg Vorbis**（`steel`、`bass`、`hammer`、`microphone-and-mutes`）、**48 kHz Ogg/Opus**（`wood228-harmonics`，MMSE-LSA 降噪）及未压缩 **16-bit PCM**（`body`、`contact`、`wood228-room` IR）。Chromium / Edge / Firefox / Windows WebView2 / Linux WebKitGTK（安装 GStreamer Vorbis 与 Opus 插件）均可原生解码，零额外开销。在 **iOS / iPadOS / macOS Safari 与 WKWebView** 等 `AudioContext.decodeAudioData` 拒绝 `OggS` 容器的环境下，弦木会自动按需启用轻量 WebAssembly Ogg Vorbis 与 Ogg/Opus 回退解码器（`@wasm-audio-decoders/ogg-vorbis` 与 `ogg-opus-decoder`，PWA 离线 Service Worker 自动预缓存，单文件版 `dist/genmu-standalone.html` 内联离线可用）。

---

## 快速上手

### 环境要求
- **Node.js 20+** 与 `npm`
- **Python 3.10+**（通过跨平台启动器 `tools/run-py.cjs` 自动调用，无需手动区分 `python` 与 `python3`）
- **Chromium / Chrome**（用于 Playwright E2E 测试及离线 `wood228` 渲染，可通过 `GENMU_BROWSER` 指定路径）
- *（可选，仅桌面端构建与 Rust 单测需要）***Rust 1.82+**（`rustc` + `cargo`），详见 [desktop/README.md](desktop/README.md)

### 轻量 Git 仓库与外置采样包
为了让主仓库克隆速度极快（仅约 **2.1 MiB**，且不绑定 Git LFS 流量配额），精简后的 `wood228` 活跃二进制采样包（`genmu-banks-v0.2.0.tar.gz`，20.98 MiB）托管在 **GitHub Releases**，通过 `npm run fetch-banks` 按需拉取并执行 SHA-256 校验后解压到 gitignored 的 `assets/banks-bin/` 目录。

### 安装、拉取采样、构建与测试
```bash
# 1. 安装依赖
npm ci --ignore-scripts

# 2. 从 GitHub Releases 拉取并 SHA-256 校验 wood228 活跃采样包
#    （离线或镜像覆盖：GENMU_BANKS_ARCHIVE=/path/to/archive.tar.gz 或 GENMU_BANKS_URL=...）
npm run fetch-banks

# 3. 语法、开源卫生、WASM 脱敏与版本一致性检查
npm run lint

# 4. 构建单文件离线版（dist/genmu-standalone.html）
npm run build

# 5. 构建分包 PWA / 桌面端前端（dist/app/）
npm run build:app

# 6. 启动本地开发服务器（可通过 GENMU_PORT 自定义端口）
npm run dev

# 7. 运行无版权公开 E2E 与音频回归测试套件
npm test

# 8. 运行 AI 扒谱 MCP、CLI 与 wood228 音频差分测试套件
npm run test:ai

# 9. 启动 stdio MCP Server 或运行无头 CLI（详见 packages/mcp/README.md）
npm run mcp
node tools/genmu-cli.cjs --help

# 10. （可选）运行桌面端 Rust 单元测试（需先执行第 5 步生成 dist/app/）
cargo test --manifest-path desktop/src-tauri/Cargo.toml
```

---

## 目录结构

```text
apps/web/           白纸 SVG 排版引擎、主页工作台、双轴主题、中英国际化、49 键面板、混音器与练琴工具
packages/score/     genmu2 多轨曲谱模型、严格校验、GP/MusicXML 导入、MusicXML 4.0 与原生 GP7/8 导出
packages/core/      指弹演奏规划器（左右手分配、连音、律动与多轨合并）
packages/gestures/  指弹技法规划（拨弦、旋律、轮扫、手部接触与面板打击）
packages/engine/    wood228 钢弦原声与六弦真实泛音引擎、琴弦声学模型
packages/audio/     Web Audio 解码、混响总线、复音合成与立体声/分轨 WAV 导出
packages/ai/        无头曲谱 Patch、指板/调弦求解器、离线 wood228 渲染与纯 Node 音频差分
packages/mcp/       零依赖 stdio MCP Server（11 工具、工作区沙箱）与 AI 客户端接入指南
packages/physics/   物理弦模型 Worker、脱敏 SHA 校验 string.wasm 与 GuitarSet 辐射数据
assets/             采样清单（banks-manifest.json）、CC0/CC BY 4.0 资产协议与拉取的二进制采样
desktop/            Tauri v2 无边框跨平台桌面壳（严格 CSP、Rust 路径沙箱、系统文件关联）
tools/              单文件/PWA 构建器、跨平台 run-py、采样打包/拉取、Linter、开发服务器与 genmu-cli
tests/              Playwright 浏览器 E2E、音频回归、PWA 启动与 AI MCP/CLI 回归测试
```

---

## 分层开源协议与商标声明

为严格尊重上游音频素材与第三方开源库的许可边界，本项目采用**分层授权**：

- **原创源码与文档**：**[MIT License](LICENSE)**（`Copyright (c) 2026 Tenko`）。
- **原声音频采样（`assets/banks/` 与 Release 采样包）**：**CC0 1.0** 或 **CC BY 4.0**，**不**按 MIT 再授权。详见 **[assets/banks/LICENSE](assets/banks/LICENSE)**。
- **源自 GuitarSet 的物理声学数据集（`packages/physics/radiation.json`、`profile.json`）**：**CC BY 4.0**，**不**按 MIT 再授权。详见 **[packages/physics/LICENSE](packages/physics/LICENSE)**。
- **第三方依赖库**：包含 `@coderline/alphatab` v1.9.0（`MPL-2.0`，内嵌 `TinySoundFont`、`SFZero` 与 `Bravura` `SIL OFL-1.1`）以及 5 个间接依赖的 `MPL-2.0` 桌面端 Rust crate（其余为 `MIT` / `Apache-2.0` / `BSD-3-Clause` / `Unicode-3.0`）。完整署名与对应源码链接见 **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)**。
- 本仓库不包含任何第三方受版权保护的吉他谱或商业录音。

> **商标免责声明**：*Guitar Pro* 为 Arobas Music 的注册商标；*MuseScore*、*Dorico*、*Sibelius*、*Tauri*、*Claude*、*Cursor*、*Codex* 与 *Antigravity* 为各自权利人的商标。弦木（Genmu）是独立开源项目，与 Arobas Music 或任何上述商标持有人无隶属、赞助或背书关系。

---

## 社区与项目治理

- **[CONTRIBUTING.md](CONTRIBUTING.md)** — 开发流程、架构说明与 PR 规范
- **[CHANGELOG.md](CHANGELOG.md)** — 版本更新记录（`v0.2.0` 首个开源版本）
- **[ROADMAP.md](ROADMAP.md)** — `v0.2.x` 与 `v0.3` 后续规划（CC0 混响 IR、macOS Ogg 回退、ESM/`esbuild` 与模块拆分）
- **[SECURITY.md](SECURITY.md)** — 安全漏洞私密披露流程与桌面端/MCP 安全边界
- **[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)** — 贡献者行为准则（Contributor Covenant 2.1）
