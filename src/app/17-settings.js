/* ============================================================
   APP PART 17 · settings —— 设置页 —— 本地身份、离线数据、游玩历史
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     SETTINGS · local identity, offline data, play history
     ============================================================ */

  // Only these fields round-trip in a routine save. The native boot payload
  // uses ScaleWindowWidth/Height in camel case, while saveSettings and older
  // hosts use the short W/H names. Always keep the short names in UI state.
  function preferenceFields(s) {
    const scaleFactor = Math.min(10, Math.max(1.1, Number(s.scaleFactor) || 2));
    const defaultPreset = [1.25, 1.5, 1.75, 2, 2.5, 3].includes(scaleFactor) ? `f:${scaleFactor}` : 'f:custom';
    return {
      sound: s.sound !== false,
      reduceMotion: s.reduceMotion === true,
      styleMode: s.styleMode === 'system' ? 'system' : 'adaptive',
      typeSeed: Number.isFinite(s.typeSeed) ? s.typeSeed : 0,
      calm: s.calm === true,
      closeToTray: s.closeToTray === true,
      autoBackup: s.autoBackup !== false,
      unifiedSfx: s.unifiedSfx === true,
      librarySort: s.librarySort || 'recent',
      librarySortDir: s.librarySortDir === 'asc' || s.librarySortDir === 'desc'
        ? s.librarySortDir : '',
      libraryTagCount: Math.min(3, Math.max(1, Number(s.libraryTagCount) || 3)),
      scaleDelaySeconds: Math.min(120, Math.max(0, Number(s.scaleDelaySeconds) || 0)),
      scaleMode: s.scaleMode === 'factor' ? 'factor' : 'fullscreen',
      scaleFactor,
      scaleSizePreset: typeof s.scaleSizePreset === 'string' && s.scaleSizePreset
        ? s.scaleSizePreset : defaultPreset,
      scaleWindowW: Math.min(7680, Math.max(160, Math.round(Number(s.scaleWindowWidth ?? s.scaleWindowW) || 1280))),
      scaleWindowH: Math.min(4320, Math.max(120, Math.round(Number(s.scaleWindowHeight ?? s.scaleWindowH) || 720))),
      scaleAlgorithm: typeof s.scaleAlgorithm === 'string' ? s.scaleAlgorithm : '',
      minimizeOnLaunch: s.minimizeOnLaunch !== false,
      launcherKillTimeoutMinutes: Math.min(240, Math.max(1,
        Math.round(Number(s.launcherKillTimeoutMinutes) || 30))),
      scalingEngine: ['auto', 'native', 'off'].includes(s.scalingEngine)
        ? s.scalingEngine : 'auto',
      magpiePath: s.magpiePath || null,
      scalingHotkey: Number.isFinite(s.scalingHotkey) && s.scalingHotkey > 0
        ? s.scalingHotkey : 3137,
      autoStartEngine: s.autoStartEngine === true,
      idlePauseMinutes: Number.isFinite(s.idlePauseMinutes)
        ? Math.max(0, s.idlePauseMinutes) : 10,
      startupFullscreen: s.startupFullscreen === true,
      compatibilityTier: ['full', 'balanced', 'safe'].includes(s.compatibilityTier) ? s.compatibilityTier : 'auto',
      autoCheckUpdates: s.autoCheckUpdates === true,
      shareTint: s.shareTint === true
    };
  }

  function settingsFromBoot(boot) {
    const s = boot.settings || {};
    return {
      ...preferenceFields(s),
      playername: s.playername || boot.userName || '玩家',
      avatarFile: s.avatarFile || null,
      theme: s.theme || 'nova',
      layout: s.layout === 'rail' ? 'rail' : 'row',
      developerMode: s.developerMode === true,
      elevated: boot.elevated === true
    };
  }

  let saveTimer = null;
  function saveSettings() {
    if (!hasBridge) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistSettings, 180);
  }

  async function persistSettings() {
    // An immediate change (e.g. compatibility tier) includes any pending edits.
    clearTimeout(saveTimer);
    saveTimer = null;
    const result = await call('saveSettings', {
      ...preferenceFields(state.settings),
      currentGameId: currentGame()?.id || null,
      layout: state.layout
    });
    if (!result?.ok) {
      toast(result?.error ? `设置保存失败：${result.error}` : '设置保存失败，请重试', 'alert');
      return false;
    }
    return true;
  }

  function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
    if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
    return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
  }

  function formatSessionTime(iso) {
    if (!iso) return '—';
    const date = new Date(iso);
    if (!Number.isFinite(date.getTime())) return '—';
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function setPrefSwitch(row, control, value) {
    if (row) row.setAttribute('aria-checked', String(!!value));
    if (control) control.classList.toggle('on', !!value);
  }

  function statCard(label, value, sub) {
    return `<div class="settings-stat"><span>${esc(label)}</span><b>${esc(value)}</b><em>${esc(sub || '')}</em></div>`;
  }

  function applySystemTier(system) {
    const root = document.documentElement;
    root.dataset.tier = (system && system.tier) || 'full';
    root.dataset.os = (system && system.osLabel) || '';
    root.dataset.wv = String((system && system.webView2Major) || 0);
    if (system && system.supportColorMix === false) root.dataset.colorMix = 'off';
    else delete root.dataset.colorMix;
  }

  async function changeCompatibilityTier() {
    const control = els.settingsTier;
    if (!control || control.disabled) return;
    const previous = state.settings.compatibilityTier;
    const value = control.value;
    control.disabled = true;
    try {
      state.settings.compatibilityTier = value;
      if (!await persistSettings()) {
        state.settings.compatibilityTier = previous;
        control.value = previous;
        return;
      }
      const result = await call('getSystem', { tier: value });
      if (!result?.ok || !result.system) {
        toast('档位已保存，暂时无法应用，请重启后重试', 'alert');
        return;
      }
      state.system = result.system;
      applySystemTier(result.system);
      renderSettings();
      audio.select();
      toast(`效果档位 · ${result.system.tierLabel}`, 'check');
    } finally {
      control.disabled = false;
    }
  }

