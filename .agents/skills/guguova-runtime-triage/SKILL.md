---
name: guguova-runtime-triage
description: 排查 GUGUOVA 桌面版重开误播默认动画、设置未恢复、主题封面改完没生效、同版本不同结果等问题。只读区分仓库、构建、运行实例、用户主题与页面缓存，不自动重装、清缓存或覆盖数据。
---

# 找出第一份不一致的文件或状态

先看 [维护约定](../../../AGENTS.md) 和 [排障手册 §2–3](../../../docs/THEME-TROUBLESHOOTING.md)。明确是程序开屏、换主题幕布还是进游戏过场；记录预期主题、触发步骤、是否从托盘唤醒、是否开启减少动效或安全档。不要为了复现直接开另一个桌面实例。

## 只读追踪

1. 从 `git rev-parse HEAD`、`git status --short --branch`、`node tools/build-app.js --check` 开始。核对实际快捷方式和运行程序；版本号相同不能证明文件相同。未获本机访问授权时只查源码和用户提供的证据。
2. 沿 `Services/AssetBootstrapper.cs` 的 `Ensure()` 分清外置文件与内嵌包；查 `NativeBridge.cs` 的 `nova.site`、`nova.themes`、`nova.media` 映射。对同一来源的图片/清单逐份核对 `Get-FileHash -Algorithm SHA256 -LiteralPath <文件路径>`，只在本地保留路径。不要抓取整份玩家库。
3. `Services/ThemeService.cs` 先看 `.bundled-seed`，再看 `IsBundledNewer()` 的版本与时间比较。检查 `id` 重复、`ok`、`previewUrl` 和实际请求。磁盘原图正确而页面不对时，再查 `src/theme-engine.js` 的 `refresh()` 与内存缓存；不要用删目录、刷版本替代诊断。
4. 启动问题从 `NativeBridge.Themes.cs` 的 `SetTheme()` 查到 `boot.settings.theme`、`boot.themeIntro`，比 `theme.json` 的 `intro`；再看 `src/app/29-boot.js`、`23-themes.js` 的 `persist: false`、`src/intro.js`。例如 RIOT 的预设是 `vinyl`，不是 `riot`。

## 验证与停止条件

- `node tools/theme-boot-check.js` 只跑临时浏览器。看第一次 `is-playing` 的预设、最终主题和异常写回；不要以最后一帧或手动预览代替。失败时记录用例名和实际值。
- 若只有模拟通过，不能宣布 C#、真实存盘和声音已验证。按 [隔离要求](../../../docs/MAINTENANCE.md) 区分真正退出重开和重复唤醒。启动测试程序可能改变已启用的 Windows 开机项。
- 输出 `层次 | 期望 | 实测 | 证据 | 仍未知`，指出首次偏离处。遇到自改、来源不明、路径交叉或需写入就停，列出最小恢复清单、备份校验和逐项回退方法。没有明确授权不改本机。
