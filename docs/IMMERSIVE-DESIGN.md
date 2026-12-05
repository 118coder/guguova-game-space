# 沉浸模式 · 重新设计（v2）

> 触发：Owner 反馈「边框过长、没考虑手柄、整体不好看」，要求以资深前端 UI 设计师视角重做。
> 上一版（§1.19）是「一条 1280px 横板 + 底部图标条」，本期推倒这条横板，改为
> **两个短簇 + 一条游戏带**，并把焦点导航做成一等公民。

## 〇、触发条件（2026-11-10 修正）

**沉浸模式 = 菜单里的「沉稳模式」开关**，不是全屏。

| 用户操作 | 结果 |
| --- | --- |
| 按 `F` / 菜单「全屏显示」 | 只放大窗口：原来的无边框全屏页面，版式不变 |
| 打开「沉稳模式」 | 本文件描述的沉浸版式：全幅封面 + 双簇 + 底部游戏带 |
| 全屏 + 沉稳 | 两者叠加：无边框 + 沉浸版式 |

代码上唯一的开关是 `html.calm`（`state.settings.calm`）。全屏只是 `html.is-fullscreen`，
与版式无关。§1.20–§1.22 的实现曾把它挂在全屏上，导致按 `F` 就把玩家的正常页面
换成了另一套设计 —— 已按本节改正。


## 一、诊断（为什么上一版不好看、不好用）

1. **一条 1280px 的通栏板**：边框从屏幕左内边距拉到右内边距，视觉上是「工具栏」而不是
   主机界面；玩家的眼睛要横向扫 1200px 才能看完 7 个信息块，阅读动线被打断。
2. **拼贴感**：进度、缩放开关在横板里各自带底色（纸卡 / 暗井），叠在同一块板上像补丁。
3. **尺寸不合交互**：按钮 26px 高、图标 56px，拇指/摇杆选起来费劲；命中区域小于
   主机 UI 的 44–48px 下限。
4. **手柄只能靠快捷键**：A=启动、Y=详情、X=收藏，但**不能把焦点走到按钮上再按 A**；
   方向键在主页只做「换游戏」，无法进入操作区。键盘 Tab 的焦点环在深色封面上几乎看不见。
5. **没有导航层级**：横板（操作）与图标带（选游戏）之间没有上下关系，玩家不知道
   「往下走会去哪」。

## 二、新结构：两个簇 + 一条带

```
┌───────────────────────────────────────────────────────────┐
│  顶栏（不变，46px）                                        │
├───────────────────────────────────────────────────────────┤
│                                                           │
│                    游戏封面（全幅，主角）                  │
│                                                           │
│                                            ┌────────────┐ │
│  ▍ 系列标签（accent 短横 28px）             │ 本次游玩    │ │
│  大标题                                     │ 14.5 小时   │ │
│  一句简介（≤42 字，单行截断到两行）          │ ▁▁▁▁▁▁▁    │ │
│  动作 · 冒险 · 12+ · 单人                   ├────────────┤ │
│  ┌──────────────┐ ┌────────┐ ┌────────┐    │ ◻ 开启缩放  │ │
│  │  ▶ 继续游戏  │ │ 详情   │ │ 缩放   │    │ 全屏·默认   │ │
│  └──────────────┘ └────────┘ └────────┘    └────────────┘ │
├───────────────────────────────────────────────────────────┤
│  ⌐图标¬ ⌐图标¬ ⌐图标¬ ⌐图标¬ ⌐图标¬ ⌐图标¬                │
│   名称   名称   名称   名称   名称   名称                  │
└───────────────────────────────────────────────────────────┘
```

- **左簇 identity**：无边框，文字直接压在底部压暗层上（content-as-UI）。最宽 560px。
- **右簇 status**：全界面**唯一保留边框**的卡片，宽 240–320px。游玩时长在上、缩放开关在下，
  两条边框融合成一张卡（中间一条发丝线），所以「最长边框」从 1280px 收到 ≤320px。
- **底部游戏带**：图标 64px、名称一行、整块可点（≥72px 高）；选中只给图标一条短底边
  （长度 = 图标宽），不再有整行下划线。

**为什么这样就不「边框过长」**：全屏里只剩两张卡（右簇一张，图标带各自的小方框），
其余靠排版与压暗分层。横向阅读距离从 1200px 降到约 560px。

## 三、视觉规则（14 套主题共用骨架，各自给材质）

| 元素 | 共享层规则 | 主题可改 |
| --- | --- | --- |
| 标题 | 字号 26–34px，行高 1.05，最多两行 | 字体、字距、大小写、是否有下划线 |
| 系列标签 | 前面一条 28×3px 的 accent 短横，8px 大字距 | 短横颜色/长度、是否改成小方框 |
| 简介 | 12–13px，最多两行，超长换行不截断 | 字体（衬线/等宽）、行高 |
| 主按钮 | 高 48px，圆角继承 `--hero-scale-radius`，字 14px | 底色/边框/圆角/大写 |
| 次按钮 | 高 44px，字 13px，图标 16px | 描边/是否只留图标 |
| 状态卡 | 背景/描边/圆角/墨色由 `--im-card-*` 给 | 纸卡、暗玻璃、硬偏移、虚线、双金线 |
| 缩放开关 | 高 44px，勾选形态由 `--hs-check-*` 给 | 形态 14 套各不相同（沿用上一轮） |
| 图标 | 64×64，圆角 8px，选中 2px accent + 短底边 | 圆角/描边/比例、选中态形状 |

## 四、焦点与手柄交互模型

### 4.1 两条聚焦行

```
row 0  actions : 继续游戏 → 详情 → 缩放设置 → 开启缩放
row 1  strip   : 游戏图标 1..n（横向滚动）
```

- `↑ / ↓`：在 actions 与 strip 之间切换。**actions 在下、strip 更下**，所以 ↓ 进入 strip，
  ↑ 回到 actions。这是物理位置，不是抽象层。
- `← / →`：
  - 焦点在 actions：在四个控件之间移动，到头回绕。
  - 焦点在 strip：**换游戏**（保留既有肌肉记忆），焦点跟着新卡片走。
- `Enter / A`：激活当前焦点。
- `Esc / B`：第一次退出沉浸模式（回到窗口布局），不会误触启动。
- `Tab`：按 DOM 顺序走，与手柄顺序一致。

### 4.2 焦点环（三种输入各自不同）

| 输入 | 视觉 |
| --- | --- |
| 手柄 | `outline: 3px #fff`（offset 3px）+ `box-shadow: 0 0 0 3px rgba(0,0,0,.88)` 黑领，元素轻微放大 1.02，`z-index` 抬高 |
| 键盘 | 同上（`:focus-visible`），但不放大 |
| 鼠标 | 不显示焦点环（`data-input="pointer"` 下禁用），只保留 hover |

双色是必须的：单色 accent 环在 accent 主按钮上等于没有（nova 粉环压粉按钮实测看不出），
单色白环在纸面主题的白按钮上等于没有。黑领 + 白环这两条带必有一条落在对比区。
两者不能都用 `box-shadow`（后写的会盖住先写的），所以一条用 shadow 贴边、一条用 outline 让位。

### 4.3 命中区域

- 主按钮 48px 高、最小宽 168px。
- 次按钮 44px 高、最小宽 96px。
- 缩放开关整行 44px 高、宽 100%（状态卡内）。
- 游戏图标 64×64，卡片整体可点（图标 + 名称 ≈ 92px 高）。
- 相邻可点元素间距 ≥ 10px，避免误触。

### 4.4 无障碍

- 焦点顺序 = 视觉顺序（左簇自上而下，然后右簇，最后图标带）。
- 每个控件保留 `aria-label`；缩放开关保持 `role="checkbox"` + `aria-checked`。
- 文字对比：14 套 × 14 个控件全部 ≥ 4.5:1（标题等大字 ≥ 3.0），见 4.5。

### 4.5 控件材质与墨色配对（第七条铁律）

**底与字必须同源。** 只改一半就是白底白字——这不是夸张，是实测：

| 主题 | 次按钮修复前 | 现在 |
| --- | --- | --- |
| grimoire | 1.01:1 | 13.9:1 |
| riot | 1.10:1 | 18.9:1 |
| riso | 1.11:1 | 19.0:1 |
| summer | 1.16:1 | 14.6:1 |
| broadcast | 1.05:1 | 9.4:1 |

**令牌分工**

| 令牌 | 管什么 | 谁给 |
| --- | --- | --- |
| `--im-ink` / `--im-ink-dim` | 压在封面上的主文字 / 次级文字 | 主题，默认浅色 |
| `--im-kicker-ink` / `--im-kicker-dim` | 眉标自带浅底时（dusk 丝带、summer 黄块、zerohour 青柠块） | 主题 |
| `--im-card-ink` / `--im-card-muted` | 右簇状态卡自成一套 | 主题（浅卡配深墨，深卡配浅墨） |
| `--im-cta-bg/-ink/-border/-shadow/-radius` | 主按钮整套材质 | 主题 |
| `--im-btn-bg/-ink/-border/-shadow/-radius` | 次按钮整套材质 | 主题 |
| `--im-cta-font/-size/-weight/-tracking/-transform`、`--im-btn-*` 同族 | 字体语言 | 主题 |
| `--im-body-font`、`--im-label-font`、`--im-num-font` | 正文 / 标签 / 数字 | 主题，缺省继承 |

**字体分工**：标题与按钮用 `--font-display`（宋体主题就是宋体），事实行、卡片副行、图标带名
一律 `--font-ui`。10px 宋体在米白纸上是灰糊不是墨——字号下限 11px、字重 500 是本轮实测结论。

**验收方式**：`node tools/immersive-audit.js`（双帧差分，196 个读数，失败退出码 1）。

## 五、验收标准

1. 全屏下最长连续边框 ≤ 320px（右簇卡片），左簇与图标带无通栏边框。
2. 键盘：`↑ ↓ ← →` 能在 actions / strip 之间完整走一圈，`Enter` 激活，`Esc` 退出。
3. 手柄：同一套路径可用，`A` 激活 `B` 返回；焦点环在手柄与键盘下都清晰可见，鼠标下不出现。
4. 所有可点元素 ≥ 44px；14 套主题下按钮文字不截断、不换行成两行。
5. `theme-slot-check --strict`、`feature-checks`、`tier-shots`、`headless-shots --views=all` 零新增警告。
6. 窗口模式零改动（`compare-*.jpg` 左列与 1.16.5 基线一致）。
7. `immersive-audit.js` 196/196 通过：任何控件的文字对比都 ≥ 4.5:1（大字 ≥ 3.0），
   且主按钮、次按钮、眉标、卡片副行没有任何一项靠降低不透明度来"做次级"。
8. **任何分辨率都不重叠**：`node tools/layout-fit.js` 在 1920×1080 / 1600×900 / 1440×900 /
   1366×768 / 1280×720 / 1080×600 六档、每档多主题下，行动行、状态卡、标题与底部图标带
   的交叠面积都是 0。测试会先把标题换成 `DNF-SEASON1-ACT0.3`、描述换成两行长句，
   所以量到的是真实长名场景而不是演示库的短名。
9. 图标带高度不写死：`app.js` 的 `syncDockHeight()` 用 `ResizeObserver` 量 `.dock`
   的实际盒子，写回 `--im-dock-h`，stage 用这个值做底部内边距。换主题、换窗口大小、
   名字从一行变三行、卡片从 6 张变 45 张，都在同一帧内重新分配空间。

## 六、落地时的调整（与初稿的差异）

- **新增了一层包裹 DOM**：`<div class="status-card">` 包住 `progress-block` 与
  `hero-scale`。初稿想纯靠 CSS 把两半拼成一张卡，但网格行距会让它们永远隔开；
  包裹层是唯一干净的做法。窗口模式用 `display: contents` 让它"不存在"，
  所以窗口布局零变化。数据层与业务 JS 未动。

## 七、不做的事

- 不改数据层；不新增视图；不引入第三方焦点库。
- 不做鼠标拖拽/滚轮特化；手柄与键盘优先。
- 不引入第三方焦点库；复用现有 `NovaFocus` 与 `NovaPad` 的 modality 机制。

## 八、首页卡片修整（2026-12-01 · v3「纸面要有呼吸」）

> 触发：Owner 截图（DUSK + 沉稳模式）——标题压到卡片左边缘、按钮贴着卡片下边缘、
> 右边状态卡孤零零飘在封面中间、长英文标题折成三行还带孤字。
> 要求：修沉稳模式的首页卡片，14 套主题一起修。

### 8.1 诊断（七个缺陷，全部在共享层）

| # | 现象 | 根因（共享层 `src/theme-slots.css`） |
| --- | --- | --- |
| 1 | 标题/眉标贴卡片左边，按钮贴下边，卡片四周没有内边距 | 纸面是 `.hero-inner::before`，靠负 margin 撑出 `--im-plate-pad` 的一圈。dusk / steam 的窗口版 `.hero-inner{overflow:hidden}`、dusk 的撕边 `clip-path` 没在沉稳模式重置，**整圈内边距被裁掉**，纸面盒与内容盒重合 |
| 2 | 左卡与右卡之间空出 270–300px 的死区，像两座孤岛 | `grid-template-columns: minmax(0,560px) minmax(240px,320px)` + `justify-content:space-between`，容器 1180px，剩余空间全给了 gap |
| 3 | 右卡比左卡矮 70–100px，顶边悬在标题中间 | `align-self:end` + 卡片只有两行内容，底对齐但顶边没有参照 |
| 4 | 长标题溢出卡片（NOVA 溢出 399px 压到右卡下面）或折成三行带孤字（DUSK） | 标题规则用 `!important` 写死 `clamp()`，**把主题的 `calc(... * var(--logo-fit))` 顶掉了**，`fitLogo()` 再也缩不动；同时没允许换行（`.logo{white-space:nowrap}`） |
| 5 | 右卡里出现「委托人 · GUGUOVA ATELIER」这种写死的签名，aurum 卡片里套了一层暗色小板 | 窗口版装饰 `progress-block::before/::after` 的隐藏选择器写的是 `.hero-inner > .progress-block`，沉稳模式下这块被 `.status-card` 包了一层，**选择器匹配不到** |
| 6 | 眉标圆点变成空心方块 | 「去纸片」重置写成 `.kicker span`，把 `.kicker-dot` 的 `border-radius` 和底色一起清了 |
| 7 | 标题右侧挂着一根青色竖条（summer） | 主题给标题加了 `border-right:10px`，共享层只重置了 background / padding，没重置 border |

### 8.2 新规则（14 套主题共用，主题只给材质）

- **纸面必须有完整的一圈内边距**：`--im-plate-pad` / `--im-plate-pad-x` 由负 margin 撑出，
  沉稳模式下 `.hero-inner` 必须 `overflow:visible` + `clip-path:none` + `transform:none`，
  否则任何裁剪都会把这圈吃掉。
- **左栏有上限，间距是常数**：`minmax(0,620px)` + `clamp(250px,24vw,318px)`，
  `column-gap: calc(pad-x + clamp(14px,1.6vw,26px))`，`justify-content:center`。
  两卡之间的可见缝恒定 14–26px，窗口再宽也不会变成死区。
- **右卡落在纸面的地平线上**：`align-self:end` + `margin-bottom: calc(var(--im-plate-pad)*-1)`，
  卡片底边与纸面底边同线，于是「继续游戏」与「开启缩放」两条控制行共用一条基线。
  不做 `stretch`——拉满高度后卡中间会多出 140px 的空白。
- **标题是字，不是盒子**：字号保留上限但必须乘 `var(--logo-fit,1)`；允许换行
  （`white-space:normal` + `overflow-wrap:break-word` + `text-wrap:balance`）；
  `border/outline` 归零；`::before/::after` 在纸面上不画（窗口版的金线、竖排标签、
  括号全是围绕窗口标题盒的家具，搬到卡片上就是挂在边缘的碎片）。
- **字阶节奏**：眉标 → 标题 8–14px，标题 → 简介 6–10px，简介 → 事实 10–15px，
  事实 → 行动 15–22px（都用 `clamp(vh)`，矮窗口自动收紧）。
- **右卡的数字是主角**：`progress-pct` 17–21px（原来 14px），标签 10.5px 走 `--im-card-muted`，
  轨道 5px，开关行 ≥44px，提示文字 10.5px 用颜色做次级（不用 opacity）。
- **窄窗（≤1020px）**：单栏。左簇保持 `grid-row:1..5`，纸面 `1 / span 5`，
  状态卡 `grid-row:6` + `margin-top: pad+10`。**不要把左簇重置成 `grid-row:auto`**——
  纸面是显式定位项，会先占住 1–5 行，auto 放置的左簇被挤到第 6 行，纸面塌成 0px 细条。

### 8.3 验收

```bash
node tools/calm-probe.js --size=1280x800 --shots=../_shots/x   # 14 主题几何：padding / gap / 标题行数 / 溢出
node tools/immersive-audit.js                                   # 196/196 可读性
node tools/layout-fit.js --size=1366x768 --themes=<all>         # 行动行与图标带不重叠
```

`calm-probe` 会同时把标题换成 54 字符的 `CRAZY FLASHER 7 MERCENARY EMPIRE(STAND-ALONE VERSION)`，
量的是真实长名，不是演示库的短名。

## 九、卡片性格（2026-12-02 · v4「一张卡，十四种物体」）

> 触发：§8 修完内边距之后，14 套主题的首页卡片仍然只是**同一张卡换颜色**——
> 圆角、边框粗细、底色不同，但形状语言、装饰语言、角标全都没有。Owner 要求
> 「按主题风格设计不同的风格」。
> 原则：**共享层只管机制，主题只填语言**。共享层不得出现任何主题 id（`theme-slot-check --strict` 守这条线）。

### 9.1 六个槽位（`src/theme-slots.css`）

纸面 `hero-inner::before` 与状态卡 `.status-card` 各接受一组材质变量：

| 变量 | 作用 | 缺省 |
| --- | --- | --- |
| `--im-plate-bg` | 纸面底色 | `transparent` |
| `--im-plate-strip` | 边缘条 / 报头带 / 书脊（`background-image` 第一层，`no-repeat`） | `none` |
| `--im-plate-strip-size` | 边缘条尺寸（nightflight 用 `100% 1px` 画顶部虚线） | `auto` |
| `--im-plate-deco` | 印刷底纹（网点 / 横格 / 扫描线，第二层，`repeat`） | `none` |
| `--im-plate-deco-size` | 底纹网格 | `auto` |
| `--im-plate-frame` | 内框线（`box-shadow` 第二层，与主题外阴影并列） | `0 0 0 0 transparent` |
| `--im-plate-clip` | 切角（`clip-path`） | `none` |
| `--im-card-strip` | 状态卡强调条（左侧竖条） | `none` |
| `--im-card-frame` | 状态卡内框线 | `0 0 0 0 transparent` |

角标是一层独立机制：`hero-inner::after` 在**第 1 列第 1 行**靠右上角，负 margin 外扩 `--im-plate-pad-x`，
正好骑在纸面右上边缘。内容由 `--im-plate-tag` 提供，缺省 `none`（不生成盒子）：

`--im-tag-bg` / `--im-tag-ink` / `--im-tag-border` / `--im-tag-radius` / `--im-tag-pad` /
`--im-tag-size` / `--im-tag-weight` / `--im-tag-tracking` / `--im-tag-transform`。

### 9.2 十四套配方

| 主题 | 卡片是什么 | 语言 |
| --- | --- | --- |
| nova | 玻璃面板 | 顶部冷光 + 状态卡青色脊线 |
| dusk | 委托信笺 | 横格信纸 + 赭金书脊 + `COMMISSION` 印章条 |
| grimoire | 撕边旧纸横卡片（横向铺开） | 左缘花纹带 + 极淡钟表刻线 + 右上「已登记」贴纸；无金线内框、无印章 |
| aurum | 金箔铭牌 | 内嵌金线 + 左侧金脊 + `AURUM` |
| codex | 古籍抄本 | 双金线 + 深色书脊 + `CODEX` |
| broadcast | 新闻纸 | 顶部 10px 黑色报头 + `LIVE` 白字黑底 |
| riot | 朋克海报 | 顶部 12px 黑带 + `RIOT` 黑底白字（红色错位块沿用纸面阴影） |
| riso | 孔版印刷 | 6px 网点 + 顶部酸黄条 + `RISO` 酸黄底 |
| endfield | 现场终端 | 左侧 4px 信号黄脊 + `ENDFIELD` 黄底黑字 |
| zerohour | HUD 面板 | 左下 24px 斜切 + 扫描线 + 顶部荧光绿线 + `ZERO HOUR` |
| nightflight | 登机牌 | 顶部 1px 虚线 + 虚线角标 `BOARDING` |
| steam | 客户端面板 | 左侧 3px 蓝脊 + 顶部 1px 高光 |
| summer | 旅行贴纸 | 顶部 6px 青色带（跟圆角裁切）+ 圆形酸黄 `SUMMER` 贴纸 |
| mnemo | 索引卡 | 27px 横格线 + 紫脊 + 紫色 `MEMO` 标签 |

### 9.3 踩到的坑（下一轮别再踩）

1. **`hero-inner::after` 被主题重度占用**。窗口版把它当角饰：riso 132×132 方块 + `inset:0` 紫色洗色，
   nightflight 64×64，grimoire 竖排字，还有 `html[data-fx-hero="plate"]` 的 `!important` 尺寸。
   角标层必须把 `width/height/aspect-ratio/padding/inset/margin/writing-mode` 全部 `!important` 重置，
   否则 390px 长的黄条、竖排字、正方形大块都会出现。
2. **纸面背景被主题 `!important` 钉死**。broadcast 用 `background-color/image !important` 画 grain，
   `background` 简写会整条失效。必须逐条属性 + `!important`，并接受窗口版纸纹在沉浸模式不保留。
3. **定位方式**。`position:absolute; right:-pad-x` 是相对**整个容器**（1120px），而纸面只占第 1 列（≤620px），
   角标会飞到状态卡上方。改成 grid 定位（`grid-column:1; grid-row:1; justify-self:end; align-self:start`），
   列宽怎么变都贴角。
4. **`aspect-ratio: 1`**（nightflight）会把单行角标撑成方块；**`writing-mode: vertical-rl`**（grimoire）会竖排。
5. **`border-radius` 也要 `!important`**：主题窗口版纸面是直角，会盖掉 summer 的 16px 圆角。

### 9.4 验收

```bash
node tools/calm-probe.js --size=1440x900 --shots=../_shots/x   # 14 主题成品图 + 几何
node tools/immersive-audit.js                                   # 196/196
node tools/layout-fit.js --size=1366x768 --themes=<all>         # 14/14
node tools/theme-slot-check.js --strict                         # 共享层无主题 id
```

### 9.5 审计工具的一处修正

`tools/lib/legibility.js` 的「隐藏字形」作用域原本只写 `html.is-fullscreen`。沉稳模式不再依赖全屏后，
这条规则匹配不到，标题的 `-webkit-text-fill-color: currentColor !important` 把字留住，
差异帧量到的是抗锯齿边缘，zerohour 被判 1.02:1（实际白字黑底）。补上
`html[data-theme].calm .view-home .hero-inner .is-im-inkless` 作用域后恢复 196/196。

### 9.6 修订（2026-12-02 晚 · 根据 Owner 截图）

**① riso：标题去重影。** 首页标题原来挂 `text-shadow: 6px 6px 0 rgba(43,47,168,.9)`，
34px 字号上这条重影直接压住笔画，名字读成双重曝光（Owner：字体不清晰）。改为 `none`，
套印感交给网点、酸黄条、纸面蓝偏移块。分享卡 `sc-title` 的双色 ghost
（蓝 + 酸黄）同样糊字，降为单色 `2px 2px rgba(47,63,212,.32)`。

**② summer：照封面重做。** 原来只是「白卡 + 顶部 6px 青条 + 圆形贴纸」，和封面
（细网格、青色斜线、大圆弧、左右黄竖条、黑块酸黄字）不是一套语言。现在：
- 底色 `#fdfdfb`、直角（`2px`）、`1px` 半透明青边；
- `--im-plate-deco` 四层：26px 青色网格横 / 竖、一条 114° 斜线、右上 118px 圆弧；
- `--im-plate-strip` 左右各 9px 酸黄竖条（封面是**两侧**都封边，只做右侧会让左三分之一空成白纸）；
- 角标黑底酸黄字（呼应封面 `SUMMER` 黑块），去掉圆形贴纸。

**③ 左右对称：单侧脊线的六套主题补右侧细线。** dusk / aurum / codex / steam / endfield / mnemo
原来只有左侧脊线，右侧只有 1px 边框，卡片读起来左重右轻。`--im-plate-strip` 改成
「左粗 + 右 1px 同色 0.40–0.45」的双线渐变，仍是书脊语言，但四边都有收口。

> 多条 `--im-plate-deco` 是允许的：`background-size` / `background-repeat` 用同层数的逗号列表即可，
> 共享层的 `no-repeat, var(--im-plate-deco-repeat, repeat)` 会自动拼成对应层数。

**回归**：`immersive-audit` 196/196、`layout-fit` 1366 下 14/14、`calm-probe` 1440 全主题出图。
