#!/usr/bin/env node
// Dev-only diagnostic: measure the calm-mode home cluster per theme.
//   node tools/calm-probe.js [--themes=dusk,nova] [--size=1440x900] [--shots=DIR]
const fs = require('fs');
const path = require('path');
const { connect, wait } = require('./lib/cdp');
const { HELPERS } = require('./lib/ui-views');
const { startHost, readThemes } = require('./lib/headless-host');

const flags = {};
for (const arg of process.argv.slice(2)) {
  const m = arg.match(/^--([^=]+)(?:=(.*))?$/);
  if (m) flags[m[1]] = m[2] === undefined ? true : m[2];
}
const SIZE = String(flags.size || '1440x900').split('x').map(Number);
const WIDTH = SIZE[0] || 1440;
const HEIGHT = SIZE[1] || 900;
const THEMES = flags.themes && flags.themes !== 'all'
  ? String(flags.themes).split(',').map((v) => v.trim()).filter(Boolean)
  : ['nova', ...readThemes().map((e) => e.id)];
const SHOTS = flags.shots ? path.resolve(String(flags.shots)) : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
// Reproduction case from the user's screenshot: a 54-character English title.
const LONG_TITLE = String(flags.long || 'CRAZY FLASHER 7 MERCENARY EMPIRE(STAND-ALONE VERSION)');

const PROBE = String.raw`
(() => {
  const $ = (s) => document.querySelector(s);
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), b: Math.round(b.bottom), r: Math.round(b.right) }; };
  const cs = (el, p) => el ? getComputedStyle(el)[p] : null;
  const hero = $('.view-home .hero-inner');
  const title = $('#gameLogo');
  const cta = $('.view-home .hero-inner > .cta-row');
  const card = $('.view-home .status-card');
  const kicker = $('.view-home .hero-inner > .kicker');
  const tagline = $('#gameTagline');
  const meta = $('#metaRow');
  const progress = $('.view-home .status-card > .progress-block');
  const scale = $('#homeScaleRow');
  const t = title ? getComputedStyle(title) : null;
  const lineH = t ? parseFloat(t.lineHeight) : 0;
  const titleBox = title ? title.getBoundingClientRect() : null;
  const heroBox = hero ? hero.getBoundingClientRect() : null;
  const ctaBox = cta ? cta.getBoundingClientRect() : null;
  const cardBox = card ? card.getBoundingClientRect() : null;
  const kickerBox = kicker ? kicker.getBoundingClientRect() : null;
  const tagBox = tagline ? tagline.getBoundingClientRect() : null;
  const metaBox = meta ? meta.getBoundingClientRect() : null;
  const leftRight = Math.max(
    titleBox ? titleBox.right : 0,
    ctaBox ? ctaBox.right : 0,
    metaBox ? metaBox.right : 0
  );
  return {
    hero: r(hero),
    heroOverflow: cs(hero, 'overflow'),
    heroPad: cs(hero, 'padding'),
    heroBg: cs(hero, 'backgroundColor'),
    plate: (() => { const p = getComputedStyle(hero, '::before'); return { bg: p.backgroundColor, pos: p.position, ml: p.marginLeft, mb: p.marginBottom, radius: p.borderRadius }; })(),
    heroAfter: (() => { const p = getComputedStyle(hero, '::after'); return { content: p.content, display: p.display, bg: p.backgroundColor, w: p.width, h: p.height, pos: p.position, right: p.right, top: p.top, bottom: p.bottom }; })(),
    heroBeforeBox: (() => { const p = getComputedStyle(hero, '::before'); return { display: p.display, bg: p.backgroundColor, bgImage: String(p.backgroundImage).slice(0, 80), shadow: String(p.boxShadow).slice(0, 80), border: p.borderTopColor, w: p.width, h: p.height }; })(),
    kicker: r(kicker),
    kickerBefore: kicker ? getComputedStyle(kicker, '::before').content : null,
    title: r(title),
    titleFont: t ? t.fontSize : null,
    titleBox: t ? { bg: t.backgroundColor, bgImg: String(t.backgroundImage).slice(0, 40), shadow: String(t.boxShadow).slice(0, 90), border: t.borderTopWidth + ' ' + t.borderTopColor, filter: String(t.filter).slice(0, 60), display: t.display, pad: t.padding, w: title ? title.offsetWidth : 0 } : null,
    titleAfterCss: title ? (() => { const p = getComputedStyle(title, '::after'); return { content: p.content, display: p.display, bg: p.backgroundColor, w: p.width, h: p.height, right: p.right, writing: p.writingMode }; })() : null,
    titleLines: lineH && titleBox ? Math.round(titleBox.height / lineH) : null,
    titleOverflowX: title ? title.scrollWidth - title.clientWidth : null,
    tagline: r(tagline),
    meta: r(meta),
    cta: r(cta),
    card: r(card),
    cardOverflow: cs(card, 'overflow'),
    progress: r(progress),
    progressAfter: progress ? getComputedStyle(progress, '::after').content : null,
    scale: r(scale),
    btnPrimary: r($('#playBtn')),
    btnDetail: r($('#detailBtn')),
    btnEngine: r($('#homeEngineBtn')),
    // gaps that matter for the composition
    padBottom: heroBox && ctaBox ? Math.round(heroBox.bottom - ctaBox.bottom) : null,
    padTop: heroBox && kickerBox ? Math.round(kickerBox.top - heroBox.top) : null,
    padLeft: heroBox && titleBox ? Math.round(titleBox.left - heroBox.left) : null,
    padRight: heroBox ? Math.round(heroBox.right - leftRight) : null,
    colGap: cardBox ? Math.round(cardBox.left - leftRight) : null,
    cardVsHeroH: heroBox && cardBox ? Math.round(heroBox.height - cardBox.height) : null,
    cardBottomDelta: cardBox && heroBox ? Math.round(heroBox.bottom - cardBox.bottom) : null,
    cardTopDelta: cardBox && heroBox ? Math.round(cardBox.top - heroBox.top) : null,
    titleToTagline: titleBox && tagBox ? Math.round(tagBox.top - titleBox.bottom) : null,
    taglineToMeta: tagBox && metaBox ? Math.round(metaBox.top - tagBox.bottom) : null,
    metaToCta: metaBox && ctaBox ? Math.round(ctaBox.top - metaBox.bottom) : null,
    ctaWraps: ctaBox && cta ? cta.scrollWidth - cta.clientWidth : null
  };
})()`;

(async () => {
  const host = await startHost({ width: WIDTH, height: HEIGHT });
  const cdp = await connect({ port: host.cdpPort });
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: host.mockScript });
  await cdp.send('Page.navigate', { url: `${host.origin}/src/index.html` });
  const started = Date.now();
  while (Date.now() - started < 20000) {
    const ready = await cdp.ev(`!!(document.body.classList.contains('is-booted') || document.body.classList.contains('is-empty'))`);
    if (ready) break;
    await wait(200);
  }
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await cdp.ev(HELPERS, { hard: true });

  const out = {};
  for (const theme of THEMES) {
    await cdp.ev(`(async () => {
      if (window.NovaMotion) NovaMotion.setCalm(true);
      if (window.NovaTheme) await NovaTheme.activate(${JSON.stringify(theme)}, { silent: true });
      document.querySelector('.nav-btn[data-nav="home"]')?.click();
      await new Promise((r) => setTimeout(r, 900));
      if (window.NovaDev && NovaDev.stressTitle) NovaDev.stressTitle(${JSON.stringify(LONG_TITLE)});
      await new Promise((r) => setTimeout(r, 500));
      return document.documentElement.dataset.theme;
    })()`);
    if (flags.css) {
      await cdp.ev(`(() => {
        let el = document.getElementById('__probeCss');
        if (!el) { el = document.createElement('style'); el.id = '__probeCss'; document.head.appendChild(el); }
        el.textContent = ${JSON.stringify(String(flags.css))};
        return 'ok';
      })()`);
      await wait(250);
    }
    await wait(500);
    out[theme] = await cdp.ev(PROBE);
    if (flags.eval) {
      out[theme].eval = await cdp.ev(String(flags.eval));
    }
    if (flags.at) {
      const [ax, ay] = String(flags.at).split(',').map(Number);
      out[theme].at = await cdp.ev(`(() => {
        const stack = document.elementsFromPoint(${ax}, ${ay}) || [];
        return stack.slice(0, 6).map((el) => {
          const cs = getComputedStyle(el);
          return el.tagName + '.' + String(el.className || '').split(' ').join('.') +
            ' | ' + cs.backgroundColor + ' | ' + cs.borderTopColor + ' | ' + el.getBoundingClientRect().width + 'x' + el.getBoundingClientRect().height;
        });
      })()`);
    }
    if (SHOTS) {
      const clip = flags.crop ? (([x, y, w, h, s]) => ({ x, y, width: w, height: h, scale: s || 2 }))(String(flags.crop).split(',').map(Number)) : null;
      const shot = await cdp.send('Page.captureScreenshot', Object.assign({ format: 'jpeg', quality: 92 }, clip ? { clip } : {}));
      fs.writeFileSync(path.join(SHOTS, `${theme}-calm${clip ? '-crop' : ''}.jpg`), Buffer.from(shot.result.data, 'base64'));
    }
  }
  if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'probe.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  await cdp.close();
  await host.close();
})().catch((e) => { console.error(e); process.exit(1); });
