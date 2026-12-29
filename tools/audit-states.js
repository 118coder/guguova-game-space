#!/usr/bin/env node
// Hidden-surface contrast audit — catches the class of bug where a control
// ships behind a condition (installed / needs-fix / running / …) and is
// therefore never seen by audit-contrast.js, so a hardcoded off-theme colour
// can survive every theme × view run. The Steam privilege badge's fixed mint
// is the motivating example.
//
// Unlike a full re-measure of the whole UI (which reports bogus failures when
// several overlays are forced open at once), this tool is deliberately narrow:
//   - it reveals ONLY elements carrying [hidden] (or a hidden ancestor),
//   - it measures ONLY text inside those newly-revealed surfaces,
//   - it uses their real composited background, with no state replay.
// Anything already visible is audit-contrast.js's job and left untouched.
//
//   node tools/audit-states.js
//   node tools/audit-states.js --themes=dusk,steam
//   node tools/audit-states.js --json --out=../_shots/states
//
// Read-only: never touches the player's data directory.
'use strict';

const fs = require('fs');
const path = require('path');
const { connect, wait } = require('./lib/cdp');
const { startHost, readThemes } = require('./lib/headless-host');

const flags = {};
for (const arg of process.argv.slice(2)) {
  const m = arg.match(/^--([^=]+)(?:=(.*))?$/);
  if (m) flags[m[1]] = m[2] === undefined ? true : m[2];
}
const OUT = path.resolve(flags.out || '../_shots/states');
const JSON_ONLY = !!flags.json;
const STRICT = !!flags.strict;
const SIZE = { width: 1439, height: 1124 };

const PROBE = String.raw`
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const parseColor = (value) => {
    const m = String(value || '').match(/rgba?\(([^)]+)\)/);
    if (m) { const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      return p.length >= 3 && p.every(Number.isFinite) ? { r:p[0], g:p[1], b:p[2], a: p.length>3?p[3]:1 } : null; }
    const c = String(value || '').match(/color\((?:srgb|display-p3)\s+([^)]+)\)/);
    if (c) { const p = c[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      return p.length >= 3 && p.every(Number.isFinite) ? { r:p[0]*255, g:p[1]*255, b:p[2]*255, a: p.length>3?p[3]:1 } : null; }
    return null;
  };
  const over = (t, b) => ({ r:t.r*t.a+b.r*(1-t.a), g:t.g*t.a+b.g*(1-t.a), b:t.b*t.a+b.b*(1-t.a), a:1 });
  const lum = (c) => { const f=(v)=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)};
    return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b); };
  const contrast = (a, b) => { const la=lum(a), lb=lum(b); return (Math.max(la,lb)+0.05)/(Math.min(la,lb)+0.05); };
  const bgOf = (el) => {
    let bg = { r:255, g:255, b:255, a:1 };
    const chain = []; let n = el;
    while (n && n !== document.documentElement) { chain.unshift(n); n = n.parentElement; }
    for (const node of chain) { const c = parseColor(getComputedStyle(node).backgroundColor); if (c && c.a>0.001) bg = over(c, bg); }
    return bg;
  };
  const isText = (el) => {
    if (el.children.length && !el.classList.contains('logo')) return false;
    return (el.textContent || '').trim().length > 0;
  };
  const label = (el) => {
    if (el.id) return '#' + el.id;
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0,3).join('.') : '';
    return el.tagName.toLowerCase() + (cls ? '.' + cls : '');
  };

  window.__novaHiddenAudit = function () {
    const report = { theme: document.documentElement.dataset.theme, surfaces: 0, rows: [], fails: 0, layered: 0 };
    const hidden = $$('[hidden]');
    const wasHidden = new Set();
    hidden.forEach((h) => {
      Array.from(h.querySelectorAll('*')).forEach((el) => wasHidden.add(el));
      if (isText(h)) wasHidden.add(h);
    });
    document.documentElement.classList.add('reduce-motion');

    const seen = new Set();
    hidden.forEach((h) => {
      // Reveal ONE surface at a time so mutually-exclusive blocks cannot
      // paint over each other and corrupt the composited background.
      h.removeAttribute('hidden');
      const candidates = isText(h) ? [h] : Array.from(h.querySelectorAll('*'));
      candidates.forEach((el) => {
        if (!isText(el) || !wasHidden.has(el) || seen.has(el)) return;
        seen.add(el);
        const s = getComputedStyle(el);
        if (s.display === 'none' || s.visibility === 'hidden') return;
        const fg = parseColor(s.color);
        if (!fg) return;
        const bg = bgOf(el);
        const size = parseFloat(s.fontSize) || 12;
        const weight = Number(s.fontWeight) || 400;
        const need = (size >= 24 || (size >= 18.66 && weight >= 700)) ? 3 : 4.5;
        const ratio = contrast(over(fg, bg), bg);
        let img = (getComputedStyle(el).backgroundImage || '').includes('url');
        if (!img) { let n = el; while (n && n !== document.documentElement) {
          const cs = getComputedStyle(n);
          if ((cs.backgroundImage || '').includes('url') || (cs.filter || 'none') !== 'none') { img = true; break; }
          n = n.parentElement; } }
        const fail = ratio < need - 0.01;
        if (img) report.layered++;
        else if (fail) report.fails++;
        report.rows.push({
          surface: label(h), selector: label(el),
          text: (el.textContent || '').trim().replace(/\s+/g,' ').slice(0,42),
          color: s.color,
          background: 'rgb(' + Math.round(bg.r) + ',' + Math.round(bg.g) + ',' + Math.round(bg.b) + ')',
          ratio: Math.round(ratio*100)/100, need, layered: img, fail: fail && !img
        });
      });
      h.setAttribute('hidden','');
    });

    hidden.forEach((h) => h.setAttribute('hidden',''));
    document.documentElement.classList.remove('reduce-motion');
    report.surfaces = hidden.length;
    report.rows.sort((a,b) => (a.ratio/a.need) - (b.ratio/b.need));
    report.rows = report.rows.slice(0, 80);
    return report;
  };
  // Mock-contract probe: wrap nova.call, record every property the app reads
  // from a mock result that resolves to undefined. A missing field (e.g. the
  // old steamPrivilege mock without installed) silently hides a surface from
  // every audit; this turns that class of gap into a visible finding.
  window.__novaMockGaps = [];
  if (window.nova && typeof window.nova.call === 'function') {
    const original = window.nova.call;
    const watched = (value, method, seen) => {
      if (!value || typeof value !== 'object' || seen.has(value)) return value;
      seen.add(value);
      return new Proxy(value, {
        get(target, key) {
          const v = Reflect.get(target, key);
          if (v === undefined && typeof key === 'string') {
            window.__novaMockGaps.push({ method, field: key });
          }
          return watched(v, method, seen);
        }
      });
    };
    window.nova.call = async function (method, args) {
      const result = await original(method, args);
      return watched(result, method, new Set());
    };
  }

  window.__novaHiddenReady = true;
  return 'ready';
})()
`;

async function collectReport(host, cdp) {
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: host.mockScript });
  await cdp.send('Page.navigate', { url: `${host.origin}/src/index.html` });
  for (let i = 0; i < 100; i++) {
    if (await cdp.ev(`!!(window.NovaDev && document.body.classList.contains('is-booted'))`)) break;
    await wait(200);
  }
  if (await cdp.ev(PROBE, { hard: true }) !== 'ready') throw new Error('probe did not install');

  const allThemes = await readThemes();
  const ids = Array.isArray(allThemes) ? allThemes.map((t) => t.id || t) : Object.keys(allThemes);
  const themes = flags.themes && flags.themes !== 'all'
    ? String(flags.themes).split(',').map((s) => s.trim()).filter((s) => ids.includes(s))
    : ids;

  const report = { generatedAt: new Date().toISOString(), themes: [], mockGaps: [] };
  for (const theme of themes) {
    await cdp.ev(`(async()=>{try{await window.NovaTheme.activate(${JSON.stringify(theme)},{silent:true,persist:false})}catch(e){} await new Promise(r=>setTimeout(r,300));})()`);
    for (const view of ['settings', 'library', 'detail', 'engine', 'appearance']) {
      const ok = await cdp.ev(`(function(){try{return window.__novaExport && window.__novaExport.setup(${JSON.stringify(view)})}catch(e){return false}})()`);
      if (!ok) continue;
      await wait(140);
    }
    const row = JSON.parse(await cdp.ev(`JSON.stringify(window.__novaHiddenAudit())`));
    if (!JSON_ONLY) {
      console.log(`  ${theme.padEnd(12)} ${String(row.surfaces).padEnd(4)} hidden surfaces  ${String(row.rows.length).padEnd(4)} hidden text runs  ${row.fails ? 'FAIL '+row.fails : 'ok'}${row.layered ? '  layered? '+row.layered : ''}`);
      row.rows.filter((r) => r.fail).slice(0, 4).forEach((r) =>
        console.log(`      ${r.ratio}:1 need ${r.need}  ${r.selector} "${r.text}" in ${r.surface}`));
    }
    report.themes.push(row);
  }
  // Dedupe mock gaps collected across all theme × view passes.
  const rawGaps = JSON.parse(await cdp.ev(`JSON.stringify(window.__novaMockGaps || [])`));
  const gapKeys = new Set();
  rawGaps.forEach((g) => { const k = g.method + '.' + g.field; if (!gapKeys.has(k)) { gapKeys.add(k); report.mockGaps.push(g); } });
  return report;
}

async function main() {
  const host = await startHost(SIZE);
  let cdp, report;
  try {
    cdp = await connect({ port: host.cdpPort });
    report = await collectReport(host, cdp);
  } finally {
    // The HTTP server and browser both keep Node alive after the last check.
    try { await cdp?.close(); } finally { await host.close(); }
  }

  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, 'hidden-states.json');
  fs.writeFileSync(file, JSON.stringify(report, null, 2));
  const failures = [];
  report.themes.forEach((t) => t.rows.filter((r) => r.fail).forEach((r) => failures.push({ theme: t.theme, ...r })));
  if (JSON_ONLY) process.stdout.write(JSON.stringify({ file, failures, report }, null, 2) + '\n');
  else {
    console.log(`\nreport → ${file}`);
    if (report.mockGaps.length) {
      console.log(`\n! ${report.mockGaps.length} mock field gap(s) — the app read a field the headless mock did not provide;`);
      console.log('  these can hide surfaces from audit (review; some are legitimate optional fields):');
      report.mockGaps.slice(0, 30).forEach((g) => console.log(`    ${g.method}.${g.field}`));
    }
    if (failures.length) {
      console.log(`\n${STRICT ? '✗' : '!'} ${failures.length} hidden-surface contrast finding(s) (${STRICT ? 'strict — failing' : 'report only; pass --strict to gate'})`);
      if (STRICT) process.exit(1);
    } else console.log('\n✓ every hidden-surface text run meets AA on a solid background');
  }
}
main().catch((e) => { console.error(e.message || e); process.exit(1); });
