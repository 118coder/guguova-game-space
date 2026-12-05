// Render one theme concept board to JPEG without the launcher running.
// The official path is `render-concepts.js` (needs the app WebView on NOVA_CDP_PORT,
// 9223, and a dotnet build). This one uses the headless Chromium host in tools/lib
// and produces the same framing: 960×540 at 2×, ready to downscale to 960×540.
//
//   node tools/render-board-headless.js grimoire out.jpg [dpr]
//
// Then downscale to 960×540 and write themes/<id>/assets/preview.jpg, and bump
// theme.json version so the cached preview URL refreshes.
const fs = require('fs');
const path = require('path');
const { connect, wait } = require('./lib/cdp');
const { startHost } = require('./lib/headless-host');

const board = process.argv[2] || 'grimoire';
const out = process.argv[3] || 'board.jpg';
const dpr = Number(process.argv[4] || 2);

(async () => {
  const host = await startHost({ width: 960, height: 540, scale: 1 });
  const cdp = await connect({ port: host.cdpPort });
  try {
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 960, height: 540, deviceScaleFactor: dpr, mobile: false
    });
    await cdp.send('Page.navigate', { url: `${host.origin}/tools/theme-concepts.html?board=${board}` });
    await wait(1400);
    const res = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 92, captureBeyondViewport: false });
    const shot = res && res.result ? res.result : res;
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log(`wrote ${out} (${board}, dpr ${dpr})`);
  } finally {
    await host.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
