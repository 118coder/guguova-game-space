#!/usr/bin/env node
// node tools/theme-switch-check.js — exercise the real theme engine and
// appearance controller with an in-memory host. No browser or files written.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

async function setup() {
  const tokens = new Map(), classes = new Set(), notices = [], writes = [];
  const icon = { innerHTML: 'original' };
  const root = {
    dataset: {}, classList: { toggle() {} },
    style: {
      setProperty: (key, value) => tokens.set(key, value),
      removeProperty: key => tokens.delete(key)
    }
  };
  const document = {
    documentElement: root, head: { appendChild() {} }, body: { querySelector: () => ({}) },
    getElementById: id => id === 'i-play' ? icon : null,
    createElement: () => ({ remove() {}, removeAttribute() {} }),
    querySelectorAll: () => []
  };
  const els = {
    themeGrid: {}, themeCountTag: {},
    themeCurtain: {
      dataset: {}, style: { setProperty() {} },
      classList: {
        add: name => classes.add(name), contains: name => classes.has(name),
        remove: (...names) => names.forEach(name => classes.delete(name))
      }
    }
  };
  const state = { theme: 'old', settings: { theme: 'old', sound: false } };
  const context = vm.createContext({
    window: {}, document, state, els, esc: String, toast: (text, kind) => notices.push({ text, kind }),
    requestAnimationFrame: fn => fn(), setTimeout: fn => fn(), clearTimeout() {},
    currentGame() {}, stageGame() {}, applyStyleModeUI() {}, applyAccent() {}, refitLogos() {}, setNav() {}
  });
  const run = file => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8'), context);
  run('theme-engine.js');
  run('app/05-audio.js');
  run('app/23-themes.js');
  const engine = context.window.NovaTheme;
  const { applyTheme, audio, renderThemes } = vm.runInContext('({ applyTheme, audio, renderThemes })', context);
  const host = { save: () => ({ ok: false, error: 'disk full' }) };
  await engine.start({ call(method, args) {
    if (method === 'listThemes') return { ok: true, themes: [
      { id: 'old', name: 'old', tokens: { '--accent': 'red' }, icons: { play: 'old-play' } },
      { id: 'new', name: 'new', tokens: { '--highlight': 'blue' } }
    ] };
    assert.equal(method, 'setTheme');
    writes.push(args.id);
    return host.save();
  } });
  await engine.activate('old', { persist: false });
  audio.themeId = 'old';
  audio.themePools.set('boot', 'old-boot');
  renderThemes();
  return { engine, host, state, els, applyTheme, audio, notices, writes, icon, tokens, classes };
}

test('pending and rejected saves leave the old icon and colour intact', async () => {
  const r = await setup();
  let finish;
  r.host.save = () => new Promise(resolve => { finish = resolve; });
  const pending = r.engine.activate('new');
  assert.deepEqual(r.writes, ['new']);
  assert.equal(r.icon.innerHTML, 'old-play');
  assert.equal(r.tokens.get('--accent'), 'red');
  finish({ ok: false, error: 'disk full' });
  assert.equal((await pending).ok, false);
  r.host.save = () => null;
  assert.equal((await r.engine.activate('new')).ok, false);
  assert.equal(r.engine.activeId, 'old');
  assert.equal(r.icon.innerHTML, 'old-play');
  assert.equal(r.tokens.get('--accent'), 'red');
});

test('failed switches restore audio, keep the selected card and allow a retry', async () => {
  const r = await setup();
  const cards = r.els.themeGrid.innerHTML;
  await r.applyTheme('new');
  assert.equal(r.audio.themeId, 'old');
  assert.equal(r.audio.themePools.get('boot'), 'old-boot');
  assert.equal(r.els.themeGrid.innerHTML, cards);
  assert.deepEqual([r.state.theme, r.state.settings.theme, r.engine.activeId], ['old', 'old', 'old']);
  assert.deepEqual(r.notices, [{ text: 'disk full', kind: 'alert' }]);
  assert.equal(r.classes.size, 0);
  r.host.save = async () => { throw new Error('disconnected'); };
  await r.applyTheme('new');
  assert.equal(r.notices.at(-1).kind, 'alert');
  assert.equal(r.classes.size, 0);
  r.host.save = () => ({ ok: true });
  await r.applyTheme('new');
  assert.deepEqual([r.state.theme, r.state.settings.theme, r.engine.activeId, r.audio.themeId], ['new', 'new', 'new', 'new']);
  assert.equal(r.tokens.has('--accent'), false);
  assert.equal(r.tokens.get('--highlight'), 'blue');
  assert.equal(r.icon.innerHTML, 'original');
  assert.match(r.els.themeGrid.innerHTML, /is-active"\s+data-theme="new"/);
  assert.equal(r.classes.size, 0);
});

test('reduced motion still prevents overlapping switches', async () => {
  const r = await setup();
  r.state.settings.reduceMotion = true;
  let finish;
  r.host.save = () => new Promise(resolve => { finish = resolve; });
  const first = r.applyTheme('new');
  const second = r.applyTheme('nova');
  assert.deepEqual(r.writes, ['new']);
  finish({ ok: false });
  await Promise.all([first, second]);
  assert.equal(r.audio.themeId, 'old');
  assert.equal(r.notices.length, 1);
});
