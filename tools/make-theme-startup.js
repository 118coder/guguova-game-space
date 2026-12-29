#!/usr/bin/env node
// Offline export only. Run `node tools/make-theme-startup.js <scratch-dir>`
// then `python tools/finish-theme-startup.py <scratch-dir>`. The shipped app
// never needs Chromium, Python, a live library, or an animated first window.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { startHost, readThemes, ROOT } = require('./lib/headless-host');
const { connect, wait } = require('./lib/cdp');

// Lay out a print of the real stage. This function runs in a demo renderer,
// not in the product. Work on a detached copy: animated counters and delayed
// callbacks can never overwrite the print with mock dates or library counts.
async function compose(id, intro, paper) {
  document.querySelector('#printPlate')?.remove();
  window.NovaIntro.skip();
  await window.NovaTheme.activate(id, { persist: false });
  if (window.NovaTheme.activeId !== id) throw Error('Theme not applied: ' + id);
  window.NovaIntro.play({ intro, force: true });
  const source = document.getElementById('introOverlay');
  if (source.dataset.intro !== intro) throw Error('Wrong stage: ' + id);
  const root = source.cloneNode(true);
  root.id = 'printPlate';
  const remove = selectors => root.querySelectorAll(selectors).forEach(node => node.remove());
  const text = (selector, value) => {
    const node = root.querySelector(selector);
    if (!node) throw Error(`Missing ${id}: ${selector}`);
    node.textContent = value;
  };
  remove('.intro-hint,.intro-stage,.intro-corners,.intro-meter,.intro-grain');
  const css = [`#printPlate{position:fixed;inset:0;z-index:2147483647;opacity:1!important;animation:none!important;visibility:visible!important;background-color:#${paper}}`];
  const style = rules => css.push(`@scope (#printPlate) {${rules}}`);
  switch (id) {
    case 'aurum':
      remove('.intro-au-door');
      text('.intro-au-kicker', 'GUGUOVA   ·   GILDED SANCTUM');
      text('.intro-au-sub', '鎏金圣所  ·  正在启动');
      style(`.intro-au-main{gap:22px}.intro-au-kicker{font-size:16px}.intro-au-sub{font-size:26px;letter-spacing:.26em;color:#f3dbab}.intro-au-word{font-size:114px}.intro-au-halo{opacity:1!important}`);
      break;
    case 'broadcast':
      text('.intro-bc-kicker', 'GUGUOVA   //   NIGHT FREQUENCY');
      text('.intro-bc-sub', '深夜广播  ·  正在启动');
      style(`.intro-bc-main{gap:30px}.intro-bc-kicker{font-size:16px;color:#bcb5ae}.intro-bc-sub{font-size:24px;letter-spacing:.24em;color:#e5dfd9}.intro-bc-dial{bottom:22%;opacity:.85}`);
      break;
    case 'codex':
      text('.intro-cx-kicker', 'GUGUOVA  ·  ARCHIVE');
      text('.intro-cx-sub', '星轨秘典  ·  正在启动');
      remove('.intro-cx-foot');
      style(`.intro-cx-sheet{scale:1.16}.intro-cx-main{translate:0 -12px}.intro-cx-kicker{font-size:15px}.intro-cx-sub{font-size:21px;letter-spacing:.20em;color:#e0c89a}`);
      break;
    case 'dusk':
      remove('.intro-dk2-foot');
      text('.intro-dk2-kicker', 'GUGUOVA   ·   DUSK ATELIER');
      text('.intro-dk2-ledger', '正在启动');
      style(`.intro-dk2-page{scale:1.13}.intro-dk2-ledger{display:block;color:#5a3927;font:600 22px/1.4 "Microsoft YaHei UI";letter-spacing:.28em;opacity:1!important}.intro-dk2-kicker{font-size:14px}.intro-dk2-latin{font-size:12px}`);
      break;
    case 'endfield': {
      text('.intro-ef2-stamp', 'ENDFIELD');
      text('.intro-ef2-cn', '游戏空间');
      text('.intro-ef2-chip', '正在启动');
      text('.intro-ef2-state-label', '// GUGUOVA');
      // The grid, tricolour registration strip and knockout type belong to the
      // theme. Replace the live count with a static survey cross, not a fake 00.
      remove('.intro-ef2-count,.intro-ef2-foot');
      style(`.intro-ef2{inset:10% 8%;padding:0}.intro-ef2-head{min-height:62px;align-items:center;padding:0 62px 0 34px}.intro-ef2-kicker,.intro-ef2-stamp{font-size:17px;font-weight:800}.intro-ef2-main{padding:0 38px;gap:18px}.intro-ef2-word{font-size:142px}.intro-ef2-cn{font-size:30px;letter-spacing:.18em}.intro-ef2-chip{font-size:25px;padding:5px 16px}.intro-ef2-state-label{font-size:18px;font-weight:700}.intro-ef2-spine{font-size:12px}.intro-ef2-band{height:5px;z-index:2}
        .intro-ef2-main:after{content:"";position:absolute;right:7%;bottom:10%;width:21%;aspect-ratio:1;background:linear-gradient(#575757 0 0) center / 1px 100% no-repeat,linear-gradient(#575757 0 0) center / 100% 1px no-repeat,radial-gradient(circle,#161616 0 1.7%,transparent 2% 37%,#cecece 37.2% 37.6%,transparent 38% 60%,#cecece 60.2% 60.6%,transparent 61%)}`);
      break;
    }
    case 'grimoire':
      text('.intro-ar-kicker', 'GUGUOVA  ·  ADVENTURER REGISTRY');
      text('.intro-ar-sub', '正在启动');
      style(`.intro-ar-card{scale:1.24}.intro-ar-sub{font-size:20px;letter-spacing:.28em}.intro-ar-kicker{font-size:14px}`);
      break;
    case 'mnemo':
      remove('.intro-mn-head,.intro-mn-error,.intro-mn-foot,.intro-mn-fields');
      text('.intro-mn-kicker', '// GUGUOVA   ·   ARCHIVE ACCESS');
      text('.intro-mn-mark', '神秘管理局   /   正在启动');
      style(`.intro-mn{grid-template-rows:1fr}.intro-mn-main{margin-left:6vw;padding:0;width:84vw}.intro-mn-kicker{font-size:17px}.intro-mn-word{gap:18px;margin:24px 0}.intro-mn-solid{font-size:178px}.intro-mn-hollow{font-size:110px;letter-spacing:.008em}.intro-mn-mark{font-size:24px;padding:9px 20px;letter-spacing:.14em}`);
      break;
    case 'nightflight':
      remove('.intro-nf-top,.intro-nf-meta,.intro-nf-foot,.intro-nf-rows span:nth-child(n+2)');
      text('.intro-nf-kicker', 'NIGHT OPS    /    夜航');
      text('.intro-nf-rows b', '正在启动');
      style(`.intro-nf{grid-template-rows:1fr;place-items:center;padding:0}.intro-nf-board{width:780px;padding:34px 46px;gap:24px}.intro-nf-plane{animation:none;opacity:.9;top:11%;right:22%}.intro-nf-kicker{font-size:18px}.intro-nf-rows span{font-size:20px;padding-top:15px}.intro-nf-rows b{font-size:24px;color:#d9ff45}.intro-nf-rows i{font-size:18px}`);
      break;
    case 'riot':
      text('.intro-vn-copy span', 'GUGUOVA   /   正在启动');
      style(`.intro-vn-disc,.intro-vn-ring{translate:0 -10vh}.intro-vn-copy{bottom:12%;gap:20px}.intro-vn-copy span{font-size:22px;letter-spacing:.24em;color:#eee8de}.intro-vn-copy b{font-size:104px}`);
      break;
    case 'riso':
      remove('.intro-rs-bar');
      text('.intro-rs-kicker', 'GUGUOVA   ·   RISOGRAPH');
      text('.intro-rs-sub', '电波海报   /   正在启动');
      style(`.intro-rs-kicker{font-size:16px}.intro-rs-sub{font-size:24px;padding:6px 16px;letter-spacing:.14em}.intro-rs-main{gap:18px}`);
      break;
    case 'steam':
      remove('.intro-st2-top,.intro-st2-state,.intro-st2-track,.intro-st2-foot');
      text('.intro-st2-sub', '游戏空间   ·   正在启动');
      style(`.intro-st2{display:flex;flex-direction:column;justify-content:center;align-items:center}.intro-st2-shelf{position:absolute;bottom:16%;opacity:.82}.intro-st2-shelf::before{display:none}.intro-st2-sub{margin-top:28px;color:#8ad8ff;font-size:25px;letter-spacing:.22em}.intro-st2-mid{padding:0 0 6vh}`);
      break;
    case 'summer':
      text('.intro-dr-field', '正在启动');
      style(`.intro-dr-compose{margin-left:9vw}.intro-dr-kicker{font-size:17px}.intro-dr-field{font:700 26px/1.4 "Microsoft YaHei UI";letter-spacing:.26em;color:#0063a3}.intro-dr-edge,.intro-dr-bar{display:none}`);
      break;
    case 'zerohour':
      remove('.intro-zh2-foot,.intro-zh2-signal');
      text('.intro-zh2-kicker', '// GUGUOVA BROADCAST');
      text('.intro-zh2-titles', '正在启动');
      style(`.intro-zh2{padding:10vh 10vw}.intro-zh2-kicker{font-size:17px}.intro-zh2-panel{inset:8% 10% 8% 18%;gap:18px}.intro-zh2-titles{font-size:26px;letter-spacing:.24em;color:#f1efe7}.intro-zh2-band{font-size:19px}.intro-zh2-word{font-size:116px}`);
      break;
    default: throw Error('No print for ' + id);
  }
  const rules = document.createElement('style');
  rules.textContent = css.join('\n');
  root.appendChild(rules);
  document.body.appendChild(root);
  await document.fonts.ready;
  const animations = root.getAnimations({ subtree: true });
  for (const animation of animations) {
    animation.pause();
    animation.currentTime = 1460;
  }
  const copy = root.innerText.replace(/\s+/g, ' ').trim();
  if (!copy.includes('正在启动') || /跳过|\d%|READY|----|TITLES|NO SIGNAL|ERROR|无法读取|\d\d:\d\d/.test(copy)) throw Error(copy);
  return copy;
}

async function main() {
  if (!process.argv[2]) throw Error('Pass an empty export directory');
  const output = path.resolve(process.argv[2]);
  const palette = fs.readFileSync(path.join(ROOT,'build/startup/palette.txt'), 'utf8').trim().split(/\r?\n/).slice(1).map(s => s.trim().split(/\s+/));
  const host = await startHost({width:1280,height:800,checkOnly:true});
  let c;
  try {
    c = await connect({port:host.cdpPort});
    await c.send('Page.enable');
    await c.send('Page.addScriptToEvaluateOnNewDocument',{source:host.mockScript.replace('"reduceMotion":true','"reduceMotion":false')});
    await c.send('Page.navigate',{url:host.origin+'/src/index.html'});
    for (let i=0; i<200; i++) {
      if (await c.ev('document.body?.classList.contains("is-booted") && window.NovaIntro?.active===false')) break;
      await wait(50);
    }
    await wait(950);
    for (const compact of [true,false]) {
      const height = compact ? 720 : 800;
      const dir = path.join(output,compact ? 'cards' : 'plates');
      fs.mkdirSync(dir,{recursive:true});
      await c.send('Emulation.setDeviceMetricsOverride',{width:1280,height,deviceScaleFactor:compact ? 1 : 1.6,mobile:false});
      for (const {id,intro} of readThemes()) {
        if (process.argv[3] && !process.argv.slice(3).includes(id)) continue;
        const [,paper] = palette.find(row=>row[0]===id);
        const args = [id,intro,paper].map(x=>JSON.stringify(x)).join(',');
        console.log(id,await c.ev(`(${compose.toString()})(${args})`,{hard:true}));
        await wait(80);
        const image = await c.send('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(path.join(dir,id+'.png'),Buffer.from(image.result.data,'base64'));
      }
    }
  } finally { try { await c?.close(); } finally { await host.close(); } }
}
main().catch(error=>{ console.error(error); process.exitCode=1; });
