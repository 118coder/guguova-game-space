#!/usr/bin/env node
// Compare the working tree AND the index to the approved commit. No checkout,
// reset, staging, or access to installed themes. Run in a Git checkout.
'use strict';

const { execFileSync } = require('node:child_process');
const path = require('node:path');

const originals = [
  'themes/', 'src/theme-nova.css', 'src/assets/theme-nova-preview.jpg',
  'tools/theme-concepts.html'
];
function git(...args) {
  return execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: path.resolve(__dirname, '..'), encoding: 'utf8', windowsHide: true
  });
}

function main(ref) {
  if (!ref || process.argv.length !== 3) {
    console.error('用法：node tools/theme-scope-check.js <确认过的原稿提交号或分支>');
    return 2;
  }
  const base = git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).trim();
  const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z'];
  const changes = new Set([
    git(...diff, base, '--', ...originals),
    git(...diff, '--cached', base, '--', ...originals),
    git('ls-files', '--others', '--exclude-standard', '-z', '--', ...originals)
  ].flatMap(list => list.split('\0').filter(Boolean)));

  console.log(`原稿基准 ${base}：${originals.join('、')}`);
  if (!changes.size) {
    console.log('所查路径与基准一致。共享样式和实际显示效果仍需单独核对。');
    return 0;
  }
  console.error('以下原稿路径存在差异，请逐项核对授权；不要自动覆盖或还原：');
  for (const file of [...changes].sort()) console.error(`  ${JSON.stringify(file)}`);
  return 1;
}

try {
  process.exitCode = main(process.argv[2]);
} catch (error) {
  console.error('无法完成 Git 比对：', error.message);
  process.exitCode = 2;
}
