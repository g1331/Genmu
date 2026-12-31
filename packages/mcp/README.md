# Genmu MCP Server & Headless CLI (`弦木 AI 扒谱工具包`)

零外部依赖的纯 Node.js MCP Server（`packages/mcp/server.cjs`）与无头 CLI（`tools/genmu-cli.cjs`），为 AI Agent（Claude Desktop / Cursor / Codex / Antigravity）提供**分析-合成闭环（Analysis-by-Synthesis）**原声指弹吉他扒谱、编配、物理指法校验、`wood228` 离线声学比对与原生 `.gp` / `MusicXML` 导出能力。

Zero-dependency pure Node.js MCP stdio server (`packages/mcp/server.cjs`) and headless CLI (`tools/genmu-cli.cjs`) powering Genmu's **Analysis-by-Synthesis** acoustic fingerstyle transcription, fretboard optimization, physical playability validation, `wood228` offline audio diff loop, and native `.gp` / `MusicXML` export.

---

## 1. Analysis-by-Synthesis Closed Loop / 分析-合成闭环工作流

```text
Reference Audio (.wav)
  │
  ├─► 1. genmu_analyze_reference_audio   (Pure-Node DSP: BPM, onsets, polyphonic pitches, PM/slap)
  ├─► 2. genmu_infer_tuning_capo         (Rank Standard / DADGAD / CGDGAD + uniform/spider capo)
  ├─► 3. genmu_optimize_fingering        (Viterbi DP: pitches -> playable 6-string {s, f})
  ├─► 4. genmu_open_score                (Create blank or load .genmu.json / .gp* / .musicxml)
  │
  │   ┌────────────────── Iterative Bar-by-Bar Refinement Loop ──────────────────┐
  │   │  5. genmu_patch_bars             (Atomic transactional edits, 11 op types)│
  │   │  6. genmu_validate_fingering     (Span, spider capo, finger count, meter) │
  │   │  7. genmu_diff_audio             (Auto-renders [fromBar..toBar] via warm  │
  │   │                                   wood228 engine & diffs vs refWavPath!)  │
  │   │     └─► missingPitches / extraPitches / techniqueHints / nextActions ─────┘
  │   └──────────────────────────────────────────────────────────────────────────┘
  │
  └─► 8. genmu_export_score              (Export .genmu.json, MusicXML 4.0, or Guitar Pro .gp)
```

**核心优势 / Key Properties:**
- **纯 Node DSP + 热引擎复用 / Pure-Node DSP + Warm Persistent Renderer**: WAV 编解码、参考音频分析、指法求解与声学比对均在纯 Node.js 中完成（零 Python/FFmpeg 依赖）；`genmu_render_segment` 与自动渲染的 `genmu_diff_audio` 通过 Playwright 复用单个离线的无头 Chromium 页面加载构建好的 `dist/genmu-standalone.html`（`wood228` 引擎），避免重复冷启动，并在 `SIGINT` / `SIGTERM` / `stdin` EOF 时自动释放。
- **原子事务编辑 / Atomic Patching**: `genmu_patch_bars` 先在克隆工程上执行整批 `ops`，任一操作无效即整体回滚，不污染内存会话。
- **工作区安全边界 / Workspace Root Confinement**: 默认将所有读写文件路径严格限制在工作区根目录（`--root` / `GENMU_MCP_ROOT`）与允许的音频/曲谱扩展名内，防止越权访问宿主敏感文件。
- **双协议帧兼容 / Dual Stdio Framing**: 同时兼容标准 MCP 换行分隔 JSON-RPC 2.0（`2024-11-05` / `2025-03-26`）与 `Content-Length` 帧；`stdout` 仅输出纯净 JSON-RPC 响应，诊断日志全部写入 `stderr`。

---

## 2. Workspace Security Boundary / 工作区安全边界（`--root` / `GENMU_MCP_ROOT`）

为了防止提示词注入或异常参数导致 MCP Server 读写工作区外的本地敏感文件，`packages/mcp/server.cjs` 内置了以下安全护栏（另见 [SECURITY.md](../../SECURITY.md)）：

- **根目录约束（Root Confinement）**：所有读取与写入路径均经 `path.resolve` 规范化并校验必须位于工作区根目录内：
  - 通过 CLI 参数指定：`node packages/mcp/server.cjs --root /path/to/workspace`（或 `node tools/genmu-cli.cjs mcp --root /path/to/workspace`）。
  - 通过环境变量指定：`GENMU_MCP_ROOT=/path/to/workspace`。
  - 未显式设置时默认以进程当前工作目录（`process.cwd()`）为根目录。
  - 若受信任的本地环境确需跨目录读写参考 WAV / 曲谱，可显式传入 `--allow-any-path` 放开路径约束（生产/多项目共享 Agent 环境不建议开启）。
- **写操作扩展名白名单**：写盘仅允许 `.genmu.json`、`.json`、`.musicxml`、`.xml`、`.gp` 与 `.wav`，禁止覆盖脚本或配置文件。
- **防 DoS 与畸形输入上限**：
  - 单帧 JSON-RPC 上限 **16 MB**；单批请求上限 **32** 条；内存会话上限 **32** 个（LRU 淘汰）。
  - 曲谱载入上限 **30 MB**，对 `.gp` / `.mxl` 执行 ZIP Central Directory 预检（≤ 64 条目、解压总量 ≤ 32 MB）；WAV 读入上限 **100 MB**；单次离线渲染时长上限 **600 s**（`padTailSec ≤ 10`）。
  - 离线 Playwright 渲染页面固定开启 `offline: true`，禁止出站网络请求。

---

## 3. MCP Tools Reference (11 Tools) / MCP 工具清单

| # | Tool Name | Key Parameters | Purpose / 用途 |
|---|---|---|---|
| 1 | `genmu_open_score` | `filePath?`, `createBlank?`, `title?`, `bpm?`, `tuning?`, `capo?`, `capos?`, `bars?`, `timeSig?`, `sessionId?` | 打开曲谱文件（`.genmu.json`/`.gp*`/`.musicxml`）或新建空白曲谱到内存会话 / Open or create a score session |
| 2 | `genmu_get_overview` | `sessionId?`, `filePath?` | 获取曲谱紧凑总览（轨道、调弦、变调夹、段落、拍号异常与每小节摘要）/ Get compact score overview |
| 3 | `genmu_read_bars` | `sessionId?`, `filePath?`, `fromBar?`, `toBar?`, `trackIndex?` | 读取 1-indexed 小节区间的拍点、品弦、实际发声 MIDI/音名、技巧与打击乐 / Read structured bar/beat data |
| 4 | `genmu_patch_bars` | `ops` (required), `sessionId?`, `filePath?`, `trackIndex?`, `save?` | 原子提交小节修订操作（支持 11 种 `op`），可选写回磁盘 / Atomically patch bars with optional save |
| 5 | `genmu_validate_fingering` | `sessionId?`, `filePath?`, `fromBar?`, `toBar?`, `trackIndex?` | 校验左手跨品（含蜘蛛变调夹物理品位）、手指数、品位范围、技巧冲突、同弦断音与小节拍号 / Validate physical playability |
| 6 | `genmu_infer_tuning_capo` | `sessionId?`, `filePath?` (score or `.wav`), `pitchEvents?`, `allowSpiderCapo?`, `topK?` | 从曲谱、参考 WAV 或音高事件列表推断 Top-K 调弦与变调夹方案 / Infer candidate tunings & capos |
| 7 | `genmu_optimize_fingering` | `beats` (required), `tuning?`, `capos?`, `capo?`, `maxSpan?`, `preferOpenStrings?` | 使用 Viterbi 动态规划为纯音高拍点求解最优六弦指法及备选把位 / Viterbi DP 6-string fingering solver |
| 8 | `genmu_analyze_reference_audio` | `wavPath` (required), `bpmHint?`, `minMidi?`, `maxMidi?`, `hopMs?` | 纯 Node.js DSP 分析参考 WAV：BPM、节拍、起音、多音高事件与 PM/拍板打击候选 / Analyze reference WAV |
| 9 | `genmu_render_segment` | `sessionId?`, `filePath?`, `fromBar?`, `toBar?`, `trackIndex?`, `outWavPath?`, `padTailSec?` | 使用热 `wood228` 引擎离线渲染指定小节区间，可选导出 48 kHz 立体声 WAV / Offline-render score segment |
| 10 | `genmu_diff_audio` | `refWavPath` (required), `synthWavPath?`, `sessionId?`, `filePath?`, `fromBar?`, `toBar?`, `trackIndex?`, `autoAlign?`, `maxLagMs?`, `bpm?` | 比对参考录音与合成音频；省略 `synthWavPath` 时**单次调用自动渲染当前曲谱区间并完成比对** / Auto-render + audio diff in one call |
| 11 | `genmu_export_score` | `outPath` (required), `format` (`'genmu.json'\|'musicxml'\|'gp'`), `sessionId?`, `filePath?` | 导出 `.genmu.json`、W3C MusicXML 4.0（`.musicxml`）或原生 Guitar Pro 7/8（`.gp`，返回结构化降级警告 `warnings`）/ Export score with `.gp` downgrade warnings |

### Native `.gp` Export & Downgrade Warnings / 原生 `.gp` 导出与降级警告
When `format` is `'gp'` (via `genmu_export_score` or `genmu-cli export`), Genmu uses `@coderline/alphatab`'s `Gp7Exporter` and automatically includes a structured `warnings` report whenever a score contains Genmu-exclusive features that `.gp` cannot natively represent:
- `SPIDER_OR_MULTI_CAPO`: per-string spider capos folded into track tuning with text markers
- `MID_SONG_CAPO`: mid-track capo changes flattened to relative frets with text markers
- `BODY_PERCUSSION_5X5`: 25-position acoustic guitar body percussion mapped to generic MIDI drum notes
- `FINGERSTYLE_COMPOUND_FX`: compound fingerstyle techniques (`AM`, `TA`, `boardSlap`, `lightMute`, `Ras.`, `R.H.T.`, `neckVib`) preserved as notes + text annotations
- `WOOD228_ACOUSTIC_PARAMS`: per-note buzz/slide/nail and `wood228` wood-room parameters not stored in `.gp`

### Patch Operations (`genmu_patch_bars` -> `ops[]`)
1-indexed `bar`, `tick` (960 ticks/quarter) or 1-indexed `beat` (`1`, `1.5`, `2.25`), 0-indexed `string` (`0` = 1st/high E .. `5` = 6th/low E):
- `set_note`, `delete_note`, `set_beat`, `clear_beat`
- `set_technique` (`hp`, `hammer`, `pull`, `slide`, `shift`, `slideIn`, `slideOut`, `vibrato`, `wideVib`, `neckVib`, `bend`, `grace`, `rht`, `lht`, `staccato`, `accent`, `heavyAccent`, `ghost`, `dead`, `palmMute`, `buzz`, `nh`, `ah`, `th`, `letRing`, `ras`, `down`, `up`, `arpeggioDown`, `arpeggioUp`, `am`, `amDown`, `amUp`, `ta`, `boardSlap`, `lightMute`, `catchBrush`, `clearTop`)
- `set_hit` (`pm`, `body`, `tap`, `slap`, `none`)
- `set_bar_meta`, `insert_bar`, `delete_bar`, `set_tuning`, `set_track`

---

## 4. Headless CLI (`tools/genmu-cli.cjs`) / 命令行用法

All subcommands accept `--json` for machine-readable output and return non-zero exit codes on errors (`validate` returns exit code `2` when playability errors exist).

```bash
# Inspect help / 查看帮助
node tools/genmu-cli.cjs --help

# Score overview & bar inspection / 总览与读谱
node tools/genmu-cli.cjs overview song.genmu.json
node tools/genmu-cli.cjs read song.genmu.json --from 1 --to 4 --track 0 --json

# Transactional patch (dry-run by default; pass --out or --in-place to save) / 原子修谱
node tools/genmu-cli.cjs patch song.genmu.json --ops '[{"op":"set_note","bar":1,"beat":1,"string":5,"fret":0}]' --out song-v2.genmu.json
node tools/genmu-cli.cjs patch song.genmu.json --ops ./patches/bar1.json --in-place --json

# Physical fingering validation / 物理指法校验
node tools/genmu-cli.cjs validate song.genmu.json --from 1 --to 8

# Tuning & capo inference (from score or reference WAV) / 调弦与变调夹推断
node tools/genmu-cli.cjs infer-tuning ref.wav --top 5 --json
node tools/genmu-cli.cjs infer-tuning song.genmu.json --no-spider

# Viterbi fretboard optimization / 六弦指法优化
node tools/genmu-cli.cjs optimize --beats '[{"tick":0,"notes":[{"midi":38},{"midi":62}]}]' --tuning DADGAD --capo 0 --json

# Reference audio DSP analysis / 参考音频分析
node tools/genmu-cli.cjs analyze-audio ref.wav --bpm 112 --json

# Offline wood228 audio rendering (requires built dist/genmu-standalone.html) / 离线音频渲染
node tools/genmu-cli.cjs render song.genmu.json --from 1 --to 4 --out renders/bars1-4.wav

# Analysis-by-Synthesis diff (vs pre-rendered WAV or auto-rendered score) / 音频闭环比对
node tools/genmu-cli.cjs diff ref.wav song.genmu.json --from 1 --to 4 --json
node tools/genmu-cli.cjs diff ref.wav synth.wav --json

# Export Guitar Pro 7/8 (.gp with downgrade warnings), MusicXML 4.0, or Genmu JSON / 导出曲谱
node tools/genmu-cli.cjs export song.genmu.json --out song.gp --format gp --json
node tools/genmu-cli.cjs export song.genmu.json --out song.musicxml --format musicxml
node tools/genmu-cli.cjs export song.gp --out song.genmu.json --format genmu.json

# Launch MCP stdio server (confined to workspace root) / 启动 MCP 服务
node tools/genmu-cli.cjs mcp --root /path/to/workspace
```

---

## 5. MCP Client Configurations / 客户端配置（即拷即用）

Replace `/path/to/Genmu` with your local Genmu repository path and `/path/to/workspace` with the project folder you want the MCP server confined to.

### Claude Desktop (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "genmu": {
      "command": "node",
      "args": ["/path/to/Genmu/packages/mcp/server.cjs", "--root", "/path/to/workspace"]
    }
  }
}
```

### Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "genmu": {
      "command": "node",
      "args": ["/path/to/Genmu/packages/mcp/server.cjs"],
      "env": {
        "GENMU_MCP_ROOT": "/path/to/workspace"
      }
    }
  }
}
```

### OpenAI Codex (`~/.codex/config.toml`)
```toml
[mcp_servers.genmu]
command = "node"
args = ["/path/to/Genmu/packages/mcp/server.cjs", "--root", "/path/to/workspace"]
```

### Antigravity (`mcp_config.json`)
```json
{
  "mcpServers": {
    "genmu": {
      "command": "node",
      "args": ["/path/to/Genmu/packages/mcp/server.cjs", "--root", "/path/to/workspace"]
    }
  }
}
```

> Tip: You can also launch via the CLI wrapper (`"args": ["/path/to/Genmu/tools/genmu-cli.cjs", "mcp", "--root", "/path/to/workspace"]`).

---

## 6. Testing / 验证测试

```bash
node tests/ai-core.cjs
node tests/ai-mcp.cjs
# Full AI suite (includes wood228 offline audio diff; requires dist/genmu-standalone.html)
npm run test:ai
```

Verifies:
1. Full JSON-RPC 2.0 MCP protocol, dual-framing (`\n` + UTF-8 `Content-Length` + chunk splitting), frame/batch/session bounds, workspace `--root` confinement, and `genmu_diff_audio` auto-render orchestration.
2. Real child-process stdio handshake tests for `packages/mcp/server.cjs` and `tools/genmu-cli.cjs mcp`.
3. CLI argument parsing, subcommand execution (including `--format gp` export warnings), `--json` output, and exit codes.
4. Live integration against `packages/ai/*` (transactional score patching, Viterbi fretboard solving, ZIP-bomb guards, and `wood228` acoustic diff).
