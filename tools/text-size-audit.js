#!/usr/bin/env node
// Type-floor sweep — Chinese labels ≥ 13px, pure Latin/numeric micro labels ≥ 11.5px.
//
//   node tools/text-size-audit.js --themes=grimoire
//   node tools/text-size-audit.js --themes=grimoire,summer --size=960x600
//   node tools/text-size-audit.js --themes=grimoire --min=13 --min-latin=11.5
//   node tools/text-size-audit.js --themes=grimoire --out=../_concept-out/text-size.log
//
// Why this exists: text-audit.js measures contrast only, and it skips the
// launch / intro / toast layers by default. GRIMOIRE's own spec (§5, §12) also
// has a type floor: Chinese labels never go below 13px, pure Latin/numeric
// micro labels never below 11.5px. This walks all 23 capture views — home,
// every sheet, the launch screen in both states, sleep and the intro — and
// measures the computed font size of every visible element that owns text.
// CJK text below --min fails the run (exit 1); Latin micro labels below
// --min-latin are reported only, because the floor differs per theme.
//
// The measurement intentionally mirrors the contrast sweep's visibility
// filters: hidden / aria-hidden / almost-transparent / off-screen elements and
// anything covered by an open sheet are skipped, so the report only contains
// text a player can actually read.

const fs = require('fs');
const path = require('path');
const { connect, wait } = require('./lib/cdp');
const { startHost, readThemes } = require('./lib/headless-host');
const { HELPERS } = require('./lib/ui-views');

const flags = {};
for (const arg of process.argv.slice(2)) {
  const match = arg.match(/^--([^=]+)(?:=(.*))?$/);
  if (match) flags[match[1]] = match[2] === undefined ? true : match[2];
}

const THEMES = flags.themes && flags.themes !== 'all'
  ? String(flags.themes).split(',').map((v) => v.trim()).filter(Boolean)
  : flags.themes === 'all'
    ? ['nova', ...readThemes().map((entry) => entry.id)]
    : ['grimoire'];

const [WIDTH, HEIGHT] = String(flags.size || '1440x900').split('x').map(Number);
const MIN = Number(flags.min || 13);
const MIN_LATIN = Number(flags.minLatin || flags['min-latin'] || 11.5);
const OUT = flags.out ? path.resolve(String(flags.out)) : null;

/* 23 个取景，顺序沿用临时脚本：启动幕要分「刚打开」和「已就绪」两种状态，
   睡眠幕和开场各一屏；detail-manage 是详情页里再点开管理面板的状态。 */
const ALL_VIEWS = ['home', 'home-stress', 'library', 'library-search', 'library-select', 'appearance', 'appearance-framing',
  'settings', 'detail', 'detail-manage', 'context', 'import', 'scanner', 'engine', 'editor', 'picker', 'dialog',
  'notif', 'profile', 'launching', 'launching-ready', 'sleep', 'intro'];

const VIEWS = flags.views && flags.views !== 'all'
  ? String(flags.views).split(',').map((v) => v.trim()).filter(Boolean)
  : ALL_VIEWS;

/* ------------------------------------------------------------------ page side */

/* 拿「自己直接持有文字」的元素：只数直接文本节点，和 text-audit.js 的收集口径一致；
   祖先只要几乎全透明就不算可见（启动幕没打开时整层是 0，不能把幕后文字当成现场）。 */
const SCAN = String.raw`
(() => {
  const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/;
  const LATIN = /^[\x20-\x7e\u00a0-\u00ff\u2010-\u2027\u2030-\u205f\u00d7\u2014\u2013\u2026]+$/;

  const pathOf = (el) => {
    const parts = [];
    let node = el;
    while (node && node !== document.body && parts.length < 5) {
      let part = node.tagName.toLowerCase();
      if (node.id) { part += '#' + node.id; parts.unshift(part); break; }
      const cls = (node.className || '').toString().split(/\s+/).filter(Boolean).slice(0, 2);
      if (cls.length) part += '.' + cls.join('.');
      parts.unshift(part);
      node = node.parentElement;
    }
    return parts.join(' > ');
  };

  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('svg,script,style,noscript,template')) continue;
    let text = '';
    for (const node of el.childNodes) {
      if (node.nodeType === 3 && node.textContent.trim().length) text += node.textContent.trim() + ' ';
    }
    text = text.replace(/\s+/g, ' ').trim();
    if (!text) continue;

    if (el.hidden || el.getAttribute('aria-hidden') === 'true') continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;

    let op = 1;
    let node = el;
    while (node && node.nodeType === 1) { op *= parseFloat(getComputedStyle(node).opacity); node = node.parentElement; }
    if (op < 0.12) continue;

    const rect = el.getBoundingClientRect();
    if (rect.width < 6 || rect.height < 6) continue;
    if (rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth) continue;

    const hitX = Math.min(innerWidth - 1, Math.max(0, rect.left + Math.min(rect.width / 2, 60)));
    const hitY = Math.min(innerHeight - 1, Math.max(0, rect.top + rect.height / 2));
    const hit = document.elementFromPoint(hitX, hitY);
    if (hit && !el.contains(hit) && !hit.contains(el)) continue;

    const hasCJK = CJK.test(text);
    const latinOnly = !hasCJK && LATIN.test(text) && /[A-Za-z0-9]/.test(text);
    if (!hasCJK && !latinOnly) continue;

    out.push({
      text: text.slice(0, 30),
      sel: pathOf(el),
      size: Math.round(parseFloat(cs.fontSize) * 10) / 10,
      weight: cs.fontWeight,
      kind: hasCJK ? 'cjk' : 'latin'
    });
  }
  return JSON.stringify(out);
})()
`;

/* 详情页的「管理」面板要再点两下才有字；和 text-audit.js 的准备动作一致。 */
const PREPARE_MANAGE = String.raw`
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const open = document.querySelector('#detailManage');
  const panel = document.querySelector('#managePanel');
  if (panel && panel.hidden && open) open.click();
  await sleep(600);
  const body = document.querySelector('#manageBody');
  if (body && body.hidden) {
    const toggle = document.querySelector('#manageToggle');
    if (toggle) toggle.click();
  }
  await sleep(400);
  return 'ok';
})()
`;

async function run() {
  const host = await startHost({ width: WIDTH || 1440, height: HEIGHT || 900, scale: 1 });
  const cdp = await connect({ port: host.cdpPort });
  const lines = [];
  let totalCJK = 0;
  let badCJK = 0;
  let seenCJKViews = 0;
  let totalLatin = 0;
  let badLatin = 0;

  try {
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: host.mockScript });
    await cdp.send('Page.navigate', { url: `${host.origin}/src/index.html` });
    for (let i = 0; i < 100; i++) {
      if (await cdp.ev(`!!document.body.classList.contains('is-booted')`)) break;
      await wait(200);
    }
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: WIDTH || 1440, height: HEIGHT || 900, deviceScaleFactor: 1, mobile: false
    });
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
    });
    await cdp.ev(HELPERS, { hard: true });
    await cdp.ev(`(() => { try { NovaIntro && NovaIntro.skip && NovaIntro.skip(); } catch (e) {} return 'ok'; })()`);
    await wait(400);

    for (const theme of THEMES) {
      await cdp.ev(`(async () => {
        try { await window.NovaTheme.activate(${JSON.stringify(theme)}, { silent: true, persist: false }); }
        catch (error) {}
        if (window.NovaDev && window.NovaDev.state) window.NovaDev.state.theme = ${JSON.stringify(theme)};
        if (document.fonts && document.fonts.ready) { try { await document.fonts.ready; } catch (error) {} }
        await new Promise((r) => setTimeout(r, 500));
      })()`, { hard: true });

      for (const view of VIEWS) {
        const base = view === 'detail-manage' ? 'detail' : view === 'launching-ready' ? 'launching' : view;
        await cdp.ev(`window.__novaExport.setup(${JSON.stringify(base)})`, { hard: true });
        if (view === 'detail-manage') await cdp.ev(PREPARE_MANAGE, { hard: true });
        if (view === 'launching-ready') {
          await cdp.ev(`(() => { const el = document.getElementById('launchOverlay'); el.classList.add('is-ready'); return 1; })()`, { hard: true });
        }
        await wait(500);

        const rows = JSON.parse(await cdp.ev(SCAN, { hard: true }));
        const cjk = rows.filter((row) => row.kind === 'cjk');
        const latin = rows.filter((row) => row.kind === 'latin');
        const smallCJK = cjk.filter((row) => row.size < MIN);
        const smallLatin = latin.filter((row) => row.size < MIN_LATIN);

        totalCJK += cjk.length;
        badCJK += smallCJK.length;
        if (smallCJK.length) seenCJKViews += 1;
        totalLatin += latin.length;
        badLatin += smallLatin.length;

        const label = THEMES.length > 1 ? `${theme}/${view}` : view;
        lines.push(`\n[${label}] 中文字 ${cjk.length} 处，小于 ${MIN}px 的 ${smallCJK.length} 处；`
          + `拉丁微标签 ${latin.length} 处，小于 ${MIN_LATIN}px 的 ${smallLatin.length} 处`);
        for (const row of smallCJK) lines.push(`    ${row.size}px  "${row.text}"  ${row.sel}`);
        for (const row of smallLatin) lines.push(`    ${row.size}px  [拉丁] "${row.text}"  ${row.sel}`);
      }
    }
  } finally {
    try { await cdp.close(); } catch (error) {}
    try { await host.close(); } catch (error) {}
  }

  lines.push(`\n合计：${THEMES.length} 个主题 × ${VIEWS.length} 个取景，中文字 ${totalCJK} 处，小于 ${MIN}px 的 ${badCJK} 处`
    + `（分布在 ${seenCJKViews} 个取景）；拉丁微标签 ${totalLatin} 处，小于 ${MIN_LATIN}px 的 ${badLatin} 处`);

  const report = lines.join('\n') + '\n';
  if (OUT) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, report);
  }
  console.log(report);
  process.exit(badCJK ? 1 : 0);
}

run().catch((error) => {
  console.error(error && error.message ? error.message : error);
  process.exit(2);
});
