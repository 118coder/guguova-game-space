# GUGUOVA 维护手册

**先说清哪一步不对，再决定改不改。** 例如“选 RIOT 后重开，第一段变成默认动画”，只需要修启动时选错预设；这不代表要改 RIOT 的美术、主题卡封面或游戏启动效果。

## 先按症状选入口

| 你遇到的事 | 第一件事 | 手动选择技能 |
| --- | --- | --- |
| 外观封面不对、按钮看不清、两种模式切换错位 | [分清卡片、还原原稿、测双模式](THEME-TROUBLESHOOTING.md) | [主题修复](../.agents/skills/guguova-theme-repair/SKILL.md) |
| 重开变默认、改完不生效、换电脑才正常 | [从实际运行的文件查起](THEME-TROUBLESHOOTING.md) | [运行时排查](../.agents/skills/guguova-runtime-triage/SKILL.md) |
| 入库、隐藏、设置、启动、计时、缩放或退出异常 | 看下方源码地图，先在演示库复现 | [启动器检查](../.agents/skills/guguova-launcher-check/SKILL.md) |
| 准备交付、提 PR、合并、写交接 | 先看本次允许提交什么、测试覆盖什么 | [PR 与交接](../.agents/skills/guguova-pr-handoff/SKILL.md) |

在**桌面启动器仓库**里打开会话，按需复制一句。四个技能随仓库走，不用全局安装，不会因提到关键词就自动执行。没有技能入口时，打开表中的文件照做即可。

```text
$guguova-theme-repair 只检查外观页的主题封面是否与原稿一致，不重画。
$guguova-runtime-triage 选了 RIOT，重新启动却先播默认动画。先排查，不动我的数据。
$guguova-launcher-check 隐藏游戏后首页还有它。用演示库复现并给出最小修复和复测结果。
$guguova-pr-handoff 审查本次修复和测试结果，先草拟 PR，不推送。
```

## 开工前留一个对照

从仓库根目录执行。以下是 PowerShell；`$base` 在当前窗口内保留。下面的 `HEAD` 只适用于**开始修改前、已确认原稿正确**的情况。若接手的分支已经含有问题提交，用用户确认的更早原稿提交替代，不能拿改坏后的 `HEAD` 当原稿。

```powershell
git rev-parse --show-toplevel
git remote -v
git status --short --branch
$base = git rev-parse --verify HEAD
git diff --stat
git diff --cached --stat
node tools/theme-scope-check.js $base
```

- 核实有 `NovaGameSpace.csproj`、`src/app/`、`themes/`，不是宣传页或打包输出目录。记录基准 SHA、复现步骤、期望、禁改项及已有未提交文件。授权写代码后从核实过的基准开任务分支。
- 用同一输入、主题、窗口和设置对照。没有复现时先收集证据，注明只是推断。若用户要“恢复”，先比原文件；相同就查运行路径，不靠改源码制造差异。
- 证据各有用途：**用户确认的原稿**决定应当长什么样；**当前源码和实际运行文件**解释现在为何如此；[历史交接](HANDOFF-NEXT.md) 只提供线索。不要把某一轮的授权、主题版本、文件数或通过数当常量。

## 源码地图

先读 [架构](ARCHITECTURE.md) 和 [渲染分片表](../src/app/README.md)。下表中 `NN-名称` 指 `src/app/NN-名称.js`。从界面动作找 `call('方法名')`，再到 `NativeBridge.cs` 查分发，沿对应的 `NativeBridge.*.cs` 追到 `Services/`。只在出错那一层改。

| 现象 | 从哪里追 | 必须复测 |
| --- | --- | --- |
| 点图标没开新窗口、黑屏、开机启动 | `App.xaml.cs` 单实例 → `MainWindow.xaml.cs` WebView2 → `Services/AssetBootstrapper.cs`、`NativeBridge.cs` 映射 | 真退出再开与唤醒已有窗口分测，核实实际 exe 与资源来源 |
| 主题、开屏、布局、手柄 | `29-boot`、`23-themes`、`12-hero`、`13-views`、`20-prefs`、`26-input`、`27-immersive` | [主题排障表](THEME-TROUBLESHOOTING.md)，不要把全屏当沉稳 |
| 游戏库重复、筛选、隐藏、封面或导入异常 | `14-library`、`15-details`、`22-editor`、`25-import` → `NativeBridge.Games.cs`、`NativeBridge.Library.cs`、`NativeBridge.Media.cs` → `GameScanner`、`PlatformScanner`、`ManifestImporter`、`MediaService` | 空库、全隐藏、同名不同 ID、重复导入、资源缺失；检查首页、搜索、详情与重开结果。见 [清单协议](INTEGRATION.md) |
| 设置保存失败、统计或备份丢失 | `17-settings` 内的 `preferenceFields()` 和 `persistSettings()`、`20-prefs` → `NativeBridge.Settings.cs` → `LibraryModels.cs`、`StoreService.Persistence.cs`、`BackupService.cs` | 检查字段默认值、保存时机、旧数据兼容、重读；用虚构数据试导出和恢复，不能拿玩家库试错 |
| 游戏启动、计时、退出 | `21-launch` → `NativeBridge.Launch.cs` → `LauncherService.Launch.cs` / `.Process.cs` / `.Session.cs` | 直接 exe、启动器转本体、Steam 分开测。检查实际跟踪的 PID、是否只结算一次、退出后启动器仍在。见 [Steam](STEAM-LAUNCH.md) |
| 窗口被挡、缩放失效 | `PresentGameWindow()` → `GameDisplay.cs`、`ScalingEngine*.cs`、`NativeBridge.Engine.cs` | 分清启动器全屏与游戏缩放，测开关、引擎不可用时的退路、最后一局退出。见 [显示链路](GAME-DISPLAY.md) |
| 更新、打包后缺文件 | `19-update`、`NativeBridge.Update.cs`、`UpdateService.cs`；现代版看根项目文件，旧版看 `legacy/NovaGameSpace.Legacy.csproj`、`tools/pack-assets.py` | 新增桥分片需同步旧版显式引用。核对包内资源，不把开发目录通过当成单文件版通过。见 [发布手册](RELEASE.md) |

## 怎么验证，又不碰玩家的文件

**第一层：只读检查。** 先跑，后启动其他测试，避免自动拼装掩盖问题。每条都看退出码；失败先查原因。

```powershell
node tools/build-app.js --check
node --check src/app.js
node --test tools/settings-check.js tools/theme-switch-check.js
node tools/theme-slot-check.js --strict
node tools/token-guard.js
node tools/theme-scope-check.js $base
git diff --check
git diff --cached --check
```

- 分片共用一个闭包。确认不是别人的未提交修改后，只改 `src/app/NN-*.js`；改过才运行 **会写文件** 的 `node tools/build-app.js`，同时审查分片与 `src/app.js`。旧版包只带合并文件，不带这些分片。独立的 `src/intro.js`、`src/theme-engine.js` 不走此拼装。
- [原稿检查](../tools/theme-scope-check.js) 查 `themes/`、`src/theme-nova.css`、`src/assets/theme-nova-preview.jpg`、`tools/theme-concepts.html`。对比基准与当前工作区、暂存区，也报未忽略的新文件。`0` 一致；`1` 有差异，逐项核对权限和前后图；`2` 基准或 Git 有误。**不是自动还原，也不检查用户目录、被忽略的文件或共享样式的视觉影响。** 提交之后仍用原来的 `$base`，不要重设成新 HEAD。
- 槽位检查不等于截图验收。颜色检查只看是否新增违规；检查基线文件存在，不用 `--baseline` 消除报错。

**第二层：演示库。** 需要 Node.js、可加载的 `ws` 和本机 Edge/Chrome。可先执行 `node -p "require.resolve('ws')"` 确认依赖。找不到浏览器时可设置 `NOVA_BROWSER` 指向已有程序。选有空间的临时目录，先检查工具来自可信分支。演示库只模拟原生桥，不能证明注册表、存盘、进程或显卡行为。

| 命令 | 用途与副作用 |
| --- | --- |
| `node tools/verify-library-actions.js`、`node tools/verify-library-menu.js` | 检查收藏、缩放、隐藏、移除、重复点击、保存失败和延迟回复。先校验分片。 |
| `node tools/theme-boot-check.js` | 模拟已保存的主题，观察第一次播放及恢复结果，覆盖慢清单、慢 CSS、旧宿主和安全档。用临时浏览器，先检查拼装，不重写源码。 |
| `node tools/feature-checks.js` | 隐藏、筛选、标签、主题工具栏和编辑器等；不验证真游戏启动。 |
| `node tools/immersive-audit.js` | 检查沉稳模式文字对比度。记录主题和控件；对同一基准、同一环境重测，不能把旧问题报成已通过。 |
| `node tools/audit-states.js` | 显示条件隐藏的控件测文字。确认演示桥提供对应字段；不能替代 [可见和悬停检查](THEME-DESIGN-SPEC.md)。 |

**后面三条使用默认演示宿主，会重写 `src/app.js`，部分工具还会输出报告。** 在临时副本运行：只复制 `src/`、`themes/`、`tools/`、`version.json`，让副本能解析已有的 `ws`，保留副本上一级给 `_shots/`。只清理本次创建且已核实位置的临时产物。不要把 `tools/test-intro-theme.js` 或 `tools/audit-contrast.js` 当离线检查：它们连接正在运行的调试窗口，前者还会选主题并重载。

**第三层：桌面验证。** 仅在授权的隔离环境进行，优先独立测试账户或虚拟机。`NOVA_DATA_ROOT` 控制资料目录，`NOVA_CACHE_ROOT` 控制浏览器缓存，二者都要在启动前指定为独立空目录并核实实际生效；它们不隔离系统。`StartupService.RefreshIfEnabled()` 可能重指已启用的开机项，还有全局快捷键、单实例和外部进程。不要在玩家账户直接试运行、修 Steam 权限或执行清缓存脚本。条件不够时列出未验证项。

## 提交和交接

1. 按 [PR 模板](../.github/pull_request_template.md) 填写。只暂存明确文件，核对 `git diff --cached --name-status`、逐项内容、二进制来源。不要上传本机路径、游戏库、日志、私人截图、备份或凭据。没有应提交的差异就记录调查结论。
2. 仅在授权范围内推分支、开 PR 和合并。提交后核对 `git diff --name-status "$base...HEAD"`、远端文件、最新提交、必需检查、审查和冲突。合并后查 PR 状态与目标分支。**合并不等于发版、安装或修改用户目录。** `--version` 会改版本，`--publish` 会对外发布，均不属于普通修复。只检查拼装请用 `node tools/build-app.js --check`，不要照旧笔记给 `release.sh` 加 `--check`。
3. 每次留下交接；带路径的明细只留本机，公开部分脱敏。已合并的代码通过新的撤销 PR 回退；本机文件另按已验证的备份恢复，不能用 Git 覆盖玩家数据。

```text
问题与复现 → 基准 SHA / 允许改与必须保留 → 原因和证据 → 实际文件及变更
验收环境与命令 → 修前 / 修后 → 未测、旧问题和风险 → 回退办法
当前状态（本机 / 分支 / PR / 合并 / 发布分别写）→ 后续动作
```

## 存盘与打包回归

- 游戏库必须含有 `games` 数组，空库写作 `{"games":[]}`。打开失败后不可继续生成默认身份或空库。修复原文件后可点「重新加载」。写入路径集中在 `StoreService.Persistence.cs`。交互操作应检查保存结果，失败时保持原列表和选择。后台计时仍保留内存增量，供后续保存重试。
- `TryEditGame(s)` 的回调用于草稿和正在使用的对象，只赋值已校验的字段。不要在回调里写文件、发事件、累加计数或就地修改列表。图像操作先用 `MediaRollback.Track()` 暂存涉及的文件，库文件写成功后调用 `Commit()`。恢复失败时到 `nova.log` 查找保留的副本路径。
- 用 Windows PowerShell 5.1 在新进程运行 `.\tools\verify-store.ps1 -Exe $exe -WorkRoot $scratch`。指定可信的 net48 单文件和已有临时目录。脚本在该目录新建一次性档案，覆盖首次启动、坏库和占用、恢复、备份和导入失败。不要把玩家库拿来当测试数据。
- 在临时源码副本运行 `python -B tools/test-asset-payload.py`。用 `python -B tools/pack-assets.py` 生成资源包后，再用同一 Python 和 Pillow 环境执行 `python -B tools/verify-release.py --assets-only`，按包内路径和内容逐项对比。这个检查不验证 exe 内嵌流及发行目录。
