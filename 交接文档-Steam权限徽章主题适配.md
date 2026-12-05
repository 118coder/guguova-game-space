# Steam 权限徽章主题适配（未发版）

## 1. 问题

用户反馈设置页「Steam 权限」行的状态徽章（「普通权限」）显示成固定薄荷绿，与当前主题（截图为 dusk 的陶土/琥珀配色）不符，要求符合主题设计并彻查全主题。

## 2. 根因

`src/app.css` 里这个徽章两种状态全部**硬编码颜色**：

```css
.steam-privilege-tag[data-state="warn"] { color: var(--accent); border-color: rgba(255, 180, 94, .42); }
.steam-privilege-tag[data-state="ok"]   { color: #7fe3c0;    border-color: rgba(127, 227, 192, .38); }
```

`var(--accent)` 虽是主题变量，但 ok 态的绿和两处边框是死值。全仓搜索确认 **13 个主题目录 + 内置 nova 无任何一条覆盖** `.steam-privilege-tag`，所以 14 个主题全显示同一抹薄荷绿。项目文档早有同类教训（`type.css` 的 `.manage-steam-state` 注释）：固定的薄荷绿状态色「在所有纸面主题不可见」，1.16.3 已把那批改成主题 token。这处是漏网。

顺带查出同文件另一处同类硬编码绿：`.scan-row.is-imported .scan-check` 也是 `color:#7fe3c0` + 固定绿边框。

## 3. 改动

| 文件 | 改动 |
| --- | --- |
| `src/app.css`（`.steam-privilege-tag`） | `ok` → `color: var(--muted)`、`border-color: var(--hair)`；`warn` → `color: var(--accent-text, var(--ink))`、`border-color: color-mix(in srgb, var(--accent) 46%, var(--hair, transparent))` |
| `src/app.css`（`.scan-row.is-imported .scan-check`） | 同款处理：文字用 `--accent-text`、边框用 accent 混合，去掉硬编码绿 |
| `tools/lib/headless-host.js`（测试夹具） | `steamPrivilege` mock 补 `installed: true` 与真实 note 文案。此前缺该字段 → 徽章在无头审计里一直 `hidden`，所以 14 主题截图从未暴露此问题 |

遵循 `docs/THEME-DESIGN-SPEC.md` §3.1 的分工：**accent 只做填充/轨道/描边，小字强调文字用 `--accent-text`，常规文字用墨/次文字色**。语义由状态词本身（「普通权限」/「需要修复」）承载，颜色只做主题化呼应，与 `type.css` 里 Steam 状态色的既定处理方式一致。

## 4. 全主题验证（14/14）

用无头宿主 + CDP 逐主题读取徽章**实际计算样式**（不是查源码）：

- **改前**：13 个主题 ok 态全是 `rgb(127, 227, 192)`、边框全是 `rgba(127, 227, 192, .38)` —— 铁证：完全不随主题走。
- **改后 ok 态**：各用本主题的 `--muted`/`--hair` — dusk `rgb(106,87,64)`（纸墨）、steam `rgb(180,184,193)`（炭灰）、nightflight `rgb(147,166,184)`（深夜蓝灰）、nova `rgba(245,242,234,.74)`（米白）……14 主题各不相同。
- **改后 warn 态**：各用本主题 `--accent-text` + accent 描边 — dusk `#a9503a` 陶土红、nightflight `#d9ff45` 荧光绿、riso `#2b2fa8` 蓝、nova `#af7370`（封面派生）……14 主题各不相同。
- **对比度**（按祖先背景逐层合成后算 WCAG）：ok 态 5.3–9.6:1、warn 态 4.9–16.9:1，**全部达标 AA**。改后徽章色与同卡片的标题、说明文字取自同一批 token，数值一致，视觉上真正融入主题。

截图：`node tools/headless-shots.js --views=settings`，14 主题全 ok，无裁切/溢出。

## 5. 其它验证

- `node tools/build-app.js --check`：通过（`src/app.js` 无需重拼，本次只改 app.css 与测试夹具）。
- `node tools/feature-checks.js`：40/41；唯一失败是既有问题（#48 加「第二游戏程序」后 dossier 断言仍按 14 行，实际 15 行），与本次无关。

## 6. v8 本地测试包（03:33）

用户要求把徽章适配打进测试包，按 v5/v6/v7 同一流程构建，**未发布**：

- 产物：`dist/GUGUOVA-1.22.3-LOCAL-TEST-v8-single.exe`（约 9.75 MB，10,220,032 字节）
- sha256：`1fed9bb2f4b7beb27aaba69b9e0c27a008386abde620477983c14f26fc155151`
- 构建：`tools/build-legacy.sh Release`（0 错误，50 既有 warning）+ `tools/package-release.py`。
- 产物校验：exe 内 UTF-16 字符串含 C# 进程保留 / 超时字段逻辑；内嵌 `assets.zip` 的 `src/app.css` 含 `var(--muted, inherit)`、`var(--accent-text, var(--ink))`、`color-mix(in srgb, var(--accent) 46%`；`src/app.js` 含超时设置项。CSS 里唯一残留的 `#7fe3c0` 仅是说明注释，非生效颜色。
- 正式包保护：构建前备份 1.22.3 三资产 + manifest，生成 v8 后已恢复，`sha256sum` 四项与基线逐字节一致（exe `d12a294e…c61`）。正式包未污染。

注意：**v7 不含本徽章适配**（v7 先于本修复构建），实机验证主题配色请用 v8。

## 7. 状态

未改版本号、未提交、未 PR、未发版。本轮所有改动（进程保留 + 超时配置 + 徽章适配 + v7/v8 测试包）均待实机验证后一起走发版流水线。
