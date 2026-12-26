# 主题接口 · 分文件索引

> 下表是设计档案快照，不是当前版本清单。维护前请核对 `themes/<id>/theme.json`、内置 NOVA 的 `src/theme-engine.js` 和 [主题排障表](../THEME-TROUBLESHOOTING.md)。例如 GRIMOIRE 当前开屏是 `unseal`，不是早期的 `seal`。

> 每套主题的完整设计理念、配色分工、字体、构图、动画与设置用户卡见 **`docs/DESIGN-PHILOSOPHY.md` §5**。

每套主题一份：设计语言、配色/字体、专属控件、可复用接口与版本。

| 主题 | 版本 | 开屏 | 进游戏 | 状态 |
|---|---|---|---|---|
| [NOVA 原生](nova.md) | 2.0.0 | `gilded` | `nvLaunch（变形宽银幕细缝）` | 保留区（仅补动画） |
| [鎏金圣所 · AURUM](aurum.md) | 1.0.10 | `aurum（金门展开）` | `auLaunch（菱形光圈）` | 保留区（仅补动画） |
| [终末地 · ENDFIELD](endfield.md) | 1.0.8 | `endfield（启动序列）` | `efLaunch（工业闸门）` | 保留区（仅补动画） |
| [零点街区 · ZERO HOUR](zerohour.md) | 1.0.9 | `zerohour（CRT 信号接入）` | `zhLaunch（CRT 同步）` | 保留区（仅补动画） |
| [星轨秘典 · CODEX](codex.md) | 1.7.3 | `codex（星轨展开）` | `cxIris（菱形虹膜）` | 本轮已重做/精修 |
| [深夜广播 · BROADCAST](broadcast.md) | 1.4.3 | `broadcast（调频）` | `bcSweep（扫描揭示）` | 本轮已重做/精修 |
| [夏日轻程 · SUMMER](summer.md) | 1.8.4 | `draft（白纸排版）` | `suShutter（快门下落）` | 本轮已重做/精修 |
| [电波海报 · RISO](riso.md) | 1.4.3 | `riso（三色套印）` | `rsRoll（油墨滚过）` | 本轮已重做/精修 |
| [舞台残响 · RIOT](riot.md) | 1.5.4 | `vinyl（黑胶升速）` | `rtDrop（唱片落盘）` | 本轮已重做/精修 |
| [冒险者档案 · GRIMOIRE](grimoire.md) | 1.5.3 | `seal（归档盖章）` | `grStamp（火漆盖章）` | 本轮已重做/精修 |
| [神秘管理局 · MNEMO](mnemo.md) | 1.1.4 | `mnemo（档案解密）` | `mnUnfold（卷宗展开）` | 保留区（仅更新预览） |
| [黄昏之炼 · DUSK](dusk.md) | 2.0.8 | `dusk（暮色开工）` | `dlDusk（炼金环张开）` | **2.0 重做完成** |
| [Steam 经典 · STEAM CLASSIC](steam.md) | 2.0.8 | `steam（大屏启动）` | `stMax（窗口撑满）` | **2.0 重做完成** |
| [夜航 · NIGHT FLIGHT](nightflight.md) | 1.0.8 | `nightflight（离港）` | `nfLaunch（跑道加速）` | **新主题** |

统一接口与公共选择器见 [`docs/THEME-INTERFACES.md`](../THEME-INTERFACES.md)。
