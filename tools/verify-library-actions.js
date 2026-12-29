#!/usr/bin/env node
// Exercise both removal paths and the library/detail hearts against an isolated demo library.
'use strict';
const { startHost } = require('./lib/headless-host');
const { connect, wait } = require('./lib/cdp');

async function exercise() {
  const { state } = NovaDev;
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const click = selector => document.querySelector(selector).click();
  const selected = () => state.games[state.index];
  const stored = async () => (await window.nova.call('boot')).games;
  const details = id => {
    click('[data-nav="library"]');
    click('[data-filter="' + (state.games.find(game => game.id === id).hidden ? 'hidden' : 'all') + '"]');
    click('.lib-card[data-game="' + id + '"]');
    click('#detailBtn');
    check(state.overlay === 'details' && selected().id === id, 'Could not open details for ' + id);
  };
  const manage = id => { details(id); click('#detailManage'); };
  const edit = id => { manage(id); click('#editRow'); };
  const remove = () => { click('#removeGameBtn'); click('#removeGameBtn'); };
  const heart = () => document.querySelector('#detailFav').getAttribute('aria-pressed') === 'true';

  // Hold only writes, so switching screens and reading the mock store still work.
  const bridge = window.chrome.webview;
  const send = bridge.postMessage.bind(bridge);
  const pending = [];
  bridge.postMessage = raw => {
    const request = JSON.parse(raw);
    if (['deleteGame', 'setFavorite'].includes(request.method) ||
        (request.method === 'updateGame' && 'fullscreenScale' in request.args)) pending.push(request);
    else send(raw);
  };
  async function finish(method, id, fail = false) {
    check(pending.length === 1, 'Expected one pending write, got ' + pending.length);
    const request = pending.shift();
    check(request.method === method && request.args.id === id, 'Wrong target in ' + method);
    // The demo host rejects a missing ID without touching its stored copy.
    if (fail) request.args.id = 'missing-game';
    send(JSON.stringify(request));
    return stored();
  }

  NovaIntro.skip();
  const [a, b] = state.games.filter(game => !game.hidden && !game.favorite);
  const hidden = state.games.find(game => game.hidden);
  a.zh = b.zh = hidden.zh = a.name = b.name = hidden.name = '同名游戏';
  a.fullscreenScale = !state.fullscreen;
  const originalScale = a.fullscreenScale;
  details(a.id);
  click('#detailScaleRow');
  await finish('updateGame', a.id, true);
  check(a.fullscreenScale === originalScale, 'Failed scale save lost an explicit game override');
  click('#detailScaleRow');
  click('#detailScaleRow');
  await finish('updateGame', a.id);
  check(a.fullscreenScale === !originalScale && document.querySelector('#homeScaleRow')
    .getAttribute('aria-checked') === String(!originalScale), 'Home and detail scaling differ after save');
  click('#detailFav');
  await finish('setFavorite', a.id, true);
  check(a.favorite === false && !heart(), 'A failed favorite write changed the heart');
  click('#detailsClose');

  click('[data-nav="library"]');
  const cardHeart = '.lib-fav[data-fav="' + a.id + '"]';
  click(cardHeart);
  click(cardHeart);
  check(pending[0]?.args.favorite === true && !a.favorite, 'Favorite must send its target and wait');
  click('.lib-card[data-game="' + b.id + '"]');
  click('#detailBtn');
  const favorites = await finish('setFavorite', a.id);
  check(a.favorite && favorites.find(game => game.id === a.id)?.favorite, 'Favorite was not stored');
  check(selected().id === b.id && !b.favorite && !heart(), 'Late favorite changed another detail heart');
  click('#detailsClose');
  details(a.id);
  click('#detailFav');
  check(pending[0]?.args.favorite === false && heart(), 'Unfavorite must send false and wait');
  await finish('setFavorite', a.id);
  check(!a.favorite && !heart(), 'Unfavorite was not reflected in details');

  click('#detailManage');
  click('#removeGameBtn');
  check(!pending.length, 'First click must only arm confirmation');
  click('#removeGameBtn');
  click('#removeGameBtn');
  check(state.overlay === 'details' && state.manageOpen, 'Details closed before save');
  await finish('deleteGame', a.id, true);
  check(state.manageOpen && !state.removeArmed && state.games.includes(a), 'Failed removal lost details or confirmation');
  remove();
  click('#detailsClose');
  details(b.id);
  const after = await finish('deleteGame', a.id);
  check(!state.games.includes(a) && !after.some(game => game.id === a.id), 'Details removal failed');
  check(state.overlay === 'details' && selected().id === b.id, 'Late removal changed current details');
  click('#detailsClose');

  // Closing hidden details moves the home selection before the editor opens.
  edit(hidden.id);
  check(state.editorId === hidden.id && selected().id !== hidden.id, 'Expected different editor and home IDs');
  const homeId = selected().id;
  click('#editorDelete');
  click('#editorDelete');
  check(state.overlay === 'editor', 'Editor closed before save');
  await finish('deleteGame', hidden.id, true);
  check(state.overlay === 'editor' && state.games.includes(hidden), 'Editor discarded a failed removal');
  state.running.set(hidden.id, {});
  state.launchers.add(hidden.id);
  click('#editorDelete');
  const remaining = await finish('deleteGame', hidden.id);
  check(!state.overlay && !state.games.includes(hidden) && selected().id === homeId, 'Editor removed the wrong game');
  check(!state.running.has(hidden.id) && !state.launchers.has(hidden.id), 'Stale running state after removal');
  check(remaining.map(game => game.id).join() === state.games.map(game => game.id).join(), 'Library and store differ');

  edit(b.id);
  click('#editorDelete');
  click('#editorCancel');
  edit(homeId);
  await finish('deleteGame', b.id);
  check(state.overlay === 'editor' && state.editorId === homeId, 'Late removal closed another editor');
  click('#editorCancel');
  manage(homeId);
  remove();
  await finish('deleteGame', homeId);
  check(!state.overlay && !state.games.some(game => game.id === homeId), 'Successful removal left details open');
}

async function main() {
  const host = await startHost({ width: 1280, height: 800, checkOnly: true });
  let cdp;
  try {
    cdp = await connect({ port: host.cdpPort });
    await cdp.send('Page.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: host.mockScript });
    await cdp.send('Page.navigate', { url: host.origin + '/src/index.html?novaHidden=1' });
    for (let i = 0; i < 100; i++) {
      if (await cdp.ev('document.body?.classList.contains("is-booted")')) {
        await cdp.ev('(' + exercise.toString() + ')()', { hard: true });
        console.log('OK: scaling, favorite and removal, duplicate names/clicks, failed and delayed writes, hidden editor target.');
        return;
      }
      await wait(75);
    }
    throw Error('Demo library did not start');
  } finally {
    try { await cdp?.close(); } finally { await host.close(); }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
