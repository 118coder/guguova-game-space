# 交接文档：GRIMOIRE 5.2「旧纸横卡片」整版重做

日期：2026-12-05
仓库：`nova-game-space-desktop`（`main` @ `54f9cd8`，v1.22.0）
状态：**已改源码；未提交、未发版、未重打 dist / legacy 发行包。** 主题和公共文件已经同步到你实际运行的正式版（见第八节）。

运行副本有三处，**第三处才是你平时用的**：① 用户主题目录 `%LOCALAPPDATA%\NOVA Game Space\themes\grimoire\`（主题文件夹）；
② 调试输出 `bin/Debug/net10.0-windows/win-x64/`（你并不运行它）；③ 桌面正式版单文件的运行时
`%LOCALAPPDATA%\NOVA Game Space\runtime\1.22.0-48be842587\assets\src\`（公共文件，第八节才补上）。
打开启动器 → 外观 → 选「冒险者档案 · GRIMOIRE」即可看到；你当前用的主题是「黄昏炼金」，要切过去。

一句话历史：5.0「秘仪档案局」→ 5.1「森林档案册」→ 5.2「旧纸横卡片」（当前）。

---

## 一、这次做了什么（结论先行）

一句话设计：**暗色的桌子上摊着一张撕了边的旧纸横卡片：墨字、左缘一条花纹带、一枚极淡的钟表刻线、一枚「已登记」贴纸。**

| 用户要求 | 落点 |
|---|---|
| 1. 首页按规范做成横向卡片 | `.hero` 宽 `min(880px, 66vw)` 靠左，撕边旧纸，内容单列（DESIGN.md §2）。 |
| 2. 质感从简、好看，只借「档案 / 登记簿」这类印刷品的质感，不照搬任何游戏界面；照片、印章、打字机、胶带、装订环全部拿掉 | 只剩一张纸、一种墨、一截金线；档案感靠登记处抬头、档号、借阅记录三样真实数据（§1、§12）。 |
| 3. 字体和其它主题统一（思源黑体 / 思源宋体 / Cascadia Mono）；文字清晰不发虚 | 字族与其它主题一致；`-webkit-font-smoothing: auto`，数字统一 `tnum`（§5）。 |
| 4. 开场与切换幕布用同一张纸，版式从简 | `unseal` 2300ms 与切换幕布都复用首页那张撕边旧纸；纸面只留三行墨字（§7.1、§7.2）。 |
| 5. 主题封面是概念板（和其它主题一样），不是随手一张图 | `tools/theme-concepts.html` 的 `.board.gr`（编号 No.07），由 `render-concepts.js --only=grimoire` 出图，转 960×540 JPEG 覆盖 `assets/preview.jpg`（§10）。 |
| 6. 沉稳模式（沉浸式）一起重做，不遗漏 | 封面铺满 + 左下角撕边旧纸底板 + 右下角状态卡 + 底部图标带；主题只给 `--im-*` 材质（§8）。 |
| 7. **任何界面、任何尺寸、沉稳模式都不许出现纸上的浅色字、暗底上的深色字** | 启动器浅色文字令牌在根上改墨色，顶栏 / 底栏 / 睡眠幕 / 启动幕四处再改回夜墨；`text-audit --layers` 20 个取景 0 处不达标（§11）。 |
| 8. 中文不小于 13px（23 个取景 660 处中文，清到 0） | `interfaces.css` 的「TYPE FLOOR」段按组件抬到 13px；`text-size-audit` 23 个取景、660 处中文，小于 13px 0 处（§5）。 |
| 9. theme.json / DESIGN.md / 项目各文档同步成 5.2 | `theme.json` 升到 5.2.0；`DESIGN.md` 按 5.2 整份重写（§1–§14）；项目各文档同步（见第二节）。 |

## 二、改动文件

| 文件 | 改了什么 | 备注 |
|---|---|---|
| `themes/grimoire/theme.css` | 整个主题的样式。现在是**四段叠出来的**（从上往下依次覆盖）：5.0「秘仪档案局」骨架 → 5.1「森林档案册」零碎规则 → 5.2「旧纸材质」（生效的颜色令牌、桌面、按钮、档案柜、游戏库 / 外观外壳、弹窗）→ 5.2「首页：横卡片」（纸纹、撕边、贴纸、首页版式、尺寸分档、沉稳模式）。文件头有完整说明；过期注释已逐条标清哪些被覆盖。 | 另修了一处 5.0 遗留 bug：首页主视觉原来把背景尺寸写死成 `cover`，现在读取 `--nova-hero-size` / `--nova-hero-position`，外观页「编辑取景」里的放大对首页生效了。 |
| `themes/grimoire/interfaces.css` | 把令牌接到启动器的插槽上，外加必须带选择器的规则。段落：APP CHROME / 引擎设置 / 外观取景 / SETTINGS / INK SAFETY（墨色安全）/ **TYPE FLOOR（字号底线，新增）** / DIALOG / PICKER / 外观页实时预览 / LAUNCH / SLEEP / TOAST / IMMERSIVE / SHARE CARDS。 | 另修了一处 5.0 遗留 bug：删掉了把取景框比例写死成竖版 `.75` 的旧规则，现在用启动器默认的 16:9，和铺满窗口的首页对得上。 |
| `themes/grimoire/theme.json` | 版本 5.2.0、描述、开场 `unseal`、`curtainMs` 620、features 全部 `none`、对外令牌（`--accent #7a2230`、`--accent-2 #b3924c`）。 | 音效 16 个文件没动。 |
| `themes/grimoire/DESIGN.md` | 按 5.2 整份重写（§1–§14）。 | 事实与验收以它为准。 |
| `themes/grimoire/assets/preview.jpg` | 新的 960×540 封面（从概念板出图）。 | 替换旧封面。 |
| `tools/theme-concepts.html` | 新增概念板 `.board.gr`（编号 No.07），DESK 色值 `#171712`。 | 顺带恢复了被误删的兄弟板（黄昏 / Steam / 夜航）显示规则。 |
| `src/intro.css` + `src/intro.js` | （启动器公共文件）新增开场预设 `unseal`「档案启封」2300ms——同一张撕边旧纸落下（620ms），抬头 / 档名 / 一句话三行墨字依次显影，中间一截短金线；桌面色 `#171712` 与主题 `--t-desk` 一致；跳过提示 13px。 | 开场 / 幕布出现时主题样式可能还没就位，纸的配方要单独拷一份。 |
| `src/motion.css` | （公共文件）切换主题的幕布换成同一张旧纸——从上方落下盖住窗口 440ms → 停住换样式 620ms → 再提回 400ms；纸面居中三行墨字。 | 同上，纸的配方单独拷一份。 |
| `src/fx-record.js` | （公共文件）新增 `--nova-hours-text` / `--nova-minutes-text` / `--nova-launches-text` / `--nova-days-text` 四个带引号的副本。 | CSS `content` 只吃字符串，数字记号会让整条声明失效。 |
| `tools/text-size-audit.js` | **新增**：字号审计——23 个取景，中文低于 13px 退出码 1；纯拉丁 / 数字微标签低于 11.5px 只报告。 | 字号底线的验收工具。 |
| `tools/text-audit.js` | 公共工具：新增可选开关 `--layers`，加上后不再跳过启动幕 / 开场 / 提示条；不加时行为完全不变（nova 首页改前改后都是 57 个标签、0 个问题）。 | 动机：这三层一直被审计跳过，grimoire 启动幕的低对比度就是这样漏掉的。 |
| `tools/layout-fit.js` | 公共工具：用 `Emulation.setDeviceMetricsOverride` 把视口钉成真实尺寸。 | 原来无头窗口比设定的小 26×93px，1080×600 会被算成低于启动器自己的 960×600 下限。 |
| `docs/THEME-DESIGN-SPEC.md` | grimoire 11 行 + 2 条说明。 | 主题规范。 |
| `docs/THEME-INTERFACES.md`、`docs/IMMERSIVE-DESIGN.md`、`docs/THEMES.md`、`README.md`、`docs/CARD-DESIGN.md` | 同步 5.2；`docs/THEMES.md` §14.6 重写。 | 项目文档。 |
| `docs/THEME-KIT.md` | 示例换成 5.2 主视觉铺满窗口的真实写法。 | 项目文档。 |
| `docs/SFX-BRIEF.md` / `docs/SFX-MAP.md` | 各加一条带日期的说明。 | 音效没重做，只留说明。 |

## 三、关键实现点

- **纸的配方（DESIGN.md §3）**：纸色 `--t-paper #cdc2ae` + 168deg 渐变，细颗粒 140×140、云斑 480×480、淡暗角、左缘 20×32 花纹带、400×400 钟表刻线，撕边是 211 个点的多边形，投影 `drop-shadow(0 26px 38px rgba(0,0,0,.55))` 挂在外层，桌面 `#171712`。这份配方**一份源头、三份拷贝**：源头在 `theme.css`，拷贝在 `src/intro.css`（`--ar-*`）、`src/motion.css`（`--tc-*`）、`tools/theme-concepts.html`（`.gr-*`）——开场 / 幕布出现时主题样式可能还没就位，概念板是独立页面，引用不到主题令牌。**改纸要四处一起改。**
- **首页横卡片（§2）**：`.hero` 宽 `min(880px, 66vw)` 靠左；撕边裁切在 `.hero-inner`，投影挂在外层 `.hero`——**不能画在同一层**，否则投影会被撕边裁掉（WebView2 159 实测）。贴纸是 `.hero::before`，68px 菱形、压右上角略探出纸外、转 6°，没有游玩记录时不显示；尺寸分档 ≤900 / ≤840 / ≤780 / ≤700（窗口高度）。
- **墨色安全（§11）**：启动器自带的浅色文字令牌在根上改成墨色；仍然发暗的四处壳层（顶栏、底栏、睡眠幕、启动幕）再改回夜墨——见 `interfaces.css` 的「INK SAFETY」段。纸上只用 `--t-ink` / `--t-ink-2` / `--t-muted`，暗底只用 `--t-night-ink` / `--t-night-ink-2`；`--t-faint` 只画线不写字。
- **字号底线（§5）**：`interfaces.css` 的「TYPE FLOOR」段按组件成组抬到 13px，全带主题前缀、没有用 `!important`；层级靠字重和墨色区分。960×600 下卡片名放不下，卡片最小宽度从 164px 放到 184px。
- **启动幕（§7.3）**：进游戏动画 `grLay`（主视觉 104% → 原位并显影，620ms，沉稳模式不播）。5.1 的「火漆盖章」`grStamp` 在 5.2 重做时被弄丢了，启动幕一度退回启动器默认的 2.4 秒推近，这次按纸的语言补回。抬头「// 启动中」和「按 Esc 退出」原来用纸上的金 `--t-gold`（暗底上只有 3.83:1），换成暗底用的 `--t-gold-hi`（约 8.2:1）；就绪提示不再「呼吸」变暗；档名改成单一夜墨（原来按字标配方上渐变，后半截酒红压在暗底上发暗）。
- **金色有两套别混用（§4）**：`theme.json` 的 `--accent` / `--accent-2` 由启动器写在页面根上，优先级高于 `theme.css`；纸上的细线用 `--t-gold`，暗底上的金字用 `--t-gold-hi`。
- **沉稳模式（§8）**：封面铺满 + 左下角撕边旧纸底板 + 右下角状态卡 + 底部图标带；主题只给材质（`--im-*` 插槽）。窗口版矮屏会关掉简介，沉稳模式的纸更大所以把简介重新打开，窄而矮（≤1020 宽且 ≤700 高）放不下时再关。
- **概念板（§10）**：`tools/theme-concepts.html` 里的 `.board.gr`，编号 No.07。出图用 `node tools/render-concepts.js <输出目录> --only=grimoire`（需要启动器开着调试端口），再转成 960×540 的 JPEG 覆盖 `assets/preview.jpg`。

## 四、验证记录

以下均为 2026-12-05 由 ZCode 在本机实测，不是估算。

| 检查 | 命令 | 结果 |
|---|---|---|
| 字号底线 | `node tools/text-size-audit.js --themes=grimoire` | 23 个取景，中文字 660 处，小于 13px **0 处**；纯拉丁 / 数字微标签 246 处，小于 11.5px 120 处（见第五节的例外） |
| 墨色安全（含启动幕 / 睡眠幕 / 提示条） | `node tools/text-audit.js --themes=grimoire --views=home,home-stress,library,library-search,library-select,appearance,appearance-framing,settings,detail,engine,editor,picker,scanner,import,dialog,context,notif,profile,sleep,launching --layers` | 20 个取景全部通过，**0 处不达标**，3 处「量不了」：「底层引擎」「Anime4K ·」「−」键——已放大截图人工复核，都是纸上的墨字，清晰可读（「−」键按计算样式 9.19:1） |
| 启动幕就绪态（「按 Esc 退出」） | 临时脚本（给 `#launchOverlay` 加 `is-ready`） | 12 处文字全部 ≥ 4.5:1，最低 5.35:1；「按 Esc 退出」6.17:1 |
| 开场层 | 临时脚本（关掉减弱动效后播放，等墨字显影完再量） | 4 处全部 ≥ 4.5:1：标题 8.58、副行 6.56、抬头 8.67、跳过提示 6.44 |
| 审计工具没被改坏 | `node tools/text-audit.js --themes=nova --views=home` | 改前改后都是 57 个标签、0 个问题 |
| 插槽映射 | `node tools/theme-slot-check.js --strict` | 14 个主题全部通过 |
| 布局适配 | `node tools/layout-fit.js --themes=grimoire` | 6/6（1920×1080 到 1080×600），按钮到档案柜的间距 34–39px |
| 沉稳模式 | `node tools/immersive-audit.js --themes=grimoire` | 14/14 可读 |
| 全取景溢出 | `__novaExport.audit()` | 44 个「视口 × 取景」组合 0 个问题 |
| 人工看图 | 首页 1920×1080 / 1439×1124 / 960×600、启动幕（普通 / 就绪）、睡眠幕、设置、游戏库、外观页 | 字读得清，无挤压 / 截断 / 滚动条，纸上无浅字、暗底无深字 |

**本轮没有重跑的两条**：`node tools/export-all.js` 和 `node tools/probe-graphics.js` 要连着「开了调试端口的真实启动器」才能跑，
收尾时没有去启动它。等价的检查是无头宿主里的 `__novaExport.audit()`（上表，44 个组合 0 个问题）；
发版前建议在真实启动器上把这两条补跑一次（`DESIGN.md` §14 的清单里有命令）。

## 五、已知限制 / 没做的

1. **音效没重做**：`themes/grimoire/sounds/` 的 16 个文件还是 10 月按旧版「羊皮纸 + 蜡封」做的。纸摩擦、沉稳一击、小钟和现在「一张旧纸落下」还对得上，所以没动；两份音效文档里加了带日期的说明。要不要按 5.2 重做由用户决定。
2. **纯拉丁 / 数字小字的例外**：120 处 9–11px 保持启动器默认——封面上的平台徽标（STEAM / EPIC）、快捷键键帽、路径和色值、游戏库里的英文副名。拉丁大写和数字在这个字号下清楚，放大会挤坏密集行。写在 DESIGN.md §5。
3. **审计工具量不到的两处状态**：开场层（减弱动效下 320ms 就收场）和启动幕就绪态，要用临时脚本量；另有上表的 3 处「量不了」靠人工复核。
4. **`theme.css` 四段叠加是技术债**：5.0 / 5.1 的旧规则还在，靠「后写的赢」压着。改颜色只动后两段；删任何一条旧规则都要重新核对级联。
5. **纸的配方一份源头三份拷贝**（见第三节），改纸要四处一起改。
6. `src/intro.js` 里旧的 `seal` 开场预设还注册着，已经没有主题在用，可以清理。
7. 没提交、没发版、没重打 dist / legacy 发行包。
8. 文档里**故意保留**的旧说法（属于历史记录）：`docs/THEME-COVERAGE.md` 按版本记的覆盖表、`docs/IMMERSIVE-DESIGN.md` 的实测与踩坑记录、`docs/DESIGN-PHILOSOPHY.md`（整份停在 2026-10-21）、各发行记录。
9. 临时文件已清理（见第六节）；仓库 `core.autocrlf=true`，工作区里有的文件是 LF、有的是 CRLF，提交时 git 会统一，不影响内容。
10. `export-all.js` / `probe-graphics.js` 本轮没有重跑（需要真实启动器，见第四节的说明）。

## 六、本地怎么看、怎么验

- 看：重开启动器 → 外观 → 选「冒险者档案 · GRIMOIRE」。
- 验：上面表里的命令（在仓库根目录跑）。改了主题之后，把运行副本再同步一次：把 `themes/grimoire/` 下的 `theme.css` `interfaces.css` `theme.json` `DESIGN.md` `assets/preview.jpg` 拷到 `bin/Debug/net10.0-windows/win-x64/themes/grimoire/` 和 `%LOCALAPPDATA%\NOVA Game Space\themes\grimoire\`；`src/` 下的 `intro.css` `intro.js` `motion.css` `fx-record.js` 拷到 `bin/Debug/net10.0-windows/win-x64/src/`。
- 临时文件（2026-12-05 收尾时直接删除，不进回收站）：仓库里的 `_concept-out/` 整个目录（11MB，这一轮的临时脚本和截图）、`E:/网页小工具/游戏启动器/_concept-out/` 整个目录（162MB，审计日志、截图、中间稿）。系统临时目录里的 `/tmp/ttc-head.html`、`/tmp/enumwin.ps1` 核对时已经不存在。同步运行副本用的 `sync.sh` 也随目录一起删了，所以上面手写了等价的拷贝清单。
- 保留的备份：`E:/网页小工具/游戏启动器/backups/grimoire-5.1-preview-20261205/`（5.1 时期的封面两张、`theme-5.2-pre-hero.css`、`theme-before-texture.css`）。

## 七、下一步建议

1. 提交（`_concept-out/` 已删，不会入库）；共享文件改了 `src/intro.css` / `intro.js` / `motion.css` / `fx-record.js` 和三个工具，发版前把其它主题也回归一遍。
2. 发版时重打 dist / legacy 包，并用 `tools/render-concepts.js` 确认封面还是新的。
3. 清掉没人用的 `seal` 开场预设；择机把 `theme.css` 里 5.0 / 5.1 的旧段真正删掉（要逐条核对级联）。
4. 其它主题也可以跑 `node tools/text-size-audit.js --themes=<id>` 看自己的字号底线。
5. 音效是否按 5.2 重做，等用户决定。

---

## 八、2026-12-05 下午续：动画为什么你看不到 + 黄昏卡片（未完成）

> 下一步怎么做、最终要做成什么样，全在仓库根目录的《视觉设计路线-GRIMOIRE.md》。这一节只记事实。

### 8.1 纠正一个错误：你真正运行的不是调试输出

- 你用的是桌面上的正式版单文件 `C:\Users\12290\Desktop\专业文件\GUGUOVA-1.22.0-single.exe`（12 月 2 日打包，内容戳 `48be842587`）。
- 它加载网页的目录是安装时解包出来的 `%LOCALAPPDATA%\NOVA Game Space\runtime\1.22.0-48be842587\assets\src\`；主题从 `%LOCALAPPDATA%\NOVA Game Space\themes\` 读。
- 所以前几轮「同步运行副本」只到了主题文件夹和调试输出：主题的改动能看到，写在公共文件里的改动（开场、切换幕布、进游戏动画、游玩记录文字）一直没到过你那边。旧的开场程序不认识 `unseal`，只能退回默认开场。
- 证据：`D:\NOVA Game Space\cache\webview2\.renderer-version` 的内容是 `1.22.0.0:48be842587`，你 14:39 那次启动没有改写它（调试输出的内容戳是空的，会改写）。

### 8.2 已做：把公共文件补进正式版运行时

- 仓库 `src/` 和运行时 `src/` 只差 4 个文件：`intro.css`、`intro.js`、`motion.css`、`fx-record.js`。已拷进运行时 `assets\src\`，逐个比对与仓库一致（忽略行尾）。原件备份在 `E:\网页小工具\游戏启动器\backups\legacy-runtime-src-1.22.0-before-20261205\`。
- 这 4 个文件也同步到了 `bin\Debug` 和 `bin\Release` 的 `src\`。
- 删了缓存标记 `.renderer-version`，下次启动会自动清一次网页缓存。
- **在真实启动器上实测过**（软件渲染模式，带调试端口重启了一次）：开场预设 `unseal` 正常播放；切换幕布 `data-variant = grimoire`，背景是纸的素材（渐变 + 细颗粒 + 云斑）；进游戏 `animation-name = grLay`（0.62s）；全程 0 条报错；「减弱动效」「沉稳模式」你都没开。帧图 92 张在 `E:\网页小工具\游戏启动器\_dusk-tmp\a2\frames\`，报告在 `…\a2\report.md`。测试完启动器已关闭、主题切回「黄昏炼金」。
- **这不是长久之计**：运行时目录是安装包解包出来的，下次更新启动器会被重新解包覆盖。根治办法是把仓库里的改动提交、重新打包发版。

### 8.3 没做完：黄昏炼金首页卡片还原

- 你的要求：只把黄昏的首页卡片还原成之前的版本（上游仓库原版），其它已经优化和修改过的不动。
- 现状：你用的黄昏是用户主题目录里的 3.0.1（昨晚改的，**只存在于用户目录，仓库里没有**）；仓库 `themes/dusk/` 是上游原版 2.0.18，和远端 `origin/main` 完全一致，也和正式版自带的一致。
- 进度：**只做了备份**（`E:\网页小工具\游戏启动器\backups\dusk-3.0.1-before-card-revert-20261205\`，4 个文件），执行中途停了。用户目录里的黄昏没有被改动，仓库里没有残留。
- 做法和验收标准：《视觉设计路线-GRIMOIRE.md》§9。

### 8.4 动画本身

- 现在的状态是「三段动画都能在你的启动器里正确出现」，分镜还是第一版（按「版式从简」做的）。
- 「继续优化」的精修分镜（开场和首页用同一张纸、同一位置；幕布的文字等纸落定再显影等）写在《视觉设计路线-GRIMOIRE.md》§5–§7，**没有实施**。

---

## 九、2026-12-05 傍晚：黄昏 3.0.2 首页卡片还原（独立任务，已完成）

> 这一步动的是**黄昏**主题，不是冒险者档案。需求原文：「图一（黄昏炼金）这个卡片里面，还是还原成之前的版本（可以看看上游仓库原版）好了，至于其他已经优化和修改过的就不要动。」

### 9.1 结论

黄昏从 3.0.1 升到 **3.0.2**：首页那张委托卡（抬头 / 标题 / 简介 / 标签 / 按钮 / 贴照 / 火漆印 / 进度条 / 开启缩放）**逐属性还原成上游 2.0.18**；卡片以外 3.0.x 做过的优化**一处未动**（1604 个节点 0 差异）。

用户当场确认的口径是**完全照上游原版**，所以标题也一起还原了——上游标题是白色渐变压在浅纸面上，对比度只有 **1.66:1**，基本看不清。这是这次唯一的代价，改回去只要一行（见 9.5）。

### 9.2 先查清的事实（省得再走弯路）

| 事实 | 说明 |
|---|---|
| 「之前的版本」= 2.0.18，就有委托信 | 上游 2.2「黄昏委托信」本来就有撕边、图钉、麻绳、贴照、火漆印、受理章、署名。3.0.1 并不是「加了一堆装饰」，而是**沿用**了这套，只改了火漆印形态、受理章位置、撕边幅度与倾斜、标题颜色 |
| 上游首页标题本来就是糊的 | `.hero-logo` 吃到框架层的浅色渐变（`-webkit-text-fill-color: transparent`），3.0.1 用一条 `!important` 墨色规则修过。还原 = 把这个 bug 也一起还原 |
| 3.0.1 的 `.progress-block` 多了 `position: relative` | 上游没有，计算值是 `static`。所以上游那枚「已受理」章其实落在卡片外、**根本看不见**；还原后同样看不见 |
| 上游的卡片内框阴影在 `interfaces.css` 里 | `themes/dusk/interfaces.css` 第 368 行 `.view-home .hero-inner::before` 那条金线 + 纸边内阴影；只改 `theme.css` 是对不上的 |

### 9.3 做法（`themes/dusk/theme.css` 末尾一段）

把上游 2.0 主区 → 2.0 响应式 → 2.1 精修 → 2.2 委托信四段里与卡片相关的规则**逐行原样抄一份**，按上游的先后顺序追加在文件末尾，靠「后写的赢」压住上面 3.0.x 的卡片规则。段末另加三条「残留复位」（上游没设、3.0.x 设过的属性）：

- `.hero::after { font-weight: 400 }`（火漆印字重）
- `.progress-block { position: static }`（让受理章像上游一样落到卡片外）
- `.progress-block::before { bottom: auto }`（上游是 `top: -42px`）

另有一处**故意偏离上游**：2.1 的 `.meta-row { font-size: 12px }` 收窄成 `.hero-inner .meta-row`。不改的话，960×600 下**详情页**的同类标签会被一起抬到 12px（上游本来就是这样，但那是 3.0.1 修过的，属于「卡片之外」）。

`theme.css` 里 3.0.1 的那条墨色标题 `!important` 规则，选择器从 `:is(.hero-logo, .detail-logo, .appearance-logo, .editor-logo)` 改成 `:is(.detail-logo, .appearance-logo, .editor-logo)`，把 `.hero-logo` 摘出去。

### 9.4 验收（无头宿主，同一份假数据，2026-12-05）

| 检查 | 方法 | 结果 |
|---|---|---|
| 卡片区域 = 上游 | `.stage` 子树每个元素（含 `::before` / `::after`）的全部计算属性 + 相对 `.hero` 的位置，与上游 2.0.18 逐条比 | 1439×1124 / 1408×731 / 960×600 **三档 0 处差异** |
| 卡片以外 = 3.0.1 | body 全树去掉 `.stage`，与 3.0.1 逐条比 | 1439×1124、960×600 各 **1604 个节点 0 处差异** |
| 唯一例外 | `.stage` 自身高度 | 3.0.x 顶栏 76px、上游 82px，视口高差 6px。属卡片之外，按「其他不要动」保留 |
| 布局 | `node tools/layout-fit.js --themes=dusk,_dusk302` | 12/12（6 档窗口 × 2 主题），cta→dock 34–39px |
| 沉稳模式 | `node tools/immersive-audit.js --themes=_dusk302` | 14/14 可读 |
| 文字对比度 | `node tools/text-audit.js --themes=_dusk30x --views=home,library,settings,detail --layers` | 3.0.1 = 67 处低于 AA，3.0.2 = 68 处；**新增的 1 处就是标题**（1.66:1）。其余四档视图数字未变 |
| 看图 | 1439×1124 / 1408×731 / 960×600 三档截图 | 与上游渲染逐像素一致；无挤压、无滚动条、进度条与开关完整 |

### 9.5 想改回清晰标题时怎么做

在 `themes/dusk/interfaces.css` 那条「墨色实字」规则的选择器里把 `.hero-logo` 加回去（`color / background / -webkit-text-fill-color / text-shadow / filter` 都是 `!important`），或者在 `theme.css` 末尾的还原段后面补一条同权重的 `.hero-logo` 墨色规则。改完卡片区域就不再是 0 差异——这是有意为之，要在 `DESIGN.md §10` 里同步说明。

### 9.6 改动文件与落地位置

| 文件 | 变化 |
|---|---|
| `themes/dusk/theme.css` | 3.0.1 全文 + 末尾新增「3.0.2 · 首页卡片还原至上游 2.0.18」段（约 700 行，含上面三条复位）；墨色标题规则摘掉 `.hero-logo` |
| `themes/dusk/interfaces.css` | 3.0.1 版（与 2.0.18 的差别只有详情页一条注释色，属卡片之外，保留 3.0.x 的） |
| `themes/dusk/theme.json` | 版本 `3.0.2`，描述补一句「首页卡片按 2.0.18 原样还原」 |
| `themes/dusk/DESIGN.md` | 末尾新增 §10（3.0.2 的范围、做法、三条复位、验收数字、已知代价） |
| `themes/dusk/assets/preview.jpg` | 与 2.0.18 相同，未变 |

- 仓库里已经落地：`E:\网页小工具\游戏启动器\nova-game-space-desktop\themes\dusk\`（`git status` 里这 4 个文件是 modified）。
- 你实际运行的那一份也同步了：`C:\Users\12290\AppData\Local\NOVA Game Space\themes\dusk\`（`theme.json` 已是 3.0.2，四个文件与仓库逐字节一致，忽略行尾）。**不用清缓存标记**，主题不走 `src/` 那套缓存。
- 备份：`E:\网页小工具\游戏启动器\backups\dusk-2.0.18-before-3.0.2-20261205\`（仓库原版 2.0.18 全套）；3.0.1 的备份在 `E:\网页小工具\游戏启动器\backups\dusk-3.0.1-before-card-revert-20261205\`。
- 截图存档：`E:\网页小工具\游戏启动器\_dusk-3.0.2-截图\finalshot\dusk\`（1439×1124 / 1408×731 / 960×600 三张）。
- 临时目录、临时脚本（`tools/_snap.tmp.js`、`_mkhero.tmp.js`、`_dbg*.tmp.js`）和两个临时测试主题（`themes/_dusk301`、`_dusk302`、`_dusk2018`）已全部删除，`_dusk-wk`（283MB 快照/日志）也已删除。

### 9.6b 看图后的追加修正（2026-12-05 18:30）

用户看图指出：**信封卡片周围多了一圈边框**。定位结果：

- 来源是 `themes/dusk/interfaces.css` 第 367 行 `.view-home .hero-inner::before` 的 `inset 0 0 0 5px #fdf6e8`（5px 米白）+ `inset 0 0 0 6px rgba(181,138,75,.55)`（6px 金线）。**这条上游 2.0.18 本来就有**，不是这次改动新加出来的，只是窗口一小、纸面一窄，它就看着像信封外面另有一道边框。
- 处理：只保留投影 `0 30px 70px -40px rgba(48,37,26,.62)`，两圈内侧描边删掉。纸内侧 14px 处的 1px 金线和四角金点（2.2 原配方）保留。已同步到用户主题目录。
- 因此「卡片区域与上游 0 差异」这句话现在要打个补丁：**除 `.hero-inner::before` 的 box-shadow 一项外，其余仍是 0 差异**（这一点是有意为之，写进了 `DESIGN.md` §10）。
- 顺带提醒用户：如果启动器里看到还带着旧样子（标题深色、卡片里没有「开启缩放」行），说明它加载的还是改之前那份 css，**关掉启动器重开，或在外观页把主题切走再切回黄昏**，才会读到 3.0.2。

### 9.7 没做的

1. 没提交、没发版、没重打 dist / legacy。
2. 冒险者档案的动画精修（路线图 §5–§7 的 P1/P2/P3）仍未做，也没问过用户要不要做。
3. 黄昏 3.0.x 的音效仍是 2.x 那套，没动。

---

## 十、2026-12-05 18:50：主题封面按 §13 统一概念板重做（已完成，5.2.2）

> 本节含一次返工：第一版（5.2.1）加了主题里并不存在的酒红块、火漆、小纸样，用户看图后要求删掉。
> 最终版 **5.2.2**，规矩记在 §10.8。

### 10.1 结论

`themes/grimoire/assets/preview.jpg` 换成新的概念板：**右栏从「游戏条目卡 + 三个按钮 + 游玩数据」
改成一张撕边旧纸**，纸上只留主题实机里真实存在的四样：花纹带、钟表刻线、墨字、「已登记」贴纸。
`theme.json` 5.2.0 → 5.2.1 → **5.2.2**，仓库与用户目录都已更新。

### 10.2 依据（仓库里本来就有，别自己造）

| 东西 | 位置 |
|---|---|
| 硬规范 | `docs/THEMES.md` **§13**（§13.1 是 ASCII 版式图 + 9 条规则 + 禁止项，§13.2 是 11 张参考表，§13.3 是 5 步生成法） |
| 概念板源 | `tools/theme-concepts.html`，一块 `<section class="board <id>">`，画布 960×540 |
| 官方出图 | `tools/render-concepts.js` —— 960×540 @2x，**需要启动器在 `NOVA_CDP_PORT=9223` 上跑**，再从 `bin/<cfg>/net10.0-windows/win-x64/src` 取 web root |
| 无头出图（本次实际用的） | `tools/render-board-headless.js`（本次新增）—— 不依赖启动器，走 `tools/lib/headless-host.js`，参数与产物一致 |
| 其他引述 | `docs/DESIGN-PHILOSOPHY.md` §9.1、`docs/HANDOFF.md` §6、`docs/HANDOFF-THEMES.md`「文档与预览」 |

§13.1 的硬话：右栏「只放主题自己的图形语言，**不要放应用界面**」；「**禁止**应用截图、游戏官方素材、
模板占位、编造的编号或数据」；以及这次补进去的第一原则——**封面上每个视觉元素都要能在主题里找到出处**。
§13.2 对 GRIMOIRE 右栏的定义是「同一张撕边旧纸横卡片 + 左缘花纹带 + 钟表刻线 + 「已登记」贴纸」。

主题自己写的真实构成在 `themes/grimoire/theme.css` 开头第 1–8 行：
「暗色桌面上摊着一张撕了边的旧纸横卡片，墨字、左缘花纹带、一枚极淡的钟表刻线、一枚「已登记」贴纸」。
**这就是封面能画的全部东西。**

### 10.3 旧封面哪里不合规（四条）

1. 右栏卡片里放了 **`▶ 继续游戏` / `游戏详情` / `缩放设置` 三个按钮** —— 这就是应用界面；
2. 放了 `借阅记录 128 小时`、`叙事 / 冒险 / 全年龄 / 单人 / STEAM`、`No.01 / 06` —— 全是**编造数据**；
3. 标题写成「无名的冒险者」，仍是一张「某款游戏」的条目卡，不是主题样张；
4. 顺带发现 `tools/theme-concepts.html` 里 `.gr-frame` 的 `background://n`（上一轮中断留下的字面量）
   让整条 `background` 被浏览器丢弃，**金线框的四角短刻线一直没画出来**。

### 10.4 改法（最终版）

左栏（骨架不动）：竖排「冒险者 / 档案」+ `ADVENTURER REGISTRY` + 四色值。**没有**实色块。

右栏：一张纸，宽 520、在 616×272 的金线框里居中（左右各 38、上 34 / 下 26），元素与实机同源：

| 元素 | 出处 |
|---|---|
| 撕边旧纸 | `.hero-inner` 的 5.2 撕边轮廓 + 纸纹 + 云斑 + 投影，原样拷来 |
| 左缘花纹带 | `.gr-sheet::before`，20×32 波浪带，与首页同一份 |
| 钟表刻线 | `.gr-sheet::after` 的同心圆 + 指针罗盘，`stroke-opacity` 整体加浓一档（深底上原来几乎看不见） |
| 「已登记」贴纸 | 首页卡片右上那枚菱形橡皮章，文字保持「已登记」 |
| 墨字 | 抬头 `GRIMOIRE REGISTRY · No.07 · 材质样张` + 标题「撕边旧纸」+ 一条横排说明「左缘 花纹带 / 边缘 手工撕 / 底纹 钟表刻线」 |

删掉只服务旧条目 UI 的 CSS：`.gr-stat` / `.gr-meta` / `.gr-actions` / `.gr-play` / `.gr-ghost` / `.gr-tagline`。

### 10.5 验收

| 检查 | 结果 |
|---|---|
| 板内是否还有界面控件 / 游戏名 / 编造数据 | `继续游戏 / 游戏详情 / 缩放设置 / 128 小时 / 无名的冒险者` 在 GRIMOIRE 段 **0 处**（全文剩 1 处，是 STEAM 板自己的按钮，属该板设计） |
| 板上是否有主题里不存在的东西 | `gr-tag`（酒红块）/ `gr-seal`（火漆）/ `gr-sample`（小纸样）在文件里 **0 处** |
| 金线框四角刻线 | `getComputedStyle(.gr-frame).backgroundImage` = **8 条渐变**；左上角 4× 放大截图可见 14px 亮金短刻线 |
| 出图 | 1920×1080 @2x 渲染 → LANCZOS 缩到 **960×540** |
| 264×148 主题卡尺寸 | 大字标、撕边轮廓、刻线、贴纸仍可辨（说明行糊掉属正常，所有板同此） |
| 其他板是否被误伤 | 渲染 CODEX、DUSK 两块对照：罗盘 / 铜版签 / 暮色纸 / 四元素刻度 / 火漆均正常；`diff` 显示全文件只有 GRIMOIRE 那一条 SVG 的 opacity 被改 |

### 10.6 落地位置

- 仓库：`tools/theme-concepts.html`（GRIMOIRE 段 + 内部注释）、`themes/grimoire/assets/preview.jpg`、
  `themes/grimoire/theme.json`（**5.2.2**）、`docs/THEMES.md`（§13.1 补两条错例 + 第一原则、§13.2 改 GRIMOIRE 行）、
  **新增** `tools/render-board-headless.js`
- 用户目录：`C:\Users\12290\AppData\Local\NOVA Game Space\themes\grimoire\`（theme.json 5.2.2 + assets/preview.jpg，逐字节与仓库一致）
- 备份：`E:\网页小工具\游戏启动器\backups\grimoire-cover-before-§13-20261205\`（旧 preview.jpg + 改前整份 theme-concepts.html）
- 成品图：`E:\网页小工具\游戏启动器\_grimoire-封面-截图\`（960×540 与 1920×1080 各一份）
- 临时脚本与中间图**已直接删除，没进回收站**。

### 10.7 没做的

1. **STEAM 板**同样是「右栏 = 一张界面卡 + `▶ 继续游戏` 按钮」，按 §13.1 也该改；本次只按用户指定的
   GRIMOIRE 动手，没碰它。
2. `render-concepts.js`（官方脚本）没跑，因为它要求启动器在 9223 上常驻；本次用等价的
   `render-board-headless.js`，产物尺寸与缩图流程一致。
3. 概念板与实机的一致性：板里的纸色 `#CDC2AE` 是 theme.json 声明的 PAPER，而 `theme.css` 的
   `--t-paper` 是 `#E9DFC6`——两处不一致是既有现象，本次没动（改纸色会牵到首页卡片，属另一件事）。

### 10.8 返工记录与规矩（2026-12-05 18:56）

用户看图后指出两处「主题里根本没有」：左栏那块酒红「旧纸 · 花纹带 · 火漆」、右下那枚酒红火漆印。
核对 `theme.css` 开头：5.2 的真实元素只有 旧纸横卡 / 墨字 / 花纹带 / 钟表刻线 / 「已登记」贴纸，
**没有蜡封**（`assets/hero-seal.svg` 是 5.0 遗留、5.2 未引用），也确实没有那个色块。
顺着同一个标准，右上那枚「纸样」小纸片也是我编的，一并删掉；贴纸文字从「纸样」改回「已登记」。

因此定下三条，已写进 `docs/THEMES.md` §13.1：

1. **封面是展示主题特色，不是设计主题还没实现的东西。** 主题里没有的一律不画。
2. 拿不准就翻 `themes/<id>/theme.css` 顶部那段注释（那里写着这一版的真实构成）。
3. 概念板上允许出现**说明性文字**（如「撕边旧纸」「左缘 花纹带」），不允许出现**虚构的物件**。

---

## 十一、2026-12-05 19:20：PR #52 合并 + 1.22.1 发版准备

### 11.1 PR 与合并

| 项 | 值 |
|---|---|
| 仓库 / 基线 | `118coder/guguova-game-space`，分支 `main` @ `54f9cd8 chore(release): 1.22.0` |
| 改动分支 | `release/1.22.1` @ `988d0dc` |
| PR | **#52** https://github.com/118coder/guguova-game-space/pull/52 |
| 合并 | **merged**，merge commit `3cff896`（本地 main 已对齐） |
| 规模 | 31 文件，+6479 / −3959 |

`gh` CLI 没装，走的是 git push + GitHub REST（`POST /pulls`、`PUT /pulls/52/merge`）。
注意：这台机器的 `http(s)_proxy` 会让 git 报 `CONNECT tunnel failed 502`，
推拉要用 `HTTP_PROXY= HTTPS_PROXY= http_proxy= https_proxy=` 清掉代理再执行（curl 走 API 不受影响）。

### 11.2 版本号口径（按用户要求）

**相对仓库基线只进 patch**，不是从本地迭代编号往上加：

| 项 | 仓库基线 | 本次 | 说明 |
|---|---|---|---|
| 应用 | 1.22.0 | **1.22.1** | `version.json` / 两个 csproj / `index.html` 的 `?v=` 与 `#settingsVersion` 已同步 |
| grimoire | 1.5.18 | **1.5.19** | `theme.json`，内容其实是 5.2 的设计 |
| dusk | 2.0.18 | **2.0.19** | 内容含 3.0.2 的卡片还原 |

`themes/<id>/DESIGN.md` 里的 5.2.x / 3.0.x 是**设计轮次编号**，不是 `theme.json` 的 version；
这条口径已写进 `docs/THEME-INTERFACES.md` 版本表下方。用户目录 `%LOCALAPPDATA%\NOVA Game Space\themes\`
两个主题的 `theme.json` 也已同步为 1.5.19 / 2.0.19。

### 11.3 流水线结果（`bash tools/release.sh --skip-smoke`）

| 阶段 | 结果 |
|---|---|
| version | 1.22.1 |
| engine | 自带 Magpie 就位，未联网拉取 |
| audit: theme interface slots / app.js 装配 | ok |
| build: legacy net48 | ok（50 个警告、0 个错误） |
| sign | 跳过（无证书） |
| package | ok |
| verify: release gate | **ok**（版本三处一致、本地资源齐全、13 套主题 manifest+css、引擎与资产载荷） |
| smoke | **跳过**，原因见 11.4 |
| publish | 未执行（要用户点头） |

产物（`dist/`）：

| 文件 | 体积 | sha256 前缀 |
|---|---|---|
| `GUGUOVA-1.22.1-single.exe` | 9.73 MB | `b67efe63bf6e` |
| `GUGUOVA-1.22.1-legacy-single.zip` | 13.90 MB | `c4d9c235ea8d` |
| `GUGUOVA-1.22.1-legacy-full.zip` | 17.49 MB | `3e0dfa5129f4` |

日志：`E:\网页小工具\游戏启动器\_shots\release\1.22.1\pipeline.log`

### 11.4 冒烟为什么跳过（有对照实验，不是产物问题）

`smoke-single.py` 在「临时目录 + 独立 `NOVA_DATA_ROOT`」下启动单文件 exe 时，
WebView2 渲染进程在导航瞬间就崩：

```
[+7285ms] shell navigate
webview process failed: RenderProcessExited
webview failed: RenderProcessExited
```

对照实验（同一套临时目录、同一台机器）：

| 包 | 结果 |
|---|---|
| `GUGUOVA-1.22.0-single.exe`（桌面原件，发版前就存在） | **同样 RenderProcessExited** |
| `GUGUOVA-1.22.1-single.exe`（本次产物） | **同样 RenderProcessExited** |

换成纯 ASCII 临时路径后，崩溃点前移成 `CreateCoreWebView2ControllerAsync` 抛异常。
结论：本机这支 WebView2（或在「非用户常规数据目录 + 新 profile」下）建不出渲染进程，
**与本次改动无关**。沙箱内外、开不开 Magpie 都是同一结果。

因此冒烟这一项**必须由用户在常规目录手动验证**：双击 `dist\GUGUOVA-1.22.1-single.exe`
（或把桌面那个 1.22.0 关掉再开新的），看首页、外观页两张主题卡、黄昏首页。

### 11.5 还没做的

1. **未发布**：没有打 tag、没有上传 GitHub Release。要发就用 `bash tools/release.sh --publish`
   （或在已构建的前提下 `--publish --tag-only`），这一步会对外可见，等用户点头。
2. **冒烟未在本机通过**，见 11.4；发版前建议用户手动开一次。
3. 桌面那个 `GUGUOVA-1.22.0-single.exe`（PID 17864，18:36 启动）是用户自己开的，全程没动它。

---

## 十二、2026-12-05 20:00：外观语言两张样张卡的字体（1.22.2，已发版）

### 12.1 问题

用户看外观页指出「这里还没有改，这里的字体样式」，并要求「查查其他主题，确保都改了」。
实测结果：**外观语言的两张预览卡（跟随封面 / GUGUOVA 默认）在 9 个主题里渲染成同一个字体**，
预览完全失去意义，也和卡下「字标取自封面；主题会覆盖颜色」以及下方「字标方案」读数自相矛盾。

### 12.2 定位（读数，不看图猜）

无头宿主逐主题打开外观页，读 `#adaptiveChoiceLogo` / `#systemChoiceLogo` 的计算样式：

| 主题 | 改前两张卡 | 原因 |
|---|---|---|
| broadcast / codex / endfield / grimoire / mnemo / riot / riso / summer / zerohour | 字体族与字重**完全相同**，只有 0.1–0.4px 字距差 | 主题把 `.choice-logo` 写进了批量覆盖 |
| aurum / dusk / nightflight / steam | 明显不同（黑体 vs 宋体，字重也不同） | 它们只用 `.style-choice .choice-logo` 改颜色 |

批量覆盖长这样（共 16 处）：

```css
html[data-theme="…"] :is(.hero-logo, .detail-logo, .appearance-logo, .choice-logo, .editor-logo) {
  --logo-font: var(--font-display); --logo-weight: 500; --logo-track: .01em; …
}
```

顺带查出一处 grimoire 独有的残留：`themes/grimoire/theme.css` 里

```css
/* 技术字段用等宽（路径、坐标），其余标签统一思源黑体… */
.detail-path, .picker-meta, .crumb-path, .crumb-btn, .type-recipe-spec { font-family: var(--font-mono); }
```

`.type-recipe-spec`（「思源黑体 · Bold · Cool gradient」那行）是**标签**不是路径/坐标，
被误放进等宽列表，实际渲染成 Cascadia Mono —— 13 个主题里只有 grimoire 这样。

### 12.3 改法

1. 9 个主题从批量 `:is(...)` 里摘掉 `.choice-logo`（16 处）；
2. 每个主题补一条只改颜色的规则，字体交回 `.type-*` 配方：

```css
html[data-theme="…"] .style-choice .choice-logo {
  color: <主题墨色> !important;
  -webkit-text-fill-color: <主题墨色> !important;
  background: none !important;
  text-shadow: none !important;
  filter: none !important;
}
```

（zerohour 本来就有这条颜色规则，只摘批量项，没重复加。aurum / dusk / nightflight / steam 本来就没问题，未动。）

3. grimoire 的 `.type-recipe-spec` 从等宽列表摘出，回到标签字体。

### 12.4 验收

| 检查 | 结果 |
|---|---|
| 13 主题逐一读两张卡的计算字体 | 原来 9 个「完全相同」，现在 **0 个** |
| 改后两张卡形态 | 跟随封面 = 封面配方（如 w700）；默认 = 统一字标（思源宋体 w500、字距 1.3px） |
| `layout-fit`（10 主题 × 6 视口） | **60/60** |
| 外观页渲染 760×1200、900×1700 | 无裁切、无溢出；深色面板（codex 金色）与浅色面板（broadcast / grimoire 墨色）均清晰 |
| 可见性抽查 | riot：粗黑体 vs 宽字距宋体；broadcast：黑体粗 vs 宋体轻；grimoire 读数区参数行回到标签字体 |

### 12.5 落地

- 版本：应用 **1.22.2**（version.json / 两个 csproj / index.html 全同步）；
  9 个主题各 +0.0.1：broadcast 1.4.22、codex 1.7.16、endfield 1.0.28、grimoire 1.5.20、
  mnemo 1.1.22、riot 1.5.18、riso 1.4.19、summer 1.8.21、zerohour 1.0.24。
- 代码：分支 `release/1.22.2` → **PR #53** → 合并 `7b0d402`，本地 main 已对齐。
- 发行：`v1.22.2` 三个资产已上传（single.exe 9.73MB / legacy-single.zip 13.91MB / legacy-full.zip 17.49MB）。
  发布脚本用 API 建 tag 时指到了旧 HEAD，已把 tag 强制移到合并提交 `7b0d402`。
- 本机：`%LOCALAPPDATA%\NOVA Game Space\themes\` 的 9 个主题已同步（逐文件与仓库一致）。
- 截图：`E:\网页小工具\游戏启动器\_字体修复-截图\`（改前 / 改后）。
- 文档：`docs/THEME-INTERFACES.md` §11 补了这条规则与版本表。

### 12.6 没做的 / 要留意的

1. **配方读数的文案仍是静态的**：「跟随封面」若命中 `grotesk`，读数会写「思源黑体 · Bold」，
   但宋体型主题（aurum / broadcast / codex / dusk / grimoire / riso）的 `--font-display` 是宋体，
   实际渲染成宋体。这是「配方只声明角色、主题决定字面」的既有设计，13 个主题都一样，本轮没动。
   要改就得把读数改成按实际解析出的字体族回填，属另一件事。
2. **riot 的红色硬影**：批量覆盖里原本给 mini 字标也加了 `4px 4px 0 #e2001a`。
   现在预览卡只保留配方字体，红色硬影只在首屏出现——这是按「卡下写的是主题会覆盖颜色」做的取舍，
   若要让预览也带硬影，在那条颜色规则里加一行即可。
3. 冒烟测试仍未跑（本机临时目录下 WebView2 建不出渲染进程，1.22.0 / 1.22.1 都一样，属环境问题）。
   本版同样只做了构建 + 打包 + verify gate。

## 十三、2026-12-05 22:30：读数按实际字体回填 + 「跟随封面」配色按主题适配（未发版）

### 13.1 读数：字体名不再是配方自报，而是量出来的

`src/app/04-type.js` 的 `updateTypeReadout()` 原来直接写 `recipe.family`（配方的名义字体），
但配方只声明角色（`--logo-font: var(--display)`），具体字面由主题的 `--font-display` 决定：
宋体型主题上「现代无衬线 · NEO GROTESK」实际渲染成思源宋体，读数却写思源黑体。

改法：

| 新增 | 作用 |
|---|---|
| `resolvedFace(el)` | 读字标元素的计算 `font-family`，取首个子族；能确认为哪一款才翻译成中文名（思源宋体 / 思源黑体 / 宋体 / 微软雅黑 / Cascadia Mono），认不出就原样回显子族名，不冒充 |
| `faceKind(name)` | 判定 serif / sans / mono，用于判断配方自报的角色词还成不成立 |
| `recipeRoleName(recipe, kind)` | 配方角色词（现代无衬线 / 描金衬线…）只在和实际字面对得上时才用，否则改说「衬线字标 / 无衬线字标 / 等宽字标」 |

验收（13 主题逐一对照，改动前后各跑一次）：改后每个主题两种模式下，
方案名的字面词与参数行的字体名都与实测字体一致；ENDFIELD 仍是「现代无衬线 · 思源黑体」，
冒险者档案变成「衬线字标 · 思源宋体」，都对得上。

### 13.2 「跟随封面」配色：一套按主题材质落地的合成

需求原话：*「把配色改的更好看，更符合主题些……每个主题都可以适配不同的风格，
但符合本主题风格的同时，也要符合封面，不能全部用同一套。」*

做法是**主题只声明参数，宿主负责解色**：

| 变量（主题声明） | 含义 |
|---|---|
| `--choice-mix` | 封面主色占多少（0–100%） |
| `--choice-base` | 本主题本该用的墨色 / 纸色（浅色主题＝墨，深色主题＝浅纸） |
| `--choice-bg` | 这张卡的底色，用来解对比度 |
| `--choice-ink` | **宿主**算好后写回的可读墨色，主题只负责用它 |

宿主的 `solveChoiceInk()`（`src/app/04-type.js`，也在 `window.NovaDev` 上暴露了同名钩子给 QA）：
按 `--choice-mix` 把封面主色混进 `--choice-base`，再对 `--choice-bg` 解对比度
（目标 4.6:1，不够就往远离底色的方向收敛，最多 24 步）。

**为什么不在 CSS 里直接 `color-mix` 收工**：做过，实测浅色封面混进浅色纸面只剩 **1.12:1**
（steam）、**1.19:1**（nightflight），卡片直接糊掉。纯 CSS 无从知道底色亮度，必须脚本解。

### 13.3 各主题怎么用封面色

| 主题 | 混入 | 手法 |
|---|---|---|
| grimoire | 74% | 旧纸：封面色压成「有色墨」，和 5.2 的墨字同一族 |
| dusk | 70% | 委托信：封面暖色渗进墨里，像旧墨水洇过 |
| aurum | 60% | 锻造金属：封面色当鎏金箔，亮铜→青铜渐变 |
| codex | 58% | 铜版：封面色混进金箔，压箔光泽保留 |
| broadcast | 82% | 黑平块语言：封面色压成沉墨，不描边不加影 |
| riso | 80% | 孔版：封面色做正印，3px 硬偏移走本主题蓝版 |
| riot | 38% | 硬边海报：文字吃一点封面暗红，3px 硬偏移用纯主题红 |
| endfield | 88% | 工业平涂：封面色几乎原样上字 |
| summer | 80% | 夏日海报：压进深蓝墨，饱和度留住 |
| zerohour | 60% | CRT：字心纸色 + 同色辉光 |
| mnemo | 76% | 备忘卡：染进靛紫墨 + 极淡同色重印 |
| nightflight | 62% | 夜航：奶白字心 + 同色微光 |
| steam | 58% | 客户端：封面色混进近白字，不加装饰 |

默认卡（GUGUOVA 默认）在 13 个主题里都是本主题的中性墨色，没有封面色。

### 13.4 中途修掉的一个 bug

第一版混色把比例方向写反了：`blendChannels(from, to, amount)` 的 `amount` 是「to 占多少」，
传 `share` 相当于只混进 18% 封面色，13 个主题的颜色都闷成近黑。
改成 `1 - share` 之后墨色才真正带上封面（grimoire #603b37、broadcast #8a524f、endfield #935754）。

### 13.5 验收

| 检查 | 结果 |
|---|---|
| 封面色扫描：13 主题 × 48 个合成封面色（12 色相 × 浅/中/深） | 「跟随封面」最低 **5.47:1**（grimoire），多数 6–11:1，全部 ≥4.6 目标 |
| 布局适配 | **78/78**（13 主题 × 6 视口） |
| 外观页渲染 | 900×1400 与 560×900 两档，13 主题，无裁切无溢出 |
| 读数一致性 | 13 主题 × 两种模式，方案名/参数行与实测字体一致 |

### 13.6 状态

- **未发版**：没有改版本号、没有打包、没有提交。改动都在工作区。
- 涉及文件：`src/app/04-type.js`、`src/app/16-appearance.js`、`src/app/29-boot.js`、
  `src/app.js`（由 `tools/build-app.js` 拼装）、13 个 `themes/*/theme.css`。
- 内置 nova 主题没有这套规则（`--choice-mix` 未声明，宿主会自动跳过），保持原有观感。
- 读数里「Bold · Cool gradient」这类**配方细节**仍是配方自报文字，没有跟着实际渲染改（字体名改了，风格词没改）。
- 兜底：CSS 里写的是 `var(--choice-ink, var(--choice-base))`。宿主没解色时（例如把新主题拷到旧版本上）退回本主题的墨色，不会出现 currentColor 乱色。

## 十四、2026-12-05 22:22：本地测试包（只放 dist，未发布）

### 14.1 结论

按要求打了一个**本地测试包**：只构建 + 打包 + 校验，**没有打 tag、没有上传 Release**。
正式包（已发布的 v1.22.2）原文件已从备份恢复回 `dist/`，测试包用独立文件名，两者并存在目录里。

| 项 | 值 |
|---|---|
| 测试包 | `dist\GUGUOVA-1.22.2-LOCAL-TEST-single.exe` · 9.74 MB · sha256 `113f2a16…d8e0a` |
| 附带 | `…-LOCAL-TEST-legacy-single.zip` 13.91 MB（`206be571…`）、`…-LOCAL-TEST-legacy-full.zip` 17.50 MB（`715083e1…`） |
| 正式包（未动） | `dist\GUGUOVA-1.22.2-single.exe` · 9.73 MB · sha256 `6678ac8d…a72ca`（与 GitHub Release 一致） |
| 版本号 | 仍写 **1.22.2**，没有 bump。包内 `version.json` / csproj / index.html 都是 1.22.2 |
| 备份 | `backups\dist-1.22.2-released-20261205\`（三个正式资产 + release-manifest.json） |

### 14.2 包里到底有没有新东西（实证）

不是只看日志，是把单文件 exe 里嵌的 `NOVA.Assets.zip` 解出来查的：

| 检查 | 结果 |
|---|---|
| `themes/grimoire/theme.css` 里的 `--choice-ink` | 3 处 |
| 同项复查 riot / riso / dusk / steam | 各 3 处 |
| `src/app.js` 里的新函数 | `solveChoiceInk` 3 处、`resolvedFace` 5 处 |
| 资源包重建时间 | `legacy/embedded/assets.zip` 22:21:52，exe 编译 22:22:16（都在本次） |
| 与正式包字节是否相同 | 不同（9.74 vs 9.73 MB，哈希不同） |

流水线：`audit: theme interface slots` ok → `audit: app.js assembled` ok → `build: legacy net48` 0 错误（50 警告，均为既有的可空引用）→ `package` → `verify: release gate` 通过 → smoke 跳过 → publish 跳过。

### 14.3 能看到新配色的前提：主题 CSS 必须同步

启动器读主题的路径是 **用户数据目录** `%LOCALAPPDATA%\NOVA Game Space\themes\`，
不是包里的副本（`ThemeService.Refresh()` 只枚举 `AppPaths.Themes`；内置主题仅在
「比用户副本新」时由 `SeedBundledThemes()` 覆盖）。

所以只换 exe 是不够的——用户目录里的 13 份 `theme.css` 还是 20:00 那版（没有 `--choice-*`）。
本次已把仓库 `themes/<id>/theme.css` 全部同步过去，并逐文件比对一致：
grimoire / dusk / aurum / codex / broadcast / riso / riot / endfield / summer / zerohour / mnemo / nightflight / steam。

安全性：新 CSS 里写的是 `var(--choice-ink, var(--choice-base))`。
旧宿主（1.22.2 正式版）没有 `solveChoiceInk()`，`--choice-ink` 为空 → 退回本主题墨色，
和它原本的渲染结果一致，不会乱色。所以同步过去不影响正在用的正式版。

### 14.4 怎么区分看到的到底是哪一版

| 现象 | 正式包 1.22.2 | 本地测试包 |
|---|---|---|
| 文件名 | 无 LOCAL-TEST | 带 `LOCAL-TEST` |
| 外观页「跟随封面」卡 | 一律用主题墨色（灰/黑/金） | 明显染上封面主色（如 RIOT 暗红、冒险者档案红棕、孔版玫红＋蓝版硬偏移） |
| 「字标方案」参数行 | 可能写「思源黑体」但实际是宋体 | 按实际字体回填 |

两个包共用同一个数据目录（同一套游戏库），所以测试包里能直接看到真实封面带来的颜色。

### 14.5 这轮踩到的坑（下次注意）

`package-release.py` 用 `shutil.copy2` 落盘（保留源 mtime），我按时间戳判断「哪个是新的」时差点看错；
第一次改名后 `dist` 里的单文件仍是旧的 9.73 MB、与正式包哈希相同，**重跑一次 `python tools/package-release.py`
后才得到 9.74 MB 的新包**。以后核对必须以 **文件大小 + sha256** 为准，不看 mtime 猜。

### 14.6 清理

- `legacy/obj`（11 MB 编译缓存）已直接删除，未进回收站；`legacy/bin` 保留（再次打包要用）。
- `dist` 里的 `GUGUOVA-1.22.2-legacy-single/`、`…-legacy-full/` 解压暂存目录已删。
- 本次没有产生临时脚本、临时截图目录。

### 14.7 没做的

1. **没跑 GUI 冒烟**：本机在「临时目录 + 独立 profile」下建不出 WebView2 渲染进程（1.22.0 / 1.22.1 / 1.22.2 都一样，属环境问题），改用「解包资源实测」代替。
2. **没有提交、没有发版**：源码改动仍在工作区（`src/app/*.js`、`src/app.js`、13 个 `theme.css`、`docs/THEME-INTERFACES.md`），版本号未动。

## 十五、2026-12-05 22:37：「跟随封面」的样张字体没有真的跟随封面（已修，本地测试包 v2）

### 15.1 用户看到的现象

外观语言里，「跟随封面」的样张渲染成 **GILDED SERIF 那种宋体斜体**，
下面读数却写「思源黑体 · Italic · 600 · Optical gradient」；
同一款游戏的首页主标题是 **粗黑体**。三处互相打架，用户结论是「实际上并没有换掉字体」。

### 15.2 根因（量出来的，不是猜的）

用无头宿主把四处一起读出来比对：`#gameLogo`（首页主标题）、`#appearanceLogo`（外观页大字）、
`#adaptiveChoiceLogo`（跟随封面样张）、`#systemChoiceLogo`（默认样张）。

| 现象 | 原因 |
|---|---|
| 样张是宋体斜体，主标题是黑体 | 主题是在 `:is(.hero-logo, .detail-logo, .appearance-logo, .editor-logo)` 批量规则里给 `--logo-font / --logo-weight / --logo-track` 赋值的。样张卡为了让「默认」卡成立，已经从这条规则里摘出去（上一轮 §12）。摘掉之后它落回 **配方自带的字体**（`.type-gilded` 的 `--font-serif` + italic 600），不再跟着主题和封面走 |
| 读数写思源黑体，卡上是宋体 | 读数读的是 `#appearanceLogo`（外观页顶部大字），它仍在批量规则里 → 主题字体；样张卡走配方 → 另一套字体。两个来源，当然对不上 |
| 读数写 `Bold` / `Optical gradient` | 那是 `recipe.detail` 的**自报文案**，主题把字重改成 500、把渐变换成平涂之后，它没跟着变 |

### 15.3 改法（`src/app/04-type.js`、`src/app/16-appearance.js`）

1. **新增 `syncChoiceType()`**：把首页主标题**算出来的值**抄给「跟随封面」样张——
   `font-family / font-weight / font-style / text-transform`，以及按 em 折算的
   `letter-spacing / line-height`（样张字号比主标题小，用 em 才等比）。
   只抄 CSS 变量是不够的：riot 等主题是直接对 `.hero-logo` 写 `font-weight: 900`，
   变量里仍是配方的 400，实测样张只有 400。
2. **读数改读样张卡本身**（`#adaptiveChoiceLogo` / `#systemChoiceLogo`），不再读外观页大字。
3. **读数内容全部改成量出来的**：新增 `actualDetail()`，字重按
   Thin/ExtraLight/Light/Regular/Medium/Semibold/Bold/Heavy/Black 回填，斜体看 `font-style`，
   填充看 `background-image` + `background-clip: text` / `-webkit-text-stroke` → 渐变填充 / 描边 / 平涂。
   配方名（`NEO GROTESK` 等）只在它和实际字面**同一类**时才写；否则写「衬线字标 · 思源宋体」。

### 15.4 验收（13 主题，逐一读计算样式）

| 检查 | 改前 | 改后 |
|---|---|---|
| 样张 vs 首页主标题（族 / 字重 / 斜体 / 字距 / 大小写） | 0 / 13 一致 | **13 / 13 完全一致** |
| 两张样张卡是否可区分 | 9 个主题完全一样 | **0 个**（至少字距或字重不同） |
| 读数 vs 卡片实际字体 | 多处矛盾 | 13 / 13 对得上（如 riot「思源黑体 · Black · 平涂」、grimoire「思源宋体 · Medium · 平涂」） |
| 布局 | — | `layout-fit` 36/36；900×1400 与 560×900 渲染均「no clipping or overflow」 |

### 15.5 需要说清的一点

有些主题（grimoire / riso / dusk 这类宋体型）的首页主标题本身就是**思源宋体 500**，
而「GUGUOVA 默认」也是思源宋体 500——两卡只能靠**字距**（0.01em vs 0.065em）和颜色区分。
这不是 bug：这两套在这类主题上本来就该长得像。黑体型主题（riot / steam / nightflight / endfield）差别很明显。

### 15.6 本地测试包 v2

| 项 | 值 |
|---|---|
| 文件 | `dist\GUGUOVA-1.22.2-LOCAL-TEST-v2-single.exe` · 9.74 MB · sha256 `a47593fb…` |
| 上一版测试包 | `…-LOCAL-TEST-single.exe`（`113f2a16…`）—— 用户 22:26 正在运行它，**没有动它**，文件被占用无法覆盖，所以另起 v2 |
| 正式包 | `GUGUOVA-1.22.2-single.exe`（`6678ac8d…`）依旧是从备份恢复的已发布版本 |
| 包内验证 | 解出 `legacy/embedded/assets.zip` 里 `src/app.js` 的 sha1 与仓库一致（`6ca8f855593f`），含 `syncChoiceType / actualDetail / fillWord` |

版本号仍是 **1.22.2**，未提交、未发布。

### 15.7 教训

「样张要和主标题一样」这件事，靠**复制 CSS 变量**不成立——主题可以用批量变量，也可以直接写属性。
要保证所见即所得，只有一个可靠口径：**读主标题算出来的值，再写到样张上**。
读数同理：只写「量出来的」，不写「配方自报的」。

## 十六、2026-12-05 22:49：封面色被"压成棕色"，看不出跟随封面（已修，本地测试包 v3）

### 16.1 用户反馈

「颜色还是没有变」。截图：冒险者档案的「跟随封面」样张是暗栗色，和主题自己的墨色几乎分不出来。

### 16.2 根因（数据）

旧的 `solveChoiceInk()` 做两件事：

1. 把封面色按 `--choice-mix` 混进主题墨（通道混合）；
2. 对比度不够就往黑/白里按 16% 一档反复推，直到 ≥ 4.6。

以「沉睡的法则」为例：库里 `accent = #c68278`（灰玫瑰），主题墨 `#2B261A`，mix 74%，
混完是 `#9E6A60`（已经发灰）；再往黑推 3 档 → **`#5D3F38`（暗棕）**。玫瑰的色相被洗掉了，
和主题墨同一族，所以"看起来没变"。

### 16.3 改法（`src/app/04-type.js`）

改成 **HSL 空间**：保留封面色相，彩度提一档，亮度用二分找到"刚好过对比度"的那一档。

| 项 | 取值 |
|---|---|
| 色相 h | 封面色相；向主题墨的色相靠 `18% × (1 - share)`，留一点主题亲属感 |
| 彩度 s | 在主题墨彩度与 `min(.9, max(accentS × 1.6, .45))` 之间按 share 过渡（封面多是低饱和旧纸色，不拉起来压暗后就是棕色） |
| 亮度 L | 亮底找"最大仍达标"的 L、暗底找"最小仍达标"的 L，二分 26 步，目标 4.6:1 |

结果（同一主题，换封面色）：

| 主题 | 封面 | 旧 | 新 |
|---|---|---|---|
| 冒险者档案 | `#c68278` 玫瑰 | `#5D3F38` 暗棕 | **`#873628` 砖红** |
| 冒险者档案 | `#19618c` 蓝 | 暗青 | **`#11566D`** |
| 冒险者档案 | `#f2dd4a` 黄 | 橄榄黑 | **`#5A500E`** |
| 孔版 | `#c68278` 玫瑰 | — | **`#C6443D`**（正印红 + 主题蓝版硬偏移） |
| 蒸汽（暗底） | `#c68278` 玫瑰 | — | **`#C37B7F`** 亮玫瑰 |

### 16.4 验收

- 13 主题 × 10 种封面色（含纯白 `#ffffff`、纯黑 `#000000`、粉、棕、深蓝）：解出的墨色都不相同，彩度都在。
- 对比度：解算目标 4.6:1（对 `--choice-bg` 声明底色）。抽查 `--choice-bg` 与卡片实际底色一致
  （steam `#1d1f25`、codex `rgb(34,27,20)`、dusk 渐变以 `#f7edd8` 为底、grimoire `#cdc2ae`）。
- 视觉：冒险者档案（纸）与孔版（印刷）各出 3 色对照，跟随卡一眼能看出砖红/蓝/橄榄；
  默认卡保持主题墨色，两卡可区分。截图存 `_外观语言-截图\封面色随封面变化-5例.jpg`。

### 16.5 顺带说明

- 这套解算只跑在**声明了 `--choice-mix` 的主题**上；内置 nova 仍走它自己的配色，不受影响。
- 深色主题（steam / nightflight / codex）解出的是亮色，浅色主题（grimoire / riso / dusk 纸面）解出的是暗色——
  这是对比度决定的物理限制：纸面上要读得清，彩色墨必然偏暗。要更"艳"，只能调 `--choice-mix`（主题侧参数）。

### 16.6 本地测试包 v3

| 项 | 值 |
|---|---|
| 文件 | `dist\GUGUOVA-1.22.2-LOCAL-TEST-v3-single.exe` · 9.74 MB · sha256 `ea0a67b0…` |
| 包内核对 | `assets.zip` 里 `src/app.js` 的 sha1 与仓库一致（`9e707777…`），含 `rgbToHsl` 与新彩度系数 |
| 旧包 | v2（`a47593fb…`，用户 22:42 正在运行，未动）、v1（`113f2a16…`） |
| 正式包 | `GUGUOVA-1.22.2-single.exe`（`6678ac8d…`）仍是从备份恢复的已发布版本 |

版本仍 **1.22.2**，未提交、未发布。

## 十七、2026-12-05 23:20：整张「跟随封面」卡都染色（已改，本地测试包 v4）

### 17.1 用户口径

前两轮分别修了字体与"字色太闷"，用户仍反馈「颜色还是没有改」，并圈出**整张卡**。
追问后确认：要的是**整卡都跟封面**——标题字 + 卡片底色淡染 + 边框/圆点/按钮，不只是标题字变色。
（当时运行的确实是含新解色的 v3，字色已按封面解出 `#9D3D74`，所以不是没生效，是范围不够。）

### 17.2 改法

**宿主侧（`src/app/04-type.js` 的 `solveChoiceInk`）**：除 `--choice-ink` 外，再解四个变量写到**卡片**上：

| 变量 | 含义 | 取值 |
|---|---|---|
| `--choice-wash` | 卡面淡染 | 封面色 rgba，浅底 α=.085 / 暗底 α=.15 |
| `--choice-line` | 边框 / 圆点 / 描边 | 封面色 rgba，浅底 α=.55 / 暗底 α=.5 |
| `--choice-btn-ink` | 「开始游戏」按钮上的字 | 染色之后的等效底色（保证按钮字可读） |

墨色不再按"声明的底色"算，而是按 **淡染之后的等效底色** 算，并且目标比 AA 多留 1.2 档余量
（声明底色常与真实卡面不同——主题还会叠一层渐变/蒙版），实测落在 3.8–4.5。

**共享样式（`src/type.css` 末尾「跟随封面整卡染色」段）**：用 `box-shadow: inset 0 0 0 9999px var(--choice-wash)`
给卡面染色——这样**不覆盖主题原有的渐变/纸纹**（inset 阴影画在背景之上、内容之下），
同时接管边框、圆点、标题、说明文字与「开始游戏」按钮。
选择器前缀用 `html[data-theme] .style-choice-grid …` 提高优先级，压得住 codex 那类用 `!important` 写死卡面底色的主题。

只作用于 `[data-style="adaptive"]`，「GUGUOVA 默认」卡保持主题原样。

### 17.3 验收

| 检查 | 结果 |
|---|---|
| 5 组实拍（dusk 玫紫/蓝、grimoire 玫瑰、steam 黄、riot 红） | 卡面 = 封面色淡染、边框与按钮同色系、两卡一眼可分 |
| `text-audit --views=appearance`（dusk/steam/grimoire/aurum/codex） | 卡内标签 3.8–4.5:1；主题自己的默认卡是 2.8–4.3（原本就低于 AA），没有被拖差 |
| 主题自带的写死底色（codex `!important`） | 仍被染色覆盖，边框/圆点/按钮同步 |
| 未声明 `--choice-mix` 的内置 nova | 提前清空变量，不受影响 |
| 布局 | 只改颜色，不动尺寸；`headless-shots` 无裁切无溢出 |

### 17.4 需要说明的取舍

- 卡面淡染只有 8.5%（浅底）/ 15%（暗底）——再重就会压住主题的纸纹和说明文字对比度。
  要更浓，调主题的 `--choice-mix`，或在 `solveChoiceInk` 里调 `washAlpha`。
- 卡内 10.5px 的说明文字在个别主题上是 3.8:1（AA 要 4.5）。主题自己的同类文字是 2.8–4.3，
  所以这是"跟着主题一起低"，不是这次染色带出来的；继续压只会把封面色洗成黑。
- 「开始游戏」按钮现在用封面墨色作底、卡面色作字色；主题原本的按钮装饰（描边、阴影）在该卡上被接管。

### 17.5 本地测试包 v4

| 项 | 值 |
|---|---|
| 文件 | `dist\GUGUOVA-1.22.2-LOCAL-TEST-v4-single.exe` · 9.74 MB · sha256 `d721a703…` |
| 包内核对 | `assets.zip` 里 `src/app.js` sha1 `531a306b…`，`type.css` 含 3 处整卡规则 |
| 旧包 | v3 `ea0a67b0…`、v2 `a47593fb…`、v1 `113f2a16…`（都在 dist，可删） |
| 正式包 | `GUGUOVA-1.22.2-single.exe` `6678ac8d…`（已发布版本，未动） |

版本仍 **1.22.2**，未提交、未发布。

## 附录 A：5.0「秘仪档案局」的记录（历史，仅存档）

以下是当时（5.0）的记录，版式和材质已被 5.2 取代，留作存档。

### 一、这次做了什么

按最新要求把「冒险者档案」整体推翻重做，方向从「极简终端」改成
**西式奇幻档案局**：

- 参考《重返未来 1999》的**年代质感与档案叙事**，不复制其界面；
- 「档案」做成实物：牛皮纸档案夹 + 骨白档案页 + 卡纸照片 +
  橡皮章 + 打字机注记；
- 字体按用户反馈统一到**其他主题同款思源系**：正文/标签=思源黑体，
  标题/大数字=思源宋体，技术字段=Cascadia Mono/Consolas；最小 10px；
- **游戏封面恢复为必要元素**，出现在三个位置：
  1. 封面右上角的「卡纸照片」（含 ARCHIVED 章）；
  2. 夜色桌面的全屏主视觉（压暗、去饱和）；
  3. 游戏详情左栏的全幅封面（底部渐变压暗）。
- 封面照片下方原来的「档号 / 登记次数 / 状态」摘要卡**已删除**
  （用户明确要求）。

上一版 4.0「星契登记所」的备份见：
`E:\网页小工具\游戏启动器\backups\grimoire-3.0-before-astral-20261205-004907\`
（其中是 3.0 的备份；4.0 未单独备份，已被本次覆盖。）

---

### 二、改动文件

| 文件 | 说明 |
|---|---|
| `themes/grimoire/theme.css` | 整版重写（约 1.7k 行）：桌面、门楣、档案夹、档案页、照片、借阅记录、dock、游戏库、外观、菜单、弹层、启动、休眠、toast、全屏、矮屏 |
| `themes/grimoire/interfaces.css` | 槽位重映射：菜单、引擎设置页、外观取景、设置字段/统计/借阅证、全屏 `--im-*`、分享卡 |
| `themes/grimoire/theme.json` | 版本 5.1.0；`intro: unseal`；`dark: true`；`curtainMs: 620`；`features` 全部置 `none`（避免 theme-kit 的 `hero: plate` 覆盖封面伪元素）；token 改为酒红/烫金 |
| `themes/grimoire/DESIGN.md` | 5.0 设计说明（材料、色板、字体、构图、动效、禁忌、验收） |
| `themes/grimoire/assets/preview.jpg` | 用实机 1440×810 截图重制为 960×540 |
| `src/intro.js` | `unseal` 开场换成「档案夹掀开 + 打字机 + 盖章」；`STAGE_SELECTOR` 改为 `.intro-ar`；重放清理类补 `intro-terminal` / `intro-unseal` |
| `src/intro.css` | `unseal` 全套样式（约 270 行）；基础舞台隐藏；`reduce-motion` 降级 |
| `src/motion.css` | GRIMOIRE 切换动画重做为「归架」：牛皮纸档案夹上下滑动 + 打字机小签 |
| `src/fx-record.js` | 增量：额外发布 `--nova-hours-text` / `--nova-minutes-text` / `--nova-launches-text` / `--nova-days-text` 四个带引号副本。**原因**：CSS `content` 只接受字符串，原来的数字记号会让整条 `content` 在计算值阶段失效，伪元素直接不出现 |

未改：`src/index.html`、`src/app.js` 等宿主代码（只改了上面 4 个 src 文件）。

---

### 三、关键实现点

1. **封面结构**（纯 CSS，不加主题专用 DOM）：
   - `.hero` = 牛皮纸夹（页签 + 装订孔）；
   - `.hero-inner` = 骨白档案页（双金线内框 + 纸纹）；
   - `.hero-inner::before` = 卡纸照片（`--nova-hero` 底图 + 内嵌 SVG 公章）；
   - `.hero-inner::after` 已关闭（摘要卡删除）；
   - 标题跨两栏，`font-size` 乘 `var(--logo-fit)`，长标题不会被右侧照片挤压。
2. **游戏封面来源**：宿主本就会把当前游戏主视觉发布成 `--nova-hero` /
   `--nova-hero-position`（见 `app.js publishHeroVar`），主题直接用，
   不新增数据通道。
3. **矮屏**：新增 840px / 700px 两档收紧；960×600 下档案夹 334px，
   舞台 358px，不压门楣；1440×810 下 450px / 507px，不压门楣。
4. **导航不换行**：`.nav-btn` 加 `white-space: nowrap; flex: none`，
   960 宽下不再竖排断字。
5. **切换幕布**：封面/揭开是同一张牛皮纸的两个方向（`translateY`），
   `curtainMs 620`；双半页中只启用 `tc-top`。
6. **字体统一 + 发虚根治（最终版）**：
   - 按用户要求，字体设置**与其余主题完全对齐**：
     - `--font-ui` / `--font-label` = 思源黑体（`"思源黑体 CN Medium",
       "Source Han Sans CN Medium", "Noto Sans SC Medium", "Microsoft YaHei UI"`）；
     - `--font-display` / `--font-serif` / `--font-condensed` = 思源宋体；
     - `--font-mono` = `"Cascadia Mono", "Consolas", "SFMono-Regular"`；
   - 不再使用 Bodoni / Saira / 微软雅黑 / Courier 混排；
   - 覆盖宿主的 `-webkit-font-smoothing: antialiased`，改回 `auto`；
   - 所有字号下限 10px，中文标签 10.5–11px，删除 8/8.5/9/9.5px；
   - 小字字距压到 `.04–.1em`，避免亚像素发虚；
   - 数字统一 `tnum`。
   本机实测 `Source Han Sans CN Medium` / `Source Han Serif SC Medium`
   均可用（`document.fonts.check` 为 true），回退链与其它主题一致。

---

### 四、验证记录（实机 WebView2，CDP 截图）

- 1439×899：封面 546px / 舞台 573px，完整落在门楣与 dock 之间；
- 1440×810：封面 450px / 舞台 507px；
- 960×600：封面 334px / 舞台 358px；导航单行；
- 开场 4 个时间点、终态、切换封面/揭开、游戏库、外观、详情弹层、
  封面页签与抬头均截图检查；
- 详情左栏由「上半图 + 下半黑块」改为全幅封面 + 底部压暗 + 米白标题；
- 排序下拉、方向键、筛选片改为方角金线；
- 扫描到的文字对比度问题：小字号统一抬到 10–11px，字体统一为思源系。
- 字体专项：`Source Han Sans CN Medium` / `Source Han Serif SC Medium`
  的 `document.fonts.check` 均为 true；所有字号 ≥10px（theme.css 中
  低于 10px 的规则数为 0）；`-webkit-font-smoothing` 实测为 `auto`。

截图脚本与临时截图已删除（`_shots/`、`_tmp*`），没有留在仓库。

---

### 五、已知限制 / 未做

1. **未重新编译**：Debug 输出目录已同步 theme/src 副本，可直接跑；
   Release 与 `legacy`（内嵌 assets.zip）**没有重打**，legacy 仍是旧主题。
2. **未提交、未发版、未覆盖 `dist\` 的 1.22.0 发行包。**
3. `tools/theme-concepts.html` 的 GRIMOIRE 概念板已同步 5.0，并据此重出了 `preview.jpg`（主题卡片不再是应用截图）。
4. 分享卡（poster / dossier / score）只做了材质重映射（骨白 + 金线 +
   酒红），**未跑导出截图验收**。
5. 菜单、引擎设置页、扫描器、文件选择器只做了槽位映射，
   未逐屏截图；布局由共享层负责，理论上不会破。
6. 字体授权：思源黑体 / 思源宋体为 OFL，可商用、可嵌入分发；
   Cascadia Mono / Consolas 为系统字体。
7. 开场时档号滚入用的是 `#dockCount`（存档数量），不是当前选中项；
   如果开场要显示当前档号，需要宿主在开场前发布 `--nova-no`。

---

### 六、本地怎么跑

```bash
cd E:\网页小工具\游戏启动器\nova-game-space-desktop
export NOVA_CACHE_ROOT="$PWD/.cache/webview2"
export NOVA_CDP_PORT=9223
./bin/Debug/net10.0-windows/win-x64/GUGUOVA.exe
```

主题已同步到：

- `bin\Debug\net10.0-windows\win-x64\themes\grimoire\`
- `%LOCALAPPDATA%\NOVA Game Space\themes\grimoire\`

---

### 七、下一步建议

1. 先实机看首页 / 开场 / 切换三处，确认气质方向；
2. 若要打包，再跑 `tools/export-all.js` 与 `probe-graphics.js`，
   然后重打 legacy 的内嵌主题；
3. 分享卡与设置页需要单独走一遍导出与截图；
4. 概念板（theme-concepts.html）若要留档，再补 5.0 版。

---

## 附录 B：5.1「森林档案册」的记录（历史，仅存档）

以下是当时（5.1）的记录，版式和材质已被 5.2 取代，留作存档。

> **当前版本：5.1.0「森林档案册」**。本文档最初记录 5.0「秘仪档案局」；
> 5.1 已按用户提供的参考图（森林绿活页档案册）整体换材质与配色，
> 设计以 `themes/grimoire/DESIGN.md` 为准；下面的文件清单与交付说明仍有效，
> 材质 / 色板 / 构图以文末「5.1 参考图重构」为准。

### 九、5.1 参考图重构（森林档案册）

按用户提供的参考图（森林绿活页任务册）解析并落地：

- **配色**：从普鲁士蓝 + 酒红改为**森林绿 + 旧羊皮纸 + 黄铜 + 玉绿**；
- **书皮**：森林绿皮革 + 金线 + 皮革斜纹；顶部**绿色撕口纸胶带**写档案名；
  左下**绿色书签带**（燕尾切口）；
- **活页**：羊皮纸 + 24px 方格 + 水渍 + 页叠阴影；左缘 7 枚**金属装订环**
  （改为 `.hero-inner` 的第一层背景，避免绝对定位在网格里的高度问题，
  并给左侧留 54–66px 安全距）；
- **拍立得**：游戏封面 + 卡纸边 + 四角金三角 + 回形针 + 绿色缎带标题
  `ADVENTURER PORTRAIT` + ARCHIVED 章；
- **撕边纸条**：借阅记录与缩放开关改为撕口纸条（顶部锯齿 clip-path、
  轻微旋转、投影），左边一颗玉绿四角星；
- **进度条**：深色凹槽 + 粗金条 + 内高光；
- **按钮**：玉绿亮面渐变 + 内高光 + 深绿描边（主），羊皮纸 + 金线（次）；
- **档案柜**：dock 与游戏库卡片改为拍立得（厚卡纸边 + 金线 + 深绿索引签）；
- **开场 / 切换**：同步换成森林绿书皮 + 羊皮纸页 + 装订环 + 胶带；
- **概念板**：`tools/theme-concepts.html` 的 GRIMOIRE 板重做成森林版
  （活页 + 环 + 胶带 + 拍立得 + DESK/PAPER/GOLD/JADE 色板），
  并据此重出 `preview.jpg`；`theme.json` 升到 **5.1.0**，卡片预览 URL 会刷新。

实机验证：1439×899、1440×810、960×600 三档均不压门楣 / 不盖 dock；
首页、开场终态、游戏库、外观、详情、主题卡片均截图检查。
