# 交接文档 · issue #48 第二游戏程序（可选）

日期：2026-12-02
关联工作项：https://github.com/118coder/guguova-game-space/issues/48

## 一、要解决的问题

有玩家的游戏启动器能打开同一个游戏的两个 exe（同一游戏的不同版本），但设置里只能指定一个"游戏程序"。
玩家从启动器里打开另一个版本时，游戏时长不会被统计。

## 二、最终做法

给游戏条目新增一个**可选**的"第二游戏程序"路径（`ExePath2` / `exePath2`）：

- 它**不参与启动**：启动仍然走原来的主程序（`ExePath`）或登记的启动器（`LauncherPath`），行为零变化；
- 它**只参与计时身份判断**：`ExePath` 和 `ExePath2` 任意一个匹配到新进程，就算这个游戏在运行、开始计时；
- 留空时完全等同于改动之前，老数据不需要迁移。

## 三、改动清单

| 文件 | 改动 |
| --- | --- |
| `Services/LibraryModels.cs` | `GameEntry` 新增 `ExePath2`；`GamePayload` 末尾新增 `ExePath2` 字段 |
| `NativeBridge.Games.cs` | 创建/更新游戏时读写 `exePath2`，路径必须真实存在；`ToPayload` 把它回传给界面 |
| `Services/LauncherService.Process.cs` | 新增 `BodyExePaths()`；`BodyProcessPids`、`FindBodyProcess`、`FindGameProcess` 同时认两个路径（含完整路径匹配、进程名回退、Toolhelp 快照回退） |
| `Services/BackupService.cs` | 导入合并条目时保留第二程序路径 |
| `src/index.html` | 编辑器新增"第二游戏程序（可选）"输入框和浏览按钮 |
| `src/app/03-dom.js` | 注册 `fExe2` / `fPickExe2` 元素 |
| `src/app/22-editor.js` | 打开/重置/保存编辑器都带上第二程序；格式化资料支持"第二游戏程序："标签 |
| `src/app/28-events.js` | 浏览按钮选择 exe 填入第二程序输入框 |
| `src/app.js` | 由 `node tools/build-app.js` 从分片重新拼装生成 |

## 四、验收方法

1. 编辑任意游戏，能看到"第二游戏程序（可选）"一栏，可浏览选择 exe，保存后重开仍显示；
2. 填好第二个 exe 后，从启动器里启动这个版本，游戏时长正常增长（这是 issue #48 的核心场景）；
3. 清空第二程序后，行为与改动前完全一致；
4. 资料导出文本包含"第二游戏程序："一行，导入能回填；
5. 备份/恢复后第二程序路径不丢。

## 五、本地验证结果

- `node tools/build-app.js --check`：通过，`src/app.js` 是最新拼装产物；
- `node --check src/app.js`：语法通过；
- `dotnet build NovaGameSpace.csproj`：0 错误，5 个警告均为项目原有，本次改动未引入新警告。

## 六、风险与注意

- 两个 exe 文件名相同但路径不同时，进程识别优先用完整路径比较，不会互相误认；
- 受反作弊保护、连进程名都读不到的 exe，仍沿用原有的 Toolhelp 快照回退，第二个路径同样生效；
- 第二程序路径保存时会校验文件是否存在，避免填错后静默失效；
- 该字段是新增 JSON 属性，旧版 `library.json` 没有它时按空字符串处理，向后兼容。
