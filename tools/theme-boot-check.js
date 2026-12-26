#!/usr/bin/env node
// Renderer-only regression for saved theme restoration. Never attach to a
// running launcher. The mock supplies the boot payload, NOT proof of C# I/O.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { connect, wait } = require('./lib/cdp');
const { startHost, readThemes, ROOT } = require('./lib/headless-host');

// Installed before app.js, after the demo bridge. Observe its responses before
// the application does, rather than altering product code or saved settings.
function probe() {
  const query = new URLSearchParams(location.search);
  const id = query.get('theme');
  const test = query.get('test');
  const state = window.bootCheck = { writes: [], frames: [], pending: false, errors: [] };
  window.addEventListener('error', event => state.errors.push(event.message));
  window.addEventListener('unhandledrejection', event => state.errors.push(String(event.reason)));
  const bridge = window.chrome.webview;
  const post = bridge.postMessage.bind(bridge);
  const methods = new Map();
  bridge.addEventListener('message', ({ data }) => {
    const method = methods.get(data.id);
    methods.delete(data.id);
    const result = data.result;
    if (method === 'boot') {
      Object.assign(result.settings, { theme: id, calm: query.has('calm'), reduceMotion: false });
      if (test === 'legacy') delete result.themeIntro;
      else result.themeIntro = query.get('intro');
      if (test === 'safe') result.system.tier = 'safe';
    }
    if (method === 'listThemes') {
      result.active = id;
      // The native bridge returns absolute URLs, including for relative CSS assets.
      for (const theme of result.themes) {
        for (const key of ['cssUrl', 'interfacesUrl']) {
          if (theme[key]) theme[key] = new URL(theme[key], location.href).href;
        }
      }
    }
  });

  async function delay(ms) {
    state.pending = true;
    await new Promise(resolve => setTimeout(resolve, ms));
    state.pending = false;
  }
  bridge.postMessage = async raw => {
    const req = typeof raw === 'string' ? JSON.parse(raw) : raw;
    methods.set(req.id, req.method);
    if (req.method === 'setTheme') state.writes.push(req.args.id);
    if (test === 'list' && req.method === 'listThemes') await delay(3350);
    post(raw);
  };
  const fetch = window.fetch.bind(window);
  window.fetch = async (url, ...args) => {
    if (test === 'css' && String(url).includes(`/themes/${id}/theme.css`)) await delay(3250);
    return fetch(url, ...args);
  };

  // Record the first playing preset, not the final theme after a slow load.
  let playing = false;
  new MutationObserver(() => {
    const overlay = document.querySelector('#introOverlay.is-playing:not(.is-done)');
    if (overlay && !playing) {
      state.frames.push({ intro: overlay.dataset.intro, pending: state.pending,
        calm: document.documentElement.classList.contains('calm') });
    }
    playing = !!overlay;
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'data-intro'] });
}

async function runCase(cdp, origin, theme, test = 'normal', calm = false) {
  const query = new URLSearchParams({ theme: theme.id, intro: theme.intro || 'gilded', test });
  if (calm) query.set('calm', '1');
  const url = `${origin}/src/index.html?${query}`;
  const ev = code => cdp.ev(code, { hard: true });
  const until = async condition => {
    for (let i = 0; i < 180; i++) {
      if (await cdp.ev(`location.href === ${JSON.stringify(url)} && (${condition})`)) return;
      await wait(50);
    }
    throw new Error(`timeout: ${condition}`);
  };
  console.log(`${theme.id} / ${test} → ${test === 'safe' ? 'skip' : query.get('intro')}`);
  await cdp.send('Page.navigate', { url });
  const slow = test === 'list' || test === 'css';
  if (slow) {
    await until('window.bootCheck?.pending && document.readyState !== "loading"');
    assert.equal(await ev(`getComputedStyle(document.querySelector('#introOverlay .intro-stage')).display`),
      'none', 'default emblem visible while waiting for theme');
  }
  await until('window.bootCheck?.frames.length || document.body?.classList.contains("is-booted")');
  await ev('window.NovaIntro?.skip()');
  await until('document.body.classList.contains("is-booted") && document.querySelector(".theme-card") !== null');
  const result = await ev('({ ...window.bootCheck, active: NovaTheme.activeId })');
  assert.deepEqual(result.errors, [], 'renderer error');
  assert.deepEqual(result.writes, [], 'boot must not overwrite the saved theme');
  assert.equal(result.active, theme.id, 'wrong restored theme');
  assert.deepEqual(result.frames, test === 'safe' ? [] : [{ intro: query.get('intro'), pending: slow, calm }],
    'unexpected first preset, mode, or timing');
}

async function main() {
  const themes = readThemes();
  // readThemes skips invalid manifests, which must not silently reduce coverage.
  const dirs = fs.readdirSync(path.join(ROOT, 'themes'), { withFileTypes: true }).filter(d => d.isDirectory());
  assert.deepEqual(themes.map(t => t.id).sort(), dirs.map(d => d.name).sort(), 'invalid or missing theme manifest');
  const byId = id => {
    const theme = themes.find(t => t.id === id);
    assert.ok(theme?.intro && theme.intro !== 'gilded', `need a non-default intro fixture: ${id}`);
    return theme;
  };
  const host = await startHost({ width: 1366, height: 768, checkOnly: true });
  let cdp;
  try {
    cdp = await connect({ port: host.cdpPort });
    await cdp.send('Page.enable');
    const init = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `${host.mockScript}\n;(${probe.toString()})();`
    });
    assert.ok(init.result?.identifier, 'could not install the demo bridge');
    await runCase(cdp, host.origin, byId('riot'), 'list', true);
    await runCase(cdp, host.origin, byId('summer'), 'css');
    await runCase(cdp, host.origin, byId('grimoire'), 'legacy');
    await runCase(cdp, host.origin, byId('riot'), 'safe');
    for (const theme of [{ id: 'nova', intro: 'gilded' }, ...themes]) await runCase(cdp, host.origin, theme);
    console.log(`OK: ${themes.length + 1} themes + 4 boot edge cases (mock host).`);
  } finally {
    try { await cdp?.close(); } finally { await host.close(); }
  }
}

main().catch(error => { console.error(error); process.exit(1); });
