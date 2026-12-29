/* ============================================================
   APP PART 29 · boot —— 启动序列 BOOT + window.nova 完整出口 + IIFE 收口
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     BOOT
     ============================================================ */

  function applyBoot(boot) {
    state.games = Array.isArray(boot.games) ? boot.games : [];
    state.settings = {
      playername: boot.settings?.playername || boot.userName || '玩家',
      avatarFile: boot.settings?.avatarFile || null,
      sound: boot.settings?.sound !== false,
      reduceMotion: boot.settings?.reduceMotion === true,
      styleMode: boot.settings?.styleMode === 'system' ? 'system' : 'adaptive',
      typeSeed: Number.isFinite(boot.settings?.typeSeed) ? boot.settings.typeSeed : 0,
      calm: boot.settings?.calm === true,
      theme: boot.settings?.theme || 'nova',
      layout: boot.settings?.layout === 'rail' ? 'rail' : 'row',
      closeToTray: boot.settings?.closeToTray === true,
      autoBackup: boot.settings?.autoBackup !== false,
      unifiedSfx: boot.settings?.unifiedSfx === true,
      librarySort: boot.settings?.librarySort || 'recent',
      librarySortDir: boot.settings?.librarySortDir === 'asc' || boot.settings?.librarySortDir === 'desc'
        ? boot.settings.librarySortDir : '',
      libraryTagCount: Math.min(3, Math.max(1, Number(boot.settings?.libraryTagCount) || 3)),
      scaleDelaySeconds: Math.min(120, Math.max(0, Number(boot.settings?.scaleDelaySeconds) || 0)),
      scaleMode: boot.settings?.scaleMode === 'factor' ? 'factor' : 'fullscreen',
      scaleFactor: Math.min(10, Math.max(1.1, Number(boot.settings?.scaleFactor) || 2)),
      scaleSizePreset: (() => {
        const stored = boot.settings?.scaleSizePreset;
        if (typeof stored === 'string' && stored) return stored;
        const factor = Math.min(10, Math.max(1.1, Number(boot.settings?.scaleFactor) || 2));
        return [1.25, 1.5, 1.75, 2, 2.5, 3].includes(factor) ? `f:${factor}` : 'f:custom';
      })(),
      scaleWindowW: Math.min(7680, Math.max(160, Math.round(Number(boot.settings?.scaleWindowW) || 1280))),
      scaleWindowH: Math.min(4320, Math.max(120, Math.round(Number(boot.settings?.scaleWindowH) || 720))),
      scaleAlgorithm: typeof boot.settings?.scaleAlgorithm === 'string' ? boot.settings.scaleAlgorithm : '',
      minimizeOnLaunch: boot.settings?.minimizeOnLaunch !== false,
      launcherKillTimeoutMinutes: Math.min(240, Math.max(1,
        Math.round(Number(boot.settings?.launcherKillTimeoutMinutes) || 30))),
      scalingEngine: ['auto', 'native', 'off'].includes(boot.settings?.scalingEngine)
        ? boot.settings.scalingEngine : 'auto',
      magpiePath: boot.settings?.magpiePath || null,
      scalingHotkey: Number.isFinite(boot.settings?.scalingHotkey) && boot.settings.scalingHotkey > 0
        ? boot.settings.scalingHotkey : 3137,
      autoStartEngine: boot.settings?.autoStartEngine === true,
      idlePauseMinutes: Number.isFinite(boot.settings?.idlePauseMinutes)
        ? Math.max(0, boot.settings.idlePauseMinutes) : 10,
      startupFullscreen: boot.settings?.startupFullscreen === true,
      compatibilityTier: boot.settings?.compatibilityTier || 'auto',
      developerMode: boot.settings?.developerMode === true,
      elevated: boot.elevated === true,
      autoCheckUpdates: boot.settings?.autoCheckUpdates === true,
      shareTint: boot.settings?.shareTint === true
    };
    state.developerMode = boot.developerMode === true;
    state.elevated = boot.elevated === true;
    state.developerModeEnv = boot.developerModeEnv === true;
    // The host owns the flag; the prompt itself is a product decision and
    // shows at most once per install.
    state.firstRun = boot.firstRun === true;
    state.system = boot.system || null;
    applySystemTier(state.system);
    state.userName = boot.userName || '';
    state.stats = boot.stats || null;
    state.storage = boot.storage || null;
    state.dataFolder = boot.dataFolder || '';
    state.backupsFolder = boot.backupsFolder || '';
    state.version = boot.version || '1.5.3';
    // A package an interrupted upgrade left in updates/ — offered again once
    // the shell is up, never acted on silently.
    state.pendingUpdate = boot.pendingUpdate || null;
    // Daily auto-check is opt-in and fires long after boot; the host no-ops
    // unless the player turned it on. Failures are silent here — a toast on
    // every startup hiccup would be worse than a missed check.
    if (hasBridge) setTimeout(() => { call('maybeAutoUpdateCheck'); }, 8000);
    if (els.libSort) els.libSort.value = state.settings.librarySort;
    if (els.profileVersion) els.profileVersion.textContent = `${state.version} · 桌面版`;
    state.launchers = new Set(boot.launchers || []);
    state.running = new Map();
    (boot.running || []).forEach((session) => state.running.set(session.gameId, session));

    const currentId = boot.currentGameId;
    const index = state.games.findIndex((game) => game.id === currentId);
    state.index = index >= 0 ? index : 0;
    // The last session may have ended on a title that has since been hidden.
    if (state.games[state.index] && state.games[state.index].hidden) {
      const firstShelf = resolveShelfIndex(state.index, 1);
      if (firstShelf >= 0) state.index = firstShelf;
    }

    // Compute the baseline only after restoring both live sets and selection.
    state.liveSignature = liveSignature();
    els.profileName.textContent = state.settings.playername;
    syncAvatarImages();
    els.appearanceDataPath.textContent = state.dataFolder;
    els.appearanceDataPath.title = state.dataFolder;
  }

  // Paint the same image as the native splash while the library and theme
  // load. Start the actual intro only after handoff, not off screen where
  // WebView2 can throttle its first animation frames.
  function prepareStartupCover(art) {
    if (!hasBridge) return null;
    const cover = new Image();
    cover.id = 'startupCover';
    cover.alt = '';
    // The host selects from its embedded palette once, before either window.
    // Old hosts, unknown packages or a missing file keep the original cover.
    const themed = typeof art?.id === 'string' && /^[a-z]{1,24}$/.test(art.id) && art.id !== 'nova' &&
      [art.paper, art.frame].every(color => /^#[0-9a-f]{6}$/i.test(color));
    const fallback = () => {
      cover.removeAttribute('style');
      cover.src = 'assets/startup.png';
    };
    if (themed) {
      cover.style.setProperty('--startup-paper', art.paper);
      cover.style.setProperty('--startup-frame', art.frame);
      cover.style.padding = '0';
      cover.src = `assets/startup/${art.id}.png`;
    } else fallback();
    document.body.classList.add('native-starting');
    document.body.append(cover);
    const painted = new Promise((resolve) => {
      // A minimized/occluded WebView can suspend animation frames indefinitely.
      // Never block theme selection or the homeReady fallback on that clock.
      const timer = setTimeout(resolve, 2500);
      const afterPaint = () => requestAnimationFrame(() => requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      }));
      cover.decode().catch(() => {
        if (!themed) return cover.remove();
        fallback();
        return cover.decode().catch(() => cover.remove());
      }).then(afterPaint);
    });
    return { cover, painted };
  }

  async function init() {
    updateClock();
    setInterval(updateClock, 1000);
    setInterval(() => { syncRunningFromHost(); refreshLive(); }, 30000);
    // The push events can be lost while the window is hidden; waking up is
    // the moment a stale "运行中" would be noticed, so reconcile right away.
    window.addEventListener('focus', syncRunningFromHost);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) syncRunningFromHost();
    });

    let boot = null;
    if (hasBridge) {
      boot = await call('boot', { scope: 'home' });
    }

    const startup = prepareStartupCover(boot?.startupArt);
    if (boot && boot.ok !== false) {
      applyBoot(boot);
    } else {
      state.games = [];
    }

    // Apply the saved mode before measuring the first frame or saving a selection.
    syncMotionUI();
    applyLayout(state.settings.layout, { silent: true });
    buildBackdrop();
    buildRail();
    updateRail();
    buildAppearanceSwitcher();
    bindEvents();
    bindKeyboard();

    if (window.NovaOverlays) {
      window.NovaOverlays.bind({ app: els.app, sound: audio, call });
    }

    // Themes load asynchronously. The opening waits for the theme list and
    // its stylesheet so the saved theme owns the first frame; the fallback
    // only exists so a broken theme can never hold the shell hostage.
    const themesReady = startThemes().catch((error) => console.warn('theme boot failed', error));
    // Optional accelerators (WebGPU / WebAssembly) probe after the shell is
    // scheduled, never before: a missing wasm file or a dead GPU process must
    // cost the player nothing at start-up. See src/capability/capability.js.
    if (window.NovaCapability) {
      const whenIdle = window.requestIdleCallback || ((fn) => setTimeout(fn, 400));
      whenIdle(() => window.NovaCapability.probe().catch(() => {}), { timeout: 2000 });
    }
    bindNativeGuards();
    bindContextMenu();
    bindThemePanel();
    bindSettings();
    bindIdleSwitch();
    initThemedSelects();
    document.body.classList.toggle('is-empty', shelfCount() === 0);
    applyAccent(currentGame());
    // Every game hidden is the same empty shelf as no game at all; the stage
    // helper also keeps a hidden entry off the hero (§1.41.5).
    renderHero(stageGame(), false);
    applyStyleModeUI();
    syncSoundUI();
    syncFullscreenLabels();
    renderNotifications();
    syncInputStatus(null);
    setNav('home');
    document.title = currentGame() ? `${currentGame().zh || currentGame().name} · GUGUOVA 游戏空间` : 'GUGUOVA · 游戏空间';

    if (hasBridge) {
      call('fullscreenState').then((result) => {
        if (result) applyFullscreenState(!!result.fullscreen);
      });
    }

    if (currentGame()) setBackdrop(currentGame(), true);

    /* An interrupted upgrade (blocked script, closed mid-swap, reboot) leaves
       its package behind. The panel already knows how to finish it — surface
       the fact instead of letting the file rot in updates/ (§1.41.5). */
    if (adoptPendingUpdate(state.pendingUpdate) && !state.firstRun) {
      setTimeout(() => toast('上次升级没有完成 · 设置里可再次执行', 'up'), 2600);
    }

    // Diagnostics are not on the first-frame path: let the shell settle, then
    // fill in the Steam/Magpie rows so the settings page is ready when opened.
    setTimeout(() => { refreshSteamPrivilege(); refreshMagpieStatus(); }, 1400);

    setTimeout(() => { audio.warm(); }, 1500);
    setTimeout(ensureActiveTileVisible, 140);
    initParallax();
    startGamepad();
    watchDockHeight();
    setTimeout(refitLogos, 500);
    setTimeout(() => setNav(document.documentElement.dataset.view || 'home'), 240);

    // A slow stylesheet or sound may delay the opening, never change its preset.
    // Older hosts omit themeIntro, so use the manifest once the list is available.
    const themeGate = Promise.race([
      themesReady,
      new Promise((resolve) => setTimeout(resolve, 2500))
    ]);
    Promise.all([themeGate, startup?.painted]).then(async () => {
      if (startup) {
        // Let the host move the live surface into view before starting the
        // animation clock. Older hosts need not understand this message.
        await Promise.race([call('shellFrame'), new Promise((resolve) => setTimeout(resolve, 500))]);
        document.body.classList.remove('native-starting');
        startup.cover.classList.add('is-leaving');
        startup.cover.addEventListener('animationend', () => startup.cover.remove(), { once: true });
        // Reduced motion and custom themes may suppress animationend.
        setTimeout(() => startup.cover.remove(), 500);
      }
      if (!window.NovaIntro || (state.system && state.system.tier === 'safe')) {
        document.getElementById('introOverlay')?.remove();
        document.body.classList.add('is-booted');
        if (hasBridge) call('homeReady');
        setTimeout(maybeAskFirstRun, 620);
        return;
      }
      const preset = boot?.themeIntro || window.NovaTheme?.find(state.settings.theme)?.intro || 'gilded';
      // Don't start a late cue after the player has already skipped the intro.
      const played = window.NovaIntro.play({ intro: preset });
      audio.boot();
      played.then(() => {
        if (hasBridge) call('homeReady');
        // Skip or natural end: fade whatever is left of the sequence.
        audio.stopLong('boot', 0.3);
        ensureActiveTileVisible();
        refitLogos();
        // First run asks before anything else: an empty library with a full
        // Steam/Epic/GOG install behind it should not be filled in by hand.
        setTimeout(maybeAskFirstRun, 620);
        if (!hasBridge) {
          toast('未检测到桌面宿主，正在以预览模式运行', 'info');
        } else if (!state.games.length && !state.firstRun) {
          setTimeout(() => toast('游戏库是空的 · 按 A 或点击 + 添加游戏', 'spark'), 500);
        }
      });
      return played;
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        refitLogos();
        updateAppearanceScrollState();
        ensureActiveTileVisible();
        layoutAppearanceCrop();
        setNav(document.documentElement.dataset.view || 'home');
      }, 160);
    }, { passive: true });

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        refitLogos();
        setNav(document.documentElement.dataset.view || 'home');
      }).catch(() => {});
    }
  }

  // Dev-only hook for the headless capture tool (tools/export-all.js).
  // Layout bugs hide at the edges of real data, so the tool needs to push
  // hostile input (a 30-character title, a badge gutter, an empty library)
  // through the *real* render path instead of editing the DOM behind it.
  // 34 characters: 30 as the rule requires, plus redundancy for the badge gutter.
  const LONG_TITLE_STRESS = '沉睡的法则 THINGS AS THEY ARE 终章';
  // stressTitle() overwrites the selected game's real name, so the restore path
  // has to remember it: a QA run must be able to leave the app exactly as it
  // found it, or a later capture silently shows the hostile title.
  const stressBackup = new Map();
  function devStressTitle(text) {
    const game = state.games[state.index];
    const restore = text == null || text === false;
    const value = restore ? '' : String(text || LONG_TITLE_STRESS);
    if (game) {
      if (restore) {
        const prev = stressBackup.get(game.id);
        if (prev) {
          game.logo = prev.logo;
          game.name = prev.name;
          stressBackup.delete(game.id);
        }
      } else {
        if (!stressBackup.has(game.id)) stressBackup.set(game.id, { logo: game.logo, name: game.name });
        game.logo = value;
        game.name = value;
      }
      renderHero(game, false);
    } else if (!restore) {
      setLogo(els.gameLogo, null, 'hero-logo', { text: value });
    }
    if (els.detailLogo) setLogo(els.detailLogo, game, 'detail-logo', restore ? {} : { text: value });
    refitLogos();
    return {
      text: game ? game.logo : value,
      length: (game ? game.logo : value).length,
      fit: els.gameLogo ? els.gameLogo.style.getPropertyValue('--logo-fit') : ''
    };
  }

  function devClearSelection() {
    state.games.splice(0, state.games.length);
    state.index = 0;
    renderHero(null, false);
    renderLibrary();
    return state.games.length;
  }

  window.NovaDev = {
    stressTitle: devStressTitle,
    // QA/dev: simulate a file drop without an OS drag (the page cannot fake
    // one). Resolves through the same host path a real drop takes.
    dropImport: (paths) => call('resolveDrop', { paths: Array.isArray(paths) ? paths : [paths] }),
    clearSelection: devClearSelection,
    refit: refitLogos,
    // QA/dev：改了 --logo-accent 之后重算「外观语言 · 跟随封面」的墨色。
    solveChoiceInk,
    // QA/dev：首页卡片字色（按每张卡自己的封面解）。
    applyCoverInk,
    // Headless capture support. The nav buttons deliberately refuse to switch
    // views while any surface is open (`if (state.overlay) return`), and a
    // screenshot tool drives the DOM directly, so it can walk away leaving
    // state.overlay set — after which every later view switch is silently
    // ignored and the tool captures the wrong screen (the appearance-only
    // widgets came out empty for exactly this reason). One call puts the app
    // back to "home view, nothing open" without touching anything visual.
    resetSurfaces() {
      if (window.NovaSurfaces) {
        window.NovaSurfaces.ids.forEach((id) => {
          try { window.NovaSurfaces.close(id, { focus: false }); } catch (error) { /* already closed */ }
        });
      }
      // The scaling sheet predates the surface registry, so it has its own
      // close path. Without this the QA harness leaves it painted above every
      // later view (state.overlay says null but the element stays open).
      if (state.overlay === 'engine') {
        try { closeEngineDialog(); } catch (error) { /* already closed */ }
      }
      // The framing editor is view-local state, not a surface; leaving it on
      // makes the next appearance capture open with the panel already toggled.
      if (state.appearanceEditing) {
        try { setAppearanceEditing(false); } catch (error) { /* not available yet */ }
      }
      state.overlay = null;
      document.querySelectorAll('.overlay.is-open').forEach((el) => el.classList.remove('is-open'));
      document.querySelectorAll('.nova-select-menu').forEach((menu) => { menu.hidden = true; });
      state.view = null;
      setView('home', { force: true });
      setNav('home');
      updateAppearanceScrollState?.();
      return 'ok';
    },
    // Audio internals are exposed for the capture/QA harness: verifying which
    // cue set is live otherwise means guessing from decoded durations.
    audio,
    state
  };

  init();
})();
