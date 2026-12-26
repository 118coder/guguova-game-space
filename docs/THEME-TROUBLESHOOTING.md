# 主题、封面、开屏与两种模式：按现象排查

[返回维护手册](MAINTENANCE.md) · [设计总则](THEME-DESIGN-SPEC.md) · [单主题档案](themes/README.md) · [界面覆盖清单](THEME-COVERAGE.md)

**默认保留原稿。** “所有主题都检查”不等于“所有主题都重做”。先记录哪个页面、哪个主题、哪个状态、期望和实际差在哪。用确认过的提交或原件对照。只修能复现的部分；想换风格、统一布局或重做整套封面时，先单列提案，确认后再动。

## 1. 说的是哪张卡？

| 用户看到它的地方 | 该看哪里 | 不要做什么 |
| --- | --- | --- |
| 外观 → 界面主题，点它换主题 | **主题概念板**：[主题规范 §13](THEMES.md)、[概念板源](../tools/theme-concepts.html)、`src/app/23-themes.js` 的 `renderThemes()` | 不套分享卡模板，不拿游戏截图、风景图或某个首页缩略图替换 |
| 首页、游戏库、编辑游戏信息 | **游戏封面 / 主视觉**：`Services/MediaService.cs`、`NativeBridge.Media.cs`、`src/app/16-appearance.js`、`22-editor.js`、资料目录 `media/` | 不通过修改主题 JPG 修某一款游戏的取景 |
| 相机键生成的导出图 | **分享卡**：[分享卡规范](CARD-DESIGN.md)、`src/app/08-export.js`、`09-share-cards.js`、`src/share-cards.css` | 不把导出卡规范倒套到外观页 |

**还原外观图：** 先看 `themes/<id>/theme.json` 的 `preview`（现有目录主题通常是 `assets/preview.jpg`）。内置 NOVA 没有同名目录，查 `src/assets/theme-nova-preview.jpg` 和 `src/theme-engine.js` 的 `BUILT_IN`。先比原图文件，再比应用实际请求；仓库本来就是原图时，不重新渲染、不重新压图、不整批覆盖。

**仅在明确要求新做概念板时**，按 §13 做 960×540，再缩到约 264×148 看是否可辨：上方眉标和真实字段，左侧大字标、中文名和字段，右侧只展示主题里真实存在的图形或材质，底部说明条。每个图形都能指回该主题。禁止虚构编号、游戏数据、按钮和占位内容。先出一张对照，不用批量生成覆盖原件。

## 2. 仓库是对的，为什么打开还是旧的？

按顺序定位**第一次不一致**，不要先删缓存。示例：仓库预览和包内图一致，用户目录中同名图不同——此时只能确定“加载了另一份文件”，不能断定可以覆盖它。

| 顺序 | 核对证据 | 这一层最容易漏什么 |
| --- | --- | --- |
| ① 原稿与工作区 | [原稿检查](../tools/theme-scope-check.js) 传确认过的提交号；检查 `theme.json` 的 `id/version/preview/intro`，另看共享 CSS 和渲染代码差异 | 不拿修完的 HEAD 当修前对照。Git 无差异不代表已安装文件一致 |
| ② 程序与资源包 | 核实快捷方式、托盘实例和实际运行 exe。`Services/AssetBootstrapper.cs` 的 `Ensure()` 先看 exe 旁是否同时有 `src/index.html` 和 `themes/`，否则解压内嵌资源到资料根的 `runtime/<版本-内容标识>/assets/` | 同一版本号也可能是不同构建；不要拿 `dist/` 里刚生成的文件冒充正在运行的那份 |
| ③ 用户主题 | `Services/StoreService.cs` 的 `AppPaths.Root` 默认是 `%LOCALAPPDATA%\NOVA Game Space`，可由 `NOVA_DATA_ROOT` 改写。核实实例实际使用的根目录；`NativeBridge.cs` 把 `nova.site` 指到网页资源、`nova.themes` 指到用户的 `themes/`、`nova.media` 指到 `media/` | 真正展示的目录主题可能是玩家自改版。只核对相关文件，不上传整个 `library.json`、备份或日志 |
| ④ 是否复制了新主题 | `Services/ThemeService.cs` 构造时 `SeedBundledThemes()` 先比 `.bundled-seed`，标记相同则跳过。需要复制时，`IsBundledNewer()` 对有效且不同的版本优先比较版本；相同或无法比较再看目录及文件最新写入时间 | 标记按路径、大小、时间等计算，不是逐文件内容证明。本机高版本不会自动降级；不要删标记、伪造时间或抬版本压过它 |
| ⑤ 页面实际显示 | 核对 `NativeBridge.Themes.cs` → `listThemes` 返回的 `previewUrl`、`ok`、重复 ID；目录预览 URL 带版本参数。`src/theme-engine.js` 的 `refresh()` 清内存样式缓存，重新取清单 | “刷新主题”不等于重新复制内置主题。当前主题失效时界面可能切回 NOVA；先查原因。滚动到目标卡片，核对实际加载图，再在隔离账户真退出重开 |

**比对方法。** 取同一张图对比文件内容，不靠文件名、大小、修改日期或肉眼。示例仅在仓库里读取一张图：

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath '.\themes\riot\assets\preview.jpg'
```

有权读取的包内副本、运行副本分别用同一命令换成相应路径。文本还要区分换行差异。哈希不同只表示内容不同，不说明哪份应被删除。未确认来源、出现自改或只有截图没有原件时，停止写入并列出差异。

**确需恢复本机文件时**：先列出来源、目标、变更前摘要、备份位置，取得明确授权。确认程序正常退出，没有未结束的游戏与写入；在资料目录外按相对路径备份并核验摘要，包括可能被改写的清单。写前再比一次，内容已变就停。只恢复已确认的文件，检查摘要、主题选择与重开结果。失败时按备份清单逐项回退；不删除其他主题、存档或缓存。没有独立的本机授权就只提交排查结论。

## 3. 为什么第一段总是默认动画？

分开看：**程序启动开屏**、外观里切主题的幕布、点击“开始游戏”的过场是三条路径。静态加载提示也不是默认动画。外观页点“预览”正常，不能证明冷启动正常。

1. **选中后真保存了吗？** `src/theme-engine.js` 的 `activate()` → `NativeBridge.Themes.cs` 的 `SetTheme()` → `StoreService.Save()`。在隔离资料里确认下次 `boot.settings.theme` 仍是所选 ID。只恢复选择时 `23-themes.js` 的 `startThemes()` 用 `persist: false`，不应调用 `setTheme`。
2. **拿对预设了吗？** `NativeBridge.cs` 的 `BuildBootPayload()` 返回 `themeIntro`。按实际清单的 `intro` 比，不按主题 ID 猜。例：`riot → vinyl`、`summer → draft`、`grimoire → unseal`，内置 NOVA 为 `gilded`。查 `src/intro.js` 的注册与回退；老档案里的例子不一定是当前预设。
3. **首段选对了吗？** `src/app/29-boot.js` 恢复设置后同步动效和布局，再启动主题加载。清单或 CSS 慢过约 2.5 秒时，优先使用宿主提供的 `themeIntro`；旧宿主没有该字段时靠届时已到的清单，否则才回退。`src/index.html` 与 `src/intro.css` 在预设未确定前隐藏默认图案。看 `#introOverlay` 首次 `is-playing` 的 `data-intro`，不能只看最后一帧。
4. **先模拟，后实机。** 从仓库根运行 `node tools/theme-boot-check.js`。它在独立浏览器中模拟宿主，逐套检查预设与最终主题，还测 RIOT 慢清单（3.35 秒、沉稳）、SUMMER 慢 CSS（3.25 秒）、GRIMOIRE 旧宿主正常清单、安全档跳过。它不读取真实设置，不验证 C# 确实传了字段、真实声音或实际存盘。
5. **桌面验收需单独授权和隔离。** 在测试账户选择非默认主题，确认保存，真正退出托盘实例再重开。核对首段、最终主题、普通/沉稳状态；分别试自然结束、跳过不迟响、减少动效缩短、安全档跳过。再换一套重复。相同构建重复打开可能只唤醒旧窗口，异构建可能结束旧实例；不要对玩家实例试验。

## 4. 普通模式正常，沉稳或窄窗出错

先看 [沉稳模式规范](IMMERSIVE-DESIGN.md)。`html.calm` 管版式，全屏只改变窗口，减少动效另有设置。当前主动打开沉稳时，`20-prefs.js` 的 `setCalm()` 会关闭已启用的减少动效；测组合时记下切换顺序和最终开关值。

| 步骤 | 应看到什么 | 先查 |
| --- | --- | --- |
| 普通窗口 → 全屏 → 退出全屏；沉稳下重复 | 版式不因全屏切换，选中项不变，导航和窗口按钮可操作 | `13-views.js`、`20-prefs.js`、`src/app.css` |
| 演示库准备足够多的游戏（例如 30 款），选最后一款；横竖排切换，宽窗 1366×768 缩至 960×600 再放大 | 窄窗或沉稳可能实际横排；选中项仍在可见区域，顶栏不换行、不遮挡关闭键 | `12-hero.js` 的 `railIsVertical()` 看实际 `flex-direction`，不能只看保存的 `layout` |
| 沉稳首页用方向键或手柄在操作行和游戏带间移动；进弹窗再返回，关闭沉稳 | 焦点清晰、弹窗不穿透；退出沉稳不残留焦点框。鼠标也能操作 | `26-input.js`、`27-immersive.js` 的 `immersiveHome()`、`immersiveRing()` |
| 切换主题，退出重开；空库、全隐藏各试一次 | 不丢主题和模式；隐藏游戏不出现在首页；没有游戏时仍能进入库和设置 | `29-boot.js`、`14-library.js`；演示库可先运行 `node tools/feature-checks.js`（在临时副本） |

**如何保持原设计：** 共享布局或行为问题修公共层，单套配色和材质先查该主题的 `interfaces.css`、`theme.css`；NOVA 查 `src/theme-nova.css`。共享 `src/theme-slots.css` 不写具体主题 ID。参照 [接口 §16](THEME-INTERFACES.md)、[控件 §3.2.1](THEME-DESIGN-SPEC.md) 和对应档案。确认要交付的目录主题 CSS 修改才按规范同步该主题版本，不改无关清单或软件版本。先在隔离目录验收，不自动同步到玩家电脑。

**交付对照：** 局部修复给出相同尺寸、同一数据、同一状态的前后图或测量值。共享控件遍历内置和所有目录主题，复查默认、悬停、键盘焦点、禁用、条件显示；至少对深色和纸面主题量实际底色对比度（正文 4.5:1，大字 3:1）。按手册列出已测、未测、既有问题，别为了让报告变绿改变整套设计。
