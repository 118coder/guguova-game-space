/* ============================================================
   APP PART 21 · launch —— 启动管线 —— 分离启动器、进程附着、会话与覆盖层文案
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     LAUNCH
     ============================================================ */

  function applyLauncherState(ids) {
    if (!Array.isArray(ids)) return;
    const next = new Set(ids);
    if (state.launchers.size === next.size && ids.every(id => state.launchers.has(id))) return;
    liveRevision++;
    state.launchers = next;
    refreshLive();
  }

  function separatedLauncher(game) {
    return !!game.launcherPath && !['steam', 'platform'].includes(game.launchModeResolved);
  }

  function clearLaunchTimers() {
    state.launchTimers.forEach((timer) => clearTimeout(timer));
    state.launchTimers = [];
  }

  const launchSteps = () => Array.from(els.launchSteps.children);

  function setLaunchProgress(percent) {
    const value = Math.max(0, Math.min(100, percent));
    const circumference = 540.35;
    if (els.launchRing) els.launchRing.style.strokeDashoffset = String(circumference * (1 - value / 100));
    if (els.launchRingLabel) els.launchRingLabel.textContent = `${Math.round(value)}%`;
  }

  function setLaunchStep(index) {
    launchSteps().forEach((step, i) => {
      step.classList.toggle('is-active', i === index);
      step.classList.toggle('is-done', i < index);
    });
  }

  async function launchGame(game) {
    if (state.overlay === 'launch' || !game) return;
    if (state.running.has(game.id)) {
      toast(`《${shortName(game)}》正在运行中`, 'gamepad');
      return;
    }
    if (launcherOnly(game)) {
      const result = await call('focusLauncher', { id: game.id });
      if (!result?.ok) toast(result?.error || '请在任务栏查看启动器窗口', 'info');
      return;
    }
    if (!game.exists) {
      toast('找不到游戏程序，请在管理面板中重新指定', 'alert');
      openDetails();
      setTimeout(openManage, 180);
      return;
    }

    // Steam games are where a leftover RUNASADMIN flag shows up as an UAC
    // prompt on every launch. Offer the one-time repair before the overlay.
    if (game.launchModeResolved === 'steam') {
      await refreshSteamPrivilege();
      if (state.steamPrivilege?.needsFix && !state.steamPrivilegeMuted) {
        const proceed = await ensureSteamPrivilege();
        if (!proceed) return;
      }
    }

    // Another click may have finished Steam preflight first.
    if (state.overlay === 'launch' || state.running.has(game.id)) return;
    closePopovers();
    clearLaunchTimers();
    forgetLaunchHandoff();
    const minimum = state.settings.calm ? 1000 : 1600;
    const attempt = {
      gameId: game.id, sessionId: null, settled: false,
      view: state.view, revealAt: performance.now() + minimum
    };
    state.launchAttempt = attempt;
    const launchCount = game.launchCount || 0;

    els.launchArt.src = game.heroUrl;
    applyHeroFraming(els.launchArt, framingFor(game), true);
    els.launchArt.alt = `${game.zh || game.name} 启动画面`;
    setLogo(els.launchLogo, game, 'launch-logo');
    els.launchZh.textContent = fullName(game);
    els.launchKicker.textContent = game.launchCount > 0 ? '继续' : '开始';
    els.launchOverlay.setAttribute('aria-label', '正在启动游戏');
    els.launchStatus.textContent = '正在启动…';
    els.launchSystem.textContent = '启动中';
    els.launchFootMeta.textContent = separatedLauncher(game)
      ? '启动器不计时，进入游戏后开始计时'
      : game.playtimeSeconds > 0
        ? `累计 ${formatHours(game.playtimeSeconds)} · 本次会计入`
        : '本次时长会计入统计';
    // Esc is the keyboard exit; a connected pad gets its own Back hint.
    if (els.launchHint) {
      els.launchHint.textContent = (window.NovaPad && window.NovaPad.connected) ? '按 B 返回' : '按 Esc 返回';
    }
    setLaunchProgress(12);
    setLaunchStep(0);

    els.launchOverlay.classList.remove('is-open', 'is-ready', 'is-leaving', 'is-error', 'is-igniting');
    void els.launchOverlay.offsetWidth;

    openLaunchSurface();
    els.launchOverlay.classList.add('is-igniting');
    audio.launch();
    state.launchTimers.push(setTimeout(() => {
      els.launchOverlay.classList.remove('is-igniting');
    }, motionMs('cinematic', 900)));

    // Start listening before the native call. A fast game (or a failed
    // protocol request) can send its event before the response arrives.
    state.launchTimers.push(setTimeout(() => {
      if (attempt.settled || attempt.sessionId) return;
      setLaunchProgress(42);
      els.launchStatus.textContent = '启动进程…';
      setLaunchStep(1);
    }, state.settings.calm ? 160 : 420));
    // A missing response, slow scaling or lost presentation event must not
    // trap input. This only dismisses the surface, never stops the watcher.
    state.launchTimers.push(setTimeout(() => {
      if (state.launchAttempt !== attempt || attempt.ready) return;
      closeLaunch({ quiet: true, handoff: !!attempt.sessionId && !attempt.settled });
      if (!attempt.settled) toast('正在后台等待游戏窗口，可在任务栏查看', 'info');
    }, 6000));

    const result = await call('launch', { id: game.id, fullscreenScale: fullscreenScaleFor(game) });
    if (result?.ok && !separatedLauncher(game)) {
      game.launchCount = Math.max(game.launchCount || 0, launchCount + 1);
      game.lastPlayedUtc = new Date().toISOString();
    }
    const wait = Math.max(0, attempt.revealAt - performance.now());
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    if (state.launchAttempt !== attempt || attempt.settled) return;

    if (!result?.ok) {
      const message = result?.error === 'native timeout' ? '暂未收到启动结果，请查看任务栏' : result?.error || '启动失败';
      showLaunchFailure(message);
      toast(message, 'alert');
      return;
    }

    if (result.pending && !attempt.sessionId) {
      // Hand off login/update to the external window, not a fake 100%.
      const client = game.launchModeResolved === 'steam' ? 'Steam'
        : game.launchModeResolved === 'platform' ? game.platformLabel || '平台客户端' : '游戏启动器';
      setLaunchProgress(70);
      els.launchStatus.textContent = `请在${client}中继续`;
      els.launchSystem.textContent = '等待游戏启动';
      els.launchFootMeta.textContent = '后台会继续等待，游戏启动后开始计时';
      setLaunchStep(2);
      scheduleLaunchHandoff({ handoff: true });
    } else {
      attempt.sessionId = attempt.sessionId || result.sessionId;
      showGameStarting();
      if (!state.running.has(game.id)) {
        state.running.set(game.id, {
          provisional: true,
          sessionId: attempt.sessionId,
          gameId: game.id,
          gameName: game.name,
          startedUtc: new Date().toISOString()
        });
      }
    }
    updateRail();
    refreshLive();
  }

  function openLaunchSurface() {
    state.lastFocus = els.playBtn;
    state.overlay = 'launch';
    document.body.dataset.overlay = 'launch';
    els.launchOverlay.classList.remove('is-leaving');
    els.launchOverlay.classList.add('is-open');
    els.launchOverlay.setAttribute('aria-hidden', 'false');
    els.app.inert = true;
    try { els.launchOverlay.focus({ preventScroll: true }); } catch (error) {}
    refreshPadHints();
  }

  function matchesLaunch(attempt, payload) {
    return attempt && attempt.gameId === payload.gameId &&
      (!attempt.sessionId || !payload.sessionId || attempt.sessionId === payload.sessionId);
  }

  function activeLaunchFor(payload) {
    const attempt = state.launchAttempt;
    return matchesLaunch(attempt, payload) && !attempt.settled ? attempt : null;
  }

  // The login client can outlive the loading overlay by minutes. Only an
  // automatic handoff may resume it; never interrupt a new action or dialog.
  let handedOffLaunch = null;
  function forgetLaunchHandoff() {
    handedOffLaunch = null;
    document.removeEventListener('pointerdown', forgetLaunchHandoff, true);
    document.removeEventListener('keydown', forgetLaunchHandoff, true);
  }

  function resumeLaunchHandoff(payload) {
    const attempt = handedOffLaunch;
    if (!matchesLaunch(attempt, payload)) return null;
    forgetLaunchHandoff();
    const session = state.running.get(payload.gameId);
    if (!payload.windowFound || !session || session.observed || session.sessionId !== payload.sessionId ||
        state.view !== attempt.view || !['home', 'library'].includes(state.view) ||
        stageGame()?.id !== payload.gameId || state.appearanceEditing ||
        (state.overlay && state.overlay !== 'launch') || padDialogOpen() || padPickerOpen()) return null;
    // A real window can arrive in the middle of the exit transition. Reuse
    // the original artwork; never activate the desktop window over the game.
    clearLaunchTimers();
    state.launchAttempt = attempt;
    openLaunchSurface();
    return attempt;
  }

  function showGameStarting() {
    setLaunchProgress(82);
    setLaunchStep(2);
    els.launchSystem.textContent = '正在切换';
    els.launchStatus.textContent = '正在切换到游戏窗口…';
    els.launchFootMeta.textContent = '本次会话正在计时';
  }

  function showLaunchFailure(message) {
    state.launchAttempt.settled = true;
    els.launchStatus.textContent = message;
    els.launchSystem.textContent = '未启动';
    els.launchFootMeta.textContent = '即将返回';
    if (els.launchRingLabel) els.launchRingLabel.textContent = '—';
    els.launchOverlay.classList.add('is-error');
    setLaunchStep(-1);
    scheduleLaunchHandoff({ delay: 1800 });
    audio.error();
  }

  function scheduleLaunchHandoff({ delay = state.settings.calm ? 450 : 950, handoff = false } = {}) {
    const attempt = state.launchAttempt;
    if (!attempt) return;
    clearTimeout(attempt.handoff);
    attempt.handoff = setTimeout(() => {
      if (state.launchAttempt === attempt) closeLaunch({ quiet: true, handoff });
    }, delay);
    state.launchTimers.push(attempt.handoff);
  }

  function closeLaunch(options = {}) {
    if (state.overlay !== 'launch' || !state.launchAttempt) return;
    const attempt = state.launchAttempt;
    state.launchAttempt = null;
    clearLaunchTimers();
    if (options.handoff) {
      handedOffLaunch = attempt;
      document.addEventListener('pointerdown', forgetLaunchHandoff, true);
      document.addEventListener('keydown', forgetLaunchHandoff, true);
    }
    if (attempt.ready && state.view !== 'home') setView('home');
    if (options.quiet !== true) audio.exitGame();
    const reduce = state.settings.reduceMotion || state.settings.calm;
    const duration = reduce ? 240 : 900;
    els.launchOverlay.classList.add('is-leaving');
    // Keep the final frame intact until the fade completes.
    els.launchOverlay.classList.remove('is-igniting');

    state.launchTimers.push(setTimeout(() => {
      els.launchOverlay.classList.remove('is-open', 'is-leaving', 'is-ready', 'is-error');
      els.launchOverlay.setAttribute('aria-hidden', 'true');
      state.overlay = null;
      els.app.inert = false;
      if (document.body.dataset.overlay === 'launch') delete document.body.dataset.overlay;
      syncRunningFromHost();
      restoreFocus();
      refreshPadHints();
    }, duration));
  }

  function onSessionStarted(payload) {
    if (!payload) return;
    if (matchesLaunch(handedOffLaunch, payload)) {
      if (payload.observed) forgetLaunchHandoff();
      else handedOffLaunch.sessionId = payload.sessionId;
    }
    const previous = state.running.get(payload.gameId);
    if (previous?.sessionId === payload.sessionId && previous?.startedUtc && !previous.provisional) return;
    liveRevision++;
    state.running.set(payload.gameId, payload);
    const game = findGame(payload.gameId);
    if (game) {
      game.launchCount = payload.launchCount ?? Math.max(game.launchCount || 0, 1);
      game.lastPlayedUtc = payload.startedUtc || new Date().toISOString();
    }
    const attempt = activeLaunchFor(payload);
    if (attempt) {
      clearTimeout(attempt.handoff);
      attempt.sessionId = payload.sessionId;
      showGameStarting();
    }
    pushNotice({
      icon: 'play',
      color: game?.accent || '#ffb45e',
      title: `${payload.gameName} 已启动`,
      sub: '本次会话正在计时',
      gameId: payload.gameId
    });
    refreshLive();
    if (state.overlay === 'details') populateDetails(currentGame());
    updateRail();
  }

  function onSessionPresented(payload) {
    if (!payload) return;
    if (payload.requested && !payload.scaled && payload.error) {
      const game = findGame(payload.gameId);
      pushNotice({
        icon: 'alert',
        color: game?.accent || '#ffb45e',
        title: `${payload.gameName || (game ? shortName(game) : '游戏')} 的缩放没有生效`,
        sub: payload.error,
        gameId: payload.gameId
      });
    }
    const attempt = activeLaunchFor(payload) || resumeLaunchHandoff(payload);
    if (!attempt) return;
    const running = state.running.get(payload.gameId);
    if (running?.observed || (running?.sessionId && running.sessionId !== payload.sessionId)) return;
    if (payload.windowFound && !running && !attempt.sessionId) return;
    attempt.settled = true;
    if (!payload.windowFound) {
      els.launchStatus.textContent = '暂未找到游戏窗口，请查看任务栏';
      toast(els.launchStatus.textContent, 'info');
      scheduleLaunchHandoff();
      return;
    }

    // Success is a stable surface, not the last tick of the progress bar.
    // Keep the entrance animation for fast launches; Esc/exit may cancel it.
    attempt.sessionId = payload.sessionId;
    attempt.ready = true;
    clearLaunchTimers();
    state.launchTimers.push(setTimeout(() => {
      if (state.launchAttempt !== attempt) return;
      els.launchOverlay.classList.remove('is-igniting');
      els.launchOverlay.classList.add('is-ready');
      els.launchOverlay.setAttribute('aria-label', '已启动游戏');
      els.launchRingLabel.textContent = '';
      els.launchStatus.textContent = '已启动游戏';
      els.launchSystem.textContent = '运行中';
      els.launchFootMeta.textContent = '本次会话正在计时';
      els.launchHint.textContent = window.NovaPad?.connected ? '按 Esc 或 B 返回首页' : '按 Esc 返回首页';
      audio.launchReady();
    }, Math.max(0, attempt.revealAt - performance.now())));
  }

  /** The client accepted the request but the game never appeared — normally a
      login screen or a pending update. Say so instead of blaming the path. */
  function onSessionFailed(payload) {
    if (!payload) return;
    const game = findGame(payload.gameId);
    const message = payload.error || '没有检测到游戏启动';
    if (matchesLaunch(handedOffLaunch, payload)) forgetLaunchHandoff();
    if (activeLaunchFor(payload)) showLaunchFailure(message);
    pushNotice({
      icon: 'alert',
      color: game?.accent || '#ff9d7a',
      title: `${payload.gameName || '游戏'} 没有启动`,
      sub: message,
      gameId: payload.gameId
    });
    toast(message, 'alert');
  }

  /** Reconciles the running set with the host: the session-started/ended
      pushes can be lost (WebView throttled while minimized, a missed
      dispatcher turn), and a lost end left the launcher claiming a game was
      still running forever. The host is the source of truth; onSessionEnded
      with `reconciled` skips the celebration toast for a session whose
      length we no longer know. */
  let liveRevision = 0;
  let runningSyncBusy = false;
  async function syncRunningFromHost() {
    const loading = () => state.overlay === 'launch' && !state.launchAttempt?.ready;
    if (!hasBridge || runningSyncBusy || loading()) return;
    runningSyncBusy = true;
    try {
      const revision = liveRevision;
      const data = await call('getRunning', { includeLaunchers: true });
      const rows = Array.isArray(data) ? data : data?.running;
      // An old reply must not undo a newer push. Older hosts only send sessions.
      if (liveRevision !== revision || !Array.isArray(rows) || loading()) return;
      const attempt = state.launchAttempt;
      if (attempt?.ready && !rows.some(row => row && matchesLaunch(attempt, row))) closeLaunch({ quiet: true });
      applyLauncherState(data.launchers);
      const hostIds = new Set();
      for (const row of rows) {
        const id = row && row.gameId;
        if (!id) continue;
        hostIds.add(id);
        const current = state.running.get(id);
        if (!current || current.provisional || current.sessionId !== row.sessionId) onSessionStarted(row);
      }
      let healed = false;
      for (const [id, session] of Array.from(state.running.entries())) {
        if (hostIds.has(id)) continue;
        onSessionEnded({
          gameId: id,
          gameName: session.gameName || (findGame(id) || {}).name || '',
          seconds: 0,
          crashed: false,
          reconciled: true
        });
        healed = true;
      }
      // The lost end also lost its playtime push: pull the host's numbers.
      if (healed) {
        const boot = await call('boot');
        if (boot && boot.games) applyPlaytimeUpdates(boot.games);
      }
    } catch (error) {
      // Bridge busy or shutting down; the next tick retries.
    } finally {
      runningSyncBusy = false;
    }
  }

  function onSessionEnded(payload) {
    if (!payload) return;
    const running = state.running.get(payload.gameId);
    if (running?.sessionId && payload.sessionId && running.sessionId !== payload.sessionId) return;
    if (matchesLaunch(handedOffLaunch, payload)) forgetLaunchHandoff();
    if (matchesLaunch(state.launchAttempt, payload)) closeLaunch({ quiet: true });
    liveRevision++;
    state.running.delete(payload.gameId);
    const game = findGame(payload.gameId);
    if (game) {
      game.playtimeSeconds = payload.playtimeSeconds ?? (game.playtimeSeconds + payload.seconds);
      game.lastPlayedUtc = new Date().toISOString();
    }
    const spent = formatHours(payload.seconds);
    if (!payload.reconciled) {
      pushNotice({
        icon: payload.crashed ? 'alert' : 'check',
        color: payload.crashed ? '#ff9d7a' : (game?.accent || '#7fe3c0'),
        title: `${payload.gameName} 已结束`,
        sub: payload.crashed ? `进程非正常退出 · 本次 ${spent}` : `本次游玩 ${spent}`,
        gameId: payload.gameId
      });
      if (game && state.overlay !== 'launch') {
        toast(payload.crashed
          ? `《${shortName(game)}》非正常退出 · 已记录 ${spent}`
          : `《${shortName(game)}》已结束 · 本次 ${spent}`, payload.crashed ? 'alert' : 'check');
      }
    }
    refreshLive();
    if (state.overlay === 'details') populateDetails(currentGame());
    updateRail();
  }

  /* keep "运行中" counters fresh every 30 s */
  /** Everything the 30s live refresh can change. When the launcher is idle
      this string does not move, and the refresh must not touch the DOM at
      all — a full renderLibrary() here replayed every card's entry
      animation, which read as "the launcher refreshes itself" while parked
      in the library (user report). */
  function liveSignature() {
    const parts = [state.index, state.games.length];
    for (const game of state.games) {
      parts.push(
        game.id,
        state.running.has(game.id) ? 1 : launcherOnly(game) ? 2 : 0,
        game.playtimeSeconds || 0,
        game.exists ? 1 : 0,
        game.favorite ? 1 : 0,
        game.lastPlayedUtc || '',
        game.launchCount || 0,
        // The mtime-stamped media URL changes whenever the artwork is
        // rewritten — the live patch must follow it or the card keeps the
        // old image until the next full render.
        game.coverUrl || ''
      );
    }
    return parts.join('|');
  }

  /** In-place patch of the library cards' live bits (badges / favourite /
      progress / sub line / CURRENT ring). Same content as renderLibrary's
      template — shared helpers above — but no innerHTML on the grid, so no
      image repaints and no entry-animation replay. */
  function refreshLibraryLive() {
    const featuredId = currentGame()?.id || null;
    els.libGrid.querySelectorAll('.lib-card[data-game]').forEach((card) => {
      const game = findGame(card.dataset.game);
      if (!game) return;
      const featured = game.id === featuredId;
      card.classList.toggle('is-featured', featured);
      const art = $('.lib-art img', card);
      if (art && art.getAttribute('src') !== game.coverUrl) art.src = game.coverUrl || '';
      const badges = $('.lib-badges', card);
      if (badges) badges.innerHTML = libraryBadgesHTML(game, featured);
      const fav = $('.lib-fav', card);
      if (fav) {
        fav.classList.toggle('is-on', !!game.favorite);
        fav.setAttribute('aria-pressed', String(!!game.favorite));
      }
      const progress = $('.lib-progress', card);
      if (progress) {
        progress.style.display = game.exists ? '' : 'none';
        applyTier(progress, game);
        const fill = $('i', progress);
        if (fill) fill.style.width = `${libraryProgressPct(game)}%`;
      }
      const sub = $('.lib-sub', card);
      if (sub) sub.innerHTML = librarySubHTML(game);
    });
    els.libStats.innerHTML = libraryStatsHTML();
  }

  function refreshLive() {
    if (state.overlay === 'details' && currentGame()) updateDetailProgress(currentGame());
    const signature = liveSignature();
    if (signature === state.liveSignature) return;
    state.liveSignature = signature;
    updateRail();
    if (state.view === 'library') refreshLibraryLive();
    if (state.overlay === 'details' && currentGame()) {
      updateDetailStatus(currentGame());
      updatePrimaryButton(els.detailPlay, els.detailPlayLabel, currentGame());
    }
    // Keep the underlying home page current even during the handoff or
    // while browsing the library. Returning home does not rebuild the hero.
    const game = stageGame();
    if (game && !game.hidden) renderHero(game, false);
  }

