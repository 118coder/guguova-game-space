#!/usr/bin/env node
// Exercise the real themed menu through a browser running only the demo bridge.
'use strict';
const assert = require('node:assert/strict');
const { startHost } = require('./lib/headless-host');
const { connect, wait } = require('./lib/cdp');

async function main() {
  const host = await startHost({ width: 1280, height: 800, checkOnly: true });
  let cdp;
  try {
    cdp = await connect({ port: host.cdpPort });
    const ev = code => cdp.ev(code, { hard: true });
    const until = async code => {
      for (let i = 0; i < 100; i++) {
        if (await ev(code)) return;
        await wait(75);
      }
      throw Error('Timed out: ' + code);
    };
    await cdp.send('Page.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: host.mockScript });
    const boot = async knob => {
      const url = host.origin + '/src/index.html?novaHidden=' + knob;
      await cdp.send('Page.navigate', { url });
      await until('location.href === ' + JSON.stringify(url) + ' && document.body?.classList.contains("is-booted")');
      await ev('NovaIntro.skip(); document.querySelector(\'[data-nav="library"]\').click()');
      await wait(450);
    };
    const filter = async value => {
      await ev(`document.querySelector('[data-filter="${value}"]').click()`);
      await wait(350);
    };
    const ids = () => ev('[...document.querySelectorAll("#libGrid .lib-card")].map(c => c.dataset.game)');
    const menu = async (selector, label) => {
      const pos = await ev(`(() => {
        const card = document.querySelector(${JSON.stringify(selector)});
        card.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = card.getBoundingClientRect();
        return { x: Math.round(r.left + 25), y: Math.round(r.top + 25) };
      })()`);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await cdp.send('Input.dispatchMouseEvent', { type, ...pos, button: 'right', clickCount: 1 });
      }
      await wait(130);
      const labels = await ev('[...document.querySelectorAll("#contextMenu.is-open .menu-label")].map(b => b.textContent)');
      console.log(selector, labels.join(' / '));
      assert.deepEqual(labels.filter(t => ['隐藏游戏', '取消隐藏'].includes(t)), label ? [label] : []);
      if (!label) return;
      assert.equal(labels[labels.indexOf('睡眠模式') + 1], label);
      const button = await ev(`(() => {
        const el = [...document.querySelectorAll('#contextMenu button')].find(b => b.textContent.trim() === '${label}');
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await cdp.send('Input.dispatchMouseEvent', { type, ...button, button: 'left', clickCount: 1 });
      }
      await until('!NovaDev.state.menuOpen');
      await wait(330);
    };
    const change = (id, hide) => menu(`.lib-card[data-game="${id}"]`, hide ? '隐藏游戏' : '取消隐藏');
    const selected = () => ev('NovaDev.state.games[NovaDev.state.index].id');
    const dock = () => ev('document.querySelector("#dockCount").textContent.trim()');
    async function checkStage(empty) {
      const current = await ev(`(() => {
        const { games, index } = NovaDev.state;
        return { title: document.title, game: games[index].zh || games[index].name,
          hero: document.documentElement.style.getPropertyValue('--nova-hero'),
          scene: document.querySelector('.scene.is-active img')?.getAttribute('src'),
          selectedHero: games[index].heroUrl };
      })()`);
      console.log('Home stage', current.title, current.scene);
      assert.equal(current.title, empty ? 'GUGUOVA · 游戏空间' : current.game + ' · GUGUOVA 游戏空间');
      assert.equal(current.scene, empty ? 'assets/backdrop.jpg' : current.selectedHero);
      if (empty) assert.equal(current.hero, '');
    }
    await boot('missing');
    const start = await ids(), current = await selected(), other = start.find(id => id !== current);
    assert.equal(start.length, 4);
    await change(other, true);
    assert.deepEqual(await ids(), start.filter(id => id !== other));
    assert.equal(await selected(), current);
    assert.equal(await dock(), '3 款');
    await filter('hidden');
    assert.ok((await ids()).includes(other));
    await change(other, false);
    assert.equal((await ids()).length, 2);
    await filter('all');
    assert.deepEqual(await ids(), start);
    await filter('missing');
    const missing = await ev('[...document.querySelectorAll(".lib-card")].find(c => c.textContent.includes("已隐藏")).dataset.game');
    await change(missing, false);
    await change(missing, true);
    await filter('all');
    await ev(`const send = chrome.webview.postMessage.bind(chrome.webview);
      chrome.webview.postMessage = raw => {
        if (JSON.parse(raw).method === 'updateGame') throw Error('mock write failed');
        send(raw);
      }`);
    await change(current, true);
    assert.deepEqual(await ids(), start);
    assert.equal(await selected(), current);
    await ev('chrome.webview.postMessage = send; true');
    await change(current, true);
    assert.notEqual(await selected(), current);
    assert.equal(await dock(), '3 款');
    await checkStage(false);
    await boot('all');
    await checkStage(true);
    await filter('hidden');
    const first = (await ids())[0];
    await change(first, false);
    await filter('all');
    assert.deepEqual(await ids(), [first]);
    await change(first, true);
    assert.deepEqual(await ids(), []);
    assert.equal(await dock(), '0 款');
    await checkStage(true);
    assert.equal(await ev('document.querySelector("#clearFilters").textContent'), '查看隐藏的游戏');
    await menu('#libEmpty', null);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    assert.equal(await ev('NovaDev.state.menuOpen'), false);
    assert.equal(await ev('NovaDev.state.view'), 'library');
    await ev('document.querySelector("#clearFilters").click()');
    assert.equal((await ids()).length, 6);
    console.log('OK: right-click target, shelf, restore, missing exe, failed write, all hidden, blank area.');
  } finally {
    try { await cdp?.close(); } finally { await host.close(); }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
