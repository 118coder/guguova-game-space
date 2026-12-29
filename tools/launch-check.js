#!/usr/bin/env node
// Run the real renderer against the fictional library. Only the demo bridge
// is instrumented; no desktop host, game, or player files are opened.
'use strict';
const assert = require('node:assert/strict');
const { startHost } = require('./lib/headless-host');
const { connect, wait } = require('./lib/cdp');

// Inject before navigation so even synchronous host replies can be tested.
function launchMock(script) {
  const marker = 'const listeners = [];';
  assert.ok(script.includes(marker) && script.includes('switch (method)'));
  return script.replace(marker, `${marker}
    const scenario = new URLSearchParams(location.search).get('check');
    const mode = ['steam', 'platform'].includes(scenario) ? scenario : 'direct';
    DATA.boot.settings.calm = ['calm','small-ready'].includes(scenario);
    if (scenario === 'small-ready') DATA.boot.settings.theme = 'riso';
    if (scenario === 'direct') DATA.boot.settings.theme = 'steam';
    DATA.boot.settings.reduceMotion = false;
    for (const game of DATA.boot.games) {
      game.launchModeResolved = mode;
      game.launcherPath = mode === 'direct' && scenario !== 'direct' ? 'demo-login.exe' : '';
      game.platformLabel = '演示平台';
    }
    const selected = DATA.boot.games.find(game => game.id === DATA.boot.currentGameId);
    if (scenario === 'existing-login' || scenario === 'login') {
      DATA.boot.settings.theme = 'steam';
      selected.playtimeSeconds = selected.launchCount = 0;
      selected.lastPlayedUtc = null;
    }
    DATA.boot.launchers = scenario === 'existing-login' ? [selected.id] : [];
    window.probe = { id:selected.id, calls:0, focus:0, states:[], labels:[], errors:[],
      launchers:DATA.boot.launchers, running:[] };
    window.sendLaunchers = ids => {
      probe.launchers = ids;
      listeners.forEach(cb => cb({data:{type:'launcher-state', payload:ids}}));
    };
    addEventListener('error', e => probe.errors.push(e.message));
    addEventListener('unhandledrejection', e => probe.errors.push(String(e.reason)));
    window.sendSession = (event, data = {}) => {
      const payload = {gameId:probe.id,sessionId:'test',gameName:'Demo',seconds:2,...data};
      if (event === 'started') probe.running = [payload];
      if (event === 'ended') probe.running = probe.running.filter(row=>row.sessionId!==payload.sessionId);
      listeners.forEach(cb => cb({data:{type:'session-'+event,payload}}));
    };
  `).replace('switch (method) {', `switch (method) {
    case 'getRunning': return args.includeLaunchers
      ? {running:probe.running, launchers:probe.launchers} : probe.running;
    case 'focusLauncher': { if (args.id === probe.id) probe.focus++; return {ok:true}; }
    case 'launch': {
      probe.calls++;
      probe.id = args.id;
      if (scenario === 'login' || scenario === 'calm') sendLaunchers([args.id]);
      if (scenario === 'silent') return new Promise(() => {});
      if (scenario === 'early-failure') sendSession('failed', {error:'登录器已关闭'});
      if (scenario === 'late-failure') setTimeout(() => sendSession('failed', {error:'等候时关闭'}), 1900);
      if (scenario === 'error') return {ok:false, error:'演示路径无效'};
      if (['direct','no-window','small-ready','lost-exit','slow-window','early-exit'].includes(scenario)) {
        sendSession('started');
        return {ok:true, sessionId:'test'};
      }
      return {ok:true, pending:true, hint:'已启动游戏启动器，等待游戏本体进程…'};
    }`);
}

async function checkLoginUI(cdp, ev, existing) {
  const readLive = () => ev(`(() => {
    const text = id => document.getElementById(id).textContent;
    const badge = document.querySelector('#rail .tile.is-active .tile-badge.live');
    return [NovaTheme.activeId,text('kickerLabel'),text('kickerDim'),text('playLabel'),
      badge?.textContent || '',!!badge?.getClientRects().length,document.getElementById('playBtn').title];
  })()`);
  const login = ['steam','运行中','启动器已打开，未计时','切换到启动器','运行中',true,''];
  assert.deepEqual(await readLive(), login, 'both home and selected cover must identify the open login');
  if (process.env.NOVA_LIVE_SHOT && existing) {
    await wait(850);
    const shot = await cdp.send('Page.captureScreenshot', {format:'png'});
    require('node:fs').writeFileSync(process.env.NOVA_LIVE_SHOT, Buffer.from(shot.result.data, 'base64'));
  }
  await ev('document.getElementById("playBtn").click()');
  assert.deepEqual(await ev('[probe.calls,probe.focus]'), [existing ? 0 : 1,1], 'switch, do not relaunch');
  if (!existing) return;
  await ev(`probe.launchers = []; window.dispatchEvent(new Event('focus'))`);
  await wait(120);
  assert.equal((await readLive())[3], '开始游戏', 'wake reconciles missed close without a phantom play');
  await ev('sendLaunchers([probe.id]); document.getElementById("detailBtn").click()');
  assert.match(await ev('document.getElementById("dProgressSub").textContent'), /未计时/);
  assert.deepEqual(await ev(`Array.from(document.querySelectorAll('#detailStats .stat-value'), n=>n.textContent).slice(0,3)`),
    ['还没玩过','尚未游玩','0 次']);
  await ev('sendLaunchers([])');
  assert.equal(await ev('document.getElementById("detailStatusText").textContent'), '已就绪');
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await wait(500);
  await ev(`document.querySelector('[data-nav="library"]').click();sendLaunchers([probe.id])`);
  assert.equal(await ev(`document.querySelector('#libGrid .lib-card[data-game="'+probe.id+'"] .live')?.textContent`), '运行中');
  await ev(`document.querySelector('[data-nav="home"]').click()`);
  assert.deepEqual(await readLive(), login);
  await ev('sendLaunchers([])');
  assert.equal((await readLive())[4], '');
  assert.deepEqual(await ev('probe.errors'), []);
}

async function main() {
  const host = await startHost({ checkOnly:true, width:1280, height:800 });
  let cdp;
  try {
    cdp = await connect({ port:host.cdpPort });
    const ev = expr => cdp.ev(expr, { hard:true });
    await cdp.send('Page.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source:launchMock(host.mockScript) });
    const scenarios = ['direct','existing-login','login','calm','early-failure','late-failure','exit','error','no-window',
      'escape','steam','platform','silent','small-ready','lost-exit','slow-window','early-exit','slow-login','during-handoff','busy'];
    const esc = () => ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    const ready = async (scenario) => {
      const snapshot = await ev(`(() => {
        const overlay = document.getElementById('launchOverlay');
        const visible = el => el.getClientRects().length>0 && getComputedStyle(el).visibility!=='hidden' && +getComputedStyle(el).opacity>0;
        return [overlay.classList.contains('is-ready'),document.getElementById('app').inert, statusText.textContent,
          ring.textContent,visible(overlay.querySelector('.launch-ring')),visible(overlay.querySelector('.launch-steps')),
          visible(overlay.querySelector('.launch-hint')),overlay.innerText.includes('Esc'),overlay.innerText.includes('%')];
      })()`);
      assert.deepEqual(snapshot, [true,true,'已启动游戏','',false,false,true,true,false], scenario + ': persistent success page');
    };
    const saveShot = async (file) => {
      if (!file) return;
      const shot = await cdp.send('Page.captureScreenshot', {format:'png'});
      require('node:fs').writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
    };
    for (const scenario of scenarios) {
      if (scenario === 'small-ready') await cdp.send('Emulation.setDeviceMetricsOverride', {width:960,height:600,deviceScaleFactor:1,mobile:false});
      await cdp.send('Page.navigate', { url:`${host.origin}/src/index.html?check=${scenario}` });
      for (let i=0; i<100; i++) {
        await wait(150);
        if (await cdp.ev(`location.search === '?check=${scenario}' && document.body?.classList.contains('is-booted')`)) break;
      }
      if (scenario === 'existing-login') {
        await ev('window.NovaIntro?.skip?.()');
        await checkLoginUI(cdp, ev, true);
        console.log('PASS existing-login: boot, focus, lost event, library and details');
        continue;
      }
      await ev(`window.NovaIntro?.skip?.();
        const ring = document.getElementById('launchRingLabel');
        const statusText = document.getElementById('launchStatus');
        const collect = () => {probe.labels.push(ring.textContent);probe.states.push(statusText.textContent);};
        new MutationObserver(collect).observe(document.getElementById('launchOverlay'), {childList:true,subtree:true});
        document.getElementById('playBtn').click(); collect();`);
      await wait(160);
      assert.equal(await ev('probe.calls'), 1, `${scenario}: missing or duplicate native request`);
      if (scenario === 'escape') await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
      if (scenario === 'exit') await ev(`sendSession('ended')`);
      if (scenario === 'calm') await ev(`sendSession('presented',{gameId:'unrelated',windowFound:true});
        sendSession('presented',{sessionId:'old-login',windowFound:true})`);
      if (scenario === 'direct') {
        await ev(`sendSession('presented',{sessionId:'stale',windowFound:true})`);
        assert.equal(await ev('ring.textContent'), '82%', 'stale session must not complete the launch');
        await ev(`sendSession('presented',{windowFound:true})`);
        await wait(2200);
        await ready(scenario);
        await saveShot(process.env.NOVA_READY_SHOT);
        await ev(`sendSession('presented',{windowFound:true});sendSession('ended',{sessionId:'old'});
          document.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));window.dispatchEvent(new Event('focus'));`);
        await wait(4250); // former 6-second watchdog must not dismiss a successful launch
        await ready(scenario);
        await esc();
        assert.equal(await ev('ring.getClientRects().length'), 0, 'no progress flash during exit');
      }
      if (scenario === 'early-exit') await ev(`sendSession('presented',{windowFound:true}); sendSession('ended')`);
      if (scenario === 'during-handoff') {
        await wait(1690);
        await ev(`sendSession('started')`);
        await wait(950);
        assert.equal(await ev('document.getElementById("launchOverlay").classList.contains("is-leaving")'), false);
      }
      if (['small-ready','lost-exit','during-handoff'].includes(scenario)) {
        await ev(`sendSession('presented',{windowFound:true})`);
        await wait(2200);
        await ready(scenario);
        if (scenario === 'small-ready') await saveShot(process.env.NOVA_SMALL_SHOT);
        if (scenario === 'lost-exit') await ev(`probe.running=[];window.dispatchEvent(new Event('focus'))`);
        else await ev(`sendSession('ended')`);
      }
      if (scenario === 'no-window') await ev(`sendSession('presented',{windowFound:false})`);
      const released = `!document.getElementById('app').inert && !document.body.dataset.overlay &&
        document.getElementById('launchOverlay').getAttribute('aria-hidden') === 'true'`;
      const untilClosed = async () => {
        const deadline = Date.now() + (['silent','slow-window'].includes(scenario) ? 9000 : 5500);
        while (!(await ev(released)) && Date.now() < deadline) await wait(100);
      };
      await untilClosed();
      if (scenario === 'small-ready') await cdp.send('Emulation.clearDeviceMetricsOverride');
      if (['direct','slow-login','slow-window'].includes(scenario)) {
        if (scenario !== 'direct') {
          assert.ok(await ev(released), 'slow handoff must release input');
          if (scenario === 'slow-login') await ev(`sendSession('started')`);
          await ev(`sendSession('presented',{windowFound:true})`);
          await wait(1250);
          await ready(scenario);
          await esc();
          await untilClosed();
        }
        assert.deepEqual(await ev(`[NovaDev.state.view,document.getElementById('kickerLabel').textContent,
          document.getElementById('playLabel').textContent,NovaDev.state.running.get(probe.id)?.sessionId]`),
          ['home','运行中','游戏运行中','test'], scenario + ': Esc returns to the live home without ending the session');
        if (scenario === 'direct' && process.env.NOVA_HOME_SHOT) {
          await wait(750); // the host fade continues briefly after input is restored
          await saveShot(process.env.NOVA_HOME_SHOT);
        }
        await ev(`sendSession('presented',{windowFound:true})`);
      }
      if (['escape','busy'].includes(scenario)) {
        if (scenario === 'busy') await ev('document.getElementById("detailBtn").click()');
        await ev(`sendSession('started');sendSession('presented',{windowFound:true})`);
        await wait(250);
        assert.equal(await ev('NovaDev.state.overlay'), scenario === 'busy' ? 'details' : null);
        if (scenario === 'busy') { await esc(); await untilClosed(); }
      }
      if (scenario === 'escape' || scenario === 'exit') await wait(1100); // late launch response
      if (scenario === 'calm') {
        assert.equal(await ev('document.getElementById("playLabel").textContent'), '切换到启动器');
        await ev('sendLaunchers([])');
        assert.equal(await ev('document.querySelectorAll("#rail .tile-badge.live").length'), 0);
      }
      if (scenario === 'login') {
        assert.ok(await ev(released), `login must release the surface before the body starts: ${JSON.stringify(await ev("probe"))}`);
        await checkLoginUI(cdp, ev, false);
        await ev('sendLaunchers([])');
        assert.equal(await ev('document.getElementById("playLabel").textContent'), '开始游戏', 'no phantom play on pending launch');
        await ev('sendLaunchers([probe.id])');
        await ev(`sendSession('started',{launchCount:1}); sendSession('presented',{windowFound:true})`);
        assert.equal(await ev('document.getElementById("playLabel").textContent'), '游戏运行中');
        await ev(`sendSession('ended',{playtimeSeconds:2})`);
        await untilClosed();
        assert.equal(await ev('document.getElementById("playLabel").textContent'), '切换到启动器');
        await ev('sendLaunchers([])');
        assert.equal(await ev('document.getElementById("playLabel").textContent'), '继续游戏');
        await wait(100);
      }
      const result = await ev('probe');
      assert.deepEqual(result.errors, [], scenario);
      assert.ok(await ev(released), `${scenario}: input still blocked: ${JSON.stringify(result)}`);
      assert.ok(!result.labels.includes('100%'), scenario + ': no completed percentage');
      if (['early-exit','escape','busy','calm','silent','no-window'].includes(scenario)) {
        assert.ok(!result.states.includes('已启动游戏'), scenario + ': false success');
      }
      const expected = {login:'游戏启动器',calm:'游戏启动器',steam:'Steam',platform:'演示平台',direct:'已启动游戏',
        'early-failure':'登录器已关闭','late-failure':'等候时关闭', error:'演示路径无效', 'no-window':'暂未找到游戏窗口'}[scenario];
      if (expected) assert.ok(result.states.some(text => text.includes(expected)), `${scenario}: ${JSON.stringify(result)}`);
      if (['exit','escape','early-failure'].includes(scenario)) assert.ok(!result.states.some(s=>s.includes('中继续')));
      console.log(`PASS ${scenario}: input released, progress ${[...new Set(result.labels)].join(' → ')}`);
    }
    console.log(`Launch checks passed: ${scenarios.length}`);
  } finally {
    if (cdp) await cdp.close();
    await host.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
