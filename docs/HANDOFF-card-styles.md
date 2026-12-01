# 沉浸式首页卡片「一卡十四风格」交接

> 日期：2026-12-02 · 版本仍 1.20.0（未 bump）
> 前置：`docs/HANDOFF-calm-card.md`（§8 修内边距 / 长标题 / 双栏几何）

## 一、这次解决什么

上一轮把沉浸式（沉稳模式）首页卡片的**几何**修好了：内边距、双栏间距、右卡地平线、长标题换行。
但 14 套主题看起来仍是**同一张卡换颜色**——只有底色、边框粗细、圆角不同。

这次给每套主题一套自己的**卡片物体**：信笺、书页、铭牌、抄本、新闻纸、海报、孔版印张、
终端面板、HUD、登机牌、客户端面板、旅行贴纸、索引卡、玻璃面板。

## 二、架构：机制在共享层，语言在主题

共享层 `src/theme-slots.css` 新增 6 类槽位（详见 `docs/IMMERSIVE-DESIGN.md` §9）：

| 槽位 | 画什么 |
| --- | --- |
| `--im-plate-strip` | 边缘条 / 报头带 / 书脊 |
| `--im-plate-deco` | 印刷底纹（网点、横格、扫描线） |
| `--im-plate-frame` | 内框线（与主题外阴影并列的第二层 `box-shadow`） |
| `--im-plate-clip` | 切角（`clip-path`） |
| `--im-plate-tag` + `--im-tag-*` | 右上角标（印章 / 报头 / 编号 / 贴纸） |
| `--im-card-strip` / `--im-card-frame` | 状态卡强调条与内框 |

**共享层没有任何主题 id**（`theme-slot-check --strict` 通过）。主题只在自己的
`interfaces.css` 里填值，新增 6–11 行/主题。

## 三、改动文件

```
src/theme-slots.css           +309/−40  机制：纸面分层、角标层、状态卡分层
src/theme-nova.css            +6        nova 配方
themes/*/interfaces.css       +6~11 ×13 13 套主题配方
tools/lib/legibility.js       +18/−6    修审计的「隐藏字形」作用域（见第五节）
docs/IMMERSIVE-DESIGN.md      +§9       设计规则与踩坑
docs/HANDOFF-NEXT.md          +§1.57    索引
```

DOM、业务 JS、窗口版主题样式零改动。

## 四、验证

```bash
node tools/calm-probe.js --size=1440x900 --shots=../_shots/x   # 14 主题成品图
node tools/immersive-audit.js                                   # 196/196 通过
node tools/layout-fit.js --size=1366x768 --themes=<all>         # 14/14 不重叠
node tools/layout-fit.js --size=1920x1080 --themes=<all>        # 14/14 不重叠
node tools/calm-probe.js --size=1024x720                        # 窄窗单栏 14 主题
node tools/theme-slot-check.js --strict                         # 共享层无主题 id
```

## 五、审计工具的一处修正（重要）

`tools/lib/legibility.js` 隐藏字形的规则原本只覆盖 `html.is-fullscreen`。沉稳模式改成不依赖全屏后，
该规则不再匹配，标题自身的 `-webkit-text-fill-color: currentColor !important` 把字留住，
两帧差异只剩下抗锯齿边缘，zerohour 的标题被判 **1.02:1**（实际是白字黑底）。

补上 `html[data-theme].calm .view-home .hero-inner .is-im-inkless`（与标题规则同特异性、后注入）后恢复 196/196。
这不是放宽阈值，是让「隐藏字形」在沉稳模式下真的生效。

## 六、已知限制与可继续做的

1. **角标骑在卡片右上边缘**，右半截在纸面外。视觉上是「贴上去的标签」，但如果某主题纸面很窄
   （≤1020px 单栏时纸面全宽，反而更稳），长词（`COMMISSION`）会占掉右上角 90px。可加
   `--im-tag-max` 或按主题缩短文案。
2. **窗口版纸纹在沉浸模式不保留**。纸面背景被逐条属性 `!important` 重绘（broadcast 的 grain、
   dusk 的纤维），沉浸模式只保留主题给的 `--im-plate-deco`。要保留窗口版纹理，需要在主题里把
   纹理映射成 `--im-plate-deco`，不是改共享层。
3. **aurum / codex 的内金线偏暗**（0.55 透明度，深底）。想更「铭牌」可提到 0.7 或把内环换成
   双线（`inset 0 0 0 6px bg, inset 0 0 0 7px line, inset 0 0 0 11px transparent, inset 0 0 0 12px line`）。
4. **broadcast 报头带与卡片顶边之间有 1px 浅缝**（背景从 padding-box 起绘）。要完全贴合可把
   `background-origin: border-box`，但会连带盖掉其他主题的边框，需按主题开关。
5. **状态卡目前只有 strip / frame 两个槽**。dusk 的「吊牌圆角」、nightflight 的票根缺口
   （左右半圆）还没做，需要 `--im-card-clip`，注意 `clip-path` 会裁掉外阴影。

## 七、修订（2026-12-02 晚，Owner 截图反馈）

| 问题 | 处理 |
| --- | --- |
| riso 标题有紫色重影，字看不清 | 首页 `.hero-logo` 的 `text-shadow` 改为 `none`；分享卡 `sc-title` 双色 ghost 降为单色 2px/32% 蓝偏移 |
| summer 不像封面（只有一条顶部青边 + 圆贴纸） | 照封面重做：`#fdfdfb` 直角纸、26px 青色网格、114° 斜线、右上圆弧、**左右各 9px 酸黄竖条**、黑底酸黄角标 |
| 卡片只有左侧有设计，右侧空 | dusk / aurum / codex / steam / endfield / mnemo 的 `--im-plate-strip` 改成「左粗脊线 + 右 1px 同色细线」 |

改动文件：`themes/riso/interfaces.css`、`themes/summer/interfaces.css`、其余六套各一行。
回归：`immersive-audit` 196/196、`layout-fit` 1366 下 14/14。

**注意**：`--im-plate-deco` 支持多层，`--im-plate-deco-size` / `--im-plate-deco-repeat` 要写同样层数的逗号列表，
否则 `background-size` 会按 CSS 规则循环取值，图案比例会错。
