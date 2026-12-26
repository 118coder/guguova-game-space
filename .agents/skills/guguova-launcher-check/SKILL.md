---
name: guguova-launcher-check
description: 在 GUGUOVA 桌面仓库追踪游戏库、导入、隐藏、设置、游戏启动与退出、计时、Steam 或缩放问题，按影响面选最小复测。用于维护和回归验收，不直接操作玩家进程、真实资料或系统配置。
---

# 从界面动作追到真实结果

阅读 [维护手册](../../../docs/MAINTENANCE.md) 和 [架构图](../../../docs/ARCHITECTURE.md)。先记录分支、已有变动、最短复现、预期与不能受影响的行为。先确认问题发生在页面、原生桥、磁盘还是外部进程，不能把界面提示等同于成功。

## 选择一条链路

- **游戏库**：`14-library` / `22-editor` / `25-import` → `NativeBridge.Games.cs`、`NativeBridge.Library.cs` → `StoreService`、`MediaService`。用虚构库测试重复导入、同名异 ID、隐藏最后一款、搜索、取消编辑和重新打开。检查封面与选中项是否仍属于正确的游戏。
- **设置或数据**：追 `src/app/09-share-cards.js` 内的 `saveSettings()` → `NativeBridge.Settings.cs` → `StoreService.Save()` → `29-boot.js` 的 `applyBoot()`。区分 UI 暂存、延迟写入与下次读取。检查旧库缺字段时默认值、损坏文件保留和备份恢复，绝不拿真实库试写。
- **启动/退出/计时**：`21-launch` → `NativeBridge.Launch.cs` → `LauncherService.Launch.cs`（启动方式）、`.Process.cs`（识别本体）、`.Session.cs`（计时与退出）。区分直接启动、二级启动器和 [Steam](../../../docs/STEAM-LAUNCH.md)。确认跟踪对象、异常退出、只结算一次且不误关启动器，不能为验证强制结束玩家进程。
- **显示/缩放**：沿 `PresentGameWindow()`、`GameDisplay.cs` 和 `ScalingEngine*.cs` 查 [显示协议](../../../docs/GAME-DISPLAY.md)。分别测试开关关闭、引擎缺失、窗口出现慢、多局及最后一局退出。全屏和沉稳不是同一开关。

## 动手和验收

1. 先运行 `node tools/build-app.js --check` 与 `node --check src/app.js`。只改与复现有关的层。改分片后用 `node tools/build-app.js` 拼装，再检查差异。新增桥方法要核对分发、返回字段、演示桥及 legacy 工程引用。
2. 在可信的临时副本跑 `node tools/feature-checks.js`；它会重新拼装，且只模拟原生结果。测条件显示时核对 `tools/lib/headless-host.js` 的模拟字段。它不能证明进程、引擎或持久化正常。
3. 真机测试仅限明确授权的隔离账户和测试程序；不改系统权限、自启或全局快捷键来绕过异常。条件不足时，交付待测步骤与预期结果。
4. 给出 `复现步骤 / 故障层与证据 / 最小修复 / 正常、异常与重开结果 / 未测项 / 回退办法`，将真实数据和具体路径留在本地交接。
