# 交接 · 沉稳模式首页卡片修整（2026-12-01）

> 任务来源：Owner 截图（DUSK 主题 + 沉稳模式）反馈「标题压边、按钮贴底、右卡飘着、
> 长英文标题折成三行」。要求「调查 UI 缺陷，把沉稳模式里面的首页卡片优化一下（全主题也要优化）」。
>
> 本轮**只动共享层**：`src/theme-slots.css`（+137 / −29）。
> 数据层、业务 JS、DOM、14 套主题的 `theme.css` / `interfaces.css` **一行没改**。
> 版本号没有 bump（仍 1.20.0）。

---

## 一、改了什么（按缺陷编号，详见 `IMMERSIVE-DESIGN.md` §8）

| # | 缺陷 | 修法（`src/theme-slots.css`） |
| --- | --- | --- |
| 1 | 纸面内边距被裁掉，内容贴边 | `html.calm .view-home .hero-inner` 增加 `overflow:visible` / `clip-path:none` / `transform:none`（三条都 `!important`） |
| 2 | 左右两卡之间 270–300px 死区 | 栅格改 `minmax(0,620px) clamp(250px,24vw,318px)` + `justify-content:center`；`column-gap: calc(var(--im-plate-pad-x) + clamp(14px,1.6vw,26px))` |
| 3 | 右卡顶边悬空、比左卡矮 70–100px | `align-self:end` + `margin: 0 0 calc(var(--im-plate-pad)*-1)`，两卡共用同一条地平线 |
| 4 | 长标题溢出 / 三行孤字 | 字号改成 `calc(clamp(23px,2.35vw,var(--im-title-ceiling)) * var(--logo-fit,1))`，让 `fitLogo()` 重新生效；加 `white-space:normal` / `overflow-wrap:break-word` / `text-wrap:balance` |
| 5 | 窗口版装饰漏进卡片（委托人签名 / 暗色小板 / ✦ / +） | 隐藏选择器从 `.hero-inner > .progress-block` 改为 `.hero-inner .progress-block`（覆盖 `.status-card` 里的嵌套） |
| 6 | 眉标圆点被压成空心方块 | 去纸片重置改成 `span:not(.kicker-dot):not(.kicker-sep)`；圆点/竖线单独钉形状与颜色 |
| 7 | summer 标题右侧的青色竖条 | 标题规则补 `border:0` / `outline:0` |

顺带（同一处，属于 8.2 的字阶规则）：标题→简介→事实→行动的间距改为 `clamp(vh)` 阶梯；
事实行的圆点统一成 3px 圆点；chip 统一 `min-height:19px` + `inline-flex`；
右卡数字 14px → 17–21px，轨道 4px → 5px，开关提示 10px → 10.5px 且用颜色而非 opacity 做次级；
窄窗单栏补上 `grid-column:1` 与 `grid-row:6`（原来 `grid-row:auto` 会让纸面塌成 0px 细条）。

---

## 二、验证结果

```
node tools/calm-probe.js --size=1280x800      # 14 主题：overflow 全 visible、标题 2 行无溢出、
                                              # gap 48–50px、右卡底边 = 纸面底边、无装饰泄漏
node tools/immersive-audit.js                 # 196/196 readable at 1440x900, 14 themes
node tools/layout-fit.js                      # 6/6 分辨率不重叠
node tools/layout-fit.js --size=1366x768 --themes=<14>   # 14/14 不重叠
```

窗口模式（沉稳模式关闭）零改动：本轮所有选择器都在 `html.calm` 之下，
`.status-card{display:contents}` 未动。

截图基线（本地，不入库）：`../_shots/calm-final-1280/`（14 张）、`../_shots/calm-narrow3/`（单栏）。

---

## 三、工具

新增 `tools/calm-probe.js`（dev-only，与 `immersive-audit.js` 同源）：启动 headless 宿主，
逐主题打开沉稳模式、注入 54 字符长标题，输出每个主题的几何 JSON 并可截图。

```bash
node tools/calm-probe.js [--themes=dusk,nova] [--size=1280x800]
                         [--shots=DIR] [--crop=x,y,w,h,scale]
                         [--css="…"] [--eval="…"] [--at=x,y]
```

`--css` / `--eval` / `--at` 是排查用的临时注入口（本轮定位 summer 竖条就是靠它），
正式回归只用 `--themes` / `--size` / `--shots`。

---

## 四、踩过的坑（下一轮别再踩）

1. **伪元素的盒子量不到**。`getBoundingClientRect()` 对 `::before` 无效，
   `elementsFromPoint()` 也看不见伪元素。想确认某块颜色是谁画的：
   先 `--css` 给可疑元素换底色，再用 `--crop` 放大看层级。
2. **只查 `border-top-width` 会漏**。summer 的竖条是 `border-right:10px`，
   探针只读了上边框，于是绕了三轮。查盒子要读四条边 + `outline` + `border-image`。
3. **`text-wrap:balance` 在宽卡里会让标题块变窄**（两行各占一半），
   视觉上像"右边空一大片"。左栏因此加了 620px 上限，而不是让纸面铺满 1120px。
4. **54 字符标题在 1920px 下仍会折三行**（`EMPIRE(STAND-` 在连字符处断行）。
   这是可接受的断行，不是 bug；要压到两行只能把字号降到 26px 以下，得不偿失。
5. **不要用 `stretch` 拉满右卡**。拉满后卡片中部会多出 140px 空白，
   比"矮一截"更难看。底对齐是正解。
6. **窄窗别把左簇重置成 `grid-row:auto`**：纸面是显式定位的 grid item，
   会先占 1–5 行，auto 放置的左簇被挤到第 6 行，纸面塌成 0px 细条（本轮已修）。

---

## 五、还可以继续做的（未做，留待下一轮）

- 右卡的信息量偏少（只有上次游玩 / 累计 / 开关），拉高时会显空。若要填满，
  应该加真数据（本周时长、连续天数），不要造装饰。
- 54 字符级标题目前靠"换行 + 平衡"，没有按行数自动降字号。若要 2 行封顶，
  得改 `fitLogo()` 增加"按行数收敛"的一档，属于 JS 改动，风险中等。
- `--im-title-ceiling` 各主题 34–36px，1920px 下纸面显得偏小；
  若要随窗口放大，需要同步放大 `--im-plate-pad`，否则内边距比例会失调。
