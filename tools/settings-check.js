#!/usr/bin/env node
// node tools/settings-check.js — read the renderer parts without building the
// bundle, opening WebView2, writing settings or accessing a real game library.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

function renderer() {
  const timers = new Map(), calls = [], notices = [];
  const state = { layout: 'rail' }, control = {}, dataset = {};
  let receive, nextTimer = 0;
  const bridge = {
    addEventListener(type, listener) { if (type === 'message') receive = listener; },
    postMessage(text) {
      const request = JSON.parse(text);
      calls.push(request);
      const result = bridge.handle(request);
      if (result) reply(request, result);
    },
    handle: () => ({ ok: true })
  };
  function reply({ id }, result) {
    receive({ data: { type: 'response', id, result } });
  }
  function fire(ms) {
    const matching = [...timers].filter(([, timer]) => timer.ms === ms);
    assert.equal(matching.length, 1, `expected one ${ms} ms timer`);
    const [[id, timer]] = matching;
    timers.delete(id);
    return timer.fn();
  }
  const window = { chrome: { webview: bridge } };
  const read = name => fs.readFileSync(path.join(__dirname, '..', 'src', 'app', name), 'utf8');
  vm.runInNewContext(read('01-runtime.js') + read('17-settings.js') + `
    Object.assign(window.nova, { settingsFromBoot, saveSettings, changeCompatibilityTier, pending });
  })();`, {
    window, state, els: { settingsTier: control }, document: { documentElement: { dataset } },
    currentGame: () => ({ id: 'demo' }), renderSettings() {}, audio: { select() {} },
    toast: (message, kind) => notices.push({ message, kind }),
    setTimeout(fn, ms) { timers.set(++nextTimer, { fn, ms }); return nextTimer; },
    clearTimeout(id) { timers.delete(id); }
  });
  return { ...window.nova, state, control, dataset, bridge, calls, notices, timers, fire, reply };
}

test('native dimensions survive an unrelated, debounced save and a reload', async () => {
  const r = renderer();
  r.state.settings = r.settingsFromBoot({ elevated: true, settings: {
    scaleWindowWidth: 1600, scaleWindowHeight: 900, scaleWindowW: 1280, scaleWindowH: 720,
    compatibilityTier: 'safe', playername: 'demo', developerMode: true, theme: 'nova'
  } });
  r.saveSettings();
  r.state.settings.sound = false;
  r.saveSettings();
  await r.fire(180);
  assert.equal(r.calls.length, 1);
  const { method, args } = r.calls[0];
  assert.equal(method, 'saveSettings');
  assert.deepEqual([args.scaleWindowW, args.scaleWindowH, args.compatibilityTier], [1600, 900, 'safe']);
  assert.deepEqual([args.sound, args.currentGameId, args.layout], [false, 'demo', 'rail']);
  for (const key of ['scaleWindowWidth', 'scaleWindowHeight', 'playername', 'playerName', 'theme', 'developerMode', 'elevated']) {
    assert.equal(key in args, false, key);
  }
  const restored = r.settingsFromBoot({ settings: args });
  assert.deepEqual([restored.scaleWindowW, restored.scaleWindowH], [1600, 900]);
  assert.equal(r.timers.size, 0);
});

test('absent and invalid settings have bounded defaults', () => {
  const { settingsFromBoot } = renderer();
  const defaults = settingsFromBoot({});
  assert.deepEqual([defaults.scaleWindowW, defaults.scaleWindowH, defaults.compatibilityTier], [1280, 720, 'auto']);
  const legacy = settingsFromBoot({ settings: {
    scaleWindowW: -5, scaleWindowH: 9000, scaleFactor: 1.75, compatibilityTier: 'invalid'
  } });
  assert.deepEqual([legacy.scaleWindowW, legacy.scaleWindowH, legacy.scaleSizePreset, legacy.compatibilityTier],
    [160, 4320, 'f:1.75', 'auto']);
});

test('tier change saves pending edits before applying, rolls back on failed save', async () => {
  const r = renderer();
  r.state.settings = r.settingsFromBoot({});
  r.state.settings.sound = false;
  r.saveSettings();
  r.control.value = 'balanced';
  r.bridge.handle = ({ args }) => ({ ok: true, system: { tier: args.tier, tierLabel: 'balanced' } });
  await r.changeCompatibilityTier();
  assert.deepEqual(r.calls.map(c => c.method), ['saveSettings', 'getSystem']);
  assert.equal(r.calls[0].args.compatibilityTier, 'balanced');
  assert.equal(r.calls[0].args.sound, false);
  assert.equal(r.dataset.tier, 'balanced');
  assert.equal(r.timers.size, 0);
  r.control.value = 'safe';
  r.bridge.handle = () => ({ ok: false, error: 'disk full' });
  await r.changeCompatibilityTier();
  assert.equal(r.calls.length, 3);
  assert.deepEqual([r.control.value, r.state.settings.compatibilityTier, r.control.disabled], ['balanced', 'balanced', false]);
  assert.deepEqual(r.notices.map(n => n.kind), ['check', 'alert']);
  r.saveSettings();
  await r.fire(180);
  assert.equal(r.notices.at(-1).kind, 'alert');
  assert.match(r.notices.at(-1).message, /disk full/);
});

test('responses, send failures and timeouts each release their own pending request', async () => {
  const r = renderer();
  r.bridge.handle = () => null;
  const slow = r.call('slow'), fast = r.call('fast');
  r.reply(r.calls[1], { ok: true });
  assert.equal((await fast).ok, true);
  assert.equal(r.timers.size, 1);
  r.fire(60000);
  assert.equal((await slow).error, 'native timeout');
  r.reply(r.calls[0], { ok: true });
  r.bridge.handle = () => { throw new Error('send failed'); };
  assert.match((await r.call('throw')).error, /send failed/);
  assert.equal(r.timers.size, 0);
  assert.equal(r.pending.size, 0);
});
