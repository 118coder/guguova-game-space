#!/usr/bin/env node
// Token guard — stops the "new control with a hardcoded theme colour" bug at
// build time, without forcing a big-bang rewrite of existing CSS.
//
// It flags semantic colour declarations in the shared sheets that bypass the
// theme token system: `color`, `border-color`, `fill` set to a raw hex/rgb
// instead of var(--...). Decorative values (shadows, gradients, overlays,
// keyframes) are deliberately out of scope — those are legitimate fixed
// colours and were never the bug class here.
//
// Existing findings are FROZEN in tools/token-guard.baseline.json. Only NEW
// findings fail the gate. When you intentionally convert an existing finding
// to a token, remove it from the baseline (or run --baseline to refresh).
//
//   node tools/token-guard.js              # report new findings, exit 1 if any
//   node tools/token-guard.js --baseline   # regenerate the frozen baseline
//   node tools/token-guard.js --list       # print all current findings
//
// The baseline lives in-repo so a new control cannot sneak a raw colour past
// review: the diff will show the new finding and the gate will fail.
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BASELINE = path.join(__dirname, 'token-guard.baseline.json');
const flags = {};
for (const arg of process.argv.slice(2)) {
  const m = arg.match(/^--([^=]+)(?:=(.*))?$/);
  if (m) flags[m[1]] = m[2] === undefined ? true : m[2];
}

const SHARED = [
  'src/base.css', 'src/theme.css', 'src/cta-palettes.css', 'src/type.css',
  'src/app.css', 'src/motion.css', 'src/views.css', 'src/dialogs.css',
  'src/themes.css', 'src/theme-fx.css', 'src/fx-layers.css', 'src/theme-kit.css',
  'src/polish.css', 'src/intro.css', 'src/compat.css', 'src/theme-slots.css',
  'src/settings-themes.css'
];

// Semantic properties whose colour should come from a theme token.
// Allow either a line-leading declaration or one right after `{` / `;`.
const SEMANTIC = /(?:^|[;{])\s*(?:-[\w-]+\s*:\s*)?(?:color|fill|stroke|(?:[-\w]+-)?border(?:-[-\w]+)?-color)\s*:/i;
// A raw colour literal (hex 3/4/6/8, or rgb/rgba/hsl).
const RAW = /(?:#[0-9a-f]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\()/i;
// Tokens or inherit-like values are always fine.
const SAFE = /\b(?:var\s*\(|currentColor|inherit|initial|unset|transparent|none)\b/i;

function stripComments(css) {
  // Replace comment bodies with spaces so line numbers stay stable.
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

function scan() {
  const findings = [];
  for (const file of SHARED) {
    const abs = path.join(ROOT, file);
    if (!fs.existsSync(abs)) continue;
    const lines = stripComments(fs.readFileSync(abs, 'utf8')).split(/\r?\n/);
    lines.forEach((line, i) => {
      if (!SEMANTIC.test(line)) return;
      if (SAFE.test(line)) return;
      if (!RAW.test(line)) return;
      findings.push({ file, line: i + 1, code: line.trim().slice(0, 120) });
    });
  }
  return findings;
}

function key(f) { return `${f.file}:${f.line}:${f.code}`; }

const current = scan();

if (flags.baseline) {
  fs.writeFileSync(BASELINE, JSON.stringify({ findings: current.map(key) }, null, 2) + '\n');
  console.log(`baseline written: ${current.length} frozen finding(s) → ${path.relative(ROOT, BASELINE)}`);
  process.exit(0);
}

const frozen = fs.existsSync(BASELINE)
  ? new Set(JSON.parse(fs.readFileSync(BASELINE, 'utf8')).findings || [])
  : new Set();
const fresh = current.filter((f) => !frozen.has(key(f)));

if (flags.list) {
  console.log(`current findings: ${current.length} (${frozen.size} frozen, ${fresh.length} new)`);
  current.forEach((f) => console.log(`  ${frozen.has(key(f)) ? ' ' : '+'} ${f.file}:${f.line}  ${f.code}`));
  process.exit(0);
}

if (!fs.existsSync(BASELINE)) {
  console.log('! no baseline yet — run `node tools/token-guard.js --baseline` to freeze current findings');
  process.exit(0);
}
if (fresh.length) {
  console.log(`✗ ${fresh.length} new semantic colour literal(s) bypassing theme tokens:`);
  fresh.forEach((f) => console.log(`  ${f.file}:${f.line}  ${f.code}`));
  console.log('  → wrap in var(--token) or add to the frozen baseline if intentional');
  process.exit(1);
}
console.log(`✓ no new hardcoded semantic colours (${current.length} findings frozen)`);
