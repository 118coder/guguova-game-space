/* ============================================================
   APP PART 01 · runtime —— 运行时地基 —— IIFE 开启、use strict、原生桥消息通道（call / 事件分发）、window.nova 引导
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

(() => {
  'use strict';

  /* ============================================================
     NOVA DESKTOP · renderer
     Real game library: native bridge to the C# host, real launching,
     real playtime. No simulated installs.
     ============================================================ */

  const bridge = window.chrome && window.chrome.webview ? window.chrome.webview : null;
  const hasBridge = !!bridge;

  /* ---------- native bridge ---------- */

  let requestSeq = 0;
  const pending = new Map();

  function finishRequest(id, result) {
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    clearTimeout(request.timer);
    request.resolve(result);
  }

  function call(method, args = {}) {
    if (!hasBridge) return Promise.resolve(null);
    const id = `r${++requestSeq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => finishRequest(id, { ok: false, error: 'native timeout' }), 60000);
      pending.set(id, { resolve, timer });
      try {
        bridge.postMessage(JSON.stringify({ id, method, args }));
      } catch (error) {
        finishRequest(id, { ok: false, error: String(error) });
      }
    });
  }

  window.nova = { call };

  if (hasBridge) {
    bridge.addEventListener('message', (event) => {
      const message = event.data;
      if (!message || typeof message !== 'object') return;
      if (message.type === 'response') {
        finishRequest(message.id, message.result);
        return;
      }
      if (message.type === 'launcher-state') {
        applyLauncherState(message.payload);
        return;
      }
      if (message.type === 'session-started') {
        onSessionStarted(message.payload);
        return;
      }
      if (message.type === 'session-ended') {
        onSessionEnded(message.payload);
        return;
      }
      if (message.type === 'playtime-synced') {
        applyPlaytimeUpdates(message.payload && message.payload.games);
        return;
      }
      if (message.type === 'drop-import') {
        onDropImport(message.payload);
        return;
      }
      if (message.type === 'session-failed') {
        onSessionFailed(message.payload);
        return;
      }
      if (message.type === 'session-presented') {
        onSessionPresented(message.payload);
        return;
      }
      if (message.type === 'steam-privilege') {
        if (state.steamRestartWaiter) {
          const resolve = state.steamRestartWaiter;
          state.steamRestartWaiter = null;
          resolve(message.payload);
        }
        refreshSteamPrivilege();
        return;
      }
      if (message.type === 'magpie-status') {
        if (message.payload) {
          toast(message.payload.ok ? '缩放引擎已启动' : (message.payload.error || '缩放引擎启动失败'),
            message.payload.ok ? 'check' : 'alert');
        }
        refreshMagpieStatus();
        return;
      }
      if (message.type === 'scaling-hotkey') {
        if (message.payload && !message.payload.ok) {
          toast(`${message.payload.label || '快捷键'} 注册失败：${message.payload.reason || '可能被占用'}`, 'alert');
        }
        return;
      }
      if (message.type === 'scaling-engine') {
        if (message.payload) {
          toast(message.payload.message || (message.payload.ok ? '缩放引擎已重启' : '缩放引擎重启失败'),
            message.payload.ok ? 'check' : 'alert');
        }
        setTimeout(refreshMagpieStatus, 600);
        return;
      }
      if (message.type === 'scaling-toggled') {
        const payload = message.payload || {};
        toast(payload.ok
          ? (payload.on ? '这款游戏：开启缩放' : '这款游戏：关闭缩放')
          : (payload.reason || '没有可以缩放的游戏'), payload.ok ? 'fullscreen' : 'alert');
        return;
      }
      if (message.type === 'activated-running') {
        // An old (pre-takeover) exe forwarded activation to this instance:
        // explain why "running the old version" shows the current one.
        const version = message.payload && message.payload.version;
        toast(`GUGUOVA v${version || '?'} 已在运行 · 要运行旧版请先从托盘退出`, 'info');
        return;
      }
      if (message.type === 'update-status') {
        onUpdateStatus(message.payload || {});
        return;
      }
      if (message.type === 'update-progress') {
        onUpdateProgress(message.payload || {});
        return;
      }
      if (message.type === 'window-state') {
        syncMaxButton(!!message.payload?.maximized);
        return;
      }
      if (message.type === 'fullscreen-state') {
        applyFullscreenState(!!message.payload?.fullscreen);
        return;
      }
      if (message.type === 'ask-close') {
        askClose();
        return;
      }
      if (message.type === 'screenshot-done') {
        // One notification channel, two possible jobs: the page-long export
        // and a share card. Only one of them can be in flight at a time.
        if (shareExportJob) finishShareExport(message.payload || {});
        else finishExport(message.payload || {});
        return;
      }
    });
  }

/* ============================================================
   APP PART 02 · state —— 全局状态 state —— 库、设置、视图、选中、live 签名等单一事实源
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     STATE
     ============================================================ */

  const state = {
    games: [],
    running: new Map(),
    launchers: new Set(), // Login windows only; never sessions or kill targets.
    settings: {
      playername: '玩家',
      avatarFile: null,
      sound: true,
      reduceMotion: false,
      styleMode: 'adaptive',
      typeSeed: 0,
      calm: false,
      closeToTray: false,
      autoBackup: true,
      unifiedSfx: false,
      librarySort: 'recent',
      // '' means "this mode's own reading order", so a mode the player never
      // flipped still behaves the way its name implies. See SORT_DEFAULT_DIR.
      librarySortDir: '',
      // Cover info tags (平台 → 类型 → 模式); 1–3.
      libraryTagCount: 3,
      // Seconds between "game process is up" and the scaling attempt. Some
      // titles must finish loading first, or the scale request is dropped.
      scaleDelaySeconds: 0,
      // fullscreen fills the monitor; factor magnifies the window by a chosen
      // multiplier using Magpie's windowed mode.
      scaleMode: 'fullscreen',
      scaleFactor: 2,
      // 'f:2' / 'r:1920x1080' / 'f:custom' / 'r:custom' — how the player
      // picked the size in the home scaling sheet. Magpie itself only takes a
      // multiplier, so a target resolution is converted into ScaleFactor
      // against the window size below.
      scaleSizePreset: 'f:2',
      scaleWindowW: 1280,
      scaleWindowH: 720,
      // '' = follow whatever algorithm Magpie is currently set to.
      scaleAlgorithm: '',
      minimizeOnLaunch: true,
      // Minutes before a stuck game launcher may be force-closed.
      launcherKillTimeoutMinutes: 30,
      scalingEngine: 'auto',
      magpiePath: null,
      scalingHotkey: 3137,
      autoStartEngine: false
    },
    userName: '',
    avatarStamp: 0,
    stats: null,
    storage: null,
    system: null,
    startup: null,
    startupFullscreen: false,
    steamPrivilege: null,
    steamPrivilegeMuted: false,
    steamRestartWaiter: null,
    magpie: null,
    engineOptions: null,
    fullscreen: false,
    developerMode: false,
    developerModeEnv: false,
    index: 0,
    overlay: null,
    libFilter: 'all',
    libQuery: '',
    libGenre: '',
    // What the empty state's single button does: 'add' | 'clear' | 'show-hidden'.
    libEmptyAction: 'clear',
    lastFocus: null,
    toastTimer: null,
    launchTimers: [],
    // Identifies the visible attempt, not the lifetime of the game or login window.
    launchAttempt: null,
    manageOpen: false,
    manageCollapsed: false,
    liveSignature: '',
    forceKill: { active: false, raf: 0, suppressClick: false },
    manageConfirming: false,
    manageConfirmTimer: null,
    removeArmed: false,
    removeTimer: null,
    wheelLock: 0,
    hoverTimer: null,
    padIndex: null,
    padWelcome: false,
    libPadIndex: 0,
    scanning: false,
    scan: null,
    scanQuery: '',
    firstRun: false,
    importFirstRun: false,
    importMode: 'auto',
    importSummary: null,
    theme: 'nova',
    menuOpen: false,
    view: 'home',
    layout: 'row',
    editorMode: 'create',
    editorId: null,
    editorManifest: null,
    editorFraming: { x: 50, y: 45, zoom: 1 },
    appearanceEditing: false,
    hotkeyRecording: false,
    appearanceFraming: null,
    appearanceFramingGame: null,
    appearanceSaveTimers: new Map(),
    dataFolder: '',
    backupsFolder: '',
    version: '1.5.3',
    /* Update flow. Every host status message carries the run it belongs to
       (`seq`), so a slow check can never overwrite the result of a newer one;
       `0` means "nothing seen yet". */
    update: { phase: 'idle' },
    updateSeq: 0,
    updateDownloadSeq: 0,
    /* Which version already got a 通知, so the daily check cannot stack the
       same「检测到新版本」notice on every focus. */
    updateNotice: ''
  };

  const notices = [];
  let noticeSeq = 0;

/* ============================================================
   APP PART 03 · dom —— DOM 引用缓存 els —— 一次性集中 querySelector，全站复用
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     DOM
     ============================================================ */

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const els = {
    app: $('#app'),
    sceneStack: $('#sceneStack'),
    clockTime: $('#clockTime'),
    clockDate: $('#clockDate'),
    brandBtn: $('#brandBtn'),
    addBtn: $('#addBtn'),
    searchBtn: $('#searchBtn'),
    notifBtn: $('#notifBtn'),
    bellDot: $('#bellDot'),
    profileBtn: $('#profileBtn'),
    avatarLetter: $('#avatarLetter'),
    avatarLarge: $('#avatarLarge'),
    profileName: $('#profileName'),
    profileStatus: $('#profileStatus'),
    notifPanel: $('#notifPanel'),
    profileMenu: $('#profileMenu'),
    notifList: $('#notifList'),
    notifFootText: $('#notifFootText'),
    markReadBtn: $('#markReadBtn'),
    appearanceRow: $('#appearanceRow'),
    appearanceModeLabel: $('#appearanceModeLabel'),
    soundRow: $('#soundRow'),
    soundSwitch: $('#soundSwitch'),
    fullscreenRow: $('#fullscreenRow'),
    fullscreenLabel: $('#fullscreenLabel'),
    sleepRow: $('#sleepRow'),
    quitRow: $('#quitRow'),
    inputStatus: $('#inputStatus'),
    dataFolderBtn: $('#dataFolderBtn'),
    minBtn: $('#minBtn'),
    maxBtn: $('#maxBtn'),
    closeBtn: $('#closeBtn'),
    heroInner: $('#heroInner'),
    kickerLabel: $('#kickerLabel'),
    kickerDim: $('#kickerDim'),
    gameLogo: $('#gameLogo'),
    gameTagline: $('#gameTagline'),
    metaRow: $('#metaRow'),
    playBtn: $('#playBtn'),
    playLabel: $('#playLabel'),
    detailBtn: $('#detailBtn'),
    homeEngineBtn: $('#homeEngineBtn'),
    homeScaleRow: $('#homeScaleRow'),
    homeScaleSwitch: $('#homeScaleSwitch'),
    homeScaleHint: $('#homeScaleHint'),
    progressLabel: $('#progressLabel'),
    progressPct: $('#progressPct'),
    progressFill: $('#progressFill'),
    progressSub: $('#progressSub'),
    progressSubIcon: $('#progressSubIcon'),
    questCard: $('#questCard'),
    questKicker: $('#questKicker'),
    questTitle: $('#questTitle'),
    questDesc: $('#questDesc'),
    questPct: $('#questPct'),
    questMeta: $('#questMeta'),
    questFill: $('#questFill'),
    dockCount: $('#dockCount'),
    allBtn: $('#allBtn'),
    rail: $('#rail'),
    railEmpty: $('#railEmpty'),
    railAddCard: $('#railAddCard'),
    detailsOverlay: $('#detailsOverlay'),
    detailsClose: $('#detailsClose'),
    detailArt: $('#detailArt'),
    detailStatus: $('#detailStatus'),
    detailStatusText: $('#detailStatusText'),
    detailLogo: $('#detailLogo'),
    detailZh: $('#detailZh'),
    detailTitle: $('#detailTitle'),
    detailTagline: $('#detailTagline'),
    detailMeta: $('#detailMeta'),
    detailDesc: $('#detailDesc'),
    dProgressLabel: $('#dProgressLabel'),
    dProgressPct: $('#dProgressPct'),
    dProgressFill: $('#dProgressFill'),
    dProgressSub: $('#dProgressSub'),
    detailStats: $('#detailStats'),
    detailPath: $('#detailPath'),
    revealBtn: $('#revealBtn'),
    detailPlay: $('#detailPlay'),
    detailPlayLabel: $('#detailPlayLabel'),
    detailFav: $('#detailFav'),
    detailManage: $('#detailManage'),
    detailManageLabel: $('#detailManageLabel'),
    managePanel: $('#managePanel'),
    manageToggle: $('#manageToggle'),
    manageBody: $('#manageBody'),
    manageClose: $('#manageClose'),
    manageStats: $('#manageStats'),
    manageSteam: $('#manageSteam'),
    manageSteamTitle: $('#manageSteamTitle'),
    manageModeAuto: $('#manageModeAuto'),
    manageModeClient: $('#manageModeClient'),
    manageModeDirect: $('#manageModeDirect'),
    manageSteamState: $('#manageSteamState'),
    manageSteamNote: $('#manageSteamNote'),
    manageSteamModes: $('#manageSteamModes'),
    editRow: $('#editRow'),
    refreshArtRow: $('#refreshArtRow'),
    resetArtRow: $('#resetArtRow'),
    manageHiddenRow: $('#manageHiddenRow'),
    manageHiddenSwitch: $('#manageHiddenSwitch'),
    manageHiddenHint: $('#manageHiddenHint'),
    removeGameBtn: $('#removeGameBtn'),
    manageDoneBtn: $('#manageDoneBtn'),
    libraryOverlay: $('#libraryOverlay'),
    libBack: $('#libBack'),
    libSearch: $('#libSearch'),
    libStats: $('#libStats'),
    libFilters: $('#libFilters'),
    libGrid: $('#libGrid'),
    libEmpty: $('#libEmpty'),
    libEmptyTitle: $('#libEmptyTitle'),
    libEmptyText: $('#libEmptyText'),
    clearFilters: $('#clearFilters'),
    libAdd: $('#libAdd'),
    appearanceOverlay: $('#appearanceOverlay'),
    appearanceClose: $('#appearanceClose'),
    appearanceOptions: $('#appearanceOptions'),
    appearanceBg: $('#appearanceBg'),
    appearanceImage: $('#appearanceImage'),
    appearanceCrop: $('#appearanceCrop'),
    appearanceCropWindow: $('#appearanceCropWindow'),
    appearanceCropImg: $('#appearanceCropImg'),
    appearancePreview: $('.appearance-preview'),
    appearanceEditBtn: $('#appearanceEditBtn'),
    appearanceFraming: $('#appearanceFraming'),
    appearanceFramingValue: $('#appearanceFramingValue'),
    appearanceZoomLabel: $('#appearanceZoomLabel'),
    appearanceFramingDone: $('#appearanceFramingDone'),
    appearanceLogo: $('#appearanceLogo'),
    appearanceTagline: $('#appearanceTagline'),
    appearanceIndex: $('#appearanceIndex'),
    appearanceCta: $('#appearanceCta'),
    appearanceCtaLabel: $('#appearanceCtaLabel'),
    appearanceCtaNote: $('#appearanceCtaNote'),
    appearanceProgressFill: $('#appearanceProgressFill'),
    appearanceProgressPct: $('#appearanceProgressPct'),
    appearanceSwitcher: $('#appearanceSwitcher'),
    styleChoices: $('#styleChoices'),
    styleModeTag: $('#styleModeTag'),
    appearanceGameName: $('#appearanceGameName'),
    appearancePalette: $('#appearancePalette'),
    appearanceDataPath: $('#appearanceDataPath'),
    adaptivePreviewCta: $('#adaptivePreviewCta'),
    systemPreviewCta: $('#systemPreviewCta'),
    adaptiveChoiceLogo: $('#adaptiveChoiceLogo'),
    systemChoiceLogo: $('#systemChoiceLogo'),
    typeRecipeName: $('#typeRecipeName'),
    typeRecipeSpec: $('#typeRecipeSpec'),
    typeSeedLabel: $('#typeSeedLabel'),
    typeShuffleBtn: $('#typeShuffleBtn'),
    typeShuffleLabel: $('#typeShuffleLabel'),
    typeDna: $('#typeDna'),
    appearanceSoundRow: $('#appearanceSoundRow'),
    appearanceSoundSwitch: $('#appearanceSoundSwitch'),
    appearanceMotionRow: $('#appearanceMotionRow'),
    appearanceMotionSwitch: $('#appearanceMotionSwitch'),
    appearanceCalmRow: $('#appearanceCalmRow'),
    appearanceCalmSwitch: $('#appearanceCalmSwitch'),
    calmRow: $('#calmRow'),
    calmSwitch: $('#calmSwitch'),
    launchRing: $('#launchRing'),
    launchRingLabel: $('#launchRingLabel'),
    launchSteps: $('#launchSteps'),
    launchSystem: $('#launchSystem'),
    appearanceFullscreenRow: $('#appearanceFullscreenRow'),
    openDataRow: $('#openDataRow'),
    editorOverlay: $('#editorOverlay'),
    editorTitle: $('#editorTitle'),
    editorMode: $('#editorMode'),
    editorClose: $('#editorClose'),
    editorPreview: $('#editorPreview'),
    editorPreviewImg: $('#editorPreviewImg'),
    editorFraming: $('#editorFraming'),
    framingZoom: $('#framingZoom'),
    editorLogo: $('#editorLogo'),
    editorPreviewHint: $('#editorPreviewHint'),
    editorSwatches: $('#editorSwatches'),
    editorError: $('#editorError'),
    editorCancel: $('#editorCancel'),
    editorSave: $('#editorSave'),
    editorSaveLabel: $('#editorSaveLabel'),
    editorDelete: $('#editorDelete'),
    fExe: $('#fExe'),
    fPickExe: $('#fPickExe'),
    fExe2: $('#fExe2'),
    fPickExe2: $('#fPickExe2'),
    fLauncher: $('#fLauncher'),
    fPickLauncher: $('#fPickLauncher'),
    fGenrePick: $('#fGenrePick'),
    fName: $('#fName'),
    fZh: $('#fZh'),
    fGenre: $('#fGenre'),
    fLogo: $('#fLogo'),
    fTagline: $('#fTagline'),
    fImage: $('#fImage'),
    dossierText: $('#dossierText'),
    dossierImport: $('#dossierImport'),
    dossierExport: $('#dossierExport'),
    fPickImage: $('#fPickImage'),
    fArgs: $('#fArgs'),
    fWorkDir: $('#fWorkDir'),
    fDesc: $('#fDesc'),
    fAge: $('#fAge'),
    fMode: $('#fMode'),
    fTypeRecipe: $('#fTypeRecipe'),
    importOverlay: $('#importOverlay'),
    importKicker: $('#importKicker'),
    importTitle: $('#importTitle'),
    importSub: $('#importSub'),
    importDetected: $('#importDetected'),
    importChoices: $('#importChoices'),
    importAuto: $('#importAuto'),
    importManual: $('#importManual'),
    importAutoTag: $('#importAutoTag'),
    importNote: $('#importNote'),
    importLater: $('#importLater'),
    importGo: $('#importGo'),
    importClose: $('#importClose'),
    scannerOverlay: $('#scannerOverlay'),
    scannerClose: $('#scannerClose'),
    scannerSub: $('#scannerSub'),
    scannerStatus: $('#scannerStatus'),
    scannerStatusText: $('#scannerStatusText'),
    scannerSpinner: $('#scannerSpinner'),
    scannerList: $('#scannerList'),
    scannerRescan: $('#scannerRescan'),
    scannerManual: $('#scannerManual'),
    scannerImport: $('#scannerImport'),
    scanBulk: $('#scanBulk'),
    scannerSearchRow: $('#scannerSearchRow'),
    scannerSearch: $('#scannerSearch'),
    detailSessions: $('#detailSessions'),
    settingsIdleRow: $('#settingsIdleRow'),
    settingsIdleSwitch: $('#settingsIdleSwitch'),
    scanSelectAll: $('#scanSelectAll'),
    scanSelectAllLabel: $('#scanSelectAllLabel'),
    scanBulkCount: $('#scanBulkCount'),
    scannerImportLabel: $('#scannerImportLabel'),
    launchOverlay: $('#launchOverlay'),
    launchArt: $('#launchArt'),
    launchLogo: $('#launchLogo'),
    launchKicker: $('#launchKicker'),
    launchZh: $('#launchZh'),
    launchStatus: $('#launchStatus'),
    launchHint: $('#launchHint'),
    launchFootMeta: $('#launchFootMeta'),
    sleepOverlay: $('#sleepOverlay'),
    sleepTime: $('#sleepTime'),
    sleepDate: $('#sleepDate'),
    toast: $('#toast'),
    toastText: $('#toastText'),
    toastAction: $('#toastAction'),
    fullscreenPill: $('#fullscreenPill'),
    themeGrid: $('#themeGrid'),
    themeCountTag: $('#themeCountTag'),
    themeToggle: $('#themeToggle'),
    themeToggleLabel: $('#themeToggleLabel'),
    themeRefresh: $('#themeRefresh'),
    themeFolder: $('#themeFolder'),
    themeCurtain: $('#themeCurtain'),
    themeCurtainName: $('#themeCurtainName'),
    profileVersion: $('#profileVersion'),
    settingsRow: $('#settingsRow'),
    libSort: $('#libSort'),
    libSortDir: $('#libSortDir'),
    libGenre: $('#libGenre'),
    shotBtn: $('#shotBtn'),
    shareOverlay: $('#shareOverlay'),
    shareClose: $('#shareClose'),
    shareChoices: $('#shareChoices'),
    shareStage: $('#shareStage'),
    shareMount: $('#shareMount'),
    shareExport: $('#shareExport'),
    shareLongPage: $('#shareLongPage'),
    shareSubtitle: $('#shareSubtitle'),
    shareExportStage: $('#shareExportStage'),
    shareFraming: $('#shareFraming'),
    shareZoomValue: $('#shareZoomValue'),
    shareSaveState: $('#shareSaveState'),
    shareFrameReset: $('#shareFrameReset'),
    shareExportLabel: $('#shareExportLabel'),
    shareTint: $('#shareTint'),
    shareTintSwitch: $('#shareTintSwitch'),
    settingsPlayerName: $('#settingsPlayerName'),
    settingsSaveName: $('#settingsSaveName'),
    settingsUseSystemName: $('#settingsUseSystemName'),
    settingsOsUser: $('#settingsOsUser'),
    settingsUserTag: $('#settingsUserTag'),
    settingsTrayRow: $('#settingsTrayRow'),
    settingsTraySwitch: $('#settingsTraySwitch'),
    settingsAutoBackupRow: $('#settingsAutoBackupRow'),
    settingsAutoBackupSwitch: $('#settingsAutoBackupSwitch'),
    settingsUnifiedSfxRow: $('#settingsUnifiedSfxRow'),
    settingsUnifiedSfxSwitch: $('#settingsUnifiedSfxSwitch'),
    settingsStartupRow: $('#settingsStartupRow'),
    settingsStartupSwitch: $('#settingsStartupSwitch'),
    settingsMinimizeRow: $('#settingsMinimizeRow'),
    settingsMinimizeSwitch: $('#settingsMinimizeSwitch'),
    settingsLauncherTimeout: $('#settingsLauncherTimeout'),
    settingsStartupFullscreenRow: $('#settingsStartupFullscreenRow'),
    settingsStartupFullscreenSwitch: $('#settingsStartupFullscreenSwitch'),
    settingsStartupHint: $('#settingsStartupHint'),
    engineEngine: $('#engineEngine'),
    settingsHotkeyRow: $('#settingsHotkeyRow'),
    settingsHotkeyLabel: $('#settingsHotkeyLabel'),
    settingsHotkeyHint: $('#settingsHotkeyHint'),
    settingsAutoEngineRow: $('#settingsAutoEngineRow'),
    settingsAutoEngineSwitch: $('#settingsAutoEngineSwitch'),
    settingsMagpieNote: $('#settingsMagpieNote'),
    settingsMagpieActions: $('#settingsMagpieActions'),
    settingsMagpieStart: $('#settingsMagpieStart'),
    settingsMagpieRestart: $('#settingsMagpieRestart'),
    settingsMagpiePick: $('#settingsMagpiePick'),
    settingsScaleSetupRow: $('#settingsScaleSetupRow'),
    settingsScaleSetupHint: $('#settingsScaleSetupHint'),
    engineOverlay: $('#engineOverlay'),
    engineScaleRow: $('#engineScaleRow'),
    engineScaleCheck: $('#engineScaleCheck'),
    engineScaleHint: $('#engineScaleHint'),
    engineClose: $('#engineClose'),
    engineDone: $('#engineDone'),
    engineSubtitle: $('#engineSubtitle'),
    engineScaleTabs: $('#engineScaleTabs'),
    engineScaleModeNote: $('#engineScaleModeNote'),
    engineScaleSizeRow: $('#engineScaleSizeRow'),
    engineScaleSize: $('#engineScaleSize'),
    engineScaleSizeNote: $('#engineScaleSizeNote'),
    engineScaleWindowRow: $('#engineScaleWindowRow'),
    engineScaleWinW: $('#engineScaleWinW'),
    engineScaleWinH: $('#engineScaleWinH'),
    engineScaleCustomRow: $('#engineScaleCustomRow'),
    engineScaleCustomLabel: $('#engineScaleCustomLabel'),
    engineScaleCustomFactor: $('#engineScaleCustomFactor'),
    engineScaleCustomW: $('#engineScaleCustomW'),
    engineScaleCustomH: $('#engineScaleCustomH'),
    engineScaleCustomTimes: $('#engineScaleCustomTimes'),
    engineScaleCustomHint: $('#engineScaleCustomHint'),
    engineScaleAlgorithm: $('#engineScaleAlgorithm'),
    engineScaleAlgorithmNote: $('#engineScaleAlgorithmNote'),
    engineScaleDelay: $('#engineScaleDelay'),
    engineAdvanced: $('#engineAdvanced'),
    engineModeNote: $('#engineModeNote'),
    engineModeList: $('#engineModeList'),
    engineAutoRow: $('#engineAutoRow'),
    engineAutoSwitch: $('#engineAutoSwitch'),
    engineCapture: $('#engineCapture'),
    engineCursor: $('#engineCursor'),
    engineFrameRate: $('#engineFrameRate'),
    engine3dRow: $('#engine3dRow'),
    engine3dSwitch: $('#engine3dSwitch'),
    engineNote: $('#engineNote'),
    engineSave: $('#engineSave'),
    engineReset: $('#engineReset'),
    engineOpenFull: $('#engineOpenFull'),
    settingsSteamPrivilege: $('#settingsSteamPrivilege'),
    settingsSteamPrivilegeTag: $('#settingsSteamPrivilegeTag'),
    settingsSteamPrivilegeNote: $('#settingsSteamPrivilegeNote'),
    settingsSteamFix: $('#settingsSteamFix'),
    detailScaleRow: $('#detailScaleRow'),
    detailScaleSwitch: $('#detailScaleSwitch'),
    detailScaleHint: $('#detailScaleHint'),
    settingsFullscreenRow: $('#settingsFullscreenRow'),
    settingsExport: $('#settingsExport'),
    settingsImport: $('#settingsImport'),
    settingsCsv: $('#settingsCsv'),
    settingsSyncPlaytime: $('#settingsSyncPlaytime'),
    settingsOpenData: $('#settingsOpenData'),
    settingsOpenBackups: $('#settingsOpenBackups'),
    settingsExportLog: $('#settingsExportLog'),
    settingsOpenLogFolder: $('#settingsOpenLogFolder'),
    settingsUpdateBlock: $('#settingsUpdateBlock'),
    settingsDiagnosticsBlock: $('#settingsDiagnosticsBlock'),
    updateButtons: $('#settingsUpdateBlock .update-buttons'),
    settingsTier: $('#settingsTier'),
    settingsTagCount: $('#settingsTagCount'),
    settingsTierTag: $('#settingsTierTag'),
    settingsSystemStats: $('#settingsSystemStats'),
    settingsSystemNote: $('#settingsSystemNote'),
    settingsDevNote: $('#settingsDevNote'),
    settingsStorageStats: $('#settingsStorageStats'),
    settingsPlayStats: $('#settingsPlayStats'),
    settingsSessions: $('#settingsSessions'),
    settingsSessionTag: $('#settingsSessionTag'),
    settingsVersion: $('#settingsVersion'),
    updateCheckBtn: $('#updateCheckBtn'),
    updateDownloadBtn: $('#updateDownloadBtn'),
    updateApplyBtn: $('#updateApplyBtn'),
    updateFolderBtn: $('#updateFolderBtn'),
    updateState: $('#updateState'),
    updateProgress: $('#updateProgress'),
    updateProgressFill: $('#updateProgressFill'),
    updateProgressPct: $('#updateProgressPct'),
    updateNote: $('#updateNote'),
    updateAutoRow: $('#updateAutoRow'),
    updateAutoSwitch: $('#updateAutoSwitch'),
    settingsAvatar: $('#settingsAvatar'),
    settingsAvatarButton: $('#settingsAvatarButton'),
    settingsAvatarImg: $('#settingsAvatarImg'),
    settingsChangeAvatar: $('#settingsChangeAvatar'),
    settingsClearAvatar: $('#settingsClearAvatar'),
    settingsHeroName: $('#settingsHeroName'),
    settingsHeroAccount: $('#settingsHeroAccount'),
    settingsHeroTier: $('#settingsHeroTier'),
    settingsHeroVersion: $('#settingsHeroVersion'),
    settingsFootPath: $('#settingsFootPath'),
    settingsBackupNote: $('#settingsBackupNote'),
    contextMenu: $('#contextMenu'),
    themeTip: $('#themeTip'),
    homeView: $('#homeView'),
    layoutBtn: $('#layoutBtn')
  };

/* ============================================================
   APP PART 04 · type —— 字标导演 TYPE DIRECTOR —— 按封面/主题解算标题字标方案
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     TYPE DIRECTOR
     Same constrained recipe system as the concept, but DNA now comes
     from the real cover analysis (accent luminance/sat proxy).
     ============================================================ */

  const RECIPE_ZH = {
    gilded: '描金衬线',
    poster: '海报窄体',
    grotesk: '现代无衬线',
    inscription: '石刻宽体',
    boutique: '精品衬线',
    monolith: '极简无衬线',
    kinetic: '动感斜体',
    outline: '描边窄体'
  };

  const TYPE_RECIPES = [
    { id: 'gilded', label: 'GILDED SERIF', family: '思源宋体', detail: 'Italic · 600 · Optical gradient', profile: { luma: .31, sat: .62, warmth: .66, edge: .09 } },
    { id: 'poster', label: 'POSTER CONDENSED', family: '思源黑体', detail: 'Condensed · Offset impression', displayCase: 'upper', profile: { luma: .28, sat: .42, warmth: .53, edge: .15 } },
    { id: 'grotesk', label: 'NEO GROTESK', family: '思源黑体', detail: 'Bold · Cool gradient', profile: { luma: .62, sat: .36, warmth: .44, edge: .12 } },
    { id: 'inscription', label: 'INSCRIPTION', family: '思源宋体', detail: 'Wide caps · Metallic gradient', profile: { luma: .21, sat: .47, warmth: .48, edge: .07 } },
    { id: 'boutique', label: 'BOUTIQUE SERIF', family: '思源宋体', detail: 'Italic · Title case · Soft light', displayCase: 'title', profile: { luma: .48, sat: .62, warmth: .72, edge: .11 } },
    { id: 'monolith', label: 'MONOLITH', family: '思源黑体', detail: 'Light · Wide tracking · No fill effects', profile: { luma: .09, sat: .16, warmth: .50, edge: .03 } },
    { id: 'kinetic', label: 'KINETIC DISPLAY', family: '思源黑体', detail: 'Bold italic · Chromatic gradient', profile: { luma: .49, sat: .48, warmth: .45, edge: .17 } },
    { id: 'outline', label: 'OUTLINE', family: '思源黑体', detail: 'Condensed · Stroke + offset', displayCase: 'upper', profile: { luma: .35, sat: .40, warmth: .55, edge: .12 } }
  ];

  const LOGO_VARS = [
    '--logo-light', '--logo-accent', '--logo-accent-2', '--logo-dark',
    '--logo-angle', '--logo-offset-dir', '--logo-track', '--logo-fit'
  ];

  const TYPE_TRACKS = { gilded: -.018, poster: .032, grotesk: .005, inscription: .16, boutique: -.015, monolith: .155, kinetic: -.025, outline: .038 };

  function seededUnit(key) {
    let hash = 2166136261 >>> 0;
    for (let i = 0; i < key.length; i += 1) {
      hash ^= key.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    hash ^= hash >>> 13;
    hash = Math.imul(hash, 0x5bd1e995);
    hash ^= hash >>> 15;
    return (hash >>> 0) / 4294967296;
  }

  function parseHex(hex) {
    const value = String(hex || '').replace('#', '');
    if (value.length !== 6) return { r: 255, g: 255, b: 255 };
    return { r: parseInt(value.slice(0, 2), 16), g: parseInt(value.slice(2, 4), 16), b: parseInt(value.slice(4, 6), 16) };
  }

  function luminanceOf(hex) {
    const { r, g, b } = parseHex(hex);
    return (.2126 * r + .7152 * g + .0722 * b) / 255;
  }

  function toHex(rgb) {
    const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
    return `#${[rgb.r, rgb.g, rgb.b].map((v) => clamp(v).toString(16).padStart(2, '0')).join('')}`;
  }

  function mixHex(a, b, amount) {
    const first = parseHex(a);
    const second = parseHex(b);
    return toHex({
      r: first.r + (second.r - first.r) * amount,
      g: first.g + (second.g - first.g) * amount,
      b: first.b + (second.b - first.b) * amount
    });
  }

  function lighten(hex, amount) { return mixHex(hex, '#ffffff', amount); }
  function darken(hex, amount) { return mixHex(hex, '#050609', amount); }

  /* WCAG relative luminance. `luminanceOf` above is a cheap 0–1 average used to
     match title recipes; contrast math needs the gamma-corrected version. */
  function wcagLuminance(rgb) {
    const channel = (value) => {
      const c = Math.max(0, Math.min(255, value)) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
  }

  function contrastRatio(a, b) {
    const first = wcagLuminance(typeof a === 'string' ? parseHex(a) : a);
    const second = wcagLuminance(typeof b === 'string' ? parseHex(b) : b);
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
  }

  /**
   * The readable version of a cover-sampled accent on nova's carbon page.
   * Small labels (kickers, framing values, platform chips) paint with
   * --accent-text, and the accent comes from the cover: a dark cover put them
   * at 2:1. Lift toward white, hue intact, until 12px text clears AA.
   */
  function readableAccentText(hex, backdrop, target = 4.6) {
    let current = hex;
    for (let step = 0; step < 24 && contrastRatio(current, backdrop || '#0a0c11') < target; step += 1) {
      current = lighten(current, 0.12);
    }
    return current;
  }

  /**
   * Text colour to place *on* a filled accent surface.
   * --accent is a fill colour sampled from the cover, so it can be any
   * luminance; a fixed ink (#0b0d11) was 2.08:1 on a dark blue cover. Pick
   * whichever of ink/white wins against the actual fill instead.
   */
  function readableOn(hex) {
    const dark = '#0b0d11';
    const light = '#ffffff';
    const a = contrastRatio(dark, hex);
    const b = contrastRatio(light, hex);
    return a >= b ? dark : light;
  }

  /**
   * A solid plate + text pair that is guaranteed to clear AA.
   *
   * Covers pass through a narrow mid-tone band (luma ≈ 0.18–0.21) where
   * neither ink nor white reaches 4.5:1 — CrossCode's #8c7142 measured
   * 4.22 with ink and 4.4 with white. The plate is therefore nudged toward
   * whichever side already reads better, one step at a time, until the
   * winning text clears the threshold. For every accent outside the band
   * the plate comes back untouched.
   */
  function solveSolidPair(plateHex) {
    let plate = plateHex;
    for (let step = 0; step < 24; step += 1) {
      const fg = readableOn(plate);
      if (contrastRatio(fg, plate) >= 4.5) return { plate, fg };
      const whiteWins = contrastRatio('#ffffff', plate) >= contrastRatio('#0b0d11', plate);
      plate = whiteWins ? lighten(plate, .08) : darken(plate, .08);
    }
    return { plate, fg: readableOn(plate) };
  }

  function dnaFor(game) {
    const dna = game && game.dna ? game.dna : null;
    return {
      luma: clamp01(dna ? dna.luma : luminanceOf(game ? game.accent : '#ffb45e')),
      sat: clamp01(dna ? dna.sat : .5),
      warmth: clamp01(dna ? dna.warmth : .5),
      edge: clamp01(dna ? dna.edge : .1)
    };
  }

  const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

  function recipeDistance(game, recipe) {
    const dna = dnaFor(game);
    const p = recipe.profile;
    return Math.abs(dna.luma - p.luma) + Math.abs(dna.sat - p.sat) + Math.abs(dna.warmth - p.warmth) * 1.1 + Math.abs(dna.edge - p.edge) * 2.2;
  }

  let typeMapCache = { seed: null, size: -1, map: null };

  function buildTypeMap(seed) {
    const pairs = [];
    state.games.forEach((game) => {
      TYPE_RECIPES.forEach((recipe) => {
        const jitter = seededUnit(`${game.id}|${recipe.id}|${seed}`) * .09;
        pairs.push({ gameId: game.id, recipeId: recipe.id, score: recipeDistance(game, recipe) + jitter });
      });
    });
    pairs.sort((a, b) => a.score - b.score);

    const assignment = {};
    const used = new Set();
    pairs.forEach((pair) => {
      if (assignment[pair.gameId] || used.has(pair.recipeId)) return;
      assignment[pair.gameId] = pair.recipeId;
      used.add(pair.recipeId);
    });

    if (seed > 0 && state.games.length > 1) {
      const ids = state.games.map((game) => game.id);
      const candidates = [];
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          const first = ids[i];
          const second = ids[j];
          const firstRecipe = assignment[first];
          const secondRecipe = assignment[second];
          if (!firstRecipe || !secondRecipe || firstRecipe === secondRecipe) continue;
          const firstGame = findGame(first);
          const secondGame = findGame(second);
          if (!firstGame || !secondGame) continue;
          const r1 = TYPE_RECIPES.find((r) => r.id === firstRecipe);
          const r2 = TYPE_RECIPES.find((r) => r.id === secondRecipe);
          if (!r1 || !r2) continue;
          const now = recipeDistance(firstGame, r1) + recipeDistance(secondGame, r2);
          const swapped = recipeDistance(firstGame, r2) + recipeDistance(secondGame, r1);
          const delta = swapped - now;
          if (delta > .5) continue;
          candidates.push({ first, second, score: delta + seededUnit(`remix|${seed}|${first}|${second}`) * .05 });
        }
      }
      candidates.sort((a, b) => a.score - b.score);
      if (candidates.length) {
        const pool = candidates.slice(0, Math.min(10, candidates.length));
        const pick = pool[Math.floor(seededUnit(`remix-pick|${seed}`) * pool.length)];
        const firstRecipe = assignment[pick.first];
        assignment[pick.first] = assignment[pick.second];
        assignment[pick.second] = firstRecipe;
      }
    }
    return assignment;
  }

  function getTypeMap() {
    if (typeMapCache.seed !== state.settings.typeSeed || typeMapCache.size !== state.games.length || !typeMapCache.map) {
      typeMapCache = { seed: state.settings.typeSeed, size: state.games.length, map: buildTypeMap(state.settings.typeSeed) };
    }
    return typeMapCache.map;
  }

  function recipeFor(game) {
    // A per-game override lets the player choose the title face directly
    // from the editor; empty means the cover director decides.
    if (game && game.typeRecipe) {
      const chosen = TYPE_RECIPES.find((recipe) => recipe.id === game.typeRecipe);
      if (chosen) return chosen;
    }
    const map = getTypeMap();
    return TYPE_RECIPES.find((recipe) => recipe.id === map[game.id]) || TYPE_RECIPES[0];
  }

  function logoPaletteFor(game) {
    const colors = (game.colors || []).slice().sort((a, b) => luminanceOf(b) - luminanceOf(a));
    return {
      light: colors[0] || '#f5f2ea',
      dark: colors[colors.length - 1] || '#08090c',
      accent: game.accent || '#ffb45e',
      accent2: game.accent2 || '#ff6b79'
    };
  }

  function toTitleCase(value) {
    return String(value).toLowerCase().replace(/(^|[\s-])([a-z])/g, (match, prefix, letter) => prefix + letter.toUpperCase());
  }

  function applyTypeVariables(element, game, recipe) {
    const palette = logoPaletteFor(game);
    const seed = state.settings.typeSeed;
    const baseTrack = TYPE_TRACKS[recipe.id] || 0;
    const jitter = (seededUnit(`${game.id}|${recipe.id}|${seed}|track`) - .5) * .012;
    const angle = [96, 112, 136, 154, 172][Math.floor(seededUnit(`${game.id}|${recipe.id}|${seed}|angle`) * 5)];
    const direction = seededUnit(`${game.id}|${recipe.id}|${seed}|offset`) > .5 ? 1 : -1;
    element.style.setProperty('--logo-light', palette.light);
    element.style.setProperty('--logo-dark', palette.dark);
    element.style.setProperty('--logo-accent', palette.accent);
    element.style.setProperty('--logo-accent-2', palette.accent2);
    element.style.setProperty('--logo-angle', `${angle}deg`);
    element.style.setProperty('--logo-offset-dir', String(direction));
    element.style.setProperty('--logo-track', `${(baseTrack + jitter).toFixed(4)}em`);
  }

  // Width the title actually has to fit into, and the width it actually wants.
  // Both are measured on the *content* box: a theme may reserve a gutter for a
  // badge with padding, and that gutter must not be handed back to the text.
  function logoMetrics(element) {
    const style = getComputedStyle(element);
    const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const marginX = (parseFloat(style.marginLeft) || 0) + (parseFloat(style.marginRight) || 0);
    const range = document.createRange();
    range.selectNodeContents(element);
    const rect = range.getBoundingClientRect();
    // The logo is often width:fit-content, so its own clientWidth shrinks with
    // the font size. Measure the stable text column (the parent) instead;
    // otherwise every shrink changes "available" too and the fit oscillates.
    const parent = element.parentElement;
    let available;
    if (parent) {
      const parentStyle = getComputedStyle(parent);
      available = parent.clientWidth
        - (parseFloat(parentStyle.paddingLeft) || 0)
        - (parseFloat(parentStyle.paddingRight) || 0)
        - marginX;
    } else {
      available = element.clientWidth - padX;
    }
    // A rect is empty for an empty element, so keep the box as a floor.
    const required = Math.max(rect.width, 1);
    return { available: Math.max(0, available), required };
  }

  // Converge synchronously first: the ratio drives font-size, so leaving the
  // first pass to requestAnimationFrame paints an oversized title for a frame
  // or two on every theme switch and view change. Then keep re-measuring across
  // a few frames, because web fonts, theme CSS and the intro swap all land
  // after the first paint and would invalidate a one-shot measurement.
  function fitLogo(element, options = {}) {
    if (!element || !element.isConnected) return;
    if (!options.keep) element.style.removeProperty('--logo-fit');

    // Returns true once the title fits the content box. Side bearings and the
    // .985 safety factor make the correction slightly sub-linear, hence two
    // synchronous passes rather than an assumed exact ratio.
    const settle = () => {
      const { available, required } = logoMetrics(element);
      if (available <= 0 || required <= 1) return true;
      if (required <= available * .998) return true;
      const current = parseFloat(element.style.getPropertyValue('--logo-fit')) || 1;
      const ratio = Math.max(.22, Math.min(1, current * (available / required) * .985));
      element.style.setProperty('--logo-fit', ratio.toFixed(3));
      return false;
    };

    for (let i = 0; i < 2 && !settle(); i += 1) { /* re-measure, then correct */ }

    let passes = 0;
    const step = () => {
      if (!element.isConnected) return;
      const fits = settle();
      if (fits && passes >= 2) return;
      if (passes++ < 3) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // Ink width of an element's text, measured with a Range so trailing spaces and
  // the line box do not enter the number.
  function textWidth(element) {
    const range = document.createRange();
    range.selectNodeContents(element);
    return Math.max(range.getBoundingClientRect().width, 1);
  }

  /* 铁律 3（任何文字都不许被截断）——统计格里的数值也要自适应。
     .stat-value 在框架里是 nowrap + ellipsis，窄窗（960x600）下 detail 页的
     「不到 1 分钟」需要 74px 而格子只有 66px，于是 11 个主题全被省略号吃掉
     半个词（audit 的 clipped 报的就是这个）。这里按可用宽度等比缩字号——
     注意是**同一行取同一个系数**：只缩溢出那一格会让一行里出现三种字号，
     比截断更难看。缩得动就永远不落到 ellipsis 那一支，ellipsis 只作为字号
     见底（8px）之后的最后防线。盒子由 grid 定宽，改字号不会反过来改盒子，
     所以这里没有 fitLogo 那种自反馈震荡。 */
  function refitStats() {
    const groups = new Map();
    $$('.stat-value').forEach((element) => {
      const group = element.closest('.detail-stats') || element.parentElement;
      if (!group) return;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(element);
    });
    groups.forEach((items) => {
      items.forEach((element) => element.style.removeProperty('font-size'));
      let scale = 1;
      const bases = items.map((element) => {
        const available = element.clientWidth;
        const required = textWidth(element);
        const base = parseFloat(getComputedStyle(element).fontSize) || 12;
        if (available > 0 && required > available) {
          scale = Math.min(scale, (available / required) * .985);
        }
        return base;
      });
      if (scale >= 1) return;
      items.forEach((element, index) => {
        element.style.fontSize = `${Math.max(8, bases[index] * scale).toFixed(2)}px`;
      });
    });
  }

  function refitLogos() {
    $$('.logo').forEach((element) => {
      element.style.removeProperty('--logo-fit');
      fitLogo(element);
    });
    refitStats();
    watchLogos();
  }

  // fitLogo only runs at fixed moments (boot, theme switch, view switch, resize,
  // fonts.ready). The appearance preview and the view overlays animate, so the box
  // measured at +140ms is often not the final one, and nothing refits afterwards:
  // grimoire's preview title stayed at 472px of required width inside a 450px box
  // (22px of horizontal truncation) until the next unrelated refit. Rather than
  // guess more delays, watch the logos' own boxes and settle whenever one changes.
  let logoObserver = null;
  // Theme CSS and layout transitions can resize a logo's box several times in
  // a row. Fitting on every callback made the headline step through a handful
  // of sizes after each switch; coalesce the burst into one settle.
  const pendingFits = new WeakMap();
  function scheduleFit(element) {
    const previous = pendingFits.get(element);
    if (previous) clearTimeout(previous);
    pendingFits.set(element, setTimeout(() => {
      pendingFits.delete(element);
      if (element.isConnected) fitLogo(element, { keep: true });
    }, 120));
  }
  function watchLogos() {
    if (!('ResizeObserver' in window)) return;
    if (!logoObserver) {
      logoObserver = new ResizeObserver((entries) => {
        let statsDirty = false;
        entries.forEach((entry) => {
          const element = entry.target;
          // renderDetail() replaces .detail-stats wholesale on every game switch,
          // so drop the old nodes instead of letting the observer hold them.
          if (!element.isConnected) { logoObserver.unobserve(element); return; }
          // Stat cells are grid-sized, so a font-size change cannot re-enter here;
          // one refit pass per resize is enough (and it covers .detail-stats being
          // re-laid out when the window or the detail sheet changes width).
          if (element.classList.contains('stat-value')) { statsDirty = true; return; }
          const { available, required } = logoMetrics(element);
          if (available <= 0 || required <= 1) return;
          // Only correct overflow. Growing on every observer callback made
          // fit-content logos oscillate between 1 and the shrunken size.
          if (required > available * .998) scheduleFit(element);
        });
        if (statsDirty) refitStats();
      });
    }
    $$('.logo').forEach((element) => logoObserver.observe(element));
    $$('.stat-value').forEach((element) => logoObserver.observe(element));
  }

  /* 外观语言 · 跟随封面：走宿主原生的取色思路 —— 封面色先按主题混进本该用的
     墨/纸，再朝可读的一端推到 AA 对比度。结果只当「字色」用（--choice-ink /
     --cover-ink），绝不碰卡面、边框、按钮，这些仍归主题管。 */
  const COVER_MIN_CONTRAST = 4.6;

  function cssColor(value) {
    const text = String(value || '').trim();
    if (!text) return null;
    const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hex) {
      const v = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
      return { r: parseInt(v.slice(0, 2), 16), g: parseInt(v.slice(2, 4), 16), b: parseInt(v.slice(4, 6), 16), a: 1 };
    }
    const rgb = text.match(/^rgba?\(([^)]+)\)$/i);
    if (rgb) {
      const p = rgb[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      return { r: p[0] || 0, g: p[1] || 0, b: p[2] || 0, a: p.length > 3 ? p[3] : 1 };
    }
    const srgb = text.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i);
    if (srgb) return { r: Number(srgb[1]) * 255, g: Number(srgb[2]) * 255, b: Number(srgb[3]) * 255, a: 1 };
    return null;
  }

  function blendChannels(from, to, amount) {
    return {
      r: from.r + (to.r - from.r) * amount,
      g: from.g + (to.g - from.g) * amount,
      b: from.b + (to.b - from.b) * amount,
      a: 1
    };
  }

  /* 主题常在卡片自己身上只铺渐变、把底色写在父面板；直接读 --choice-bg 会拿到
     更早一层的旧纸色，解出来的字会明显偏暗。沿 DOM 往上找第一块不透明底色，
     对比度按玩家真正看见的那块板子算。 */
  function effectiveBackdrop(element) {
    let node = element;
    while (node && node !== document.documentElement) {
      const color = cssColor(getComputedStyle(node).backgroundColor);
      if (color && color.a > 0) {
        if (color.a >= 1) return color;
        const parent = effectiveBackdrop(node.parentElement) || { r: 255, g: 255, b: 255, a: 1 };
        return blendChannels(parent, color, color.a);
      }
      node = node.parentElement;
    }
    return null;
  }

  /* 与 readableAccentText() 同一套办法：亮底朝墨压、暗底朝纸提，色相跟着封面走。
     share 决定封面占多少，剩下的留给主题本来的墨，避免每个主题都被染成一个色。 */
  function readableCoverInk(accent, backdrop, base, share = 1, target = COVER_MIN_CONTRAST) {
    const lightBg = wcagLuminance(backdrop) <= .35 ? false : true;
    const toward = lightBg ? { r: 5, g: 6, b: 9 } : { r: 255, g: 255, b: 255 };
    const amount = Math.min(1, Math.max(0, share));
    let ink = blendChannels(base || toward, accent, amount);
    for (let step = 0; step < 28 && contrastRatio(ink, backdrop) < target; step += 1) {
      ink = blendChannels(ink, toward, .08);
    }
    return toHex(ink);
  }

  /* 样张卡和真实封面标题必须拿到**同一个**封面派生色，否则会出现
     「预览是砖红、首页是墨黑」这种预览和实际对不上的情况。
     主题声明（--choice-mix/base/bg）始终从样张卡读；封面色从 source 自己读——
     这样 renderHero 单独换游戏时，标题用的是刚注入到它身上的那一版封面色。 */
  function coverInk(source) {
    const probe = els.adaptiveChoiceLogo;
    if (!probe || !source) return null;
    const style = getComputedStyle(probe);
    const rawMix = String(style.getPropertyValue('--choice-mix') || '').trim();
    // 没声明 --choice-mix 的主题（内置 nova 等）不用这套宿主解色，颜色归主题管。
    if (!rawMix) return null;
    const declared = parseFloat(rawMix);
    const base = cssColor(style.getPropertyValue('--choice-base')) || cssColor('#808080');
    const card = probe.closest('.style-choice');
    const backdrop = effectiveBackdrop(card) || cssColor(style.getPropertyValue('--choice-bg')) || base;
    const game = currentGame();
    // 封面色以 source 上已注入的 --logo-accent 为准，没注入时退回游戏主色。
    const accent = cssColor(getComputedStyle(source).getPropertyValue('--logo-accent'))
      || cssColor(game && game.accent) || base;
    const share = Number.isFinite(declared) ? Math.min(1, Math.max(0, declared / 100)) : 0;
    return readableCoverInk(accent, backdrop, base, share);
  }

  /* 真实封面标题上色：只写字色，不碰卡面 / 按钮 / 装饰。
     主题常把字标写成渐变 + background-clip:text，所以要连
     -webkit-text-fill-color 一起覆盖，否则字色写了也不显。
     切回 GUGUOVA 默认、或主题没声明 --choice-mix 时，撤掉行内样式，
     让主题自己的 color: var(--t-ink) 生效——这就是复位。 */
  function applyLogoInk(element, mode) {
    if (element !== els.gameLogo && element !== els.appearanceLogo) return;
    if (mode === 'system') {
      element.style.removeProperty('color');
      element.style.removeProperty('-webkit-text-fill-color');
      return;
    }
    const ink = coverInk(element);
    if (!ink) {
      element.style.removeProperty('color');
      element.style.removeProperty('-webkit-text-fill-color');
      return;
    }
    element.style.setProperty('color', ink, 'important');
    element.style.setProperty('-webkit-text-fill-color', ink, 'important');
  }

  function solveChoiceInk() {
    const element = els.adaptiveChoiceLogo;
    if (!element) return;
    const card = element.closest('.style-choice');
    const ink = coverInk(element);
    if (!ink) {
      if (card) card.style.removeProperty('--choice-ink');
    } else if (card) {
      card.style.setProperty('--choice-ink', ink, 'important');
    }
    // 样张卡和真实标题用同一份色，保证「预览 = 实际」。
    applyLogoInk(els.gameLogo, state.settings.styleMode);
    applyLogoInk(els.appearanceLogo, state.settings.styleMode);
  }

  /* 首页卡片：每张 tile 按自己的封面单独解字色。主题把标签放在纸面还是深色底上
     由它自己的 ink 决定；无线条背景时按 ink 明暗反推底板，跟主题的深浅保持一致。 */
  function applyCoverInk(tile, game) {
    if (!tile || !game) return;
    const label = $('.tile-label', tile) || tile;
    const cs = getComputedStyle(label);
    const bg = effectiveBackdrop(label);
    const inkColor = cssColor(cs.color) || { r: 255, g: 255, b: 255, a: 1 };
    const lightBg = bg && bg.a > 0
      ? wcagLuminance(bg) > .35
      : wcagLuminance(inkColor) < .35;
    const backdrop = bg && bg.a > 0 ? bg : (lightBg ? { r: 242, g: 237, b: 226, a: 1 } : { r: 14, g: 14, b: 18, a: 1 });
    const accent = cssColor(game.accent) || cssColor(game.colors && game.colors[0]) || inkColor;
    const base = lightBg ? { r: 17, g: 17, b: 17, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
    const ink = cssColor(readableCoverInk(accent, backdrop, base, .88));
    tile.style.setProperty('--cover-ink', toHex(ink), 'important');
    tile.style.setProperty('--cover-ink-soft', toHex(blendChannels(ink, backdrop, .12)), 'important');
  }

  /* 真实封面标题的字也要跟着外观语言换。主题常用 !important 把 .hero-logo
     锁成自己的字体，单靠 type-* 类会输掉；这里按配方把字体族/字重/斜体/字距
     写成行内重要样式。字号、颜色、装饰仍完全交给主题，不去动它的设计。 */
  const LOGO_FONT_VAR = {
    gilded: '--serif', inscription: '--serif', boutique: '--serif',
    poster: '--font-condensed', outline: '--font-condensed',
    grotesk: '--display', monolith: '--display', kinetic: '--display',
    system: '--serif'
  };
  const LOGO_FACE_WEIGHT = {
    gilded: 600, inscription: 600, boutique: 600,
    poster: 400, outline: 400,
    grotesk: 700, monolith: 300, kinetic: 700,
    system: 500
  };
  function applyLogoTypeOverride(element, mode, recipe) {
    if (element !== els.gameLogo && element !== els.appearanceLogo) return;
    const key = mode === 'system' || !recipe ? 'system' : recipe.id;
    const fontVar = LOGO_FONT_VAR[key];
    if (!fontVar) return;
    element.style.setProperty('font-family', `var(${fontVar})`, 'important');
    element.style.setProperty('font-weight', String(LOGO_FACE_WEIGHT[key]), 'important');
    element.style.setProperty('font-style', key === 'gilded' || key === 'boutique' || key === 'kinetic' ? 'italic' : 'normal', 'important');
    element.style.setProperty('letter-spacing', 'var(--logo-track, 0em)', 'important');
    element.style.setProperty('text-transform', key === 'system' || key === 'inscription' || key === 'outline'
      ? 'uppercase'
      : key === 'boutique' ? 'capitalize' : 'none', 'important');
  }

  function setLogo(element, game, baseClass, options = {}) {
    if (!element) return;
    const mode = options.forceMode || state.settings.styleMode;
    LOGO_VARS.forEach((name) => element.style.removeProperty(name));
    element.classList.remove('is-retyping');
    element.style.removeProperty('--logo-fit');

    const text = options.text ?? (game ? game.logo : 'GUGUOVA');
    const forced = options.recipe
      ? TYPE_RECIPES.find((recipe) => recipe.id === options.recipe)
      : null;
    const recipe = forced || (game ? recipeFor(game) : null);

    if (mode === 'system') {
      element.className = `logo ${baseClass} type-system`;
      element.textContent = text;
      element.dataset.recipe = 'system';
    } else if (recipe) {
      element.className = `logo ${baseClass} type-${recipe.id}`;
      element.textContent = recipe.displayCase === 'title' ? toTitleCase(text) : text;
      element.dataset.recipe = recipe.id;
      if (game) applyTypeVariables(element, game, recipe);
    } else {
      element.className = `logo ${baseClass} type-gilded`;
      element.textContent = text;
      element.dataset.recipe = 'gilded';
    }

    // 长标题走另一套字号规则：短名保持 fitLogo 的大字，长名由主题
    // 决定是否换行 + 用更小的字号（.is-long-title）。
    element.classList.toggle('is-long-title', [...(element.textContent || '')].length > 14);

    // 主题对首页字标常有 !important 字体覆盖；先写配方，再量宽度，才不会量到错的字体。
    applyLogoTypeOverride(element, mode, recipe);
    // 跟随封面的字色跟着 setLogo 一起刷，首页 / 外观 / 主题切换 / 启动四个入口都覆盖到；
    // system 模式或内置主题在这里自动撤掉行内色，复位成主题墨色。
    applyLogoInk(element, mode);

    fitLogo(element);
    if (options.animate) {
      void element.offsetWidth;
      element.classList.add('is-retyping');
    }
  }

  function typeReadoutHTML(game) {
    const dna = dnaFor(game);
    return [['亮度', dna.luma], ['饱和', dna.sat], ['细节', dna.edge]]
      .map(([label, value]) => `<span>${label} ${Math.round(value * 100)}%</span>`).join('');
  }

  /* 读数里的字体名必须是**实际渲染出来的那个**，不是配方的名义字体。
     配方只声明角色（grotesk 写的是 --logo-font: var(--display)），
     具体字面由主题的 --font-display / --font-serif 决定：宋体型主题上
     「现代无衬线 · NEO GROTESK」实际渲染成思源宋体，读数还写思源黑体就自相矛盾。
     所以这里回读字标元素的计算 font-family，按首个子族回填。 */
  /* 只把「确实就是那一款」的子族翻译成中文名；命中不了就原样回显子族名
     （例如没装思源、实际落到微软雅黑，就写微软雅黑，不冒充思源）。 */
  const FACE_ZH = [
    [/source han serif|思源宋体|noto serif sc/i, '思源宋体'],
    [/source han sans|思源黑体|noto sans sc/i, '思源黑体'],
    [/songti|simsun/i, '宋体'],
    [/microsoft yahei|msyh/i, '微软雅黑'],
    [/cascadia mono|consolas/i, 'Cascadia Mono']
  ];
  function faceKind(name) {
    if (/mono|cascadia|consolas/i.test(name)) return 'mono';
    if (/serif|宋|songti|simsun|ming/i.test(name)) return 'serif';
    if (/sans|黑|hei|yahei/i.test(name)) return 'sans';
    return 'unknown';
  }
  function resolvedFace(element) {
    if (!element) return null;
    const cs = getComputedStyle(element);
    const stack = cs.fontFamily || '';
    const first = (stack.split(',')[0] || '').replace(/["']/g, '').trim();
    if (!first) return null;
    const zh = FACE_ZH.find(([re]) => re.test(first));
    return { first, short: zh ? zh[1] : first, kind: faceKind(first), weight: cs.fontWeight, style: cs.fontStyle };
  }
  /* 字重 / 斜体 / 填充方式同样要量，不能抄配方写的「Bold · Cool gradient」：
     主题常常把字重改成 500、把渐变换成平涂。 */
  const WEIGHT_ZH = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semibold', 700: 'Bold', 800: 'Heavy', 900: 'Black' };
  function fillWord(element) {
    if (!element) return '平涂';
    const cs = getComputedStyle(element);
    const bg = cs.backgroundImage || '';
    const clip = (cs.webkitBackgroundClip || cs.backgroundClip || '').toLowerCase();
    const stroke = parseFloat(cs.webkitTextStrokeWidth || cs.getPropertyValue('-webkit-text-stroke-width')) || 0;
    if (/gradient/.test(bg) && /text/.test(clip)) return '渐变填充';
    if (stroke > 0) return '描边';
    return '平涂';
  }
  function actualDetail(face, element) {
    if (!face) return '';
    const w = WEIGHT_ZH[String(face.weight)] || String(face.weight);
    const italic = /italic|oblique/.test(face.style || '') ? ' · Italic' : '';
    return `${face.short} · ${w}${italic} · ${fillWord(element)}`;
  }
  /* 配方自报的角色词（现代无衬线 / 描金衬线…）只在它和实际字面对得上时才用；
     对不上（例如宋体型主题把 grotesk 渲染成宋体）就说实际那一类。 */
  function recipeRoleName(recipe, kind) {
    const own = RECIPE_ZH[recipe.id];
    if (!own) return recipe.label;
    if (!kind || kind === 'unknown' || faceKind(recipe.family) === kind) return own;
    return kind === 'serif' ? '衬线字标' : kind === 'sans' ? '无衬线字标' : '等宽字标';
  }

  /* 「跟随封面」的样张必须跟首页主标题**同一套字**。
     主题给字标套字体有两条路：批量规则里的 --logo-font / --logo-weight 变量，
     或者直接对 .hero-logo 写 font-weight / letter-spacing。只抄变量会漏掉后一种
     （实测 riot 主标题 900、样张仍是配方的 400），所以这里直接抄**算出来的值**：
     字体族 / 字重 / 斜体 / 字距 / 行高 / 大小写。字距与行高按 em 折算，
     这样样张字号比主标题小的时候比例仍然一致。 */
  function syncChoiceType() {
    const hero = els.gameLogo;
    const card = els.adaptiveChoiceLogo;
    if (!hero || !card) return;
    const cs = getComputedStyle(hero);
    const size = parseFloat(cs.fontSize) || 0;
    card.style.fontFamily = cs.fontFamily;
    card.style.fontWeight = cs.fontWeight;
    card.style.fontStyle = cs.fontStyle;
    card.style.textTransform = cs.textTransform;
    if (size > 0) {
      const track = cs.letterSpacing === 'normal' ? 0 : parseFloat(cs.letterSpacing);
      if (Number.isFinite(track)) card.style.letterSpacing = `${(track / size).toFixed(4)}em`;
      const line = parseFloat(cs.lineHeight);
      if (Number.isFinite(line) && line > 0) card.style.lineHeight = (line / size).toFixed(3);
    }
  }

  function updateTypeReadout() {
    if (!els.typeRecipeName) return;
    const game = currentGame();
    const system = state.settings.styleMode === 'system';
    $$('.type-readout').forEach((el) => el.classList.toggle('is-system', system));

    if (system) {
      const sysFace = resolvedFace(els.systemChoiceLogo) || resolvedFace(els.appearanceLogo);
      els.typeRecipeName.textContent = 'GUGUOVA 统一字体';
      els.typeRecipeSpec.textContent = `${sysFace ? sysFace.short : '思源宋体'} · 统一字标`;
      els.typeSeedLabel.textContent = '统一字标';
      els.typeShuffleLabel.textContent = '系统固定';
      els.typeShuffleBtn.disabled = true;
      els.typeDna.innerHTML = '<span>统一字体</span><span>暖白</span><span>中性光</span>';
      return;
    }

    if (!game) {
      els.typeRecipeName.textContent = 'GILDED SERIF';
      els.typeRecipeSpec.textContent = '等待添加游戏';
      els.typeSeedLabel.textContent = '—';
      els.typeShuffleLabel.textContent = '换一套';
      els.typeShuffleBtn.disabled = true;
      els.typeDna.innerHTML = '<span>还没有封面</span><span>添加游戏后生成</span>';
      return;
    }

    const recipe = recipeFor(game);
    const index = TYPE_RECIPES.findIndex((item) => item.id === recipe.id) + 1;
    // 读数必须读**卡片上真正那一套字**：之前读的是外观页顶部的大字标，
    // 它跟样张卡的字体来源不同（前者吃主题批量覆盖，后者吃配方），
    // 于是出现过「写思源黑体、卡上是宋体斜体」的自相矛盾。
    const face = resolvedFace(els.adaptiveChoiceLogo) || resolvedFace(els.gameLogo);
    // 配方名（NEO GROTESK / GILDED SERIF…）只有在它和实际字面对得上时才写；
    // 对不上就写「衬线字标 · 思源宋体」，别出现「衬线字标 · NEO GROTESK」这种自相矛盾的组合。
    const agrees = face && faceKind(recipe.family) === face.kind;
    els.typeRecipeName.textContent = agrees
      ? `${RECIPE_ZH[recipe.id] || recipe.label} · ${recipe.label}`
      : `${recipeRoleName(recipe, face && face.kind)} · ${face ? face.short : recipe.family}`;
    els.typeRecipeSpec.textContent = actualDetail(face, els.adaptiveChoiceLogo) || `${recipe.family} · ${recipe.detail}`;
    els.typeSeedLabel.textContent = `方案 ${String(index).padStart(2, '0')} · 第 ${String(state.settings.typeSeed + 1).padStart(2, '0')} 版`;
    els.typeShuffleLabel.textContent = '换一套';
    els.typeShuffleBtn.disabled = false;
    els.typeDna.innerHTML = typeReadoutHTML(game);
  }

  function shuffleTypeDirection() {
    if (state.settings.styleMode === 'system' || !state.games.length) return;
    state.settings.typeSeed = (state.settings.typeSeed + 1) % 99;
    saveSettings();
    const game = currentGame();
    setLogo(els.gameLogo, game, 'hero-logo', { animate: true });
    setLogo(els.detailLogo, game, 'detail-logo', { animate: true });
    setLogo(els.appearanceLogo, game, 'appearance-logo', { animate: true });
    setLogo(els.launchLogo, game, 'launch-logo', { animate: true });
    setLogo(els.adaptiveChoiceLogo, game, 'choice-logo', {
      forceMode: 'adaptive',
      text: game ? shortName(game) : 'GUGUOVA',
      animate: true
    });
    setLogo(els.editorLogo, null, 'editor-logo', { text: editorLogoText() });
    updateTypeReadout();
    audio.select();
    toast('已换一套字标', 'spark');
  }

/* ============================================================
   APP PART 05 · audio —— 音效 AUDIO —— 合成、播放、cue 集与静音偏好
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     AUDIO
     Two layers: CC0 interface samples (Kenney, bundled locally) and
     a tiny synth fallback so nothing goes silent if a file is missing.
     ============================================================ */

  const SFX = {
    // One file per distinct sound; call sites pick a semantic method below.
    bong: 'assets/sfx/bong.ogg',      // directional selection (rail, lists)
    click: 'assets/sfx/click.ogg',    // ordinary button
    nav: 'assets/sfx/nav.ogg',        // opening a full page
    soft: 'assets/sfx/soft.ogg',      // close / back / mode switch
    select: 'assets/sfx/select.ogg',
    theme: 'assets/sfx/theme.ogg',
    confirm: 'assets/sfx/confirm.ogg',
    error: 'assets/sfx/error.ogg',
    tick: 'assets/sfx/tick.ogg',
    chime: 'assets/sfx/chime.ogg',
    deep: 'assets/sfx/deep.ogg',
    launchRise: 'assets/sfx/launch-rise.ogg',
    launchFall: 'assets/sfx/launch-fall.ogg'
  };

  const audio = {
    ctx: null,
    pools: new Map(),
    volume: 0.5,
    // Cue name → decoded buffer for the theme currently installed. Filled by
    // warmTheme(); an absent entry simply falls through to the shared cue, so
    // a theme that ships no sounds behaves exactly like before.
    themePools: new Map(),
    themeId: null,
    // Long, tracked cues (the theme's intro sequence) that must be cut short
    // when the player skips the animation.
    longSources: new Map(),

    /** Whether a themed cue is both loaded and allowed right now. */
    hasThemeCue(name) {
      return !state.settings.unifiedSfx && this.themePools.has(name);
    },

    /** Resolve what a cue should actually play: the active theme's version
        when it has one and the player has not asked for the unified set,
        otherwise the shared interface sound. */
    bufferFor(name) {
      if (state.settings.unifiedSfx) return this.pools.get(name) || null;
      return this.themePools.get(name) || this.pools.get(name) || null;
    },

    /** Load a theme's declared cues. A no-op when the player chose the
        unified set, which is also what makes the setting take effect at once. */
    async warmTheme(themeId, sounds) {
      this.themePools.clear();
      this.themeId = themeId;
      if (state.settings.unifiedSfx) return;
      if (!state.settings.sound || !sounds) return;
      const ctx = this.ensure();
      if (!ctx) return;
      await Promise.all(Object.entries(sounds).map(async ([cue, url]) => {
        try {
          // Theme folder cues already carry ?v=<theme version>; the built-in
          // NOVA set is a plain asset path, so stamp it with the app version.
          const stamped = url.includes('?')
            ? url
            : `${url}?v=${encodeURIComponent(state.version || '1')}`;
          const response = await fetch(stamped);
          if (!response.ok) return;
          const data = await response.arrayBuffer();
          this.themePools.set(cue, await ctx.decodeAudioData(data));
        } catch (error) {
          // A missing or unreadable theme sound is not an error: the shared
          // cue already covers the same moment.
        }
      }));
    },

    /** Preload one decoded buffer per cue; misses fall back to the synth. */
    async warm() {
      if (!state.settings.sound) return;
      const ctx = this.ensure();
      if (!ctx) return;
      await Promise.all(Object.entries(SFX).map(async ([name, url]) => {
        if (this.pools.has(name)) return;
        try {
          const response = await fetch(url);
          if (!response.ok) throw new Error(String(response.status));
          const data = await response.arrayBuffer();
          const buffer = await ctx.decodeAudioData(data);
          this.pools.set(name, buffer);
        } catch (error) {
          this.pools.set(name, null);
        }
      }));
    },

    ensure() {
      if (!state.settings.sound) return null;
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        try { this.ctx = new AC(); } catch (error) { return null; }
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return this.ctx;
    },

    /** Plays a bundled sample; `gain` trims it to sit under the interface.
        With `track`, the source is remembered so a long cue (the intro
        sequence) can be faded out when the animation is skipped. */
    play(name, options = {}) {
      const ctx = this.ensure();
      if (!ctx) return false;
      const buffer = options.buffer || this.bufferFor(name);
      if (!buffer) return false;
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      const offset = options.offset || 0;
      const trim = options.gain ?? 1;
      source.buffer = buffer;
      gain.gain.value = this.volume * trim;
      source.connect(gain).connect(ctx.destination);
      if (options.track) {
        this.longSources.set(name, { source, gain });
        source.onended = () => {
          const entry = this.longSources.get(name);
          if (entry && entry.source === source) this.longSources.delete(name);
        };
      }
      source.start(ctx.currentTime + (options.delay || 0), offset);
      return true;
    },

    tone(freq, options = {}) {
      const ctx = this.ensure();
      if (!ctx) return;
      const { dur = .09, type = 'sine', gain = .012, delay = 0 } = options;
      const t = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      amp.gain.setValueAtTime(.0001, t);
      amp.gain.exponentialRampToValueAtTime(Math.max(gain, .0002), t + .012);
      amp.gain.exponentialRampToValueAtTime(.0001, t + dur);
      osc.connect(amp).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + dur + .035);
    },

    /** Fade out a tracked cue in <fade> seconds, then stop it. */
    stopLong(name, fade = 0.16) {
      const entry = this.longSources.get(name);
      if (!entry) return;
      this.longSources.delete(name);
      const ctx = this.ctx;
      if (!ctx) return;
      try {
        const now = ctx.currentTime;
        entry.gain.gain.cancelScheduledValues(now);
        entry.gain.gain.setValueAtTime(entry.gain.gain.value, now);
        entry.gain.gain.linearRampToValueAtTime(0.0001, now + fade);
        entry.source.stop(now + fade + 0.02);
      } catch (error) {
        try { entry.source.stop(); } catch (stopError) { /* already ended */ }
      }
    },

    /** Directional step: keyboard ←/→ and gamepad d-pad between games. */
    move(dir = 1) {
      if (!this.play('bong', { gain: .34 })) {
        this.tone(dir > 0 ? 700 : 540, { dur: .065, gain: .0075 });
      }
    },
    hover() {
      if (!this.play('tick', { gain: .18 })) this.tone(880, { dur: .04, gain: .004 });
    },
    /** Ordinary buttons: details, manage, edit, save, sort, export, folders. */
    select() {
      if (!this.play('click', { gain: .5 })) {
        this.tone(520, { dur: .12, gain: .009, type: 'triangle' });
        this.tone(780, { dur: .18, gain: .0055, delay: .05 });
      }
    },
    /** Opening 游戏库 / 外观 / 设置. */
    page() {
      this.play('nav', { gain: .46 });
    },
    /** Close / back / return to 首页 — one sound for every retreat. */
    back() {
      this.play('soft', { gain: .44 });
    },
    /** Generic dialog, file picker and theme-folder opening. */
    open() {
      this.play('soft', { gain: .44 });
    },
    close() {
      this.play('soft', { gain: .42 });
    },
    /** Filter chips, appearance language, reduce-motion, calm, framing. */
    toggle() {
      this.play('soft', { gain: .4 });
    },
    confirm() {
      if (!this.play('confirm', { gain: .5 })) this.select();
    },
    /**
     * A theme owns four moments: switching to it, starting a game, ending a
     * game, and the launcher opening with it active. Each looks for a themed
     * cue first (themePools) and falls back to the shared one, so themes ship
     * sound only when they want to.
     */
    themeEvent(cue, fallback, gain = .5) {
      if (this.hasThemeCue(cue)) {
        this.play(cue, { gain });
        return;
      }
      if (fallback) fallback.call(this);
    },
    theme() {
      // A theme that owns the switch moment replaces the shared sweep
      // outright; playing both reads as two separate transitions.
      if (this.hasThemeCue('switch')) {
        this.play('switch', { gain: .48 });
        return;
      }
      if (!this.play('theme', { gain: .42 })) {
        this.tone(520, { dur: .22, gain: .008, type: 'sine' });
        this.tone(780, { dur: .3, gain: .006, delay: .05 });
      }
    },
    error() {
      if (!this.play('error', { gain: .5 })) {
        this.tone(220, { dur: .16, gain: .01, type: 'triangle' });
      }
    },
    launch() {
      // A themed launch cue replaces the shared rise entirely: playing both
      // would read as two separate events.
      if (this.hasThemeCue('launch')) {
        this.play('launch', { gain: .55 });
        return;
      }
      const played = this.play('launchRise', { gain: .55 });
      if (!played) {
        [392, 523.25, 659.25].forEach((freq, i) => this.tone(freq, { dur: .5, gain: .012, delay: i * .055 }));
        return;
      }
      [261.63, 329.63, 392, 523.25].forEach((freq, i) => {
        this.tone(freq, { dur: 1.4, gain: .006, delay: .18 + i * .09, type: 'sine' });
      });
    },
    launchReady() {
      this.play('chime', { gain: .4 });
    },
    exitGame() {
      if (this.hasThemeCue('exit')) {
        this.play('exit', { gain: .48 });
        return;
      }
      if (!this.play('launchFall', { gain: .45 })) this.back();
    },
    sleep() {
      if (!this.play('deep', { gain: .34, offset: .05 })) this.tone(196, { dur: .75, gain: .0045 });
    },
    /** Play a theme's intro sequence without adopting that theme. Used by the
        theme card's context menu, where a preview must not disturb the cue
        set that the rest of the interface is already using. */
    async playPreviewBoot(sounds) {
      const url = sounds && sounds.boot;
      if (!url) return false;
      const ctx = this.ensure();
      if (!ctx) return false;
      try {
        const stamped = url.includes('?') ? url : `${url}?v=${encodeURIComponent(state.version || '1')}`;
        const response = await fetch(stamped);
        if (!response.ok) return false;
        const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
        return this.play('boot', { gain: .5, track: true, buffer });
      } catch (error) {
        return false;
      }
    },

    /** The launcher opening. The theme's boot file is authored as a sequence
        whose hits sit on that theme's intro keyframes, so starting it together
        with the animation is what puts the sound on the beat. */
    boot() {
      if (!this.hasThemeCue('boot')) return false;
      this.bootCount = (this.bootCount || 0) + 1;
      return this.play('boot', { gain: .5, track: true });
    }
  };

/* ============================================================
   APP PART 06 · utils —— 通用工具函数（格式化、防抖、颜色基础等）
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     UTILITIES
     ============================================================ */

  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));

  /**
   * Normalises a path a player typed or pasted.
   *
   * Explorer's "Copy as path" (and most chat apps) hand you a quoted string:
   *   "E:\Game\DFO 110 登录器.exe"
   * Pasting that straight into a field produced a path whose first character
   * is a quote, so File.Exists() said no and the launcher reported "请选择
   * 一个存在的可执行文件" — the file was right there. The same thing made a
   * cover image silently fall back to the executable icon.
   *
   * Strips one layer of surrounding quotes (straight or typographic), plus the
   * trailing space Windows adds, and drops a leading file:// scheme. Interior
   * spaces are never touched: "DFO 110 登录器.exe" is a legal name.
   */
  function cleanPath(value) {
    let path = String(value ?? '').trim();
    if (!path) return '';
    // Repeated because a doubly-quoted paste happens when copying from JSON.
    for (let i = 0; i < 2; i += 1) {
      const before = path;
      path = path
        .replace(/^["'\u201c\u201d\u2018\u2019]+/, '')
        .replace(/["'\u201c\u201d\u2018\u2019]+$/, '')
        .trim();
      if (path === before) break;
    }
    if (/^file:\/\/\/?/i.test(path)) {
      path = decodeURIComponent(path.replace(/^file:\/\/\/?/i, ''));
    }
    return path;
  }

  // Path normalisation for the other renderer modules (overlays.js picker
  // path bar): one quote/file-scheme stripper, shared instead of copied.
  window.NovaPaths = { clean: cleanPath };

/* ============================================================
   APP PART 07 · name-order —— 名称自然序 —— 中文数字解析与比较器；含「第零章=0.5」「半章=+0.5」两条库里实证特例（不可删）
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     NAME ORDER — natural, and literate in Chinese numerals
     ============================================================ */

  // Sorting by plain localeCompare puts 第八季 after 第九季 and 第十章 before
  // 第四章: a Chinese numeral is a character, so the collator orders it by
  // glyph, not by value. Versioned titles (DNF 第N季 第M章) are exactly where
  // that is unusable, so a name is split into numbers and words, numbers are
  // compared by value and words by the usual collator.
  const CN_DIGIT = {
    零: 0, 〇: 0, 一: 1, 壹: 1, 二: 2, 两: 2, 贰: 2, 三: 3, 叁: 3, 四: 4, 肆: 4,
    五: 5, 伍: 5, 六: 6, 陆: 6, 七: 7, 柒: 7, 八: 8, 捌: 8, 九: 9, 玖: 9
  };
  const CN_UNIT = {
    十: 10, 拾: 10, 百: 100, 佰: 100, 千: 1000, 仟: 1000,
    万: 10000, 億: 100000000, 亿: 100000000
  };

  /** 十八 → 18, 二十三 → 23, 一百零五 → 105, 十 → 10, 一万 → 10000. */
  function chineseNumber(text) {
    // 零五 is how this library writes "Act 0.5" (第一季 第零五章 = Act0.5):
    // a leading 零 followed by digits only is a fraction, not the 零
    // placeholder inside 一百零五.
    if (text.length > 1 && (text[0] === '零' || text[0] === '〇')
        && !/[十拾百佰千仟万亿億]/.test(text)) {
      const fraction = [...text.slice(1)].map((char) => CN_DIGIT[char]).join('');
      return Number(`0.${fraction}`);
    }

    let total = 0;
    let section = 0;
    let digit = 0;
    for (const char of text) {
      if (char in CN_DIGIT) {
        digit = CN_DIGIT[char];
        continue;
      }
      const unit = CN_UNIT[char];
      if (unit == null) continue;
      if (unit >= 10000) {
        // 万/亿 close a section: 十二万 = (12) * 10000.
        section = (section + digit) * unit;
        total += section;
        section = 0;
      } else {
        // A bare 十/百/千 means one of them: 十八 is 18, not 08.
        section += (digit || 1) * unit;
      }
      digit = 0;
    }
    return total + section + digit;
  }

  // Arabic digits and Chinese numerals are the only runs that become numbers;
  // everything else stays text so word order is untouched.
  const NAME_TOKEN = /(\d+)|([零〇一壹二两贰三叁四肆五伍六陆七柒八捌九玖十拾百佰千仟万亿億]+)/g;

  /** "DNF第八季 第十八章：…" → [[1,'DNF第'],[0,8],[1,'季 第'],[0,18],[1,'章：…']] */
  function nameParts(value) {
    const text = String(value == null ? '' : value);
    const parts = [];
    let last = 0;
    for (const match of text.matchAll(NAME_TOKEN)) {
      if (match.index > last) parts.push([1, text.slice(last, match.index)]);
      let number = match[1] != null ? Number(match[1]) : chineseNumber(match[2]);
      let end = match.index + match[0].length;
      // 半 is half of the unit just named: 第四半章 is Act 4.5, so it has to
      // land between 第四章 and 第五章 instead of tying with 第四章.
      if (text[end] === '半') {
        number += 0.5;
        end += 1;
      }
      parts.push([0, number]);
      last = end;
    }
    if (last < text.length) parts.push([1, text.slice(last)]);
    return parts;
  }

  const nameCollator = new Intl.Collator('zh-Hans-CN');

  /**
   * Total order over names: compare part by part, numbers by value and words
   * by the collator. Kind is compared first so the result stays transitive
   * (numbers before text at the same position) — a comparator that mixes the
   * two orders can leave Array#sort with an unstable layout.
   */
  function compareNames(a, b) {
    const left = nameParts(a);
    const right = nameParts(b);
    const limit = Math.min(left.length, right.length);
    for (let i = 0; i < limit; i += 1) {
      const [kindA, valueA] = left[i];
      const [kindB, valueB] = right[i];
      if (kindA !== kindB) return kindA - kindB;
      const order = kindA === 0 ? valueA - valueB : nameCollator.compare(valueA, valueB);
      if (order) return order;
    }
    if (left.length !== right.length) return left.length - right.length;
    return nameCollator.compare(String(a), String(b));
  }

  /**
   * The direction a mode reads in when nobody has flipped it: names go A→Z
   * (一→二→三), everything else is a time or a count, where "most recent /
   * most played first" is what the option name promises.
   */
  const SORT_DEFAULT_DIR = {
    recent: 'desc', name: 'asc', playtime: 'desc', added: 'desc', launches: 'desc'
  };

  /** Effective direction for a mode: the player's choice, else the default. */
  function sortDir(mode) {
    const value = state.settings.librarySortDir;
    if (value === 'asc' || value === 'desc') return value;
    return SORT_DEFAULT_DIR[mode] || 'asc';
  }

  /**
   * One button, two states. It reflects the direction currently applied to the
   * list — including the mode's default — so the arrow never disagrees with
   * the order on screen.
   */
  function syncSortDirection(dir) {
    if (!els.libSortDir) return;
    const desc = dir === 'desc';
    els.libSortDir.dataset.dir = desc ? 'desc' : 'asc';
    els.libSortDir.setAttribute('aria-label', desc ? '当前降序，点击切换为升序' : '当前升序，点击切换为降序');
    els.libSortDir.title = desc ? '降序 · 点击切换为升序' : '升序 · 点击切换为降序';
  }

/* ============================================================
   APP PART 08 · export —— 整页长截图导出 —— releaseForExport / settleForExport / finishExport（裁剪框取 .app、clip.scale=1）
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     PAGE EXPORT — one image, the whole page
     ============================================================ */

  // The interface is a fixed-viewport shell: every view scrolls inside its own
  // box and the document itself never grows, so "the whole page" is not
  // something the host can ask for. For the length of one capture the height
  // chain is released instead — the active view leaves absolute positioning and
  // every box between <html> and the scroll container drops its fixed height,
  // max-height and overflow clip. The host then screenshots the resulting size
  // through the DevTools protocol, which is the only WebView2 surface that can
  // paint past the viewport. Everything is restored afterwards, down to the
  // inline priority, so the interface comes back exactly as it was.
  let exportJob = null;

  /** The element that actually scrolls the current view. */
  function exportScroller(root) {
    let best = root;
    let bestOverflow = 0;
    root.querySelectorAll('*').forEach((node) => {
      const overflow = node.scrollHeight - node.clientHeight;
      if (overflow <= bestOverflow + 4) return;
      const style = getComputedStyle(node);
      if (style.overflowY !== 'auto' && style.overflowY !== 'scroll') return;
      best = node;
      bestOverflow = overflow;
    });
    return best;
  }

  function releaseForExport(view) {
    const saved = [];
    const scroller = exportScroller(view);
    const chain = [];
    for (let node = scroller; node; node = node.parentElement) chain.unshift(node);

    const set = (node, prop, value) => {
      saved.push([node, prop, node.style.getPropertyValue(prop), node.style.getPropertyPriority(prop)]);
      node.style.setProperty(prop, value, 'important');
    };

    chain.forEach((node) => {
      set(node, 'height', 'auto');
      set(node, 'max-height', 'none');
      set(node, 'overflow', 'visible');
    });
    // In flow the view is what gives the document its height; absolute and
    // inset:0 it would report zero.
    set(view, 'position', 'static');

    const scrollTops = chain.map((node) => node.scrollTop);
    // The document really is that tall while the capture runs, so the root
    // scrollbar would be painted down the right edge of the image.
    document.documentElement.dataset.exporting = '1';

    const restore = () => {
      for (let i = saved.length - 1; i >= 0; i -= 1) {
        const [node, prop, value, priority] = saved[i];
        if (value) node.style.setProperty(prop, value, priority);
        else node.style.removeProperty(prop);
      }
      chain.forEach((node, index) => { node.scrollTop = scrollTops[index] || 0; });
      delete document.documentElement.dataset.exporting;
    };
    return { restore, scroller };
  }

  /**
   * Waits until the released layout has stopped growing. Covers are <img>
   * elements: the grid is shorter until each decode lands, and a height
   * measured too early leaves the last row cut in half — exactly one frame of
   * difference, in the one place nobody looks until the file is open.
   */
  async function settleForExport(root) {
    const fonts = document.fonts && document.fonts.ready ? document.fonts.ready.catch(() => {}) : Promise.resolve();
    const images = Array.from(root.querySelectorAll('img'))
      .filter((img) => !img.complete)
      .map((img) => new Promise((resolve) => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
      }));
    await Promise.race([
      Promise.all([fonts, ...images]),
      new Promise((resolve) => setTimeout(resolve, 1500))
    ]);
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }

  function finishExport(payload) {
    if (!exportJob) return;
    clearTimeout(exportJob.timer);
    try { exportJob.restore(); } catch (error) { console.warn('export restore', error); }
    exportJob = null;

    if (!payload || payload.ok === false) {
      const reason = payload && payload.error ? ` · ${payload.error}` : '';
      toast(`导出失败${reason}`, 'alert');
      return;
    }
    toast(`已导出 ${payload.width}×${payload.height} · ${payload.folder}`, 'camera');
  }

  async function exportScreenshot() {
    if (!hasBridge || exportJob) return;
    if (state.overlay) {
      toast('先关闭当前窗口再导出', 'info');
      return;
    }
    const view = document.querySelector('.view.is-current');
    if (!view) return;
    audio.select();

    const { restore, scroller } = releaseForExport(view);
    // One frame for the layout pass, then wait for the covers to finish
    // decoding — the grid gets taller as they land.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await settleForExport(view);

    // The capture frame is the app surface itself, not the document. The
    // document is bigger than what the player sees: the backdrop layers hang
    // outside the shell on purpose (`.scene-stack` is inset -3%), so asking for
    // the document hands back a ring of background art around the interface.
    const app = document.querySelector('.app');
    const appBox = app ? app.getBoundingClientRect() : null;
    const viewBox = view.getBoundingClientRect();
    const scrollerBox = scroller.getBoundingClientRect();
    const scrollTop = window.scrollY || 0;
    const width = Math.ceil(Math.max(appBox ? appBox.width : 0, document.documentElement.clientWidth));
    // Four candidates, because every one of them can be the shortest on some
    // view: the flex child bottom, the shell box, the scrolled content, and the
    // scroll container's own content height.
    const height = Math.ceil(Math.max(
      viewBox.bottom + scrollTop,
      appBox ? appBox.height : 0,
      view.scrollHeight,
      scrollerBox.top + scroller.scrollHeight + scrollTop
    ));
    if (width < 2 || height < 2) {
      restore();
      toast('没有可导出的内容', 'info');
      return;
    }

    // 1 = one image pixel per CSS pixel, times the display scale factor, which
    // Chromium applies on its own. Passing devicePixelRatio here as well
    // multiplies it twice: a 125% display came back at 1.5625x, 56% more pixels
    // than the screen has.
    const scale = 1;
    const background = getComputedStyle(document.body).backgroundColor;
    exportJob = {
      restore,
      timer: setTimeout(() => finishExport({ ok: false, error: '导出超时' }), 25000)
    };
    try {
      const result = await call('capturePage', { view: view.id || 'page', width, height, scale, background });
      if (result && result.ok === false) finishExport(result);
    } catch (error) {
      finishExport({ ok: false, error: '无法连接宿主' });
    }
  }

/* ============================================================
   APP PART 09 · share-cards —— 分享卡片 —— 相机键三规格画布（poster/dossier/score）、导出与弹窗
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     SHARE CARDS — the camera button's real job
     ------------------------------------------------------------
     The camera used to export the current page and nothing else,
     which is a debugging tool wearing a share button's icon. It now
     opens a picker with three fixed-size cards:

       poster   1600×900   full-bleed cover, giant hours
       dossier  1200×1500  framed cover above a record sheet
       score    1600×840   cover panel + milestone scoreboard

     One DOM tree, three layouts, and all materials come from the
     active theme (--sc-*), so an exported card looks like it came
     out of the app it was taken from. The page-long screenshot is
     still reachable from the same dialog, one level down.
     ============================================================ */

  const SHARE_VARIANTS = [
    { id: 'poster', name: '封面海报', size: '1600 × 900', note: '全幅封面压巨型时长，横屏与动态最抓眼' },
    { id: 'dossier', name: '档案卡', size: '1200 × 1500', note: '带画框的封面加资料栏，竖版长图' },
    { id: 'score', name: '战绩卡', size: '1600 × 840', note: '时长与里程碑当主角，专门晒进度' }
  ];
  const SHARE_SIZES = { poster: [1600, 900], dossier: [1200, 1500], score: [1600, 840] };

  let shareVariant = 'poster';
  let shareExportJob = null;
  /** Live framing of the card on screen: { x, y, zoom }. Null until a card is
   *  rendered; the dialog seeds it from the game's own card/hero numbers. */
  let shareFraming = null;

  /** 14.5 / 132 — the number only; the unit is set in type. */
  function shareHourText(seconds) {
    const hours = Math.max(0, seconds || 0) / 3600;
    if (hours < 0.1) return '0';
    if (hours < 100) return hours.toFixed(1);
    return String(Math.round(hours));
  }

  function shareAddedText(game) {
    const at = new Date(game.addedUtc || '');
    if (!at || Number.isNaN(at.getTime())) return '本机';
    return `${at.getFullYear()}.${String(at.getMonth() + 1).padStart(2, '0')}`;
  }

  function shareDateText() {
    const now = new Date();
    return `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`;
  }

  /** The one line that makes the card worth posting: where the clock is. */
  function shareTierText(seconds) {
    const tier = playtimeTierIndex(seconds);
    if (tier >= PLAYTIME_TIERS.length) return `里程碑 ${tier} / ${PLAYTIME_TIERS.length} · 已达最终阶段`;
    return `里程碑 ${tier} / ${PLAYTIME_TIERS.length} · 下一阶段 ${PLAYTIME_TIERS[tier]} 小时`;
  }

  function shareGenres(game) {
    const list = (game.genres && game.genres.length ? game.genres : [game.genre || ''])
      .filter(Boolean)
      .filter((genre) => PLATFORM_LABELS[String(genre).toLowerCase()] === undefined)
      .filter((genre) => !(isPlatformGame(game) && String(genre).toLowerCase() === game.source));
    if (!list.length) return [];
    return list.slice(0, 2);
  }

  /**
   * The card itself. Same children for every variant; the stylesheet gives
   * each variant its own grid. Anything that needs a number is computed
   * here, so a theme only ever decides how it looks.
   */
  function shareCardHTML(game) {
    const variant = SHARE_VARIANTS.some((entry) => entry.id === shareVariant) ? shareVariant : 'poster';
    const art = game.heroUrl || game.coverUrl || 'assets/backdrop.jpg';
    const framing = shareFraming || shareFramingFor(game);
    const artStyle = `object-position:${framing.x}% ${framing.y}%;--sc-art-zoom:${framing.zoom}`;
    const genres = shareGenres(game);
    const tier = playtimeTierIndex(game.playtimeSeconds || 0);
    const vars = tierVarsFor(game, game.playtimeSeconds || 0);
    const tierStyle = vars.tier > 0
      ? `--prog-fill:${vars.fill};--prog-fill-soft:${vars.soft};--prog-glow:${vars.glow}`
      : '';
    const ticks = PLAYTIME_TIERS.map((_, index) => {
      const on = index < tier ? ' is-on' : (index === tier ? ' is-next' : '');
      return `<i class="${on.trim()}"></i>`;
    }).join('');
    const index = recordIndexFor(game);
    const total = state.games.length;
    const meta = [];
    genres.forEach((genre) => meta.push(`<span>${esc(genre)}</span>`));
    meta.push(`<span class="sc-age">${esc(game.ageRating || '全年龄')}</span>`);
    if (game.mode) meta.push(`<span>${esc(game.mode)}</span>`);
    const platform = isPlatformGame(game) ? platformShort(game) : '';
    const foot = [];
    foot.push(`<span>启动 ${Math.max(0, game.launchCount || 0)} 次</span>`);
    foot.push('<i></i>');
    foot.push(`<span>${game.lastPlayedUtc ? `${esc(themeWord('lastPlayed', '上次游玩'))} ${relativeTime(game.lastPlayedUtc)}` : '尚未游玩'}</span>`);
    if (game.favorite) { foot.push('<i></i>'); foot.push('<span>★ 收藏</span>'); }
    const player = (state.settings && state.settings.playername) ? state.settings.playername : '播放器';
    const zh = (game.zh || '').trim();
    const name = (game.name || '').trim();
    const showZh = zh && zh.toLowerCase() !== name.toLowerCase();

    return `
      <article class="share-card" data-variant="${variant}" data-prog-tier="${tier}" data-tint="${shareTintOn() ? '1' : '0'}"
               data-no="${String(index).padStart(2, '0')}" data-total="${String(total).padStart(2, '0')}">
        <div class="sc-art"><img src="${esc(art)}" alt="" draggable="false" style="${artStyle}"></div>
        <div class="sc-wash" aria-hidden="true"></div>
        <div class="sc-deco" aria-hidden="true"></div>
        <div class="sc-frame" aria-hidden="true"></div>

        <header class="sc-top">
          <span class="sc-brand">GUGUOVA</span>
          <span class="sc-no">No.${String(index).padStart(2, '0')} / ${String(total).padStart(2, '0')}</span>
        </header>

        <div class="sc-sheet" data-no="${String(index).padStart(2, '0')}" data-total="${String(total).padStart(2, '0')}">
          <div class="sc-main">
            <div class="sc-id">
              <div class="sc-kicker"><i></i>${esc(sourceLabel(game))}<em>·</em>${shareDateText()}</div>
              <h1 class="sc-title">${esc(name || zh || '未命名游戏')}</h1>
              ${showZh ? `<p class="sc-zh">${esc(zh)}</p>` : ''}
              ${game.tagline ? `<p class="sc-tagline">${esc(game.tagline)}</p>` : ''}
              <div class="sc-meta">${meta.join('<em>·</em>')}${platform ? `<em>·</em><span class="sc-plat">${esc(platform)}</span>` : ''}</div>
            </div>

            <div class="sc-score" style="${tierStyle}">
              <span class="sc-label">累计游玩</span>
              <div class="sc-hours"><b>${shareHourText(game.playtimeSeconds)}</b><em>小时</em></div>
              <div class="sc-ladder" aria-hidden="true">${ticks}</div>
              <span class="sc-tier">${shareTierText(game.playtimeSeconds || 0)}</span>
              <div class="sc-facts">
                <div class="sc-fact"><span>启动次数</span><b>${Math.max(0, game.launchCount || 0)}<em>次</em></b></div>
                <div class="sc-fact"><span>里程碑</span><b>${tier}<em>/ ${PLAYTIME_TIERS.length}</em></b></div>
                <div class="sc-fact"><span>${esc(themeWord('lastPlayed', '上次游玩'))}</span><b>${esc(game.lastPlayedUtc ? relativeTime(game.lastPlayedUtc) : '尚未游玩')}</b></div>
                <div class="sc-fact"><span>收录于</span><b>${esc(shareAddedText(game))}</b></div>
              </div>
            </div>
          </div>

          <footer class="sc-foot">
            ${foot.join('')}
            <span class="sc-sign">${esc(player)}<em>·</em>${shareDateText()}</span>
          </footer>
        </div>
      </article>
    `;
  }

  /* ------------------------------------------------------------
     COVER FRAMING + STYLISED COVER
     ------------------------------------------------------------
     A card crops its cover to a near-square plate while the home backdrop
     is ultrawide, so the hero crop regularly cuts the wrong thing out of
     the frame. The card therefore keeps its own numbers (cardPosition /
     cardZoom) and only falls back to the hero ones when the player has
     never touched it — old entries keep the picture they always had.

     The stylised cover is one duotone filter shared by every theme: the
     two ends of the ramp come from --sc-tint-shadow / --sc-tint-high, so
     each theme decides its own ink and the filter is written once.
     ------------------------------------------------------------ */

  const SHARE_FRAME = { x: 50, y: 45, step: 2, minZoom: 1, maxZoom: 2.4, zoomStep: .1 };

  function shareClamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function shareFramingFor(game) {
    const match = String(game.cardPosition || game.heroPosition || '')
      .match(/([\d.]+)\s*%\s+([\d.]+)\s*%/);
    const ownZoom = Number(game.cardZoom);
    const heroZoom = Number(game.heroZoom);
    const zoom = ownZoom >= SHARE_FRAME.minZoom ? ownZoom
      : (heroZoom >= SHARE_FRAME.minZoom ? heroZoom : 1);
    return {
      x: match ? shareClamp(Number(match[1]), 0, 100) : SHARE_FRAME.x,
      y: match ? shareClamp(Number(match[2]), 0, 100) : SHARE_FRAME.y,
      zoom: shareClamp(zoom, SHARE_FRAME.minZoom, SHARE_FRAME.maxZoom)
    };
  }

  /* ------------------------------------------------------------
     PAINTING THE PLATE
     ------------------------------------------------------------
     object-position alone can only pan across the picture's own
     overflow, so the moment the player zooms in, the extra plate could
     no longer be nudged — and zoom-then-nudge is the first thing anyone
     tries. The transform now carries both: scale for the zoom,
     translate for the focus, measured against the real overflow so a
     drag moves the picture exactly as far as the pointer went.

     At zoom 1 the maths collapses to the old object-position result, so
     framings saved before this change look identical.
     ------------------------------------------------------------ */

  /** The plate's box and the footprint a cover-fitted picture needs to fill
      it. Measured on the plate, never on the <img>: the script resizes the
      element to that footprint below, so measuring the element would compound
      on every repaint. */
  function shareArtMetrics(root) {
    const scope = root || els.shareMount;
    const art = scope && scope.querySelector('.sc-art');
    const img = art && art.querySelector('img');
    if (!img) return null;
    const cw = art.clientWidth;
    const ch = art.clientHeight;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (!cw || !ch || !nw || !nh) return null;
    const fit = Math.max(cw / nw, ch / nh);
    return { cw, ch, dw: nw * fit, dh: nh * fit };
  }

  /** How far the plate can travel at the current zoom, in card pixels. */
  function shareArtOverflow(root, zoom, metrics) {
    const box = metrics || shareArtMetrics(root);
    if (!box) return null;
    return {
      x: Math.max(0, box.dw * zoom - box.cw),
      y: Math.max(0, box.dh * zoom - box.ch)
    };
  }

  function paintShareArt(root) {
    const scope = root || els.shareMount;
    const img = scope && scope.querySelector('.sc-art img');
    if (!img || !shareFraming) return;
    const zoom = shareFraming.zoom;
    img.style.setProperty('--sc-art-zoom', String(zoom));
    const metrics = shareArtMetrics(scope);
    if (!metrics) {
      // The picture has not decoded yet: fall back to plain object-position
      // and repaint as soon as it does, so nothing jumps on screen.
      img.style.width = '';
      img.style.height = '';
      img.style.objectPosition = `${shareFraming.x}% ${shareFraming.y}%`;
      img.style.transform = `translate(-50%, -50%) scale(${zoom})`;
      if (!img.dataset.paintBound) {
        img.dataset.paintBound = '1';
        img.addEventListener('load', () => {
          delete img.dataset.paintBound;
          paintShareArt(scope);
        }, { once: true });
      }
      return;
    }
    /* Size the element to the cover footprint. When the element stays the
       size of the frame, object-fit crops the surplus away, and a translate
       can only slide that already-invisible surplus around — which is what
       left a slab of bare paper next to the artwork. Matching the element to
       the footprint means every pixel a pan can reach is still picture, and
       the travel limit is exactly half the overflow on each side. */
    const width = `${metrics.dw.toFixed(2)}px`;
    const height = `${metrics.dh.toFixed(2)}px`;
    if (img.style.width !== width || img.style.height !== height) {
      img.style.width = width;
      img.style.height = height;
      img.style.objectFit = 'cover';
    }
    const overflow = shareArtOverflow(scope, zoom, metrics);
    const tx = (50 - shareFraming.x) / 100 * overflow.x;
    const ty = (50 - shareFraming.y) / 100 * overflow.y;
    img.style.objectPosition = '50% 50%';
    img.style.transform =
      `translate(-50%, -50%) translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${zoom})`;
  }

  /** Move the picture without rebuilding the card, so dragging feels live. */
  function paintShareFraming() {
    if (els.shareZoomValue && shareFraming) {
      els.shareZoomValue.textContent = `${Math.round(shareFraming.zoom * 100)}%`;
    }
    if (!shareFraming) return;
    paintShareArt();
    syncShareFrameControls();
  }

  /** Reset only lights up once the card owns a framing of its own. */
  function syncShareFrameControls() {
    const game = currentGame();
    const own = !!game && (!!String(game.cardPosition || '').trim()
      || Number(game.cardZoom) >= SHARE_FRAME.minZoom);
    if (els.shareFrameReset) els.shareFrameReset.disabled = !own;
  }

  /* ------------------------------------------------------------
     SAVING
     ------------------------------------------------------------
     Every nudge used to be silent: the card moved and that was that.
     A small state word next to the zoom value says whether the number
     on screen is already in the library file.
     ------------------------------------------------------------ */

  let shareFrameTimer = null;

  function setShareSaveState(mode) {
    if (!els.shareSaveState) return;
    els.shareSaveState.dataset.state = mode;
    els.shareSaveState.textContent = mode === 'dirty' ? '未保存'
      : (mode === 'saving' ? '保存中' : '已保存');
  }

  function markShareFramingDirty() {
    setShareSaveState('dirty');
  }

  function scheduleShareFramingSave() {
    const game = currentGame();
    if (!game || !shareFraming) return;
    setShareSaveState('saving');
    clearTimeout(shareFrameTimer);
    shareFrameTimer = setTimeout(async () => {
      shareFrameTimer = null;
      if (!shareFraming) return;
      const position = `${Math.round(shareFraming.x)}% ${Math.round(shareFraming.y)}%`;
      const zoom = Number(shareFraming.zoom.toFixed(2));
      game.cardPosition = position;
      game.cardZoom = zoom;
      if (!hasBridge) {
        setShareSaveState('saved');
        return;
      }
      const result = await call('updateGame', { id: game.id, cardPosition: position, cardZoom: zoom });
      if (!result || !result.ok) {
        setShareSaveState('dirty');
        toast(result?.error || '封面取景保存失败', 'alert');
        return;
      }
      if (result.game) Object.assign(game, result.game);
      setShareSaveState('saved');
      syncShareFrameControls();
    }, 420);
  }

  /** Leaving the dialog or releasing a hold writes through immediately. */
  function flushShareFramingSave() {
    const game = currentGame();
    if (!game || !shareFraming) return;
    clearTimeout(shareFrameTimer);
    shareFrameTimer = null;
    const position = `${Math.round(shareFraming.x)}% ${Math.round(shareFraming.y)}%`;
    const zoom = Number(shareFraming.zoom.toFixed(2));
    if (game.cardPosition === position && Number(game.cardZoom) === zoom) {
      setShareSaveState('saved');
      return;
    }
    game.cardPosition = position;
    game.cardZoom = zoom;
    setShareSaveState('saving');
    if (!hasBridge) { setShareSaveState('saved'); return; }
    call('updateGame', { id: game.id, cardPosition: position, cardZoom: zoom }).then((result) => {
      if (result && result.ok) {
        if (result.game) Object.assign(game, result.game);
        setShareSaveState('saved');
        syncShareFrameControls();
      } else {
        setShareSaveState('dirty');
      }
    }).catch(() => setShareSaveState('dirty'));
  }

  function stepShareFraming(action, options = {}) {
    if (!shareFraming) return;
    const silent = options.silent === true;
    const game = currentGame();
    if (action === 'reset') {
      if (game) {
        // Reset means "follow the hero crop again", not "jump to 50/45":
        // clearing the override is the least surprising way back.
        game.cardPosition = '';
        game.cardZoom = 0;
        if (hasBridge) call('updateGame', { id: game.id, cardPosition: '', cardZoom: 0 });
      }
      shareFraming = game ? shareFramingFor(game) : { x: SHARE_FRAME.x, y: SHARE_FRAME.y, zoom: 1 };
      paintShareFraming();
      setShareSaveState('saved');
      if (!silent) audio.toggle();
      return;
    }
    const step = options.step || SHARE_FRAME.step;
    // Arrows move the picture, not the window onto it — the same direction a
    // drag goes — so the labels ("封面右移") finally match what happens.
    if (action === 'left') shareFraming.x += step;
    else if (action === 'right') shareFraming.x -= step;
    else if (action === 'up') shareFraming.y += step;
    else if (action === 'down') shareFraming.y -= step;
    else if (action === 'zoom-in') shareFraming.zoom += SHARE_FRAME.zoomStep;
    else if (action === 'zoom-out') shareFraming.zoom -= SHARE_FRAME.zoomStep;
    else return;
    shareFraming.x = shareClamp(shareFraming.x, 0, 100);
    shareFraming.y = shareClamp(shareFraming.y, 0, 100);
    shareFraming.zoom = shareClamp(shareFraming.zoom, SHARE_FRAME.minZoom, SHARE_FRAME.maxZoom);
    paintShareFraming();
    scheduleShareFramingSave();
    if (!silent) audio.toggle();
  }

  /* ------------------------------------------------------------
     HOLD TO NUDGE
     ------------------------------------------------------------
     One tap is one step, but nobody nudges a picture two percent at a
     time: holding an arrow now repeats, and the repeat speeds up as the
     hold goes on (260ms before the first repeat, easing down to 45ms),
     which is how every arrow key in every editor feels.
     ------------------------------------------------------------ */

  let shareFrameHold = null;

  function stopShareFrameHold(options = {}) {
    if (!shareFrameHold) return;
    clearTimeout(shareFrameHold.timer);
    if (shareFrameHold.button) shareFrameHold.button.classList.remove('is-holding');
    const repeated = shareFrameHold.repeated === true;
    shareFrameHold = null;
    flushShareFramingSave();
    // One tap already clicked; only a hold needs a closing note.
    if (repeated && options.silent !== true) audio.toggle();
  }

  function beginShareFrameHold(button, action) {
    stopShareFrameHold({ silent: true });
    stepShareFraming(action);
    if (action === 'reset') return;
    const hold = { button, action, timer: null, repeated: false };
    shareFrameHold = hold;
    button.classList.add('is-holding');
    let delay = 260;
    const repeat = () => {
      if (shareFrameHold !== hold) return;
      hold.repeated = true;
      stepShareFraming(action, { silent: true });
      delay = Math.max(45, Math.round(delay * .78));
      hold.timer = setTimeout(repeat, delay);
    };
    hold.timer = setTimeout(repeat, delay);
  }

  /* ------------------------------------------------------------
     DRAG THE COVER
     ------------------------------------------------------------
     Arrows are precise, dragging is fast. The plate follows the
     pointer one-to-one (card pixels, not preview pixels), so pulling
     the picture right shows what is to its left — the picture moves
     with the hand, not against it.
     ------------------------------------------------------------ */

  let shareDrag = null;
  let shareDragEndedAt = 0;

  function beginShareDrag(event) {
    if (!shareFraming || !els.shareMount || event.button !== 0) return;
    const card = els.shareMount.querySelector('.share-card');
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const overflow = shareArtOverflow(null, shareFraming.zoom);
    if (!overflow || rect.width < 2) return;
    shareDrag = {
      id: event.pointerId,
      lastX: event.clientX,
      lastY: event.clientY,
      acc: 0,
      overflow,
      // The preview is the real card scaled down; one preview pixel is
      // this many card pixels.
      ratio: card.offsetWidth / rect.width,
      moved: false
    };
    try { els.shareMount.setPointerCapture(event.pointerId); } catch (error) {}
  }

  function moveShareDrag(event) {
    if (!shareDrag || event.pointerId !== shareDrag.id || !shareFraming) return;
    // Incremental, not "distance from where the press started": once the
    // plate hits an edge the hand and the picture would drift apart, and
    // pulling back would feel stuck.
    const dx = (event.clientX - shareDrag.lastX) * shareDrag.ratio;
    const dy = (event.clientY - shareDrag.lastY) * shareDrag.ratio;
    shareDrag.lastX = event.clientX;
    shareDrag.lastY = event.clientY;
    shareDrag.acc += Math.abs(dx) + Math.abs(dy);
    if (!shareDrag.moved) {
      if (shareDrag.acc < 2) return;
      shareDrag.moved = true;
      els.shareMount.classList.add('is-dragging');
    }
    const overX = Math.max(1, shareDrag.overflow.x);
    const overY = Math.max(1, shareDrag.overflow.y);
    // Only the axes that actually have slack respond; the other stays put.
    if (shareDrag.overflow.x > 1) {
      shareFraming.x = shareClamp(shareFraming.x - (dx / overX) * 100, 0, 100);
    }
    if (shareDrag.overflow.y > 1) {
      shareFraming.y = shareClamp(shareFraming.y - (dy / overY) * 100, 0, 100);
    }
    paintShareFraming();
    markShareFramingDirty();
  }

  function endShareDrag(event) {
    if (!shareDrag || (event && event.pointerId !== shareDrag.id)) return;
    const moved = shareDrag.moved;
    const pointerId = shareDrag.id;
    shareDrag = null;
    if (els.shareMount) els.shareMount.classList.remove('is-dragging');
    try { els.shareMount.releasePointerCapture(pointerId); } catch (error) {}
    if (!moved) return;
    shareDragEndedAt = performance.now();
    flushShareFramingSave();
    audio.select();
  }

  /** Wheel zooms the cover; the dialog never scrolls under the pointer. */
  function zoomShareFraming(delta) {
    if (!shareFraming) return;
    const next = shareClamp(shareFraming.zoom + delta, SHARE_FRAME.minZoom, SHARE_FRAME.maxZoom);
    if (next === shareFraming.zoom) return;
    shareFraming.zoom = next;
    paintShareFraming();
    scheduleShareFramingSave();
  }

  /* ------------------------------------------------------------
     KEYBOARD
     ------------------------------------------------------------
     The dialog is a small editor, so it behaves like one: arrows nudge
     (Shift = 4×), +/- zoom, 0 or R resets, 1/2/3 switch format.
     ------------------------------------------------------------ */

  const SHARE_KEY_STEPS = {
    ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down'
  };

  function handleShareKeydown(event) {
    if (state.overlay !== 'share' || event.altKey || event.ctrlKey || event.metaKey) return false;
    const key = event.key;
    const direction = SHARE_KEY_STEPS[key];
    if (direction) {
      event.preventDefault();
      const times = event.shiftKey ? 4 : 1;
      for (let i = 0; i < times; i += 1) stepShareFraming(direction, { silent: i > 0 });
      return true;
    }
    if (key === '+' || key === '=') {
      event.preventDefault();
      stepShareFraming('zoom-in');
      return true;
    }
    if (key === '-' || key === '_') {
      event.preventDefault();
      stepShareFraming('zoom-out');
      return true;
    }
    if (key === '0' || key === 'r' || key === 'R') {
      event.preventDefault();
      stepShareFraming('reset');
      return true;
    }
    if (key === '1' || key === '2' || key === '3') {
      const target = SHARE_VARIANTS[Number(key) - 1];
      if (!target) return false;
      event.preventDefault();
      chooseShareVariant(target.id);
      return true;
    }
    if (key === 'Enter' && !(event.target && event.target.closest && event.target.closest('button'))) {
      event.preventDefault();
      exportShareCard();
      return true;
    }
    return false;
  }

  function shareTintOn() {
    return !!(state.settings && state.settings.shareTint === true);
  }

  function syncShareTintState() {
    const on = shareTintOn();
    if (els.shareTint) els.shareTint.setAttribute('aria-checked', String(on));
    if (els.shareTintSwitch) els.shareTintSwitch.classList.toggle('on', on);
  }

  function toggleShareTint() {
    state.settings.shareTint = !shareTintOn();
    syncShareTintState();
    const card = els.shareMount && els.shareMount.querySelector('.share-card');
    if (card) {
      card.dataset.tint = state.settings.shareTint ? '1' : '0';
      const img = card.querySelector('.sc-art img');
      if (img) {
        // The filter swap cannot tween, so the plate blinks once.
        img.classList.remove('is-tinting');
        void img.offsetWidth;
        img.classList.add('is-tinting');
        setTimeout(() => img.classList.remove('is-tinting'), 360);
      }
    }
    saveSettings();
    audio.select();
  }

  /** Resolve any CSS colour expression (var() included) to [r, g, b]. */
  function probeCssColor(expression, fallback) {
    const probe = document.createElement('span');
    probe.style.cssText = `position:absolute;left:-9999px;top:0;width:0;height:0;color:${expression}`;
    document.body.appendChild(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    const parts = (resolved.match(/[\d.]+/g) || []).map(Number);
    return parts.length >= 3 ? parts.slice(0, 3) : fallback;
  }

  /** Rewrite the shared duotone ramp from the active theme's two ends. */
  function applyShareTintFilter() {
    const channels = ['scDuoR', 'scDuoG', 'scDuoB'].map((id) => document.getElementById(id));
    if (channels.some((node) => !node)) return;
    const shadow = probeCssColor('var(--sc-tint-shadow, #0a0d13)', [10, 13, 19]);
    const high = probeCssColor('var(--sc-tint-high, #dfe6f2)', [223, 230, 242]);
    const mid = shadow.map((value, i) => Math.round(value + (high[i] - value) * .62));
    const stops = [shadow, mid, high];
    channels.forEach((node, channel) => {
      node.setAttribute('tableValues', stops
        .map((stop) => shareClamp(stop[channel] / 255, 0, 1).toFixed(3))
        .join(' '));
    });
  }

  function shareGameForCard() {
    const game = currentGame();
    if (!game) {
      toast('先选一款游戏再导出卡片', 'info');
      return null;
    }
    return game;
  }

  function renderShareChoices() {
    if (!els.shareChoices) return;
    els.shareChoices.innerHTML = SHARE_VARIANTS.map((variant) => `
      <button class="share-choice" type="button" role="radio"
              data-variant="${variant.id}"
              aria-selected="${variant.id === shareVariant}">
        <span class="share-choice-art" aria-hidden="true"></span>
        <span class="share-choice-copy">
          <span class="share-choice-name">${variant.name}</span>
          <span class="share-choice-note">${variant.note}</span>
          <span class="share-choice-size">${variant.size}</span>
        </span>
      </button>
    `).join('');
  }

  /** Scale the real card down into the preview box, centred both ways. */
  function fitSharePreview() {
    if (!els.shareMount || !els.shareStage) return;
    const card = els.shareMount.querySelector('.share-card');
    if (!card) return;
    const [w, h] = SHARE_SIZES[shareVariant] || SHARE_SIZES.poster;
    const style = getComputedStyle(els.shareStage);
    const availW = els.shareStage.clientWidth - parseFloat(style.paddingLeft || 0) - parseFloat(style.paddingRight || 0);
    const availH = els.shareStage.clientHeight - parseFloat(style.paddingTop || 0) - parseFloat(style.paddingBottom || 0);
    const scale = Math.max(.05, Math.min(availW / w, availH / h));
    card.style.transform = `scale(${scale})`;
    els.shareMount.style.width = `${Math.round(w * scale)}px`;
    els.shareMount.style.height = `${Math.round(h * scale)}px`;
  }

  function renderSharePreview() {
    if (!els.shareMount) return;
    const game = currentGame();
    if (!game) {
      els.shareMount.innerHTML = '';
      return;
    }
    els.shareMount.innerHTML = shareCardHTML(game);
    if (els.shareZoomValue && shareFraming) {
      els.shareZoomValue.textContent = `${Math.round(shareFraming.zoom * 100)}%`;
    }
    // The plate is painted right away so the framing is already in place
    // when the preview appears, instead of snapping a frame later.
    paintShareArt();
    syncShareFrameControls();
    // The image decides the veil's job, so wait one frame for layout before
    // measuring; the card's own size is fixed, only the scale is computed.
    requestAnimationFrame(fitSharePreview);
  }

  function syncShareChoiceState() {
    if (!els.shareChoices) return;
    Array.from(els.shareChoices.querySelectorAll('.share-choice')).forEach((button) => {
      button.setAttribute('aria-selected', button.dataset.variant === shareVariant ? 'true' : 'false');
    });
  }

  function openShareDialog() {
    if (state.overlay) return;
    const game = shareGameForCard();
    if (!game) return;
    if (!hasBridge) {
      toast('导出需要桌面版', 'info');
      return;
    }
    state.lastFocus = document.activeElement;
    state.overlay = 'share';
    document.body.dataset.overlay = 'share';
    shareFraming = shareFramingFor(game);
    syncShareTintState();
    applyShareTintFilter();
    setShareSaveState('saved');
    updateShareExportLabel();
    renderShareChoices();
    renderSharePreview();
    if (els.shareSubtitle) els.shareSubtitle.textContent = `《${shortName(game) || game.name}》· 选一种版式，导出为图片`;
    els.shareOverlay.classList.add('is-open');
    els.shareOverlay.setAttribute('aria-hidden', 'false');
    els.app.inert = true;
    audio.open();
    resizeInertSharePreview();
    setTimeout(() => {
      try {
        const active = els.shareChoices && els.shareChoices.querySelector('[aria-selected="true"]');
        (active || els.shareClose).focus({ preventScroll: true });
      } catch (error) {}
    }, 120);
  }

  /** Opening the dialog changes the stage size, so fit once more. The plate
      is repainted on the same beat: while the dialog is closed its box is
      unmeasurable, so the artwork was drawn in the plain object-position
      fallback and only now can take its real framing. */
  function resizeInertSharePreview() {
    requestAnimationFrame(() => {
      fitSharePreview();
      paintShareArt();
      requestAnimationFrame(fitSharePreview);
    });
  }

  function closeShareDialog() {
    if (state.overlay !== 'share') return;
    // A hold or a drag in flight must not keep ticking behind a closed
    // dialog; the pending framing is written through before we leave.
    stopShareFrameHold({ silent: true });
    endShareDrag();
    flushShareFramingSave();
    state.overlay = null;
    els.shareOverlay.classList.remove('is-open');
    els.shareOverlay.setAttribute('aria-hidden', 'true');
    if (document.body.dataset.overlay === 'share') delete document.body.dataset.overlay;
    els.app.inert = false;
    restoreFocus();
    audio.close();
  }

  function chooseShareVariant(id) {
    if (!SHARE_VARIANTS.some((variant) => variant.id === id) || id === shareVariant) return;
    shareVariant = id;
    syncShareChoiceState();
    renderSharePreview();
    updateShareExportLabel();
    audio.select();
  }

  /** The button says exactly what it will make, at what size. */
  function updateShareExportLabel() {
    if (!els.shareExportLabel) return;
    const size = SHARE_SIZES[shareVariant] || SHARE_SIZES.poster;
    els.shareExportLabel.textContent = shareExportJob
      ? '正在生成…'
      : `导出这张卡 · ${size[0]}×${size[1]}`;
  }

  function setShareExportBusy(busy) {
    if (els.shareExport) {
      els.shareExport.disabled = busy;
      els.shareExport.classList.toggle('is-busy', busy);
      els.shareExport.setAttribute('aria-busy', String(busy));
    }
    updateShareExportLabel();
  }

  /** A card can be exported before its cover has decoded; wait for it so the
   *  framing maths has real pixels to work with. */
  function shareArtReady(root) {
    const img = root && root.querySelector('.sc-art img');
    if (!img || (img.complete && img.naturalWidth)) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => resolve();
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', done, { once: true });
      setTimeout(done, 1500);
    });
  }

  function finishShareExport(payload) {
    if (!shareExportJob) return;
    clearTimeout(shareExportJob.timer);
    shareExportJob = null;
    delete document.documentElement.dataset.shareExport;
    if (els.shareExportStage) els.shareExportStage.innerHTML = '';
    setShareExportBusy(false);
    if (!payload || payload.ok === false) {
      const reason = payload && payload.error ? ` · ${payload.error}` : '';
      toast(`卡片导出失败${reason}`, 'alert');
      return;
    }
    // The file is already on disk; the toast carries the way to it, because
    // "已导出到图片文件夹" always sends people hunting through Explorer.
    toast(`已导出 ${payload.width}×${payload.height} · ${payload.folder}`, 'camera',
      payload.path ? {
        label: '打开文件夹',
        run: () => { call('revealPath', { path: payload.path }); }
      } : null);
  }

  async function exportShareCard() {
    if (!hasBridge || shareExportJob || !els.shareExportStage) return;
    const game = currentGame();
    if (!game) return;
    const variant = shareVariant;
    audio.confirm();
    setShareExportBusy(true);

    // Build the card at full size in normal flow. While the capture runs the
    // app is hidden and the document collapses to exactly the card, so the
    // host's clip (0,0 → w×h) IS the card — no viewport-width widening.
    els.shareExportStage.innerHTML = shareCardHTML(game);
    closeShareDialog();
    document.documentElement.dataset.shareExport = variant;

    await new Promise((resolve) => requestAnimationFrame(resolve));
    // The cover may still be decoding; the framing needs its pixel size.
    await shareArtReady(els.shareExportStage);
    paintShareArt(els.shareExportStage);
    await settleForExport(els.shareExportStage);

    const card = els.shareExportStage.querySelector('.share-card');
    if (!card) {
      delete document.documentElement.dataset.shareExport;
      els.shareExportStage.innerHTML = '';
      setShareExportBusy(false);
      return;
    }
    const width = Math.ceil(card.getBoundingClientRect().width);
    const height = Math.ceil(card.getBoundingClientRect().height);
    const background = getComputedStyle(card).backgroundColor;
    shareExportJob = {
      timer: setTimeout(() => finishShareExport({ ok: false, error: '导出超时' }), 25000)
    };
    try {
      const result = await call('capturePage', {
        view: `card-${variant}`, width, height, scale: 1, background, exact: true
      });
      if (result && result.ok === false) finishShareExport(result);
    } catch (error) {
      finishShareExport({ ok: false, error: '无法连接宿主' });
    }
  }

  const findGame = (id) => state.games.find((game) => game.id === id) || null;  const fullName = (game) => {
    if (!game) return '';
    const zh = (game.zh || '').trim();
    const en = (game.name || '').trim();
    if (!en || zh.toLowerCase() === en.toLowerCase()) return zh || en;
    return [zh, en].filter(Boolean).join(' · ');
  };

  /**
   * Steam imports sometimes store "中文名 English Name" in `zh`.
   * Cards and the dock only want the Chinese head; the English stays
   * available as the secondary line or the hero title.
   */
  const shortName = (game) => {
    if (!game) return '';
    const source = (game.zh || game.name || '').trim();
    if (!source) return '';
    // "沉睡的法则 Things as They Are" → "沉睡的法则"; pure Latin names
    // (Emberwaltz) and pure Chinese names are returned unchanged.
    const head = (source.match(/^[^A-Za-z\u00C0-\u024F]+/) || [''])[0].trim();
    return head || source;
  };
  const currentGame = () => state.games[state.index] || null;
  const clamp01Value = (value) => Math.max(0, Math.min(1, value));

  /* ------------------------------------------------------------
     SHELF · a hidden game is off the shelf
     ------------------------------------------------------------
     Hiding a title removed it from the library grid but left it in the
     home strip, so the cover, the card band and the "46 款" count kept
     advertising a game the player had just hidden (user report). The
     array stays complete — the library filter, the detail sheet and
     every index lookup depend on it — but nothing on the home page is
     drawn from a hidden entry any more.
     ------------------------------------------------------------ */

  /** How many games the home shelf actually shows. */
  function shelfCount() {
    let count = 0;
    for (const game of state.games) if (!game.hidden) count += 1;
    return count;
  }

  /** Walk from `from` in `dir` and return the nearest index the shelf shows. */
  function resolveShelfIndex(from, dir) {
    const total = state.games.length;
    if (!total) return -1;
    const step = dir >= 0 ? 1 : -1;
    for (let offset = 0; offset < total; offset += 1) {
      const at = ((from + step * offset) % total + total) % total;
      if (!state.games[at].hidden) return at;
    }
    return -1;
  }

  /** The strip skips hidden entries, so a tile is found by its game index,
   *  never by its position among the children. */
  function tileForIndex(index) {
    return els.rail.querySelector(`.tile[data-index="${index}"]`);
  }

  /**
   * Cover plates are the loading state: the skeleton shimmer stays until
   * the image has decoded, then it cross-fades in. Broken art is marked
   * once so the CSS fallback can take over.
   */
  function markMedia(root = document) {
    $$('img', root).forEach((img) => {
      if (img.dataset.mediaBound) return;
      img.dataset.mediaBound = '1';
      const done = () => img.classList.add('is-loaded');
      if (img.complete && img.naturalWidth) done();
      else img.addEventListener('load', done, { once: true });
      img.addEventListener('error', () => {
        img.classList.add('is-missing');
        img.classList.remove('is-loaded');
      }, { once: true });
    });
  }

  const motionMs = (name, fallback) => (window.NovaMotion ? window.NovaMotion.duration(name) : fallback);

  /* Toasts can carry one follow-up action. A finished export is the reason:
     "已导出到图片文件夹" without a way there is just homework for the player. */
  let toastAction = null;

  function hideToast() {
    clearTimeout(state.toastTimer);
    state.toastTimer = null;
    els.toast.classList.remove('show');
  }

  function toast(message, icon = 'check', action = null) {
    if (state.overlay === 'launch' || state.overlay === 'sleep') return;
    const use = els.toast.querySelector('use');
    if (use) use.setAttribute('href', `#i-${icon}`);
    els.toastText.textContent = message;
    if (els.toastAction) {
      const usable = !!(action && action.label);
      els.toastAction.hidden = !usable;
      els.toastAction.textContent = usable ? action.label : '';
      toastAction = usable ? action : null;
    }
    els.toast.classList.add('show');
    clearTimeout(state.toastTimer);
    // An action needs long enough to be read and clicked.
    state.toastTimer = setTimeout(hideToast, action ? 7000 : 3000);
  }

  function updateClock() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const weekdayShort = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()];
    const weekdayLong = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][now.getDay()];
    const month = now.getMonth() + 1;
    const day = now.getDate();
    els.clockTime.textContent = `${hh}:${mm}`;
    els.clockDate.textContent = `${month}月${day}日 · ${weekdayShort}`;
    els.sleepTime.textContent = `${hh}:${mm}`;
    els.sleepDate.textContent = `${now.getFullYear()} · ${String(month).padStart(2, '0')} · ${String(day).padStart(2, '0')} · ${weekdayLong}`;
  }

  function formatHours(seconds) {
    if (!seconds) return '0 分钟';
    if (seconds < 60) return '不到 1 分钟';
    const hours = seconds / 3600;
    if (hours < 1) return `${Math.max(1, Math.round(seconds / 60))} 分钟`;
    if (hours < 100) return `${hours.toFixed(1)} 小时`;
    return `${Math.round(hours)} 小时`;
  }

  function formatHoursShort(seconds) {
    if (!seconds || seconds < 60) return '0 小时';
    const hours = seconds / 3600;
    return hours < 1 ? '<1 小时' : `${hours < 100 ? hours.toFixed(1) : Math.round(hours)} 小时`;
  }

  function relativeTime(iso) {
    if (!iso) return '尚未游玩';
    const then = new Date(iso);
    if (Number.isNaN(then.getTime())) return '尚未游玩';
    const diff = Date.now() - then.getTime();
    const minute = 60000;
    const hour = 3600000;
    const day = 86400000;
    if (diff < minute) return '刚刚';
    if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
    if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
    if (diff < day * 7) return `${Math.floor(diff / day)} 天前`;
    return `${then.getMonth() + 1} 月 ${then.getDate()} 日`;
  }

  /* Themes may rename a handful of fixed phrases through theme.json's
     "lexicon" block (DUSK turns "上次游玩" into "上次委托"). Unknown keys fall
     back to the shared wording, so a theme can never blank out the UI. */
  function themeWord(key, fallback) {
    try {
      const theme = window.NovaTheme ? window.NovaTheme.find(window.NovaTheme.activeId) : null;
      const value = theme && theme.lexicon ? theme.lexicon[key] : null;
      return typeof value === 'string' && value.trim() ? value.trim() : fallback;
    } catch (error) {
      return fallback;
    }
  }

  function restoreFocus() {
    const target = state.lastFocus;
    if (!target || !document.contains(target)) return;
    setTimeout(() => {
      try { target.focus({ preventScroll: true }); } catch (error) {}
    }, 70);
  }

  /** The surface registry owns the shared open/close DOM contract.
      Business state, rendering and audio stay in this file. */
  function openSurface(id, options = {}) {
    if (window.NovaSurfaces) window.NovaSurfaces.open(id, Object.assign({ focus: false }, options));
  }

  function closeSurface(id, options = {}) {
    if (window.NovaSurfaces) window.NovaSurfaces.close(id, Object.assign({ focus: false }, options));
  }

  function setNav(view, options = {}) {
    const buttons = $$('.nav-btn');
    buttons.forEach((button) => {
      const active = button.dataset.nav === view;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
    });
    document.documentElement.dataset.view = view;

    const glide = $('.nav-glide');
    const active = buttons.find((button) => button.dataset.nav === view);
    if (glide && active) {
      const instant = options.instant === true;
      if (instant) {
        glide.classList.add('is-instant');
        requestAnimationFrame(() => requestAnimationFrame(() => glide.classList.remove('is-instant')));
      }
      const nav = active.parentElement;
      glide.style.width = `${active.offsetWidth}px`;
      glide.style.transform = `translateX(${active.offsetLeft - nav.clientLeft}px)`;
    }
  }

  function closePopovers() {
    [els.notifPanel, els.profileMenu].forEach((panel) => {
      panel.classList.remove('is-open');
      panel.setAttribute('aria-hidden', 'true');
    });
    els.notifBtn.setAttribute('aria-expanded', 'false');
    els.profileBtn.setAttribute('aria-expanded', 'false');
  }

/* ============================================================
   APP PART 10 · accent —— 强调色解算（可读对比度、CTA 底字配对）+ 背景层 BACKDROP
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     ACCENT / CTA
     ============================================================ */

  function applyAccent(game) {
    const root = document.documentElement;
    const system = state.settings.styleMode === 'system';
    const themed = root.classList.contains('theme-custom');

    // A theme owns its palette. Cover colours may still tint the backdrop
    // scrim, but they must not repaint labels, badges or progress text.
    // Tokens declared by a theme are restored instead of being wiped.
    if (themed) {
      const theme = window.NovaTheme ? window.NovaTheme.find(state.theme) : null;
      const tokens = (theme && theme.tokens) || {};
      ['--accent', '--accent-2', '--glow', '--accent-text', '--accent-on'].forEach((name) => {
        if (tokens[name]) root.style.setProperty(name, tokens[name]);
        else root.style.removeProperty(name);
      });
      CTA_VARS.forEach((name) => root.style.removeProperty(name));
      root.style.removeProperty('--accent-solid');
      root.style.removeProperty('--accent-on-solid');
      root.style.setProperty('--scrim-rgb', game?.scrim || '10, 10, 8');
      return;
    }

    if (!game) {
      root.style.setProperty('--accent', system ? '#e7dcc9' : '#ffb45e');
      root.style.setProperty('--accent-2', system ? '#c7b79d' : '#ff6b79');
      root.style.setProperty('--glow', system ? 'rgba(231, 220, 201, .16)' : 'rgba(255, 172, 96, .32)');
      root.style.setProperty('--accent-text', system ? '#e7dcc9' : readableAccentText('#ffb45e'));
      root.style.setProperty('--accent-on', readableOn(system ? '#e7dcc9' : '#ffb45e'));
      root.style.setProperty('--scrim-rgb', '16, 12, 10');
      CTA_VARS.forEach((name) => root.style.removeProperty(name));
      root.style.removeProperty('--accent-solid');
      root.style.removeProperty('--accent-on-solid');
      return;
    }
    root.style.setProperty('--accent', system ? '#e7dcc9' : game.accent);
    root.style.setProperty('--accent-2', system ? '#c7b79d' : game.accent2);
    root.style.setProperty('--glow', system ? 'rgba(231, 220, 201, .16)' : game.glow);
    root.style.setProperty('--accent-text',
      system ? '#e7dcc9' : readableAccentText(game.accent || '#ffb45e'));
    root.style.setProperty('--accent-on',
      readableOn(system ? '#e7dcc9' : (game.accent || '#ffb45e')));
    root.style.setProperty('--scrim-rgb', game.scrim || '16, 12, 10');
    if (!system) {
      // Solid accent plates (sheet buttons) get a guaranteed-AA pair: the
      // cover accent as the plate, ink/white solved against it, the plate
      // nudged only when the accent sits in the mid-tone dead band.
      const solid = solveSolidPair(game.accent || '#ffb45e');
      root.style.setProperty('--accent-solid', solid.plate);
      root.style.setProperty('--accent-on-solid', solid.fg);
    } else {
      root.style.removeProperty('--accent-solid');
      root.style.removeProperty('--accent-on-solid');
    }
  }

  function ctaClassFor(game) {
    return state.settings.styleMode === 'adaptive' && game ? 'cta-adaptive' : 'cta-system';
  }

  const CTA_VARS = [
    '--cta-a', '--cta-b', '--cta-a-hover', '--cta-b-hover',
    '--cta-fg', '--cta-border', '--cta-glow'
  ];

  /* The original cover-directed palettes. These are the prototype's
     hand-tuned button colours; games we don't recognise fall back to the
     live cover sampler below. */
  const CTA_PALETTES = [
    { className: 'cta-emberwaltz', match: /(emberwaltz|星火圆舞曲)/i },
    { className: 'cta-cobalt-hour', match: /(cobalt\s*hour|钴蓝时刻)/i },
    { className: 'cta-sanctum', match: /(sanctum|圣所)/i },
    { className: 'cta-shatterline', match: /(shatterline|碎裂战线)/i },
    { className: 'cta-sunroom', match: /(sunroom|晴日小屋)/i },
    { className: 'cta-moonbound', match: /(moonbound|月誓)/i },
    { className: 'cta-neon-hearts', match: /(neon\s*hearts|霓虹心跳)/i }
  ];

  const CTA_CLASSES = ['cta-adaptive', 'cta-system'].concat(CTA_PALETTES.map((p) => p.className));

  function ctaPaletteFor(game) {
    if (!game) return null;
    const haystack = `${game.id || ''} ${game.name || ''} ${game.zh || ''}`;
    return CTA_PALETTES.find((palette) => palette.match.test(haystack)) || null;
  }

  function clearCtaVars(element) {
    CTA_VARS.forEach((name) => element.style.removeProperty(name));
  }

  function setElementCta(element, className, game, forceAdaptive = false) {
    if (!element) return;
    const themed = document.documentElement.classList.contains('theme-custom');
    const effective = forceAdaptive ? 'cta-adaptive' : className;
    CTA_CLASSES.forEach((name) => element.classList.remove(name));
    element.classList.add(effective);

    const palette = !themed && effective === 'cta-adaptive' ? ctaPaletteFor(game) : null;
    if (palette) {
      element.classList.add(palette.className);
      clearCtaVars(element);
    } else if (effective === 'cta-adaptive') {
      applyCtaVars(element, game);
    } else {
      clearCtaVars(element);
    }
  }

  /**
   * Buttons stay the same capsule; only their colour is derived from the
   * cover palette. Text contrast is computed, never guessed.
   */
  /**
   * The cover-directed CTA pair, solved once and reused everywhere a button
   * carries the game's colour: the plate is the lightened accent, the text is
   * picked by computed luma. "Text contrast is computed, never guessed."
   */
  function ctaVarsFor(game) {
    const a = game && (game.accent || '#ffd88a');
    const b = game && (game.accent2 || a);
    if (!a) return null;
    const plateA = lighten(a, .36);
    const plateB = lighten(b, .16);
    /* The label is solved against the plate it will actually sit on — the
       midpoint of the two-stop gradient — by measured contrast. A luma
       threshold guesses: a rose plate at .55 luma kept white type at 3.0:1
       while the dark ink would have cleared 7:1. */
    const plate = mixHex(plateA, plateB, .5);
    const darkInk = '#161008';
    const lightInk = '#fff8ee';
    const wantDark = contrastRatio(darkInk, plate) >= contrastRatio(lightInk, plate);
    const fg = wantDark ? darkInk : lightInk;
    const border = wantDark ? 'rgba(20, 14, 10, .22)' : 'rgba(255, 250, 240, .45)';
    const { r, g, b: blue } = parseHex(plate);
    return {
      '--cta-a': plateA,
      '--cta-b': plateB,
      '--cta-a-hover': lighten(a, .48),
      '--cta-b-hover': lighten(b, .28),
      '--cta-fg': fg,
      '--cta-border': border,
      '--cta-glow': `rgba(${r}, ${g}, ${blue}, .55)`
    };
  }

  function applyCtaVars(element, game) {
    if (!element) return;
    // A theme owns its button language; the cover palette must not repaint it.
    if (document.documentElement.classList.contains('theme-custom')) {
      ['--cta-a', '--cta-b', '--cta-a-hover', '--cta-b-hover', '--cta-fg', '--cta-border', '--cta-glow']
        .forEach((name) => element.style.removeProperty(name));
      return;
    }
    const vars = ctaVarsFor(game);
    if (!vars) {
      element.style.removeProperty('--cta-a');
      element.style.removeProperty('--cta-b');
      return;
    }
    Object.entries(vars).forEach(([name, value]) => element.style.setProperty(name, value));
  }

  function updatePrimaryButton(button, labelElement, game) {
    if (!button) return;
    const info = actionInfo(game);
    const use = button.querySelector('use');
    if (use) use.setAttribute('href', `#i-${info.icon}`);
    button.disabled = info.disabled;
    button.title = canForceKill(game) ? '长按 3 秒强制结束游戏进程' : '';
    if (labelElement) labelElement.textContent = info.label;
    const className = game && state.settings.styleMode === 'adaptive' ? 'cta-adaptive' : 'cta-system';
    setElementCta(button, className, game);
  }

  function actionInfo(game) {
    if (!game) return { icon: 'plus', label: '添加游戏', disabled: false };
    if (state.running.has(game.id)) return { icon: 'stop', label: '游戏运行中', disabled: false };
    if (launcherOnly(game)) return { icon: 'play', label: '切换到启动器', disabled: false };
    if (!game.exists) return { icon: 'alert', label: '程序缺失', disabled: false };
    return { icon: 'play', label: game.playtimeSeconds > 0 || game.launchCount > 0 ? '继续游戏' : '开始游戏', disabled: false };
  }

  /* ============================================================
     BACKDROP
     ============================================================ */

  const backdropLayers = [];
  let activeLayer = 0;
  let backdropToken = 0;

  /**
   * Themes are pure CSS and cannot see the selected game. Publishing the
   * current hero as a custom property lets a theme use the real game art
   * inside its own composition (a framed portrait, a stamped print, …)
   * without duplicating the image or touching the DOM.
   */
  function publishHeroVar(game) {
    const root = document.documentElement;
    const url = game && game.heroUrl;
    if (!url) {
      root.style.removeProperty('--nova-hero');
      root.style.removeProperty('--nova-hero-position');
      root.style.removeProperty('--nova-hero-size');
      return;
    }
    root.style.setProperty('--nova-hero', `url("${String(url).replace(/"/g, '%22')}")`);
    // DUSK / GRIMOIRE / NIGHTFLIGHT / STEAM paint the hero as a themed
    // background instead of the shared .scene <img>. Publishing the same
    // framing lets those compositions obey the appearance editor too.
    const framing = framingFor(game);
    const zoom = clampNumber(framing.zoom, 1, 2.4);
    root.style.setProperty('--nova-hero-position', `${Math.round(framing.x)}% ${Math.round(framing.y)}%`);
    root.style.setProperty('--nova-hero-size', zoom > 1.001 ? `auto ${(zoom * 100).toFixed(1)}%` : 'cover');
  }

  function buildBackdrop() {
    // A previous game's pending image load must not reappear after hiding it.
    backdropToken += 1;
    activeLayer = 0;
    els.sceneStack.innerHTML = '';
    backdropLayers.length = 0;
    for (let i = 0; i < 2; i += 1) {
      const layer = document.createElement('div');
      layer.className = 'scene';
      const image = document.createElement('img');
      image.alt = '';
      image.decoding = 'async';
      image.draggable = false;
      layer.appendChild(image);
      els.sceneStack.appendChild(layer);
      backdropLayers.push(layer);
    }
    if (backdropLayers[0]) backdropLayers[0].classList.add('is-active');
    const game = stageGame();
    publishHeroVar(game);
    const image = $('img', backdropLayers[0]);
    if (image) {
      image.src = game ? game.heroUrl : 'assets/backdrop.jpg';
      applyHeroFraming(image, framingFor(game), true);
    }
  }

  function setBackdrop(game, instant = false) {
    if (!backdropLayers.length || !game) return;
    publishHeroVar(game);
    const token = ++backdropToken;
    const nextIndex = 1 - activeLayer;
    const next = backdropLayers[nextIndex];
    const image = $('img', next);
    const same = image.getAttribute('src') === game.heroUrl;

    const activate = () => {
      if (token !== backdropToken) return;
      applyHeroFraming(image, framingFor(game), true);
      next.classList.add('is-active');
      backdropLayers[activeLayer].classList.remove('is-active');
      activeLayer = nextIndex;
    };

    if (!same) image.src = game.heroUrl;
    applyHeroFraming(image, framingFor(game), true);

    if (same && image.complete && image.naturalWidth) {
      if (instant) {
        backdropLayers.forEach((layer, index) => layer.classList.toggle('is-active', index === nextIndex));
        activeLayer = nextIndex;
        return;
      }
      requestAnimationFrame(activate);
      return;
    }
    if (image.complete && image.naturalWidth) {
      requestAnimationFrame(activate);
      return;
    }
    image.onload = activate;
    image.onerror = activate;
  }

/* ============================================================
   APP PART 11 · playtime —— 游玩时长里程碑阶梯 —— 21 节点区间语义、HSL 最短弧插值、--prog-* 变量发布
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     PLAYTIME LADDER — 游玩时长里程碑变色
     Twenty-one colour milestones (hours). A bar's fill colour
     holds between nodes and steps at each one; the fill WIDTH
     always shows progress toward the NEXT node, so a late-game
     bar reads as "on its way" instead of pinned (user decision).
     Each theme declares six anchors --prog-l0..l5 in its own
     palette; the 21 nodes spread across them:
       l0 base · 50..200 → l0→l1 · 300..1000 → l1→l2
       1500..5000 → l2→l3 · 6000..9000 → l3→l4 · 10000 → l5
     Steps are interpolated in HSL (shortest hue arc, S/L lerp) so
     every hop stays vivid and clearly distinct — anchor pairs are
     chosen 90°+ apart (or with a large S/L swing) for that. Plain
     JS only (no color-mix) so the legacy WebView2 109 renderer
     paints the same ladder. Every track gets --prog-fill /
     --prog-fill-soft / --prog-fill-deep / --prog-glow +
     data-prog-tier="0..21" published on itself.
     ============================================================ */

  const PLAYTIME_TIERS = [50, 75, 100, 150, 200, 300, 400, 500, 650, 800, 1000, 1500, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000];
  const PLAYTIME_ERAS = [
    { from: 0, to: 1, nodes: 5 },
    { from: 1, to: 2, nodes: 6 },
    { from: 2, to: 3, nodes: 5 },
    { from: 3, to: 4, nodes: 4 }
  ];

  function playtimeHours(seconds) { return (seconds || 0) / 3600; }

  /** 0 = a theme's base colour; 1..20 = milestone index; 21 = the finale. */
  function playtimeTierIndex(seconds) {
    const hours = playtimeHours(seconds);
    for (let i = 0; i < PLAYTIME_TIERS.length; i += 1) {
      if (hours < PLAYTIME_TIERS[i]) return i;
    }
    return PLAYTIME_TIERS.length;
  }

  /** Fill width = distance to the next colour node. [0,50) climbs toward
      the first node; every later segment refills from zero; the finale
      holds at 100%. Running games keep their forced 100% upstream. */
  function playtimePct(seconds) {
    const tier = playtimeTierIndex(seconds);
    if (tier <= 0) return Math.min(100, Math.round((playtimeHours(seconds) / PLAYTIME_TIERS[0]) * 100));
    if (tier >= PLAYTIME_TIERS.length) return 100;
    const start = PLAYTIME_TIERS[tier - 1];
    const end = PLAYTIME_TIERS[tier];
    return Math.min(100, Math.round(((playtimeHours(seconds) - start) / (end - start)) * 100));
  }

  function normalizeColor(value) {
    const text = String(value || '').trim();
    let match = text.match(/^#([0-9a-f]{6})$/i);
    if (match) return `#${match[1].toLowerCase()}`;
    match = text.match(/^#([0-9a-f]{3})$/i);
    if (match) return `#${match[1][0]}${match[1][0]}${match[1][1]}${match[1][1]}${match[1][2]}${match[1][2]}`;
    match = text.match(/^rgba?\(([^)]+)\)$/i);
    if (match) {
      const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
        return toHex({ r: parts[0], g: parts[1], b: parts[2] });
      }
    }
    return null;
  }

  function hexGlow(hex) {
    const { r, g, b } = parseHex(hex);
    return `rgba(${r}, ${g}, ${b}, .35)`;
  }

  let progLadderCache = { id: null, anchors: null };

  /** The active theme's declared anchors. Computed styles resolve var()
      chains, so themes may reference their own tokens; values must land
      as plain colours for the legacy renderer. */
  function themeProgLadder() {
    const id = (window.NovaTheme && window.NovaTheme.activeId) || 'nova';
    if (progLadderCache.id === id && progLadderCache.anchors) return progLadderCache.anchors;
    const styles = getComputedStyle(document.documentElement);
    const anchors = [];
    for (let i = 0; i < 6; i += 1) anchors.push(normalizeColor(styles.getPropertyValue(`--prog-l${i}`)));
    progLadderCache.id = id;
    progLadderCache.anchors = anchors;
    return anchors;
  }

  /** Prestige ramp for themes without a declared ladder — and nova's own
      ladder, which stays cover-directed like everything else on that page.
      Cover pairs skew dark/muted, and the bars sit on the dark hero, so the
      ramp LIFTS as it climbs (dark-mode rule: lighter tonal variants, not
      deeper ones): cover accent → lifted secondary → warm amber → gold →
      bright gold → white-hot finale. */
  function deriveLadder(baseHex, secondHex) {
    const base = normalizeColor(baseHex) || '#ffb45e';
    const second = normalizeColor(secondHex) || mixHex(base, '#ffffff', .35);
    return [
      base,
      lighten(second, .18),
      mixHex(lighten(second, .32), '#e8b04a', .45),
      mixHex('#e8b04a', '#ffe9b0', .35),
      lighten('#e8b04a', .45),
      lighten('#fff3d6', .3)
    ];
  }

  function progLadderFor(game) {
    if (state.settings.styleMode === 'system') return deriveLadder('#e7dcc9', '#c7b79d');
    const root = document.documentElement;
    if (root.classList.contains('theme-custom')) {
      const anchors = themeProgLadder();
      if (anchors.every((color) => color)) return anchors;
      // A theme without a ladder still owns its palette: derive from its
      // accent tokens, never from the cover.
      const styles = getComputedStyle(root);
      return deriveLadder(styles.getPropertyValue('--accent'), styles.getPropertyValue('--accent-2'));
    }
    return deriveLadder((game && game.accent) || '#ffb45e', (game && game.accent2) || '#ff6b79');
  }

  function hexToHsl(hex) {
    const r = parseHex(hex).r / 255;
    const g = parseHex(hex).g / 255;
    const b = parseHex(hex).b / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > .5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
    }
    return { h, s, l };
  }

  function hslToHex(h, s, l) {
    h = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    const to = (v) => Math.max(0, Math.min(255, Math.round((v + m) * 255)));
    return `#${[to(r), to(g), to(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  }

  /** Perceptual mix: hue walks its shortest arc (wrap-aware) while
      saturation/lightness lerp linearly. Unlike RGB mixing this never
      cancels two anchors into a desaturated mid-tone, so adjacent
      milestone colours stay vivid and clearly distinct. */
  function mixHsl(a, b, amount) {
    const first = hexToHsl(a);
    const second = hexToHsl(b);
    let dh = second.h - first.h;
    if (dh > 180) dh -= 360;
    if (dh < -180) dh += 360;
    return hslToHex(
      first.h + dh * amount,
      first.s + (second.s - first.s) * amount,
      first.l + (second.l - first.l) * amount
    );
  }

  /** Colour at a tier: each era spreads evenly across its anchor pair. */
  function tierColorAt(anchors, tier) {
    if (tier <= 0) return anchors[0];
    if (tier >= PLAYTIME_TIERS.length) return anchors[5];
    let offset = tier - 1;
    for (const era of PLAYTIME_ERAS) {
      if (offset < era.nodes) return mixHsl(anchors[era.from], anchors[era.to], (offset + 1) / era.nodes);
      offset -= era.nodes;
    }
    return anchors[5];
  }

  function tierVarsFor(game, seconds) {
    const tier = playtimeTierIndex(seconds);
    const fill = tierColorAt(progLadderFor(game), tier);
    return {
      tier,
      fill,
      soft: mixHex(fill, '#ffffff', .34),
      deep: mixHex(fill, '#050609', .34),
      glow: hexGlow(fill)
    };
  }

  /** Publish the tier state onto a track container. The fill inherits the
      variables; data-prog-tier lets themes branch per node (finale etc.).
      Tier 0 publishes NOTHING — surfaces keep their own base colours, so
      [0, 50h) is pixel-identical to today even for themes whose chrome
      tracks and on-art fills use different base colours. */
  function applyTier(track, game) {
    if (!track) return;
    const vars = tierVarsFor(game, game ? game.playtimeSeconds : 0);
    if (vars.tier <= 0) {
      ['--prog-fill', '--prog-fill-soft', '--prog-fill-deep', '--prog-glow'].forEach((name) => track.style.removeProperty(name));
      track.dataset.progTier = '0';
      track.classList.remove('is-tier-max');
      return;
    }
    track.style.setProperty('--prog-fill', vars.fill);
    track.style.setProperty('--prog-fill-soft', vars.soft);
    track.style.setProperty('--prog-fill-deep', vars.deep);
    track.style.setProperty('--prog-glow', vars.glow);
    track.dataset.progTier = String(vars.tier);
    track.classList.toggle('is-tier-max', vars.tier >= PLAYTIME_TIERS.length);
  }

  /** Inline attribute twin of applyTier() for template-built tracks. */
  function progTierAttrs(game) {
    const vars = tierVarsFor(game, game.playtimeSeconds || 0);
    const max = vars.tier >= PLAYTIME_TIERS.length ? ' is-tier-max' : '';
    if (vars.tier <= 0) return { max, attrs: ` data-prog-tier="0"` };
    return {
      max,
      attrs: ` style="--prog-fill:${vars.fill};--prog-fill-soft:${vars.soft};--prog-fill-deep:${vars.deep};--prog-glow:${vars.glow}" data-prog-tier="${vars.tier}"`
    };
  }

  function nextTierText(seconds) {
    const tier = playtimeTierIndex(seconds);
    if (tier >= PLAYTIME_TIERS.length) return '已达最终阶段';
    return `下一阶段 · ${PLAYTIME_TIERS[tier]} 小时`;
  }

/* ============================================================
   APP PART 12 · hero —— 首页主视觉 HERO + 选中 SELECTION + 图标带 RAIL（货架语义：隐藏游戏不参与）
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     HERO
     ============================================================ */

  function launcherOnly(game) {
    return !!game && state.launchers.has(game.id) && !state.running.has(game.id);
  }

  function isActiveGame(game) {
    return !!game && (state.running.has(game.id) || state.launchers.has(game.id));
  }

  function progressInfo(game) {
    if (!game) {
      return { pct: 0, pctText: '—', title: '没有游戏', sub: '按 A 导入或添加', icon: 'clock' };
    }
    if (state.running.has(game.id)) {
      const session = state.running.get(game.id);
      const started = new Date(session.startedUtc).getTime();
      const minutes = Math.max(0, Math.floor((Date.now() - started) / 60000));
      return {
        pct: 100,
        pctText: '运行中',
        title: '正在运行',
        sub: minutes < 1 ? '刚刚启动' : `已运行 ${minutes} 分钟`,
        icon: 'stop'
      };
    }
    if (launcherOnly(game)) {
      return { pct: playtimePct(game.playtimeSeconds), pctText: '未计时', title: '启动器运行中',
        sub: '进入游戏后开始计时', icon: 'clock' };
    }
    if (!game.exists) {
      return { pct: 0, pctText: '缺失', title: '找不到游戏程序', sub: '在管理面板中重新指定路径', icon: 'alert' };
    }
    const total = game.playtimeSeconds || 0;
    const pct = playtimePct(total);
    return {
      pct,
      pctText: formatHoursShort(total),
      title: game.lastPlayedUtc ? `${themeWord('lastPlayed', '上次游玩')} ${relativeTime(game.lastPlayedUtc)}` : '还没玩过',
      sub: game.playtimeSeconds ? `累计 ${formatHours(game.playtimeSeconds)}` : '启动后开始计时',
      icon: 'clock'
    };
  }

  function heroStatus(game) {
    if (!game) {
      return { label: '开始', dim: '还没有游戏' };
    }
    if (state.running.has(game.id)) {
      return { label: '运行中', dim: '游戏已启动' };
    }
    if (launcherOnly(game)) return { label: '运行中', dim: '启动器已打开，未计时' };
    if (!game.exists) {
      return { label: '找不到程序', dim: '文件被移动或删除' };
    }
    if (game.lastPlayedUtc) {
      return { label: '继续', dim: `${themeWord('lastPlayed', '上次游玩')} ${relativeTime(game.lastPlayedUtc)}` };
    }
    return { label: '就绪', dim: isPlatformGame(game) ? `${sourceLabel(game)}` : '本机' };
  }

  function metaHTML(game) {
    if (!game) return '<span>动作</span><i class="meta-dot"></i><span>冒险</span><i class="meta-dot"></i><span class="age-badge">全年龄</span>';
    const bits = [];
    // A platform import has no genre of its own; printing the fallback "游戏"
    // next to a platform badge is noise, so the badge carries the row instead.
    const genres = (game.genres && game.genres.length ? game.genres : [game.genre || ''])
      .filter((genre) => genre && PLATFORM_LABELS[genre.toLowerCase()] === undefined)
      .filter((genre) => !(isPlatformGame(game) && genre.toLowerCase() === game.source));
    if (!genres.length && !isPlatformGame(game)) genres.push('游戏');
    genres.forEach((genre) => bits.push(`<span>${esc(genre)}</span>`));
    bits.push(`<span class="age-badge">${esc(game.ageRating || '全年龄')}</span>`);
    if (game.mode) bits.push(`<span>${esc(game.mode)}</span>`);
    if (isPlatformGame(game)) bits.push(`<span class="update-badge">${esc(platformShort(game))}</span>`);
    return bits.join('<i class="meta-dot"></i>');
  }

  // Position of the selected entry in the library — themes that print a
  // record number need it, and only this module knows the ordering.
  function recordIndexFor(game) {
    if (!game || !state.games.length) return 0;
    const at = state.games.findIndex((entry) => entry.id === game.id);
    return at < 0 ? 0 : at + 1;
  }

  function renderHero(game, animate = true) {
    document.title = game ? `${game.zh || game.name} · GUGUOVA 游戏空间` : 'GUGUOVA · 游戏空间';
    if (els.homeEngineBtn) els.homeEngineBtn.hidden = !game;
    syncHeroScaleRow();
    const status = heroStatus(game);
    const logoText = game ? (game.logo || game.name || '') : 'GUGUOVA';
    document.body.classList.toggle('is-long-logo', logoText.length > 18);
    setLogo(els.gameLogo, game, 'hero-logo');
    if (window.NovaRecord) {
      window.NovaRecord.publish(game, { index: recordIndexFor(game), total: state.games.length });
    }
    els.kickerLabel.textContent = status.label;
    els.kickerDim.textContent = status.dim;
    els.gameTagline.textContent = game ? (game.tagline || '') : '选择游戏开始。';
    els.metaRow.innerHTML = metaHTML(game);

    updatePrimaryButton(els.playBtn, els.playLabel, game);
    if (els.detailPlay) updatePrimaryButton(els.detailPlay, els.detailPlayLabel, game);

    const info = progressInfo(game);
    els.progressLabel.textContent = info.title;
    els.progressPct.textContent = info.pctText;
    els.progressFill.style.width = `${info.pct}%`;
    applyTier(els.progressFill.parentElement, game);
    const subUse = els.progressSubIcon.querySelector('use');
    if (subUse) subUse.setAttribute('href', `#i-${info.icon}`);
    els.progressSub.textContent = info.sub;

    renderActivity(game, info);

    if (animate) {
      els.heroInner.classList.remove('swap');
      void els.heroInner.offsetWidth;
      els.heroInner.classList.add('swap');
    }
  }

  function renderActivity(game, info) {
    const strip = els.questCard;
    strip.classList.remove('is-cloud');
    applyTier(els.questFill.parentElement, game);
    if (!game) {
      els.questKicker.textContent = '导入';
      els.questTitle.textContent = '导入本机游戏';
      els.questDesc.textContent = 'Steam 库与开始菜单';
      els.questPct.textContent = '0';
      els.questMeta.textContent = '已发现候选';
      els.questFill.style.width = '0%';
      return;
    }
    if (state.running.has(game.id)) {
      const session = state.running.get(game.id);
      const started = new Date(session.startedUtc).getTime();
      const minutes = Math.max(0, Math.floor((Date.now() - started) / 60000));
      els.questKicker.textContent = '运行中';
      els.questTitle.textContent = `正在游玩 ${shortName(game)}`;
      els.questDesc.textContent = session.observed ? '已识别从启动器打开的游戏' : '打开游戏管理可以结束进程';
      els.questPct.textContent = minutes < 1 ? '刚刚' : `${minutes} 分钟`;
      els.questMeta.textContent = '计时中';
      els.questFill.style.width = '100%';
      return;
    }
    if (launcherOnly(game)) {
      els.questKicker.textContent = '运行中';
      els.questTitle.textContent = '启动器已打开';
      els.questDesc.textContent = '进入游戏后开始计时';
      els.questPct.textContent = formatHoursShort(game.playtimeSeconds);
      els.questMeta.textContent = '未计时';
      els.questFill.style.width = info.pct + '%';
      return;
    }
    els.questKicker.textContent = isPlatformGame(game) ? `${sourceLabel(game)} 游戏库` : '游戏';
    const genres = (game.genres && game.genres.length ? game.genres.join(' · ') : game.genre) || '游戏';
    els.questTitle.textContent = game.name || game.zh || '游戏';
    if (!game.exists) {
      els.questDesc.textContent = '找不到程序 · 请在管理里重新指定';
    } else {
      els.questDesc.textContent = `${genres} · ${game.mode || '单人'}`;
    }
    els.questDesc.title = game.exePath || '';
    els.questPct.textContent = formatHoursShort(game.playtimeSeconds);
    els.questMeta.textContent = game.exists ? (game.lastPlayedUtc ? relativeTime(game.lastPlayedUtc) : '尚未游玩') : '程序缺失';
    els.questFill.style.width = `${playtimePct(game.playtimeSeconds)}%`;
  }

  /* ============================================================
     SELECTION
     ============================================================ */

  /** The title the home stage is allowed to show.
   *
   *  `state.index` may point at a hidden entry while viewing its details
   *  or when the entire shelf is hidden. A hidden game has no tile, so
   *  drawing it left the hero advertising something the shelf had just
   *  removed, and with every game hidden the hero claimed one game while the
   *  dock said "0 款" (both self-contradictory, see §1.41.5). Only the detail
   *  sheet may put a hidden game back on the stage. */
  function stageGame() {
    const game = currentGame();
    if (!game) return null;
    if (game.hidden && state.overlay !== 'details') return null;
    return game;
  }

  function selectGame(index, options = {}) {
    if (!state.games.length) {
      renderHero(null, false);
      return;
    }
    const total = state.games.length;
    const target = ((index % total) + total) % total;
    /* Stepping past a hidden title must land on the next one the shelf
       shows, not on the empty slot it used to occupy. An explicit jump is
       different: 「游戏详情」from the context menu and a card inside the 隐藏
       filter both name the game by id, so honouring `hidden` there is the
       only way to reopen that game — and therefore to unhide it. */
    const dir = target === state.index ? 1 : (index > state.index ? 1 : -1);
    const wrapped = options.allowHidden === true ? target : resolveShelfIndex(target, dir);
    if (wrapped < 0) {
      renderHero(null, false);
      return;
    }
    const previous = state.index;

    if (wrapped === previous) {
      if (options.scroll) centerTile(wrapped);
      if (options.sound) audio.move(1);
      if (state.view === 'appearance') renderAppearance();
      return;
    }

    state.index = wrapped;
    const game = state.games[wrapped];

    applyAccent(game);
    if (!options.initial) setBackdrop(game);
    renderHero(game, options.animate !== false);
    updateRail();

    if (options.scroll) centerTile(wrapped);
    if (options.sound) audio.move(wrapped > previous ? 1 : -1);

    if (state.overlay === 'details') populateDetails(game);
    if (state.view === 'appearance') renderAppearance();
    if (!state.overlay) setNav(state.view);
    // Persistent CTAs (editor / scanner / pickers) must follow the new
    // game's palette too, not only the hero button.
    applyStyleModeUI();
    saveSettings();
  }

  function chooseGameById(id, options = {}) {
    const index = state.games.findIndex((game) => game.id === id);
    if (index < 0) return;
    /* Addressing a game by id includes hidden ones: the 隐藏 filter and the
       context menu both arrive here, and skipping hidden entries made those
       games impossible to open — so impossible to unhide (user report). */
    selectGame(index, { sound: true, scroll: true, allowHidden: true, ...options });
  }

  /* ============================================================
     RAIL
     ============================================================ */

  function buildRail() {
    els.rail.innerHTML = state.games.map((game, index) => game.hidden ? '' : `
      <button class="tile" data-index="${index}" aria-label="${esc(fullName(game))}" aria-current="false">
        <div class="tile-art">
          <img src="${esc(game.coverUrl)}" alt="" loading="eager" draggable="false" style="object-position:${esc(game.coverPosition)}">
          <div class="tile-badges"></div>
          <div class="tile-progress"><i></i></div>
        </div>
        <div class="tile-label">
          <span class="tile-name">${esc(shortName(game))}</span>
          <span class="tile-sub"></span>
        </div>
      </button>
    `).join('');

    // 「跟随封面」的卡片字色按每张卡的封面单独解；主题卡面保持原样。
    Array.from(els.rail.children).forEach((tile) => {
      const game = state.games[Number(tile.dataset.index)];
      if (game) applyCoverInk(tile, game);
    });

    markMedia(els.rail);

    const count = shelfCount();
    const empty = count === 0;
    els.rail.style.display = empty ? 'none' : '';
    els.railEmpty.hidden = !empty;
    els.dockCount.textContent = `${count} 款`;
  }

  function updateRail() {
    /* Iterate the tiles, not the array: hidden games have no tile, so the
       child position no longer equals the game index. */
    Array.from(els.rail.children).forEach((tile) => {
      const index = Number(tile.dataset.index);
      const game = state.games[index];
      if (!game) return;
      applyCoverInk(tile, game);
      const active = index === state.index;
      tile.classList.toggle('is-active', active);
      tile.setAttribute('aria-current', active ? 'true' : 'false');

      let badge = '';
      if (isActiveGame(game)) badge = '<span class="tile-badge live">运行中</span>';
      else if (!game.exists) badge = '<span class="tile-badge offline">程序缺失</span>';
      else if (isPlatformGame(game)) badge = `<span class="tile-badge">${esc(platformShort(game))}</span>`;
      const badges = $('.tile-badges', tile);
      if (badges) badges.innerHTML = badge;

      const progress = $('.tile-progress', tile);
      if (progress) {
        const pct = state.running.has(game.id) ? 100 : playtimePct(game.playtimeSeconds);
        progress.style.display = game.exists ? '' : 'none';
        applyTier(progress, game);
        const fill = $('i', progress);
        if (fill) fill.style.width = `${pct}%`;
      }

      const sub = $('.tile-sub', tile);
      if (sub) sub.textContent = isActiveGame(game) ? '运行中' : formatHoursShort(game.playtimeSeconds);
    });
  }

  // Calm mode and narrow windows draw a row even with a saved rail preference.
  function railIsVertical() {
    return getComputedStyle(els.rail).flexDirection === 'column';
  }

  function centerTile(index) {
    const tile = tileForIndex(index);
    if (!tile) return;
    const railRect = els.rail.getBoundingClientRect();
    const tileRect = tile.getBoundingClientRect();
    const behavior = state.settings.reduceMotion || window.NovaMotion?.reduce ? 'auto' : 'smooth';
    if (railIsVertical()) {
      const delta = (tileRect.top + tileRect.height / 2) - (railRect.top + railRect.height / 2);
      els.rail.scrollBy({ top: delta, behavior });
      return;
    }
    const delta = (tileRect.left + tileRect.width / 2) - (railRect.left + railRect.width / 2);
    els.rail.scrollBy({ left: delta, behavior });
  }

  function ensureActiveTileVisible() {
    const tile = tileForIndex(state.index);
    if (!tile) return;
    const railRect = els.rail.getBoundingClientRect();
    const tileRect = tile.getBoundingClientRect();
    // A small edge nudge can snap to the adjacent cover and still clip this one.
    const clipped = railIsVertical()
      ? tileRect.top < railRect.top || tileRect.bottom > railRect.bottom
      : tileRect.left < railRect.left || tileRect.right > railRect.right;
    if (clipped) centerTile(state.index);
  }

/* ============================================================
   APP PART 13 · views —— 视图切换 VIEWS + 布局模式 LAYOUT MODE（横排/竖排）
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     VIEWS
     Home, library and appearance share the content area. Switching
     only cross-fades that area, so the shell never feels rebuilt.
     ============================================================ */

  const VIEW_IDS = { home: 'homeView', library: 'libraryOverlay', appearance: 'appearanceOverlay', settings: 'settingsView' };

  function viewElement(name) {
    return document.getElementById(VIEW_IDS[name]);
  }

  function setView(name, options = {}) {
    if (name === state.view && !options.force) return;
    if (state.view === 'appearance' && name !== 'appearance') setAppearanceEditing(false);
    const previous = state.view;
    state.view = name;

    Object.keys(VIEW_IDS).forEach((key) => {
      const el = viewElement(key);
      if (!el) return;
      const current = key === name;
      el.classList.toggle('is-current', current);
      el.classList.toggle('is-leaving', false);
      el.setAttribute('aria-hidden', current ? 'false' : 'true');
    });

    setNav(name);
    document.documentElement.dataset.view = name;
    scrollViewToTop(name);

    if (name === 'library') renderLibrary();
    if (name === 'appearance') {
      renderAppearance();
      syncAppearanceChips();
      requestAnimationFrame(updateAppearanceScrollState);
      setTimeout(refitLogos, 120);
    }
    if (name === 'settings') {
      renderSettings();
      refreshSettingsData();
      refreshSteamPrivilege();
      refreshMagpieStatus();
      refreshStartupState();
      setTimeout(refitLogos, 120);
    }

    if (previous !== name) {
      if (name === 'home') audio.back();
      else audio.page();
    }
  }

  function scrollViewToTop(name) {
    const el = viewElement(name);
    if (!el) return;
    const scroller = $('.lib-shell', el) || $('.appearance-options', el);
    if (scroller) scroller.scrollTop = 0;
  }

  /* ============================================================
     LAYOUT MODE
     row  : the classic bottom rail
     rail : vertical cover column on the left, game on the right
     ============================================================ */

  function applyLayout(mode, options = {}) {
    const next = mode === 'rail' ? 'rail' : 'row';
    state.layout = next;
    document.body.classList.toggle('layout-rail', next === 'rail');
    document.documentElement.dataset.layout = next;
    if (els.layoutBtn) {
      els.layoutBtn.setAttribute('aria-pressed', String(next === 'rail'));
      els.layoutBtn.title = next === 'rail' ? '切换为横排' : '切换为竖排';
      const use = els.layoutBtn.querySelector('use');
      if (use) use.setAttribute('href', next === 'rail' ? '#i-layout-row' : '#i-layout-rail');
    }
    if (!options.silent) {
      requestAnimationFrame(ensureActiveTileVisible);
      saveSettings();
      toast(next === 'rail' ? '已切换为竖排' : '已切换为横排', 'check');
    }
  }

  function toggleLayout() {
    applyLayout(state.layout === 'rail' ? 'row' : 'rail');
  }

/* ============================================================
   APP PART 14 · library —— 游戏库列表 —— 筛选/排序/类型/隐藏、卡片渲染与 live 原地修补
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     LIBRARY
     ============================================================ */

  function filterGames() {
    const query = state.libQuery.trim().toLowerCase();
    return state.games.filter((game) => {
      // Hidden entries live only in the dedicated 隐藏 view; every other
      // tab (and search) pretends they do not exist. 程序缺失 is the one
      // audit view that must see them too: an exe that vanished while the
      // game was hidden had no screen to be repaired from (§1.41.5).
      if (state.libFilter === 'hidden') {
        if (!game.hidden) return false;
      } else if (game.hidden && state.libFilter !== 'missing') {
        return false;
      }
      if (state.libFilter === 'recent' && !game.lastPlayedUtc) return false;
      if (state.libFilter === 'favorite' && !game.favorite) return false;
      if (state.libFilter === 'platform' && !isPlatformGame(game)) return false;
      if (state.libFilter === 'missing' && game.exists) return false;
      if (state.libGenre && !gameTypes(game).includes(state.libGenre)) return false;
      if (query) {
        const haystack = `${game.zh} ${game.name} ${(game.genres || []).join(' ')} ${game.genre || ''}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }

  /** Real genre tags: the platform-written pseudo genres ("Steam") are
      labels for the source, not types the player filters on. */
  function gameTypes(game) {
    const raw = (game.genres && game.genres.length ? game.genres : (game.genre ? [game.genre] : []));
    return raw.map((value) => String(value || '').trim())
      .filter((value) => value && PLATFORM_LABELS[value.toLowerCase()] === undefined);
  }

  function libraryTypeOptions() {
    const set = new Set();
    state.games.forEach((game) => gameTypes(game).forEach((type) => set.add(type)));
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
  }

  /** Keeps the toolbar type filter's options in step with the library. The
      option list is only rewritten when the set actually changed, so an open
      nova-select menu is never clobbered mid-interaction. */
  function syncLibraryGenreFilter() {
    if (!els.libGenre) return;
    const options = libraryTypeOptions();
    const signature = options.join('\u0001');
    if (els.libGenre.dataset.options !== signature) {
      els.libGenre.dataset.options = signature;
      els.libGenre.innerHTML = '<option value="">全部类型</option>' +
        options.map((type) => `<option value="${esc(type)}">${esc(type)}</option>`).join('');
    }
    els.libGenre.value = state.libGenre;
    // A type that no longer exists in the library resets the filter instead
    // of silently matching nothing.
    if (els.libGenre.value !== state.libGenre) {
      state.libGenre = '';
      els.libGenre.value = '';
    }
  }

  /* The per-card live bits, shared by the full render and the 30s live
     patch so the two can never drift apart. */
  function libraryBadgesHTML(game, featured) {
    const badges = [];
    if (featured) badges.push('<span class="lib-current">CURRENT</span>');
    /* 程序缺失 is the only tab that also lists hidden entries, so a hidden
       card needs to say why it is here (§1.41.5). */
    if (game.hidden) badges.push('<span class="tile-badge tag">已隐藏</span>');
    let platformShown = false;
    if (isActiveGame(game)) badges.push('<span class="lib-badge live">运行中</span>');
    else if (!game.exists) badges.push('<span class="tile-badge offline">程序缺失</span>');
    else if (isPlatformGame(game)) {
      badges.push(`<span class="tile-badge">${esc(platformShort(game))}</span>`);
      platformShown = true;
    }

    // Info tags after the state row: 平台 → 类型 → 模式, as many as the
    // player allows in settings (default all three). The platform badge
    // above IS the platform tag; 手动添加的游戏没有平台标记，标签自然少一个。
    const count = Math.min(3, Math.max(1, Number(state.settings.libraryTagCount) || 3));
    let used = platformShown ? 1 : 0;
    if (used < count) {
      const type = gameTypes(game)[0] || '';
      if (type) {
        badges.push(`<span class="tile-badge tag">${esc(type)}</span>`);
        used += 1;
      }
    }
    if (used < count && game.mode) {
      badges.push(`<span class="tile-badge tag">${esc(game.mode)}</span>`);
    }
    return badges.join('');
  }

  function librarySubHTML(game) {
    return `${esc((game.genres && game.genres[0]) || game.genre || '游戏')} · ${isActiveGame(game) ? '运行中' : formatHoursShort(game.playtimeSeconds)}`;
  }

  function libraryProgressPct(game) {
    return playtimePct(game.playtimeSeconds);
  }

  /** Games a search would find if 隐藏 were not keeping them off every other
      tab. Used for the empty state: "没有找到游戏" about a game the player
      can see in the 隐藏 tab reads as a broken search (§1.41.5). */
  function hiddenMatches(query) {
    const needle = String(query || '').trim().toLowerCase();
    if (!needle) return [];
    return state.games.filter((game) => {
      if (!game.hidden) return false;
      const haystack = `${game.zh} ${game.name} ${(game.genres || []).join(' ')} ${game.genre || ''}`.toLowerCase();
      return haystack.includes(needle);
    });
  }

  /** The stat strip above the grid. Counts follow the shelf, and hidden games
      are reported as their own number — the dock prints `shelfCount()` too, so
      a library that says "12 款" while the strip says "11 款" is exactly the
      kind of contradiction §1.41.5 listed. */
  function libraryStatsHTML() {
    const visible = state.games.filter((game) => !game.hidden);
    const hidden = state.games.length - visible.length;
    const totalSeconds = visible.reduce((sum, game) => sum + (game.playtimeSeconds || 0), 0);
    const favorites = visible.filter((game) => game.favorite).length;
    const platformCount = visible.filter(isPlatformGame).length;
    const missingCount = visible.filter((game) => !game.exists).length;
    return `
      <span><b>${visible.length}</b> 款游戏</span>
      <span class="lib-sep"></span>
      <span>累计 <b>${formatHoursShort(totalSeconds)}</b></span>
      <span class="lib-sep"></span>
      <span><b>${platformCount}</b> 款来自平台</span>
      <span class="lib-sep"></span>
      <span><b>${favorites}</b> 款收藏</span>
      ${missingCount ? `<span class="lib-sep"></span><span><b>${missingCount}</b> 款程序缺失</span>` : ''}
      ${hidden ? `<span class="lib-sep"></span><span><b>${hidden}</b> 款已隐藏</span>` : ''}
    `;
  }

  function renderLibrary() {
    els.libStats.innerHTML = libraryStatsHTML();

    $$('.filter', els.libFilters).forEach((button) => {
      button.classList.toggle('is-active', button.dataset.filter === state.libFilter);
    });
    if (els.libSort) els.libSort.value = state.settings.librarySort || 'recent';
    syncLibraryGenreFilter();

    const list = filterGames();
    const sort = state.settings.librarySort || 'recent';
    const dir = sortDir(sort);
    const sign = dir === 'desc' ? -1 : 1;
    syncSortDirection(dir);

    // Every comparator below is written ascending; `sign` turns it around.
    // Ties return 0 in both directions and Array#sort is stable, so entries a
    // field cannot tell apart keep the library's own order — flipping the
    // arrow never reshuffles the ties.
    const timeOf = (value) => (value ? new Date(value).getTime() : 0);
    if (sort === 'name') {
      // Natural order: 第二季 → 第三季 → … → 第十季, 第四章 before 第十章.
      list.sort((a, b) => sign * compareNames(a.zh || a.name || '', b.zh || b.name || ''));
    } else if (sort === 'playtime') {
      list.sort((a, b) => sign * ((a.playtimeSeconds || 0) - (b.playtimeSeconds || 0)));
    } else if (sort === 'added') {
      list.sort((a, b) => sign * String(a.addedUtc || '').localeCompare(String(b.addedUtc || '')));
    } else if (sort === 'launches') {
      list.sort((a, b) => sign * ((a.launchCount || 0) - (b.launchCount || 0)));
    } else {
      list.sort((a, b) => sign * (timeOf(a.lastPlayedUtc) - timeOf(b.lastPlayedUtc)));
    }
    if (state.games.length === 0) {
      els.libGrid.style.display = 'none';
      els.libEmpty.hidden = false;
      els.libEmptyTitle.textContent = '游戏库还是空的';
      els.libEmptyText.textContent = '自动扫描已安装的平台，或手动添加一个游戏程序。';
      els.clearFilters.textContent = '添加游戏';
      state.libEmptyAction = 'add';
      return;
    }

    const current = currentGame();
    const featuredId = current && list.some((game) => game.id === current.id) ? current.id : null;

    els.libEmpty.hidden = list.length !== 0;
    els.libGrid.style.display = list.length ? '' : 'none';
    els.clearFilters.textContent = '清除筛选';
    state.libEmptyAction = 'clear';
    if (!list.length) {
      const allHidden = state.libFilter === 'all' && !state.libQuery.trim() && shelfCount() === 0;
      const noneHidden = state.libFilter === 'hidden' && !state.games.some(game => game.hidden);
      els.libEmptyTitle.textContent = allHidden ? '所有游戏都已隐藏' : noneHidden ? '没有隐藏的游戏' : '没有找到游戏';
      els.libEmptyText.textContent = allHidden ? '在「隐藏」里右键点击游戏，选择「取消隐藏」即可恢复。'
        : noneHidden ? '在游戏库里右键点击游戏，可以选择「隐藏游戏」。' : '试试其他关键词，或切换筛选条件。';
      if (allHidden) {
        els.clearFilters.textContent = '查看隐藏的游戏';
        state.libEmptyAction = 'show-hidden';
      } else if (noneHidden) {
        els.clearFilters.textContent = '查看全部游戏';
      }
    }

    /* An empty result that only fails because the matching games are hidden
       is not a failed search — say so and offer the one click that shows
       them, instead of a dead end (§1.41.5). */
    if (!list.length && state.libQuery.trim() && state.libFilter !== 'hidden') {
      const hiddenHits = hiddenMatches(state.libQuery);
      if (hiddenHits.length) {
        els.libEmptyTitle.textContent = `有 ${hiddenHits.length} 款已隐藏的游戏`;
        const names = hiddenHits.slice(0, 3).map((game) => `《${shortName(game) || game.name}》`).join('、');
        els.libEmptyText.textContent = `${names}${hiddenHits.length > 3 ? ' 等' : ''}藏在「隐藏」里，不会出现在其他筛选中。`;
        els.clearFilters.textContent = '查看隐藏的游戏';
        state.libEmptyAction = 'show-hidden';
      }
    }

    els.libGrid.innerHTML = list.map((game, index) => {
      const featured = game.id === featuredId;
      const pct = libraryProgressPct(game);
      const tier = progTierAttrs(game);
      const displayName = shortName(game);
      const showLatin = !!game.name
        && displayName.trim().toLowerCase() !== game.name.trim().toLowerCase()
        && displayName.trim().length <= 10;
      // A very long Latin subtitle would be clipped by the card width.
      // Hide the redundant subtitle instead of truncating it.
      const longName = (displayName.length + (game.name || '').length) > 22
        || (game.name || '').length > 16;

      // The favourite toggle lives INSIDE .lib-art (bottom-left of the
      // artwork, where the player asked for it) as a span[role=button] — a
      // <button> cannot nest another button, and the grid click delegation
      // routes .lib-fav to the toggle before the card branch can open
      // details.
      return `
        <div class="lib-cell">
          <button class="lib-card${featured ? ' is-featured' : ''}${longName ? ' is-long-name' : ''}" data-game="${game.id}" style="animation-delay:${Math.min(index * 34, 240)}ms" aria-label="${esc(game.zh || game.name)}">
            <div class="lib-art">
              <img src="${esc(game.coverUrl)}" alt="" loading="lazy" draggable="false" style="object-position:${esc(game.coverPosition)}">
              <div class="lib-badges">${libraryBadgesHTML(game, featured)}</div>
              <span class="lib-open" aria-hidden="true"><svg class="ic"><use href="#i-arrow-up-right"/></svg></span>
              ${game.exists ? `<div class="lib-progress${tier.max}"${tier.attrs}><i style="width:${pct}%"></i></div>` : ''}
              <span class="lib-fav${game.favorite ? ' is-on' : ''}" data-fav="${game.id}" role="button" tabindex="0"
                    aria-pressed="${!!game.favorite}" aria-label="${game.favorite ? '取消收藏' : '收藏'}"
                    title="${game.favorite ? '取消收藏' : '收藏'}">
                <svg class="ic" aria-hidden="true"><use href="#i-heart"/></svg>
              </span>
            </div>
            <div class="lib-info">
              <div class="lib-name-row">
                <span class="lib-name${showLatin ? '' : ' is-solo'}">${esc(displayName)}</span>
                ${showLatin ? `<span class="lib-en">${esc(game.name)}</span>` : ''}
              </div>
              <div class="lib-sub">${librarySubHTML(game)}</div>
            </div>
          </button>
        </div>
      `;
    }).join('');

    markMedia(els.libGrid);
  }

  function openLibrary(options = {}) {
    if (state.overlay) return;
    closePopovers();
    state.libPadIndex = 0;

    if (options.search) {
      state.libFilter = 'all';
      state.libQuery = '';
      els.libSearch.value = '';
    } else {
      els.libSearch.value = state.libQuery;
    }

    setView('library');

    if (options.search) {
      setTimeout(() => {
        try { els.libSearch.focus({ preventScroll: true }); } catch (error) {}
      }, 120);
    }
  }

  function closeLibrary(options = {}) {
    if (state.view !== 'library') return;
    setView('home');
  }

/* ============================================================
   APP PART 15 · details —— 游戏详情页 + 管理面板 MANAGE（统计、Steam 启动、隐藏开关）
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     DETAILS
     ============================================================ */

  /** The last five real sessions, newest first. Stored by the host on every
   * clean or crashed exit; this is the "what did I actually play" view. */
  function renderDetailSessions(game) {
    if (!els.detailSessions) return;
    const sessions = Array.isArray(game.recentSessions) ? game.recentSessions : [];
    if (!sessions.length) {
      els.detailSessions.hidden = true;
      els.detailSessions.innerHTML = '';
      return;
    }

    const rows = sessions
      .slice()
      .sort((a, b) => String(b.startedUtc || '').localeCompare(String(a.startedUtc || '')))
      .map((session) => {
        const when = session.startedUtc ? new Date(session.startedUtc) : null;
        const label = when && !Number.isNaN(when.getTime())
          ? `${when.getMonth() + 1}月${when.getDate()}日 ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`
          : '未知时间';
        return `
          <div class="session-row${session.crashed ? ' is-crashed' : ''}">
            <span class="session-when">${esc(label)}</span>
            <span class="session-len">${esc(formatHoursShort(session.seconds || 0))}</span>
            <span class="session-flag">${session.crashed ? '异常退出' : ''}</span>
          </div>`;
      })
      .join('');

    els.detailSessions.innerHTML = `
      <div class="session-head"><span>最近记录</span><span>时长</span><span></span></div>
      ${rows}`;
    els.detailSessions.hidden = false;
  }

  function updateDetailStatus(game) {
    els.detailStatus.classList.remove('is-update', 'is-offline');
    if (!game) {
      els.detailStatusText.textContent = '没有游戏';
      els.detailStatus.classList.add('is-offline');
      return;
    }
    if (isActiveGame(game)) {
      els.detailStatusText.textContent = '运行中';
      els.detailStatus.classList.add('is-update');
    } else if (!game.exists) {
      els.detailStatusText.textContent = '程序缺失';
      els.detailStatus.classList.add('is-offline');
    } else {
      els.detailStatusText.textContent = '已就绪';
    }
  }

  function updateDetailProgress(game) {
    const info = progressInfo(game);
    els.dProgressLabel.textContent = info.title;
    els.dProgressPct.textContent = info.pctText;
    els.dProgressFill.style.width = `${info.pct}%`;
    applyTier(els.dProgressFill.parentElement, game);
    // The stat grid below already reports totals; keep this line operational,
    // with the next colour node pre-announced (user decision: detail only).
    els.dProgressSub.textContent = state.running.has(game.id)
      ? '游戏运行中'
      : launcherOnly(game) ? '启动器已打开，未计时'
      : game.exists
        ? ((game.playtimeSeconds || 0) > 0 ? `可随时启动 · ${nextTierText(game.playtimeSeconds)}` : '可随时启动')
        : '需要在管理里重新指定程序';
  }

  function populateDetails(game) {
    const oldImage = $('img.detail-art-img', els.detailArt);
    if (oldImage) oldImage.remove();

    if (!game) {
      els.detailArt.style.setProperty('--detail-bg', 'url("assets/backdrop.jpg")');
      setLogo(els.detailLogo, null, 'detail-logo');
      els.detailZh.textContent = 'GUGUOVA';
      els.detailTitle.textContent = '还没有游戏';
      els.detailTagline.textContent = '添加一个游戏程序开始使用。';
      els.detailMeta.innerHTML = metaHTML(null);
      els.detailDesc.textContent = '';
      els.detailStats.innerHTML = '';
      els.detailPath.textContent = '—';
      updateDetailStatus(null);
      syncDetailScaleRow();
      return;
    }

    els.detailArt.style.setProperty('--detail-bg', `url("${game.heroUrl}")`);
    const image = document.createElement('img');
    image.className = 'detail-art-img';
    image.alt = `${game.zh || game.name} 主视觉`;
    image.src = game.heroUrl;
    applyHeroFraming(image, framingFor(game));
    image.draggable = false;
    els.detailArt.insertBefore(image, els.detailArt.firstChild);

    setLogo(els.detailLogo, game, 'detail-logo');
    els.detailZh.textContent = fullName(game) || game.name;
    els.detailTitle.textContent = game.zh || game.name;
    els.detailTagline.textContent = game.tagline || '';
    els.detailMeta.innerHTML = metaHTML(game);
    els.detailDesc.textContent = game.description || '';

    renderDetailSessions(game);
    els.detailStats.innerHTML = [
      ['累计游玩', game.playtimeSeconds ? formatHours(game.playtimeSeconds) : '还没玩过'],
      ['最近游玩', game.lastPlayedUtc ? relativeTime(game.lastPlayedUtc) : '尚未游玩'],
      ['启动次数', `${game.launchCount || 0} 次`],
      ['来源', sourceLabel(game)]
    ].map(([label, value]) => `
      <div class="stat">
        <div class="stat-label">${esc(label)}</div>
        <div class="stat-value">${esc(value)}</div>
      </div>
    `).join('');

    els.detailPath.textContent = game.exePath || '（未设置）';
    els.detailPath.title = game.exePath || '';
    els.revealBtn.hidden = !game.exists;

    syncDetailFavorite(game);

    updatePrimaryButton(els.detailPlay, els.detailPlayLabel, game);
    updateDetailStatus(game);
    updateDetailProgress(game);
    syncDetailScaleRow();
    syncManageHiddenRow();

    closeManage({ silent: true });
    els.detailManageLabel.textContent = '管理';
    els.detailManage.setAttribute('aria-expanded', 'false');

    const dialog = $('.detail-modal', els.detailsOverlay);
    if (dialog) dialog.setAttribute('aria-label', `${game.zh || game.name} · 游戏详情`);
  }

  /* ---------- launch display options ---------- */

  /** A per-game choice wins; without one the switch follows the shell mode,
      which is what "沉浸式默认勾选" means. */
  function fullscreenScaleFor(game) {
    if (!game) return false;
    if (typeof game.fullscreenScale === 'boolean') return game.fullscreenScale;
    return !!state.fullscreen;
  }

  /** One vocabulary for the whole app: 「开启缩放」 answers *whether* this
      game is scaled; 「缩放模式」 answers *how*. Nothing outside the home
      scaling sheet is allowed to call the mode "全屏缩放" or "启动时缩放"
      again — that mix-up is what made the switch read like two features. */
  function scaleModeLabel() {
    const settings = state.settings || {};
    if (settings.scaleMode === 'factor') {
      const factor = Math.min(10, Math.max(1.1, Number(settings.scaleFactor) || 2));
      const text = Number.isInteger(factor) ? String(factor) : String(Number(factor.toFixed(2)));
      return `放大 ${text} 倍`;
    }
    return '铺满屏幕';
  }

  function scaleAlgorithmLabel() {
    return state.settings?.scaleAlgorithm || '跟随引擎算法';
  }

  /** Read-only summary for the settings page; the editable controls live in
      the home scaling sheet, so there is never a second copy to disagree. */
  function scaleSummaryLabel() {
    return `${scaleModeLabel()} · ${scaleAlgorithmLabel()}`;
  }

  function scaleSwitchHint(game, disabled) {
    if (disabled) return '引擎已关闭 · 不能缩放';
    return fullscreenScaleFor(game)
      ? `已开启 · ${scaleModeLabel()}`
      : '已关闭 · 按游戏原窗口运行';
  }

  /** The home "缩放设置" sheet carries the same per-game tick box, so
      deciding whether this game should be scaled never needs the detail page. */
  function syncEngineScaleRow() {
    if (!els.engineScaleRow) return;
    const game = currentGame();
    const disabled = state.settings.scalingEngine === 'off';
    els.engineScaleRow.disabled = disabled;
    els.engineScaleRow.setAttribute('aria-disabled', String(disabled));
    setPrefSwitch(els.engineScaleRow, els.engineScaleCheck, !disabled && fullscreenScaleFor(game));
    if (els.engineScaleHint) els.engineScaleHint.textContent = scaleSwitchHint(game, disabled);
  }

  function syncHeroScaleRow() {
    if (!els.homeScaleRow) return;
    const game = stageGame();
    const disabled = state.settings.scalingEngine === 'off';
    els.homeScaleRow.hidden = !game;
    els.homeScaleRow.disabled = disabled;
    els.homeScaleRow.setAttribute('aria-disabled', String(disabled));
    setPrefSwitch(els.homeScaleRow, els.homeScaleSwitch, !disabled && fullscreenScaleFor(game));
    if (els.homeScaleHint) els.homeScaleHint.textContent = scaleSwitchHint(game, disabled);
    syncEngineScaleRow();
  }

  const pendingScale = new Set();
  async function toggleGameScale(event) {
    const game = currentGame();
    if (!game || state.settings.scalingEngine === 'off' || pendingScale.has(game.id)) return;
    const fromDetails = event.currentTarget === els.detailScaleRow;
    const next = !fullscreenScaleFor(game);
    pendingScale.add(game.id);
    const result = await call('updateGame', { id: game.id, fullscreenScale: next });
    pendingScale.delete(game.id);
    if (!result?.ok) {
      audio.error();
      toast(result?.error || '无法保存这款游戏的缩放开关', 'alert');
      return;
    }
    const target = findGame(game.id);
    if (!target) return;
    target.fullscreenScale = next;
    syncHeroScaleRow();
    syncDetailScaleRow();
    audio.toggle();
    if (fromDetails && currentGame()?.id === game.id)
      toast(next ? '已为这款游戏开启缩放' : '已为这款游戏关闭缩放', 'fullscreen');
  }

  function syncDetailScaleRow() {
    if (!els.detailScaleRow) return;
    const game = currentGame();
    const explicit = !!(game && typeof game.fullscreenScale === 'boolean');
    const disabled = state.settings.scalingEngine === 'off';
    els.detailScaleRow.disabled = disabled;
    els.detailScaleRow.setAttribute('aria-disabled', String(disabled));
    setPrefSwitch(els.detailScaleRow, els.detailScaleSwitch, !disabled && fullscreenScaleFor(game));
    if (els.detailScaleHint) {
      els.detailScaleHint.textContent = disabled
        ? '引擎已关闭 · 不能缩放'
        : `${explicit ? '只对这款游戏' : '跟随默认'} · ${fullscreenScaleFor(game) ? '已开启' : '已关闭'}`;
    }
    syncEngineScaleRow();
  }

  /* ---------- hidden game ---------- */

  function syncManageHiddenRow() {
    if (!els.manageHiddenRow) return;
    const game = currentGame();
    const hidden = !!(game && game.hidden);
    setPrefSwitch(els.manageHiddenRow, els.manageHiddenSwitch, hidden);
    if (els.manageHiddenHint) {
      els.manageHiddenHint.textContent = hidden
        ? '已隐藏 · 在游戏库的「隐藏」筛选中可见'
        : '隐藏后不在游戏库列表中显示';
    }
  }

  const pendingHidden = new Set();

  function toggleManageHidden() {
    const game = currentGame();
    if (game) return setGameHidden(game.id, !game.hidden);
  }

  // A library card need not be the home selection. Commit only the requested
  // field, after the host saved it, and ignore repeat clicks during the write.
  async function setGameHidden(id, next) {
    const target = findGame(id);
    if (!target || !!target.hidden === next || pendingHidden.has(id)) return;
    pendingHidden.add(id);
    const result = await call('updateGame', { id, hidden: next });
    pendingHidden.delete(id);
    if (!result?.ok) {
      audio.error();
      toast(result?.error || '无法保存隐藏设置', 'alert');
      return;
    }
    const game = findGame(id);
    if (!game) return;
    game.hidden = next;
    if (state.overlay === 'details') {
      audio.toggle();
      syncManageHiddenRow();
    }
    // Take the tile off the shelf right away; waiting for the next library
    // rebuild left a hidden game sitting in the home strip.
    rebuildAfterLibraryChange(false);
    toast(next
      ? `《${shortName(game)}》已隐藏 · 游戏库右上角「隐藏」可查看`
      : `《${shortName(game)}》已恢复显示`, 'check');
  }

  function openDetails() {
    if (state.overlay) return;
    if (!state.games.length) {
      openEditor();
      return;
    }
    state.lastFocus = document.activeElement;
    closePopovers();
    populateDetails(currentGame());
    state.overlay = 'details';
    openSurface('details');
    setNav(state.view);
    audio.select();
    setTimeout(() => {
      try { els.detailsClose.focus({ preventScroll: true }); } catch (error) {}
    }, 90);
    setTimeout(refitLogos, 140);
  }

  function closeDetails(options = {}) {
    if (state.overlay !== 'details') return;
    const { focus = true, sound = true } = options;
    const wasHidden = !!(currentGame() && currentGame().hidden);
    closeManage({ silent: true });
    closeSurface('details');
    state.overlay = null;
    if (sound) audio.close();
    if (focus) restoreFocus();
    // Leaving the sheet is when a just-hidden game actually leaves the stage:
    // step to a neighbouring visible title so the hero is not left showing a
    // game that has no tile any more (it looked like a stuck, un-hideable item).
    if (wasHidden) {
      rebuildAfterLibraryChange(false);
      const next = resolveShelfIndex(state.index, 1);
      if (next >= 0 && next !== state.index) selectGame(next, { sound: false, scroll: true });
    }
  }

  function syncDetailFavorite(game) {
    els.detailFav.classList.toggle('active', !!game.favorite);
    els.detailFav.setAttribute('aria-pressed', String(!!game.favorite));
  }

  const pendingFavorites = new Set();
  const pendingRemovals = new Set();

  async function toggleFavorite(game) {
    if (!game || pendingFavorites.has(game.id) || pendingRemovals.has(game.id)) return;
    const { id } = game;
    pendingFavorites.add(id);
    const result = await call('setFavorite', { id, favorite: !game.favorite });
    pendingFavorites.delete(id);

    // The library may have reloaded or the user may be looking at another game.
    const target = findGame(id);
    if (!target) return;
    if (!result?.ok || typeof result.favorite !== 'boolean') {
      audio.error();
      toast(result?.error || '无法保存收藏设置', 'alert');
      return;
    }
    target.favorite = result.favorite;
    if (state.overlay === 'details' && currentGame()?.id === id) syncDetailFavorite(target);
    audio.select();
    toast(target.favorite ? `已收藏《${shortName(target)}》` : `已取消收藏《${shortName(target)}》`, 'heart');
    if (state.view === 'library') renderLibrary();
    updateRail();
  }

  /* ============================================================
     MANAGE
     ============================================================ */

  function fillManage() {
    const game = currentGame();
    if (!game) return;
    const clientLabel = game.launchModeResolved === 'platform' ? sourceLabel(game) : 'Steam';
    const modeLabel = game.launchMode === 'steam' ? '走 Steam 客户端'
      : game.launchMode === 'platform' ? `走 ${clientLabel}`
      : game.launchMode === 'direct' ? '直接启动'
      : '自动';
    const launchDetail = game.launchModeResolved === 'steam' ? ' steam://'
      : game.launchModeResolved === 'platform' ? ' 平台协议'
      : ' 进程';
    const sourceDetail = isPlatformGame(game)
      ? `${sourceLabel(game)}${game.platformId ? ` · ${game.platformId}` : ''}`
      : '手动添加';
    els.manageStats.innerHTML = [
      ['运行时程序', game.exePath ? (game.exePath.length > 34 ? `…${game.exePath.slice(-33)}` : game.exePath) : '未设置'],
      ['启动方式', `${modeLabel} ·${launchDetail}`],
      ['启动参数', game.args || '无'],
      ['工作目录', game.workDir || '与程序相同'],
      ['版本 / 来源', sourceDetail]
    ].map(([label, value]) => `<div class="manage-stat"><span>${esc(label)}</span><b title="${esc(value)}">${esc(value)}</b></div>`).join('');

    fillSteamPanel(game);
    els.resetArtRow.hidden = !game.exists;
    if (els.refreshArtRow) els.refreshArtRow.hidden = !game.steamAppId;
    resetRemoveConfirm();
  }

  /**
   * Whether an entry can start without the client is a property of the exe,
   * not of how it was imported, so the panel reports the probed dependency
   * instead of assuming every Steam entry needs Steam.
   */
  function fillSteamPanel(game) {
    const panel = els.manageSteam;
    if (!panel) return;
    const owned = isPlatformGame(game);
    const show = owned || !!game.steamAppId || game.launchMode !== 'auto';
    panel.hidden = !show;
    if (!show) return;

    // The same panel serves every client: Steam reports presence and login,
    // the other launchers only have "the game has a protocol target".
    const usesSteam = game.source === 'steam' || (!owned && !!game.steamAppId);
    const clientName = usesSteam ? 'Steam' : sourceLabel(game);

    let stateText;
    let tone = 'warn';
    if (usesSteam) {
      stateText = game.steamRunning
        ? (game.steamSignedIn ? 'Steam 运行中 · 已登录' : 'Steam 运行中 · 未登录')
        : 'Steam 未运行';
      if (game.steamRunning && game.steamSignedIn) tone = 'ok';
    } else if (game.hasLaunchUri && game.clientInstalled === false) {
      stateText = `未检测到 ${clientName} 客户端`;
      tone = 'warn';
    } else if (game.hasLaunchUri) {
      stateText = `通过 ${clientName} 启动`;
      tone = 'ok';
    } else {
      stateText = '直接启动 · 无需客户端';
    }

    if (els.manageSteamTitle) els.manageSteamTitle.textContent = `${clientName} 启动`;
    els.manageSteamState.textContent = stateText;
    els.manageSteamState.dataset.on = tone;
    els.manageSteamNote.textContent = usesSteam
      ? (game.steamNote || '')
      : (game.hasLaunchUri
        ? `交给 ${clientName} 启动，云端存档与平台功能照常可用。`
        : '这款游戏没有记录平台启动地址，只能从程序本身启动。');

    // Initial home payloads skip opening every executable on disk. Resolve
    // just this entry, and never paint a late reply into a different panel.
    if (usesSteam && !game.steamNote && hasBridge) {
      const path = game.exePath;
      call('steamStatus', { id: game.id }).then((result) => {
        if (!result?.ok || !result.note || game.exePath !== path || game.steamNote) return;
        game.steamNote = result.note;
        if (state.manageOpen && currentGame() === game) els.manageSteamNote.textContent = result.note;
      });
    }

    // "走客户端" is only meaningful when there is an id or URL to hand over.
    const clientMode = usesSteam ? 'steam' : 'platform';
    if (els.manageModeClient) {
      els.manageModeClient.dataset.mode = clientMode;
      els.manageModeClient.textContent = usesSteam ? '走 Steam' : `走 ${clientName}`;
    }

    const active = game.launchMode || 'auto';
    for (const button of els.manageSteamModes.querySelectorAll('.steam-mode')) {
      const on = button.dataset.mode === active;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-pressed', String(on));
      // A packaged (Xbox) exe lives behind WindowsApps ACLs — "直接启动" is
      // not an option, the shell hand-off is the only path.
      button.disabled = (button.dataset.mode === 'steam' && !game.steamAppId) ||
        (button.dataset.mode === 'direct' && game.source === 'xbox');
    }
    if (els.manageModeClient) els.manageModeClient.disabled = !game.hasLaunchUri && !game.steamAppId;
  }

  async function setLaunchMode(mode) {
    const game = currentGame();
    if (!game || !mode || mode === game.launchMode) return;
    const result = await call('updateGame', { id: game.id, launchMode: mode });
    if (!result || !result.ok) {
      toast(result?.error || '无法切换启动方式', 'alert');
      audio.error();
      return;
    }
    Object.assign(game, result.game);
    fillManage();
    audio.select();
  }

  function openManage() {
    if (state.overlay !== 'details' || state.manageOpen) return;
    state.manageOpen = true;
    els.detailsOverlay.classList.add('is-managing');
    els.managePanel.hidden = false;
    setManageBodyCollapsed(false);
    els.detailManageLabel.textContent = '收起';
    els.detailManage.setAttribute('aria-expanded', 'true');
    fillManage();
    audio.select();
    setTimeout(() => {
      try { els.managePanel.scrollIntoView({ behavior: state.settings.reduceMotion ? 'auto' : 'smooth', block: 'nearest' }); } catch (error) {}
    }, 40);
  }

  /** The manage panel folds under its own title bar: the body hides, the
      header stays as the toggle. Opening via 管理 always expands. */
  function setManageBodyCollapsed(collapsed) {
    state.manageCollapsed = !!collapsed;
    if (els.manageBody) els.manageBody.hidden = state.manageCollapsed;
    if (els.manageToggle) els.manageToggle.setAttribute('aria-expanded', String(!state.manageCollapsed));
  }

  function closeManage(options = {}) {
    if (!state.manageOpen) {
      if (!options.silent) return;
      els.detailsOverlay.classList.remove('is-managing');
      els.managePanel.hidden = true;
      els.detailManageLabel.textContent = '管理';
      els.detailManage.setAttribute('aria-expanded', 'false');
      return;
    }
    state.manageOpen = false;
    resetRemoveConfirm();
    els.detailsOverlay.classList.remove('is-managing');
    els.managePanel.hidden = true;
    els.detailManageLabel.textContent = '管理';
    els.detailManage.setAttribute('aria-expanded', 'false');
    if (!options.silent) audio.back();
  }

  function resetRemoveConfirm() {
    state.removeArmed = false;
    clearTimeout(state.removeTimer);
    els.removeGameBtn.classList.remove('is-confirming');
    els.removeGameBtn.textContent = '从游戏库移除';
  }

  function handleRemoveGame() {
    const game = currentGame();
    if (!game || pendingRemovals.has(game.id)) return;
    if (state.removeArmed !== game.id) {
      state.removeArmed = game.id;
      els.removeGameBtn.textContent = '再次点击确认移除';
      els.removeGameBtn.classList.add('is-confirming');
      clearTimeout(state.removeTimer);
      state.removeTimer = setTimeout(resetRemoveConfirm, 3200);
      return;
    }
    resetRemoveConfirm();
    return removeGameFromLibrary(game.id);
  }

  async function removeGameFromLibrary(id) {
    if (!findGame(id) || pendingRemovals.has(id)) return;
    pendingRemovals.add(id);
    const result = await call('deleteGame', { id });
    pendingRemovals.delete(id);
    if (!result?.ok) {
      audio.error();
      toast(result?.error || '移除失败', 'alert');
      return;
    }

    // Closing hidden details can move the selection. Close only the removed
    // game's sheet, then preserve any other selection across the splice.
    const index = state.games.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    if (state.overlay === 'editor' && state.editorId === id) closeEditor({ focus: false, sound: false });
    if (state.overlay === 'details' && currentGame()?.id === id) closeDetails({ focus: false, sound: false });
    const [game] = state.games.splice(index, 1);
    if (index < state.index) state.index--;
    state.running.delete(id);
    state.launchers.delete(id);
    rebuildAfterLibraryChange();
    audio.select();
    toast(`已从游戏库移除《${shortName(game)}》`, 'check');
  }

  async function refreshSteamArtwork() {
    const game = currentGame();
    if (!game) return;
    if (!game.steamAppId) {
      audio.error();
      toast('这款游戏没有 Steam AppID，无法从 Steam 取封面', 'alert');
      return;
    }
    audio.select();
    toast('正在从 Steam 重新导入封面…', 'spark');
    const result = await call('refreshArtwork', { id: game.id });
    if (!result || !result.ok) {
      audio.error();
      toast(result?.error || '重新导入失败', 'alert');
      return;
    }
    if (!result.updated) {
      audio.error();
      toast('Steam 缓存里没有找到这款游戏的封面；先在 Steam 里打开一次游戏库', 'alert');
      return;
    }
    const boot = await call('boot');
    if (boot && boot.games) {
      const fresh = boot.games.find((entry) => entry.id === game.id);
      if (fresh) Object.assign(game, fresh);
      state.games = boot.games;
    }
    audio.confirm();
    toast('已用 Steam 的最新封面替换', 'check');
    rebuildAfterLibraryChange(false);
    if (state.overlay === 'details') populateDetails(currentGame());
    if (currentGame()) setBackdrop(currentGame(), true);
  }

  async function resetArtwork() {
    const game = currentGame();
    if (!game) return;
    toast('正在从程序图标重新生成封面…', 'image');
    const result = await call('updateGame', { id: game.id, resetArt: true });
    if (!result || !result.ok) {
      toast(result?.error || '重新生成失败', 'alert');
      return;
    }
    Object.assign(game, result.game);
    populateDetails(game);
    rebuildAfterLibraryChange(false);
    applyAccent(game);
    renderHero(game, false);
    audio.select();
    toast('封面已重新生成', 'image');
  }

/* ============================================================
   APP PART 16 · appearance —— 外观工作室 —— 取景浮层、封面定位/缩放（只写 HeroPosition/HeroZoom）
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     APPEARANCE STUDIO
     ============================================================ */

  function buildAppearanceSwitcher() {
    els.appearanceSwitcher.innerHTML = state.games.map((game, index) => `
      <button class="game-chip" data-index="${index}" aria-label="预览 ${esc(game.zh || game.name)}">
        <img src="${esc(game.coverUrl)}" alt="" loading="lazy" draggable="false" style="object-position:${esc(game.coverPosition)}">
      </button>
    `).join('');
    els.appearanceSwitcher.hidden = state.games.length === 0;
  }

  function syncAppearanceChips() {
    $$('.game-chip', els.appearanceSwitcher).forEach((chip) => {
      const active = Number(chip.dataset.index) === state.index;
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-current', active ? 'true' : 'false');
    });
    if (state.view !== 'appearance') return;
    const chip = $('.game-chip.is-active', els.appearanceSwitcher);
    if (!chip) return;
    const switcherRect = els.appearanceSwitcher.getBoundingClientRect();
    const chipRect = chip.getBoundingClientRect();
    const delta = (chipRect.left + chipRect.width / 2) - (switcherRect.left + switcherRect.width / 2);
    els.appearanceSwitcher.scrollBy({ left: delta, behavior: state.settings.reduceMotion ? 'auto' : 'smooth' });
  }

  function applyStyleModeUI() {
    const game = currentGame();
    const adaptive = state.settings.styleMode === 'adaptive';
    document.documentElement.classList.toggle('is-nova-system', !adaptive);
    document.documentElement.dataset.styleMode = state.settings.styleMode;
    applyAccent(game);

    setElementCta(els.playBtn, adaptive ? 'cta-adaptive' : 'cta-system', game);
    setElementCta(els.detailPlay, adaptive ? 'cta-adaptive' : 'cta-system', game);
    setElementCta(els.appearanceCta, adaptive ? 'cta-adaptive' : 'cta-system', game);
    setElementCta(els.adaptivePreviewCta, 'cta-adaptive', game, true);
    setElementCta(els.systemPreviewCta, 'cta-system', game);
    setElementCta(els.editorSave, adaptive ? 'cta-adaptive' : 'cta-system', game);
    setElementCta(els.scannerImport, adaptive ? 'cta-adaptive' : 'cta-system', game);

    setLogo(els.gameLogo, game, 'hero-logo');
    setLogo(els.detailLogo, game, 'detail-logo');
    setLogo(els.appearanceLogo, game, 'appearance-logo');
    setLogo(els.launchLogo, game, 'launch-logo');
    const choiceText = game ? shortName(game) : 'GUGUOVA';
    setLogo(els.adaptiveChoiceLogo, game, 'choice-logo', { forceMode: 'adaptive', text: choiceText });
    setLogo(els.systemChoiceLogo, game, 'choice-logo', { forceMode: 'system', text: choiceText });
    // 「跟随封面」的样张照抄首页主标题的字体（族 / 字重 / 斜体 / 字距 / 行高 / 大小写），
    // 否则它会落回配方自带的字体，和封面对不上。
    syncChoiceType();
    // 两张样张卡的字标颜色依赖当前主题 + 当前封面，时机必须在这里（主题已生效、封面色已注入）。
    solveChoiceInk();

    const action = actionInfo(game);
    if (els.appearanceCtaLabel) els.appearanceCtaLabel.textContent = action.label;
    const use = els.appearanceCta ? $('use', els.appearanceCta) : null;
    if (use) use.setAttribute('href', `#i-${action.icon}`);

    if (els.appearanceCtaNote) els.appearanceCtaNote.textContent = adaptive ? '跟随封面' : 'GUGUOVA 默认';
    if (els.appearanceModeLabel) els.appearanceModeLabel.textContent = adaptive ? '跟随封面' : 'GUGUOVA 默认';
    if (els.styleModeTag) els.styleModeTag.textContent = adaptive ? '跟随封面' : 'GUGUOVA 默认';

    $$('.style-choice', els.styleChoices).forEach((button) => {
      const active = button.dataset.style === state.settings.styleMode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });

    updateTypeReadout();
    if (state.view === 'appearance') requestAnimationFrame(updateAppearanceScrollState);
  }

  function setStyleMode(mode, options = {}) {
    if (mode !== 'adaptive' && mode !== 'system') return;
    if (state.settings.styleMode === mode && !options.force) return;
    state.settings.styleMode = mode;
    saveSettings();
    applyStyleModeUI();
    if (options.sound !== false) audio.toggle();
    if (!options.silent) toast(mode === 'adaptive' ? '外观语言 · 跟随封面' : '外观语言 · GUGUOVA 编辑系统', 'spark');
  }

  function renderAppearance() {
    const game = currentGame();
    const gameId = game ? game.id : null;
    // The switcher may have moved to another game while the framing panel was
    // open; save the previous game before adopting the new one.
    if (state.appearanceFramingGame && state.appearanceFramingGame !== gameId)
      flushAppearanceFramingSave(state.appearanceFramingGame);
    const heroSrc = game ? game.heroUrl : 'assets/backdrop.jpg';
    els.appearanceBg.src = heroSrc;
    els.appearanceImage.src = heroSrc;
    if (els.appearanceCropImg) els.appearanceCropImg.src = heroSrc;
    // While editing, keep the live framing; on a fresh render (or another
    // game) take the persisted values again.
    if (!state.appearanceEditing || state.appearanceFramingGame !== gameId) {
      state.appearanceFraming = framingFor(game);
      state.appearanceFramingGame = gameId;
    }
    syncAppearanceFraming();
    if (state.appearanceEditing) requestAnimationFrame(layoutAppearanceCrop);
    els.appearanceImage.alt = game ? `${game.zh || game.name} 主视觉` : 'GUGUOVA';
    if (els.appearanceEditBtn) els.appearanceEditBtn.hidden = !game;
    if (!game && state.appearanceEditing) setAppearanceEditing(false);

    setLogo(els.appearanceLogo, game, 'appearance-logo');
    els.appearanceTagline.textContent = game ? (game.tagline || '') : '选择游戏开始。';
    els.appearanceIndex.textContent = game ? `${String(state.index + 1).padStart(2, '0')} / ${String(state.games.length).padStart(2, '0')}` : '00 / 00';
    els.appearanceGameName.textContent = game ? shortName(game) : 'GUGUOVA';

    els.appearanceProgressFill.style.width = `${game ? playtimePct(game.playtimeSeconds) : 0}%`;
    applyTier(els.appearanceProgressFill.parentElement, game);
    els.appearanceProgressPct.textContent = game ? formatHoursShort(game.playtimeSeconds) : '0 小时';

    const colors = game && game.colors && game.colors.length ? game.colors : ['#ffb45e', '#ff6b79', '#f3e3c3', '#251318'];
    els.appearancePalette.innerHTML = colors.map((color) => `
      <span class="swatch"><i style="background:${esc(color)}"></i><em>${esc(String(color).toUpperCase())}</em></span>
    `).join('');

    els.appearanceDataPath.textContent = state.dataFolder || '';
    els.appearanceDataPath.title = state.dataFolder || '';
    syncAppearanceChips();
    syncSoundUI();
    syncMotionUI();
    renderThemes();
    applyStyleModeUI();
  }

  /* ---------- appearance hero framing ---------- */

  function layoutAppearanceCrop() {
    const overlay = els.appearanceCrop;
    const windowEl = els.appearanceCropWindow;
    if (!overlay || !windowEl || !state.appearanceEditing) return;
    const rect = overlay.getBoundingClientRect();
    const style = getComputedStyle(overlay);
    const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    const availableW = Math.max(120, rect.width - padX);
    const availableH = Math.max(80, rect.height - padY);
    const ratio = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hero-frame-ratio')) || 16 / 9;
    let width = availableW;
    let height = width / ratio;
    if (height > availableH) {
      height = availableH;
      width = height * ratio;
    }
    windowEl.style.width = `${Math.round(width)}px`;
    windowEl.style.height = `${Math.round(height)}px`;
  }

  function syncAppearanceFraming() {
    const framing = state.appearanceFraming || framingFor(currentGame());
    applyHeroFraming(els.appearanceBg, framing, true);
    applyHeroFraming(els.appearanceImage, framing, true);
    applyHeroFraming(els.appearanceCropImg, framing, true);
    const x = Math.round(clampNumber(framing.x, 0, 100));
    const y = Math.round(clampNumber(framing.y, 0, 100));
    const zoom = Math.round(clampNumber(framing.zoom, 1, 2.4) * 100);
    if (els.appearanceFramingValue) els.appearanceFramingValue.textContent = `${x} · ${y} · ${zoom}%`;
    if (els.appearanceZoomLabel) els.appearanceZoomLabel.textContent = `${zoom}%`;
  }

  function setAppearanceEditing(on) {
    const game = currentGame();
    const next = !!on && !!game;
    if (!next && state.appearanceFramingGame) flushAppearanceFramingSave(state.appearanceFramingGame);
    state.appearanceEditing = next;
    if (els.appearanceEditBtn) els.appearanceEditBtn.setAttribute('aria-pressed', String(next));
    if (els.appearanceFraming) els.appearanceFraming.hidden = !next;
    if (els.appearancePreview) els.appearancePreview.classList.toggle('is-editing', next);
    if (next) {
      state.appearanceFraming = framingFor(game);
      state.appearanceFramingGame = game.id;
      if (els.appearanceCropImg) els.appearanceCropImg.src = game.heroUrl || 'assets/backdrop.jpg';
      syncAppearanceFraming();
      requestAnimationFrame(layoutAppearanceCrop);
      audio.select();
    } else {
      audio.close();
    }
  }

  function stepAppearanceFraming(action) {
    const framing = state.appearanceFraming;
    if (!framing) return;
    if (action === 'left') framing.x -= 2;
    else if (action === 'right') framing.x += 2;
    else if (action === 'up') framing.y -= 2;
    else if (action === 'down') framing.y += 2;
    else if (action === 'zoom-in') framing.zoom += 0.1;
    else if (action === 'zoom-out') framing.zoom -= 0.1;
    else if (action === 'reset') { framing.x = 50; framing.y = 45; framing.zoom = 1; }
    framing.x = clampNumber(framing.x, 0, 100);
    framing.y = clampNumber(framing.y, 0, 100);
    framing.zoom = clampNumber(framing.zoom, 1, 2.4);
    syncAppearanceFraming();
    scheduleAppearanceFramingSave();
    audio.toggle();
  }

  function scheduleAppearanceFramingSave() {
    const game = currentGame();
    if (!game || !state.appearanceFraming) return;
    const framing = state.appearanceFraming;
    const payload = {
      heroPosition: `${Math.round(framing.x)}% ${Math.round(framing.y)}%`,
      heroZoom: Number(framing.zoom.toFixed(2))
    };
    const existing = state.appearanceSaveTimers.get(game.id);
    if (existing) clearTimeout(existing.timer);
    const gameId = game.id;
    const timer = setTimeout(() => {
      state.appearanceSaveTimers.delete(gameId);
      commitAppearanceFraming(gameId, payload);
    }, 450);
    state.appearanceSaveTimers.set(gameId, { timer, payload });
  }

  function flushAppearanceFramingSave(gameId) {
    const pending = state.appearanceSaveTimers.get(gameId);
    if (!pending) return;
    clearTimeout(pending.timer);
    state.appearanceSaveTimers.delete(gameId);
    commitAppearanceFraming(gameId, pending.payload);
  }

  async function commitAppearanceFraming(gameId, payload) {
    const game = state.games.find((entry) => entry.id === gameId);
    if (!game) return;
    // Optimistic: the home backdrop and detail sheet read the same fields.
    game.heroPosition = payload.heroPosition;
    game.heroZoom = payload.heroZoom;
    const result = await call('updateGame', { id: gameId, ...payload });
    if (!result || !result.ok) {
      audio.error();
      toast(result?.error || '取景保存失败', 'alert');
      return;
    }
    if (result.game) Object.assign(game, result.game);
    if (currentGame() && currentGame().id === gameId) setBackdrop(game, true);
  }

  function bindAppearanceFraming() {
    if (!els.appearanceEditBtn) return;
    els.appearanceEditBtn.addEventListener('click', () => setAppearanceEditing(!state.appearanceEditing));
    if (els.appearanceFramingDone) els.appearanceFramingDone.addEventListener('click', () => setAppearanceEditing(false));
    if (els.appearanceFraming) {
      els.appearanceFraming.addEventListener('click', (event) => {
        const button = event.target.closest('[data-frame]');
        if (!button) return;
        event.stopPropagation();
        stepAppearanceFraming(button.dataset.frame);
      });
    }

    const preview = els.appearancePreview;
    if (!preview) return;
    let drag = null;
    preview.addEventListener('pointerdown', (event) => {
      if (!state.appearanceEditing || event.button !== 0 || !state.appearanceFraming) return;
      if (event.target.closest('button')) return;
      const rect = preview.getBoundingClientRect();
      drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        width: Math.max(1, rect.width),
        height: Math.max(1, rect.height),
        framing: { x: state.appearanceFraming.x, y: state.appearanceFraming.y }
      };
      try { preview.setPointerCapture(event.pointerId); } catch (error) {}
      event.preventDefault();
    });
    preview.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.pointerId || !state.appearanceFraming) return;
      // A pointerup outside the preview must not leave a drag armed: without
      // the button held, hovering would keep panning the artwork.
      if (event.pointerType === 'mouse' && (event.buttons & 1) === 0) {
        drag = null;
        return;
      }
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      state.appearanceFraming.x = clampNumber(drag.framing.x - (dx / drag.width) * 120, 0, 100);
      state.appearanceFraming.y = clampNumber(drag.framing.y - (dy / drag.height) * 120, 0, 100);
      syncAppearanceFraming();
    });
    const endDrag = (event) => {
      if (!drag) return;
      if (event && event.pointerId != null && event.pointerId !== drag.pointerId) return;
      drag = null;
      if (event) {
        try { preview.releasePointerCapture(event.pointerId); } catch (error) {}
      }
      scheduleAppearanceFramingSave();
    };
    preview.addEventListener('pointerup', endDrag);
    preview.addEventListener('pointercancel', endDrag);
    preview.addEventListener('lostpointercapture', endDrag);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
  }

  function updateAppearanceScrollState() {
    if (!els.appearanceOptions) return;
    const el = els.appearanceOptions;
    const scrollable = el.scrollHeight > el.clientHeight + 4;
    el.classList.toggle('is-scrollable', scrollable);
    el.classList.toggle('is-at-end', !scrollable || el.scrollTop + el.clientHeight >= el.scrollHeight - 10);
  }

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

/* ============================================================
   APP PART 18 · steam —— Steam 提权 / Magpie 缩放引擎桥接（快捷键位域、窗口化倍数、算法写入）
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     STEAM PRIVILEGE / MAGPIE
     ============================================================ */

  async function refreshStartupState() {
    if (!hasBridge) return null;
    const result = await call('startupState');
    if (result && result.ok) {
      state.startup = result;
      renderStartupRow();
    }
    return result;
  }

  function renderStartupRow() {
    if (!els.settingsStartupRow) return;
    const info = state.startup;
    const on = !!(info && info.enabled);
    setPrefSwitch(els.settingsStartupRow, els.settingsStartupSwitch, on);
    // Only warn when the registry entry points somewhere else; the normal
    // "enabled" case needs no explanatory line.
    const hint = els.settingsStartupHint;
    if (hint) hint.hidden = !(on && info.pointsHere === false);
  }

  function renderStartupFullscreenRow() {
    if (!els.settingsStartupFullscreenRow) return;
    const on = state.settings.startupFullscreen === true;
    setPrefSwitch(els.settingsStartupFullscreenRow, els.settingsStartupFullscreenSwitch, on);
  }

  function toggleStartupFullscreen() {
    const next = state.settings.startupFullscreen !== true;
    state.settings.startupFullscreen = next;
    saveSettings();
    renderStartupFullscreenRow();
    audio.toggle();
    toast(next ? '开机后将直接用无边框全屏打开' : '开机后按普通窗口打开', next ? 'fullscreen' : 'info');
  }

  async function toggleStartup() {
    if (!hasBridge) return;
    const info = state.startup || await refreshStartupState() || {};
    const next = !info.enabled;
    const result = await call('setStartup', { enabled: next });
    if (!result || !result.ok) {
      audio.error();
      toast(result?.error || '无法修改开机启动', 'alert');
      return;
    }
    state.startup = result.state || { enabled: next };
    renderStartupRow();
    audio.toggle();
    toast(next ? '已设为开机自动启动' : '已取消开机自动启动', next ? 'check' : 'info');
  }

  async function refreshSteamPrivilege() {
    if (!hasBridge) return null;
    const result = await call('steamPrivilege');
    if (result) {
      state.steamPrivilege = result;
      renderSteamPrivilege();
    }
    return result;
  }

  function renderSteamPrivilege() {
    if (!els.settingsSteamPrivilege) return;
    const info = state.steamPrivilege;
    if (!info || !info.installed) {
      els.settingsSteamPrivilege.hidden = true;
      return;
    }
    els.settingsSteamPrivilege.hidden = false;
    const needs = !!info.needsFix;
    if (els.settingsSteamPrivilegeTag) {
      els.settingsSteamPrivilegeTag.textContent = needs ? '需要修复' : '普通权限';
      els.settingsSteamPrivilegeTag.dataset.state = needs ? 'warn' : 'ok';
    }
    if (els.settingsSteamPrivilegeNote) els.settingsSteamPrivilegeNote.textContent = info.note || '';
    if (els.settingsSteamFix) els.settingsSteamFix.hidden = !needs;
  }

  function waitSteamRestart(timeoutMs = 60000) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (payload) => {
        if (settled) return;
        settled = true;
        if (state.steamRestartWaiter === finish) state.steamRestartWaiter = null;
        resolve(payload);
      };
      state.steamRestartWaiter = finish;
      setTimeout(() => finish(null), timeoutMs);
    });
  }

  async function runSteamRepair(restart) {
    const result = await call('fixSteamPrivilege', { restart });
    if (!result || !result.ok) {
      audio.error();
      toast(result?.error || '修复失败', 'alert');
      return null;
    }

    audio.select();
    if (!result.restarting) {
      await refreshSteamPrivilege();
      toast(result.removed ? '已移除 Steam 提权标记' : 'Steam 提权标记本来就不存在', 'check');
      return { restarted: true, removed: result.removed, message: '设置已检查' };
    }

    toast('正在重启 Steam…', 'spark');
    const done = await waitSteamRestart();
    await refreshSteamPrivilege();

    if (!done || !done.restarted) {
      await window.NovaOverlays.dialog({
        title: '请手动重启 Steam',
        text: (done && done.message) ||
          'Steam 没有完成重启。请从系统托盘的 Steam 菜单选择「退出」，再重新打开它；之后启动游戏就不会再弹 UAC 了。',
        icon: 'warning',
        tone: 'warning',
        actions: [{ label: '知道了', value: true, style: 'primary' }]
      });
      return done || { restarted: false, message: 'Steam 没有完成重启' };
    }

    toast(done.message || 'Steam 已用普通权限重启', 'check');
    return done;
  }

  /** Shown before a Steam launch when the client still demands elevation. */
  async function ensureSteamPrivilege() {
    const info = state.steamPrivilege || await refreshSteamPrivilege();
    if (!info || !info.needsFix) return true;

    const restart = !!info.steamElevated;
    const choice = await window.NovaOverlays.dialog({
      title: 'Steam 正在触发提权弹窗',
      text: `${info.note || ''} 修复会移除 Steam.exe 的「以管理员身份运行」标记${restart
        ? '，并重启一次 Steam（约 10–20 秒，可能需要重新登录）'
        : ''}。`,
      icon: 'warning',
      tone: 'warning',
      actions: [
        { label: restart ? '修复并重启 Steam' : '修复提权设置', value: 'fix', style: 'primary', icon: 'check' },
        { label: '先这样启动', value: 'skip', icon: 'play' },
        { label: '取消', value: 'cancel' }
      ]
    });

    if (choice === 'cancel') return false;
    if (choice !== 'fix') {
      // One "not now" per session; the next launch asks again because the
      // prompt is exactly what the player asked to get rid of.
      state.steamPrivilegeMuted = true;
      return true;
    }

    const done = await runSteamRepair(restart);
    if (!done) return false;
    if (restart && !done.restarted) return false;
    return true;
  }

  async function fixSteamFromSettings() {
    if (!state.steamPrivilege) await refreshSteamPrivilege();
    const info = state.steamPrivilege;
    if (!info || !info.needsFix) {
      toast('Steam 已经是普通权限', 'check');
      return;
    }

    const choice = await window.NovaOverlays.dialog({
      title: '修复 Steam 提权',
      text: info.steamElevated
        ? '将移除 Steam.exe 的「以管理员身份运行」标记，并关闭、重新打开 Steam。请先结束正在运行的游戏。'
        : '将移除 Steam.exe 的「以管理员身份运行」标记；当前 Steam 以普通权限运行，无需重启。',
      icon: 'warning',
      tone: 'warning',
      actions: [
        { label: '修复', value: true, style: 'primary', icon: 'check' },
        { label: '取消', value: false }
      ]
    });
    if (choice) await runSteamRepair(!!info.steamElevated);
  }

  async function openEngineDialog() {
    const result = await call('engineOptions');
    if (!result || !result.ok) {
      audio.error();
      toast(result?.error || '缩放引擎还没有生成配置', 'alert');
      return;
    }
    state.engineOptions = result;
    fillEngineDialog(result);
    state.lastFocus = document.activeElement;
    state.overlay = 'engine';
    document.body.dataset.overlay = 'engine';
    els.engineOverlay.classList.add('is-open');
    els.engineOverlay.setAttribute('aria-hidden', 'false');
    els.app.inert = true;
    audio.open();
    setTimeout(() => {
      try { els.engineClose.focus({ preventScroll: true }); } catch (error) {}
    }, 120);
  }

  function fillEngineDialog(options) {
    syncEngineScaleRow();
    const modes = Array.isArray(options.modes) ? options.modes : [];
    if (els.engineEngine) els.engineEngine.value = state.settings.scalingEngine || 'auto';
    if (els.engineCapture) els.engineCapture.value = String(options.captureMethod ?? 0);
    if (els.engineCursor) els.engineCursor.value = String(options.cursorScaling ?? 6);
    if (els.engineFrameRate) {
      const limited = options.frameRateLimiterEnabled === true;
      els.engineFrameRate.value = limited ? String(Math.round(options.maxFrameRate || 120)) : '';
      els.engineFrameRate.placeholder = limited ? '' : '无上限';
    }
    setPrefSwitch(els.engine3dRow, els.engine3dSwitch, !!options.gameMode3d);
    if (els.engineAutoRow) setPrefSwitch(els.engineAutoRow, els.engineAutoSwitch, options.autoStart === true);

    const current = modes.find((mode) => mode.index === options.scalingMode);
    if (els.engineSubtitle) {
      els.engineSubtitle.textContent = `${options.bundled ? '内置 Magpie' : '系统 Magpie'} · ${options.configPath || '配置尚未生成'}`;
    }
    if (els.engineNote) {
      els.engineNote.textContent = current && !current.available
        ? `「${current.name}」需要的效果文件不在当前引擎里；换一个算法，或在设置里指定完整的 Magpie.exe。`
        : '保存后引擎会重启；正在缩放的游戏会先退回窗口。';
    }
    fillScaleAlgorithms(options);
    syncScalePanel();
  }

  /* ---------- home scaling sheet: one mode, one size, one algorithm ----------
     There used to be two algorithm selects (settings page + engine sheet) and
     the mode/factor/algorithm controls lived on the settings page. Both facts
     produced "一会儿全屏、一会儿开始缩放" and let the two copies disagree.
     Everything editable is now in this sheet; the settings page shows a
     read-only summary and opens the same sheet.                              */

  const SCALE_DELAY_STEPS = [0, 3, 5, 10, 15];

  function clampScaleFactor(value) {
    const number = Number(value);
    return Math.min(10, Math.max(1.1, Number.isFinite(number) && number > 0 ? number : 2));
  }

  function scaleWindowSize() {
    const s = state.settings || {};
    const w = Number(s.scaleWindowW);
    const h = Number(s.scaleWindowH);
    return {
      w: Number.isFinite(w) && w > 0 ? clampNumber(w, 160, 7680) : 1280,
      h: Number.isFinite(h) && h > 0 ? clampNumber(h, 120, 4320) : 720
    };
  }

  /** Magpie takes a multiplier, not a target resolution. A resolution preset
      is converted into a multiplier against the window size the player gave;
      min(width, height) keeps the aspect ratio instead of stretching it. */
  function scaleSizeFactor(preset) {
    const kind = String(preset || state.settings.scaleSizePreset || 'f:2');
    const win = scaleWindowSize();
    if (kind === 'f:custom') return clampScaleFactor(els.engineScaleCustomFactor?.value);
    if (kind === 'r:custom') {
      const w = clampNumber(els.engineScaleCustomW?.value, 160, 7680);
      const h = clampNumber(els.engineScaleCustomH?.value, 120, 4320);
      return clampScaleFactor(Math.min(w / win.w, h / win.h));
    }
    if (kind.startsWith('f:')) return clampScaleFactor(kind.slice(2));
    if (kind.startsWith('r:')) {
      const [w, h] = kind.slice(2).split('x').map(Number);
      if (w > 0 && h > 0) return clampScaleFactor(Math.min(w / win.w, h / win.h));
    }
    return clampScaleFactor(state.settings.scaleFactor);
  }

  function scaleSizeNote() {
    const s = state.settings;
    if (s.scaleMode !== 'factor') {
      return '铺满屏幕时输出尺寸跟着显示器走；想指定放大到多大，在下面选倍数或目标分辨率，会自动切成「按倍数放大」。';
    }
    const factor = clampScaleFactor(s.scaleFactor);
    const text = Number.isInteger(factor) ? String(factor) : String(Number(factor.toFixed(2)));
    const win = scaleWindowSize();
    const tail = `按 ${win.w}×${win.h} 的窗口换算 → ${text} 倍，约放大到 ${Math.round(win.w * factor)}×${Math.round(win.h * factor)}`;
    return String(s.scaleSizePreset || '').startsWith('r:')
      ? `${tail}；保持比例，不会拉伸变形，最小按 1.1 倍处理。`
      : `${tail}。`;
  }

  function syncScaleSummary() {
    if (els.settingsScaleSetupHint) els.settingsScaleSetupHint.textContent = scaleSummaryLabel();
    syncHeroScaleRow();
    syncDetailScaleRow();
  }

  function syncScalePanel() {
    const s = state.settings;
    const mode = s.scaleMode === 'factor' ? 'factor' : 'fullscreen';
    const factorMode = mode === 'factor';
    if (els.engineScaleTabs) {
      els.engineScaleTabs.querySelectorAll('.scale-tab').forEach((tab) => {
        tab.setAttribute('aria-selected', String(tab.dataset.scaleMode === mode));
      });
    }
    if (els.engineScaleModeNote) {
      els.engineScaleModeNote.textContent = factorMode
        ? '按倍数放大：窗口按你选的尺寸放大，桌面仍露在外面；尺寸和算法都在下面选。'
        : '铺满屏幕：画面放大到整块屏幕，输出尺寸跟着显示器走，桌面会被盖住。';
    }

    const preset = String(s.scaleSizePreset || 'f:2');
    const custom = preset === 'f:custom' || preset === 'r:custom';
    // Keep the size select visible in both modes: 「铺满屏幕 · 跟随显示器」
    // is its first option, so the player can see and change the output size
    // without first guessing which tab hides it.
    if (els.engineScaleWindowRow) els.engineScaleWindowRow.hidden = !factorMode;
    if (els.engineScaleCustomRow) els.engineScaleCustomRow.hidden = !factorMode || !custom;
    if (els.engineScaleSize) {
      els.engineScaleSize.value = factorMode ? preset : 'fullscreen';
      if (factorMode && els.engineScaleSize.value !== preset) els.engineScaleSize.value = 'f:2';
    }

    const win = scaleWindowSize();
    if (els.engineScaleWinW) els.engineScaleWinW.value = String(win.w);
    if (els.engineScaleWinH) els.engineScaleWinH.value = String(win.h);
    const customResolution = preset === 'r:custom';
    if (els.engineScaleCustomLabel) els.engineScaleCustomLabel.textContent = customResolution ? '自定义分辨率' : '自定义倍数';
    if (els.engineScaleCustomFactor) {
      els.engineScaleCustomFactor.value = String(clampScaleFactor(s.scaleFactor));
      els.engineScaleCustomFactor.hidden = customResolution;
    }
    if (els.engineScaleCustomW) {
      els.engineScaleCustomW.value = String(Math.round(win.w * clampScaleFactor(s.scaleFactor)));
      els.engineScaleCustomW.hidden = !customResolution;
    }
    if (els.engineScaleCustomTimes) els.engineScaleCustomTimes.hidden = !customResolution;
    if (els.engineScaleCustomH) {
      els.engineScaleCustomH.value = String(Math.round(win.h * clampScaleFactor(s.scaleFactor)));
      els.engineScaleCustomH.hidden = !customResolution;
    }
    if (els.engineScaleCustomHint) {
      els.engineScaleCustomHint.textContent = customResolution ? '宽 × 高，按上面的窗口尺寸换算' : '1.1 – 10 倍';
    }
    if (els.engineScaleSizeNote) els.engineScaleSizeNote.textContent = scaleSizeNote();
    if (els.engineScaleDelay) {
      const stored = Math.max(0, Number(s.scaleDelaySeconds) || 0);
      els.engineScaleDelay.value = String(SCALE_DELAY_STEPS.reduce((best, step) =>
        Math.abs(step - stored) < Math.abs(best - stored) ? step : best, 0));
    }
    syncScaleSummary();
  }

  function applyScaleMode(mode) {
    const next = mode === 'factor' ? 'factor' : 'fullscreen';
    if (state.settings.scaleMode === next) return;
    state.settings.scaleMode = next;
    saveSettings();
    audio.toggle();
    syncScalePanel();
    // 倍数放大只有内置缩放引擎做得到；底层引擎还停在「仅无边框拉伸」时，
    // 提前把这件事说清楚，免得玩家以为倍数没生效。
    if (next === 'factor' && state.settings.scalingEngine === 'native') {
      toast('缩放模式：按倍数放大（将由内置缩放引擎完成）', 'check');
      return;
    }
    toast(next === 'factor' ? '缩放模式：按倍数放大' : '缩放模式：铺满屏幕', 'check');
  }

  function applyScaleSize() {
    const value = els.engineScaleSize?.value || 'f:2';
    if (value === 'fullscreen') {
      applyScaleMode('fullscreen');
      return;
    }
    state.settings.scaleSizePreset = value;
    state.settings.scaleFactor = scaleSizeFactor(value);
    // Picking a concrete size IS windowed scaling; switch automatically so
    // the player never has to guess which tab owns the resolution choice.
    state.settings.scaleMode = 'factor';
    saveSettings();
    audio.toggle();
    syncScalePanel();
    toast(`缩放尺寸：${scaleModeLabel()}`, 'check');
  }

  function applyScaleWindowSize() {
    state.settings.scaleWindowW = clampNumber(els.engineScaleWinW?.value, 160, 7680);
    state.settings.scaleWindowH = clampNumber(els.engineScaleWinH?.value, 120, 4320);
    if (String(state.settings.scaleSizePreset || '').startsWith('r:')) {
      state.settings.scaleFactor = scaleSizeFactor(state.settings.scaleSizePreset);
    }
    saveSettings();
    // Do not re-fill the inputs here: the player is still typing in them.
    if (els.engineScaleSizeNote) els.engineScaleSizeNote.textContent = scaleSizeNote();
    syncScaleSummary();
  }

  function applyScaleCustomSize() {
    const preset = String(state.settings.scaleSizePreset || '');
    if (preset !== 'f:custom' && preset !== 'r:custom') return;
    state.settings.scaleFactor = scaleSizeFactor(preset);
    saveSettings();
    audio.toggle();
    if (els.engineScaleSizeNote) els.engineScaleSizeNote.textContent = scaleSizeNote();
    syncScaleSummary();
    toast(`缩放尺寸：${scaleModeLabel()}`, 'check');
  }

  function applyScaleDelay() {
    state.settings.scaleDelaySeconds = Math.min(120, Math.max(0, Number(els.engineScaleDelay?.value) || 0));
    saveSettings();
    audio.toggle();
    toast(state.settings.scaleDelaySeconds > 0
      ? `缩放时机：等 ${state.settings.scaleDelaySeconds} 秒`
      : '缩放时机：窗口出现就缩放', 'check');
  }

  function updateScaleAlgorithmNote(data) {
    if (!els.engineScaleAlgorithmNote) return;
    const modes = Array.isArray(data?.modes) ? data.modes : [];
    const wanted = state.settings.scaleAlgorithm || '';
    const active = wanted ? modes.find((mode) => mode.name === wanted) : null;
    els.engineScaleAlgorithmNote.textContent = active
      ? `${active.name} · ${active.note || '按这个算法的默认效果渲染'}。选完立刻写进引擎，启动游戏时还会再校验一次。`
      : '像素类算法（Integer Scale、像素缩放）保留硬边，适合老游戏和 2D 画面；平滑类会把像素边缘糊掉。选完立刻写进引擎，启动游戏时还会再校验一次。';
  }

  function applyScaleAlgorithm() {
    const wanted = els.engineScaleAlgorithm?.value || '';
    state.settings.scaleAlgorithm = wanted;
    saveSettings();
    audio.toggle();
    updateScaleAlgorithmNote(state.engineOptions);
    const modes = Array.isArray(state.engineOptions?.modes) ? state.engineOptions.modes : [];
    const active = wanted ? modes.find((mode) => mode.name === wanted) : null;
    renderEngineModeList(modes, active ? active.index : (state.engineOptions?.scalingMode ?? 0));
    syncScaleSummary();
    toast(wanted ? `缩放算法：${wanted}` : '缩放算法：跟随引擎当前设置', 'check');
  }

  function renderEngineModeList(modes, activeIndex) {
    if (!els.engineModeList) return;
    els.engineModeList.innerHTML = modes.map((mode) => `
      <div class="engine-mode-row" data-index="${mode.index}" data-state="${mode.available ? 'ok' : 'missing'}" data-active="${mode.index === activeIndex}">
        <b>${esc(mode.name)}</b>
        <span class="engine-mode-copy">
          <span>${esc(mode.available ? (mode.note || '') : `缺少效果文件：${mode.missing || mode.name}`)}</span>
          ${mode.effects ? `<em class="engine-mode-chain">${esc(mode.effects)}</em>` : ''}
        </span>
      </div>
    `).join('');
    els.engineModeList.classList.toggle(
      'is-scrollable',
      els.engineModeList.scrollHeight > els.engineModeList.clientHeight + 2);
    if (els.engineModeNote) {
      const active = modes.find((mode) => mode.index === activeIndex);
      els.engineModeNote.textContent = active
        ? `${active.name} · ${active.note || ''}`
        : '选择一种算法；每种算法的适用场景见下方说明。';
    }
  }

  function closeEngineDialog() {
    if (state.overlay !== 'engine') return;
    state.engineOptions = null;
    state.overlay = null;
    els.engineOverlay.classList.remove('is-open');
    els.engineOverlay.setAttribute('aria-hidden', 'true');
    if (document.body.dataset.overlay === 'engine') delete document.body.dataset.overlay;
    els.app.inert = false;
    restoreFocus();
    audio.close();
  }

  function toggleEngine3d() {
    const next = els.engine3dRow.getAttribute('aria-checked') !== 'true';
    setPrefSwitch(els.engine3dRow, els.engine3dSwitch, next);
    audio.toggle();
  }

  function resetEngineDialog() {
    const options = state.engineOptions;
    if (!options) return;
    if (els.engineScaleAlgorithm) els.engineScaleAlgorithm.value = '';
    if (els.engineEngine) els.engineEngine.value = 'auto';
    if (els.engineCapture) els.engineCapture.value = '0';
    if (els.engineCursor) els.engineCursor.value = '6';
    if (els.engineFrameRate) {
      els.engineFrameRate.value = '';
      els.engineFrameRate.placeholder = '无上限';
    }
    setPrefSwitch(els.engine3dRow, els.engine3dSwitch, false);
    if (els.engineAutoRow) setPrefSwitch(els.engineAutoRow, els.engineAutoSwitch, false);
    audio.toggle();
    toast('高级设置已恢复默认 · 点「保存并重启引擎」生效', 'spark');
  }

  async function saveEngineDialog() {
    const rawFrameRate = els.engineFrameRate?.value.trim() ?? '';
    const frameRateLimited = rawFrameRate !== '';
    const frameRate = frameRateLimited
      ? clampNumber(rawFrameRate, 10, 1000)
      : (Number(state.engineOptions?.maxFrameRate) || 120);
    const engineMode = els.engineEngine?.value || state.settings.scalingEngine || 'auto';
    if (engineMode !== state.settings.scalingEngine) await applyScalingEngineMode(engineMode);

    // The advanced sheet and the player-facing algorithm select are ONE value.
    // Resolve the chosen name back to Magpie's index here instead of keeping a
    // second native <select> that could disagree with the player's choice.
    const modes = Array.isArray(state.engineOptions?.modes) ? state.engineOptions.modes : [];
    const currentIndex = Number(state.engineOptions?.scalingMode ?? 0);
    const chosenName = els.engineScaleAlgorithm?.value || '';
    const chosen = chosenName
      ? modes.find((mode) => mode.name === chosenName)
      : modes.find((mode) => mode.index === currentIndex);
    const scalingMode = chosen ? Number(chosen.index) : currentIndex;
    const result = await call('saveEngineOptions', {
      scalingMode,
      captureMethod: Number(els.engineCapture?.value || 0),
      cursorScaling: Number(els.engineCursor?.value || 6),
      frameRateLimiterEnabled: frameRateLimited,
      maxFrameRate: frameRate,
      gameMode3d: els.engine3dRow?.getAttribute('aria-checked') === 'true',
      autoStartEngine: els.engineAutoRow?.getAttribute('aria-checked') === 'true'
    });
    if (!result || !result.ok) {
      audio.error();
      toast(result?.error || '缩放引擎设置保存失败', 'alert');
      return;
    }
    // The native side writes the algorithm name back into PlayerSettings; keep
    // the front end on exactly that name so the next launch cannot undo it.
    state.settings.scaleAlgorithm = chosen ? chosen.name : '';
    saveSettings();
    syncScaleSummary();
    audio.confirm();
    toast(result.message || '高级引擎设置已保存', 'check');
    closeEngineDialog();
    setTimeout(refreshMagpieStatus, 4200);
  }

  async function openFullMagpie() {
    const result = await call('openMagpie');
    if (!result || !result.ok) {
      audio.error();
      toast(result?.message || '无法打开 Magpie', 'alert');
      return;
    }
    toast(result.message || '正在打开完整 Magpie', 'check');
    closeEngineDialog();
  }

  async function refreshMagpieStatus() {
    if (!hasBridge) return;
    const result = await call('magpieStatus');
    if (result && result.ok) {
      state.magpie = result;
      renderMagpieStatus();
    }
  }

  function hotkeyLabel(code) {
    const parts = [];
    if (code & 0x400) parts.push('Alt');
    if (code & 0x200) parts.push('Ctrl');
    if (code & 0x800) parts.push('Shift');
    if (code & 0x100) parts.push('Win');
    const vk = code & 0xFF;
    let key = '';
    if (vk >= 0x30 && vk <= 0x39) key = String.fromCharCode(vk);
    else if (vk >= 0x41 && vk <= 0x5A) key = String.fromCharCode(vk);
    else if (vk >= 0x70 && vk <= 0x87) key = `F${vk - 0x6F}`;
    else if (vk === 0x20) key = 'Space';
    else if (vk === 0x25) key = '←';
    else if (vk === 0x26) key = '↑';
    else if (vk === 0x27) key = '→';
    else if (vk === 0x28) key = '↓';
    else key = `VK${vk}`;
    parts.push(key);
    return parts.join(' + ');
  }

  function vkForHotkey(key) {
    if (!key) return 0;
    if (key.length === 1) {
      const upper = key.toUpperCase();
      if (upper >= 'A' && upper <= 'Z') return upper.charCodeAt(0);
      if (key >= '0' && key <= '9') return key.charCodeAt(0);
      if (key === ' ') return 0x20;
    }
    const match = /^F([1-9]|1[0-2])$/.exec(key);
    if (match) return 0x6F + Number(match[1]);
    if (key === 'ArrowLeft') return 0x25;
    if (key === 'ArrowUp') return 0x26;
    if (key === 'ArrowRight') return 0x27;
    if (key === 'ArrowDown') return 0x28;
    if (key === 'Enter') return 0x0D;
    if (key === 'Tab') return 0x09;
    return 0;
  }

  function syncHotkeyUI() {
    if (els.settingsHotkeyLabel) {
      els.settingsHotkeyLabel.textContent = hotkeyLabel(state.settings.scalingHotkey || 3137);
    }
    if (els.settingsHotkeyHint) {
      els.settingsHotkeyHint.hidden = !state.hotkeyRecording;
      els.settingsHotkeyHint.textContent = '按下组合键 · Esc 取消';
    }
    if (els.settingsHotkeyRow) {
      els.settingsHotkeyRow.classList.toggle('is-recording', !!state.hotkeyRecording);
    }
  }

  function beginHotkeyRecording() {
    if (!hasBridge) return;
    state.hotkeyRecording = true;
    syncHotkeyUI();
    audio.select();
  }

  function cancelHotkeyRecording() {
    state.hotkeyRecording = false;
    syncHotkeyUI();
    audio.close();
  }

  async function commitHotkey(code) {
    state.hotkeyRecording = false;
    state.settings.scalingHotkey = code;
    syncHotkeyUI();
    saveSettings();

    const restart = state.settings.scalingEngine === 'auto' && !!state.magpie?.running;
    const result = await call('applyScalingHotkey', { code, restart });
    if (!result || !result.ok) {
      audio.error();
      toast(result?.error || '快捷键保存失败', 'alert');
      return;
    }

    audio.confirm();
    toast(result.message || `快捷键 · ${hotkeyLabel(code)}`, 'check');
    setTimeout(refreshMagpieStatus, result.restarted ? 4200 : 500);
  }

  function renderMagpieStatus() {
    if (!els.settingsMagpieNote) return;
    const magpie = state.magpie;
    const engine = state.settings.scalingEngine || 'auto';
    if (!magpie) {
      els.settingsMagpieNote.textContent = '正在检测缩放引擎…';
      if (els.settingsMagpieActions) els.settingsMagpieActions.hidden = true;
      return;
    }
    const mode = engine === 'off' ? '缩放已关闭。'
      : engine === 'native' ? '缩放引擎：仅无边框拉伸。'
        : '缩放引擎：Magpie 优先。';
    els.settingsMagpieNote.textContent = `${mode} ${magpie.note || ''}`.trim();

    const canStart = engine === 'auto' && magpie.available && !magpie.running;
    if (els.settingsMagpieStart) els.settingsMagpieStart.hidden = !canStart;
    if (els.settingsMagpieRestart) els.settingsMagpieRestart.hidden = !magpie.running;
    if (els.settingsMagpiePick) els.settingsMagpiePick.hidden = !!magpie.exePath;
    if (els.settingsMagpieActions) els.settingsMagpieActions.hidden = !(canStart || magpie.running || !magpie.exePath);
    syncHotkeyUI();
  }

  async function pickMagpieExe() {
    if (!window.NovaOverlays || !window.NovaOverlays.pickerOpen) return;
    const path = await window.NovaOverlays.pickerOpen({
      filter: 'exe',
      title: '选择 Magpie.exe',
      note: 'Magpie 会以独立进程运行；GUGUOVA 只负责把游戏窗口交给它'
    });
    if (!path) return;
    state.settings.magpiePath = path;
    await call('saveSettings', { magpiePath: path });
    saveSettings();
    await refreshMagpieStatus();
    audio.select();
    toast('已指定 Magpie 路径', 'check');
  }

  function toggleMinimizeSetting() {
    const next = state.settings.minimizeOnLaunch === false;
    state.settings.minimizeOnLaunch = next;
    saveSettings();
    setPrefSwitch(els.settingsMinimizeRow, els.settingsMinimizeSwitch, next);
    audio.toggle();
    toast(next ? '启动游戏后会最小化启动器' : '启动游戏后保留启动器窗口', 'moon');
  }

  /** The scale mode lives in the engine sheet now; changing it there is the
      single place where auto/native/off is decided. */
  async function applyScalingEngineMode(value) {
    state.settings.scalingEngine = value;
    saveSettings();
    if (value === 'native' && state.magpie?.running) {
      // Magpie owns the global key while it runs; close it before the
      // launcher registers the same combination itself.
      await call('stopScalingEngine');
      await new Promise((resolve) => setTimeout(resolve, 2600));
      await call('applyScalingHotkey', { code: state.settings.scalingHotkey, restart: false });
    }
    renderMagpieStatus();
    syncHotkeyUI();
    syncDetailScaleRow();
    syncHeroScaleRow();
  }

  function toggleAutoEngine() {
    const next = state.settings.autoStartEngine === false;
    state.settings.autoStartEngine = next;
    saveSettings();
    setPrefSwitch(els.settingsAutoEngineRow, els.settingsAutoEngineSwitch, next);
    renderMagpieStatus();
    audio.toggle();
    toast(next ? '启动游戏时会自动打开内置缩放引擎' : '不会自动打开缩放引擎', 'spark');
  }

  /**
   * Chromium draws the <select> popup with the OS theme, not ours. Keep the
   * themed closed control and overlay a transparent hit area that opens a
   * themed list instead; the native select stays as the value source.
   */
  function initThemedSelect(select) {
    if (!select || select.dataset.novaSelect === '1') return;
    select.dataset.novaSelect = '1';
    const wrap = document.createElement('div');
    wrap.className = 'nova-select';
    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(select);
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');

    const hit = document.createElement('button');
    hit.type = 'button';
    hit.className = 'nova-select-hit';
    hit.setAttribute('aria-haspopup', 'listbox');
    hit.setAttribute('aria-expanded', 'false');
    hit.setAttribute('aria-label', select.getAttribute('aria-label') || '选择');

    const menu = document.createElement('div');
    menu.className = 'nova-select-menu';
    menu.setAttribute('role', 'listbox');
    menu.hidden = true;
    wrap.appendChild(hit);
    wrap.appendChild(menu);

    const sync = () => {
      const options = Array.from(select.options);
      menu.innerHTML = options.map((option, index) => `
        <button type="button" class="nova-select-option" role="option" data-index="${index}" aria-selected="${option.selected}" ${option.disabled ? 'disabled' : ''}>${esc(option.textContent)}</button>
      `).join('');
      hit.setAttribute('aria-expanded', String(!menu.hidden));
    };
    const close = (focusHit) => {
      menu.hidden = true;
      hit.setAttribute('aria-expanded', 'false');
      if (focusHit) { try { hit.focus({ preventScroll: true }); } catch (error) {} }
    };
    const open = () => {
      sync();
      menu.hidden = false;
      hit.setAttribute('aria-expanded', 'true');
      const selected = menu.querySelector('[aria-selected="true"]') || menu.firstElementChild;
      if (selected) { try { selected.focus({ preventScroll: true }); } catch (error) {} }
    };

    hit.addEventListener('click', (event) => {
      event.stopPropagation();
      if (menu.hidden) open(); else close(false);
    });
    hit.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        open();
      }
    });
    menu.addEventListener('click', (event) => {
      const option = event.target.closest('.nova-select-option');
      if (!option || option.disabled) return;
      select.selectedIndex = Number(option.dataset.index);
      select.dispatchEvent(new Event('change', { bubbles: true }));
      sync();
      close(true);
    });
    menu.addEventListener('keydown', (event) => {
      const options = Array.from(menu.querySelectorAll('.nova-select-option'));
      const index = options.indexOf(document.activeElement);
      if (event.key === 'Escape') {
        event.preventDefault();
        close(true);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        options[Math.min(options.length - 1, index + 1)]?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        options[Math.max(0, index - 1)]?.focus();
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        document.activeElement?.click();
      }
    });
    select.addEventListener('change', sync);
    document.addEventListener('pointerdown', (event) => {
      if (!wrap.contains(event.target)) close(false);
    });
    sync();
  }

  function initThemedSelects(scope = document) {
    scope.querySelectorAll('select').forEach((select) => {
      if (select.closest('.nova-select')) return;
      initThemedSelect(select);
    });
  }

  /** Fills the scaling-algorithm select from Magpie's own mode list. Names,
      not indices, are stored: Magpie can insert a mode or the library can be
      moved to another PC without silently switching to a different effect. */
  async function fillScaleAlgorithms(options) {
    const select = els.engineScaleAlgorithm;
    if (!select) return;
    let data = options;
    if (!data) {
      if (!state.engineOptions) {
        const result = await call('engineOptions');
        if (result && result.ok) state.engineOptions = result;
      }
      data = state.engineOptions || {};
    }
    const modes = Array.isArray(data.modes) ? data.modes : [];
    const current = modes.find((mode) => mode.index === (data.scalingMode ?? 0));
    const followLabel = current ? `跟随引擎当前设置（${current.name}）` : '跟随引擎当前设置';
    const wanted = state.settings.scaleAlgorithm || '';
    select.innerHTML = [
      `<option value="">${esc(followLabel)}</option>`,
      ...modes.filter((mode) => mode.available !== false).map((mode) =>
        `<option value="${esc(mode.name)}">${esc(mode.name)}</option>`)
    ].join('');
    select.value = wanted;
    if (select.value !== wanted) select.value = '';
    updateScaleAlgorithmNote(data);
    const active = wanted ? modes.find((mode) => mode.name === wanted) : current;
    renderEngineModeList(modes, active ? active.index : Number(data.scalingMode ?? 0));
  }

  function renderSettings() {
    if (!els.settingsPlayerName) return;
    const stats = state.stats || {};
    const storage = state.storage || {};
    const games = state.games || [];

    els.settingsPlayerName.value = state.settings.playername || '';
    if (els.settingsOsUser) els.settingsOsUser.textContent = state.userName || '—';
    if (els.settingsVersion) els.settingsVersion.textContent = state.version;
    setPrefSwitch(els.updateAutoRow, els.updateAutoSwitch, state.settings.autoCheckUpdates === true);
    updateRender();
    if (els.profileVersion) els.profileVersion.textContent = `${state.version} · 桌面版`;
    const system = state.system || {};
    const displayName = state.settings.playername || state.userName || '玩家';
    if (els.settingsHeroName) els.settingsHeroName.textContent = displayName;
    if (els.settingsHeroAccount) els.settingsHeroAccount.textContent = state.userName ? `本机账户 · ${state.userName}` : '本机离线账户';
    if (els.settingsAvatar) els.settingsAvatar.textContent = (displayName.trim().slice(0, 1) || 'N').toUpperCase();
    if (els.settingsHeroTier) els.settingsHeroTier.textContent = system.tierLabel || '完整效果';
    if (els.settingsHeroVersion) els.settingsHeroVersion.textContent = `v${state.version}`;
    if (els.settingsFootPath) els.settingsFootPath.textContent = storage.root ? `数据目录 · ${storage.root}` : '数据目录 · —';
    if (els.settingsSyncPlaytime) els.settingsSyncPlaytime.hidden = !games.some((game) => game.steamAppId);
    if (els.settingsTier) els.settingsTier.value = state.settings.compatibilityTier || 'auto';
    if (els.settingsTagCount) {
      els.settingsTagCount.value = String(Math.min(3, Math.max(1, Number(state.settings.libraryTagCount) || 3)));
    }
    if (els.settingsScaleSetupHint) els.settingsScaleSetupHint.textContent = scaleSummaryLabel();
    if (els.settingsTierTag) els.settingsTierTag.textContent = system.tierLabel || '完整效果';
    if (els.settingsSystemStats) {
      els.settingsSystemStats.innerHTML = [
        statCard('系统', system.osLabel || '—', `build ${system.build || '—'}`),
        statCard('WebView2', system.webView2Version || '未检测到', `Chromium ${system.webView2Major || '—'}`),
        statCard('效果档位', system.tierLabel || '—', system.supportColorMix === false ? '无 color-mix' : 'color-mix 可用'),
        statCard('宿主', system.legacyBuild ? 'Legacy .NET 4.8' : 'Modern .NET 10', system.legacyBuild ? '兼容构建' : '完整效果')
      ].join('');
    }
    if (els.settingsSystemNote) els.settingsSystemNote.textContent = system.notes || '检测结果会在启动时应用到界面；切换档位可立即预览。';
    if (els.settingsDevNote) {
      els.settingsDevNote.hidden = !state.developerMode;
      els.settingsDevNote.textContent = state.developerMode
        ? (state.developerModeEnv
          ? '开发者模式已由 NOVA_DEV=1 强制开启 · 测试条目可见'
          : '开发者模式已开启 · 测试条目可见（Ctrl+Shift+D 关闭并重新载入）')
        : '';
    }
    setPrefSwitch(els.settingsTrayRow, els.settingsTraySwitch, state.settings.closeToTray);
    setPrefSwitch(els.settingsAutoBackupRow, els.settingsAutoBackupSwitch, state.settings.autoBackup !== false);
    setPrefSwitch(els.settingsMinimizeRow, els.settingsMinimizeSwitch, state.settings.minimizeOnLaunch !== false);
    if (els.settingsLauncherTimeout) els.settingsLauncherTimeout.value = String(
      Math.min(240, Math.max(1, Math.round(Number(state.settings.launcherKillTimeoutMinutes) || 30))));
    setPrefSwitch(els.settingsAutoEngineRow, els.settingsAutoEngineSwitch, state.settings.autoStartEngine === true);
    renderStartupRow();
    renderStartupFullscreenRow();
    syncHotkeyUI();
    renderMagpieStatus();
    renderSteamPrivilege();

    if (els.settingsStorageStats) {
      els.settingsStorageStats.innerHTML = [
        statCard('游戏库', `${games.length} 款`, formatBytes(storage.libraryBytes)),
        statCard('封面文件', `${storage.mediaFiles || 0} 个`, formatBytes(storage.mediaBytes)),
        statCard('游玩记录', `${stats.sessionCount || 0} 次`, storage.lastBackupUtc ? `上次备份 ${formatSessionTime(storage.lastBackupUtc)}` : '尚未备份'),
        statCard('缺失程序', `${stats.missingCount || 0} 款`, state.settings.autoBackup !== false ? '自动备份已开' : '自动备份已关')
      ].join('');
    }

    if (els.settingsPlayStats) {
      els.settingsPlayStats.innerHTML = [
        statCard('总游玩', formatHoursShort(stats.totalSeconds || 0), `${stats.totalLaunches || 0} 次启动`),
        statCard('今日', formatHoursShort(stats.todaySeconds || 0), '本机真实计时'),
        statCard('最近 7 天', formatHoursShort(stats.weekSeconds || 0), '含今天'),
        statCard('最常玩', stats.topGameName || '—', formatHoursShort(stats.topGameSeconds || 0))
      ].join('');
    }
    if (els.settingsSessionTag) els.settingsSessionTag.textContent = `${stats.sessionCount || 0} 次`;

    if (els.settingsSessions) {
      const recent = Array.isArray(stats.recent) ? stats.recent.slice(0, 10) : [];
      els.settingsSessions.innerHTML = recent.length
        ? recent.map((session) => `
            <div class="session-row">
              <b>${esc(session.gameName || '游戏')}</b>
              <span>${esc(formatSessionTime(session.endedUtc))}${session.crashed ? ' · 异常退出' : ''}</span>
              <em>${esc(formatHoursShort(session.seconds || 0))}</em>
            </div>`).join('')
        : '<div class="session-empty">还没有游玩记录。启动游戏后，时长会记录在这里。</div>';
    }

    if (els.settingsBackupNote) {
      els.settingsBackupNote.textContent = storage.lastBackupUtc
        ? `数据包包含游戏库、设置、游玩记录与封面；不包含游戏本体与主题。上次备份：${formatSessionTime(storage.lastBackupUtc)}。`
        : '数据包包含游戏库、设置、游玩记录与封面；不包含游戏本体与主题文件。';
    }
    if (els.settingsOpenBackups) els.settingsOpenBackups.hidden = !state.backupsFolder;
    if (els.settingsUserTag) els.settingsUserTag.textContent = state.settings.playername ? '本机用户' : 'Windows 用户';
    syncAvatarImages();
  }

  async function refreshSettingsData() {
    if (!hasBridge) return;
    const result = await call('getStats');
    if (!result || !result.ok) return;
    state.stats = result.stats || state.stats;
    state.storage = result.storage || state.storage;
    renderSettings();
  }

  async function useSystemPlayerName() {
    const name = state.userName || '';
    if (!name) {
      toast('没有读取到 Windows 用户名', 'alert');
      return;
    }
    state.settings.playername = name;
    els.settingsPlayerName.value = name;
    els.profileName.textContent = name;
    const letter = name.slice(0, 1).toUpperCase();
    els.avatarLetter.textContent = letter;
    els.avatarLarge.textContent = letter;
    const result = await call('saveSettings', { useSystemPlayerName: true });
    if (result && result.ok === false) toast(result.error || '保存失败', 'alert');
    else toast(`显示名已跟随 Windows 用户 · ${name}`, 'check');
    renderSettings();
  }

  async function savePlayerName() {
    const name = (els.settingsPlayerName.value || '').trim();
    if (!name) {
      toast('请输入显示名称', 'alert');
      els.settingsPlayerName.focus();
      return;
    }
    state.settings.playername = name;
    els.profileName.textContent = name;
    const letter = name.slice(0, 1).toUpperCase();
    els.avatarLetter.textContent = letter;
    els.avatarLarge.textContent = letter;
    const result = await call('saveSettings', { playerName: name });
    if (result && result.ok === false) toast(result.error || '保存失败', 'alert');
    else toast('玩家名称已保存', 'check');
    renderSettings();
  }

  function toggleTraySetting() {
    state.settings.closeToTray = !state.settings.closeToTray;
    setPrefSwitch(els.settingsTrayRow, els.settingsTraySwitch, state.settings.closeToTray);
    saveSettings();
    audio.toggle();
    toast(state.settings.closeToTray ? '关闭窗口时最小化到托盘' : '关闭窗口时每次询问', 'moon');
  }

  function avatarFileUrl() {
    const file = state.settings && state.settings.avatarFile;
    if (!file) return '';
    const normalized = String(file).replace(/\\/g, '/').replace(/^\/+/, '');
    const stamp = state.avatarStamp || state.version || '1';
    return `https://nova.media/${normalized}?v=${stamp}`;
  }

  function avatarLetter() {
    const name = (state.settings && state.settings.playername) || state.userName || 'N';
    return (String(name).trim().slice(0, 1) || 'N').toUpperCase();
  }

  function syncAvatarImages() {
    const url = avatarFileUrl();
    const letter = avatarLetter();
    if (els.settingsAvatarImg) {
      els.settingsAvatarImg.hidden = !url;
      if (url) els.settingsAvatarImg.src = url;
      else els.settingsAvatarImg.removeAttribute('src');
    }
    if (els.settingsAvatar) {
      els.settingsAvatar.textContent = letter;
      els.settingsAvatar.hidden = !!url;
    }
    if (els.settingsClearAvatar) els.settingsClearAvatar.hidden = !url;
    [els.avatarLetter, els.avatarLarge].forEach((element) => {
      if (!element) return;
      if (url) {
        element.style.backgroundImage = `url("${url}")`;
        element.style.backgroundSize = 'cover';
        element.style.backgroundPosition = 'center';
        element.textContent = '';
      } else {
        element.style.backgroundImage = '';
        element.textContent = letter;
      }
    });
  }

  async function chooseAvatar() {
    if (!window.NovaOverlays || !window.NovaOverlays.pickerOpen) return;
    const path = await window.NovaOverlays.pickerOpen({
      filter: 'image',
      title: '选择头像',
      note: '建议正方形，至少 256×256；会自动裁切'
    });
    if (!path) return;
    const result = await call('setAvatar', { path });
    if (!result || !result.ok) {
      audio.error();
      toast((result && result.error) || '头像保存失败', 'alert');
      return;
    }
    state.settings.avatarFile = result.avatarFile;
    state.avatarStamp = Date.now();
    syncAvatarImages();
    audio.select();
    toast('头像已更新', 'check');
  }

  async function clearAvatar() {
    const result = await call('clearAvatar');
    if (!result || result.ok === false) {
      audio.error();
      toast('头像移除失败', 'alert');
      return;
    }
    state.settings.avatarFile = null;
    state.avatarStamp = Date.now();
    syncAvatarImages();
    audio.toggle();
    toast('已恢复字母头像', 'check');
  }

  function toggleAutoBackup() {
    state.settings.autoBackup = state.settings.autoBackup === false;
    setPrefSwitch(els.settingsAutoBackupRow, els.settingsAutoBackupSwitch, state.settings.autoBackup);
    saveSettings();
    audio.toggle();
    toast(state.settings.autoBackup ? '每天自动备份已开启' : '每天自动备份已关闭', 'check');
  }

/* ============================================================
   APP PART 19 · update —— 检查更新 —— GitHub Releases，全应用唯一联网功能（默认关）
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     UPDATE CHECK (GitHub releases — the only feature that goes online)
     ============================================================ */

  function formatBytes(n) {
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
    return `${Math.round(n / 1024)} KB`;
  }

  function updateRender() {
    const info = state.update || { phase: 'idle' };
    const busy = info.phase === 'checking' || info.phase === 'downloading';
    if (els.updateCheckBtn) {
      els.updateCheckBtn.hidden = info.phase === 'downloading';
      els.updateCheckBtn.disabled = busy;
    }
    if (els.updateDownloadBtn) els.updateDownloadBtn.hidden = !(info.phase === 'result' && info.available);
    /* A finished download is a ready-to-install build: the only useful action
       left is the one that swaps the exe and relaunches on it. */
    if (els.updateApplyBtn) {
      const ready = (info.phase === 'done' || info.phase === 'restarting') && !!info.path;
      els.updateApplyBtn.hidden = !ready;
      els.updateApplyBtn.disabled = info.phase === 'restarting';
    }
    if (els.updateFolderBtn) els.updateFolderBtn.hidden = info.phase !== 'done';
    if (els.updateProgress) els.updateProgress.hidden = info.phase !== 'downloading';
    if (els.updateState) {
      els.updateState.textContent =
        info.phase === 'checking' ? '正在检查更新…'
          : info.phase === 'downloading' ? `正在下载 ${info.name || '更新包'}…`
            : info.phase === 'restarting' ? '正在替换程序并重启…'
              : info.phase === 'result' && info.available ? `发现新版本 v${info.latest} · 当前 v${info.current}`
                : info.phase === 'result' ? `已是最新 · v${info.current}`
                  : info.phase === 'done' ? `新版本${info.latest ? ` v${info.latest} ` : ''}已下载 · 重启后自动完成升级`
                    : info.phase === 'cancelled' ? '下载已取消'
                      : info.phase === 'error' ? `检查失败：${info.error || '未知错误'}`
                        : `当前版本 ${state.version}`;
    }
    if (els.updateNote) {
      const text = info.phase === 'result' && info.available
        ? [info.notes, formatBytes(info.assetSize)].filter(Boolean).join(' · ')
        : '';
      els.updateNote.hidden = !text;
      els.updateNote.textContent = text;
    }
    /* One visible button in a two-column grid sits alone on its row at half
       width, which reads like a broken layout. Let it take the whole row. */
    if (els.updateButtons) {
      const shown = [els.updateCheckBtn, els.updateDownloadBtn, els.updateApplyBtn, els.updateFolderBtn]
        .filter((button) => button && !button.hidden).length;
      els.updateButtons.classList.toggle('is-solo', shown === 1);
    }
  }

  /** Host status messages carry the run they belong to. Anything older than the
   *  run already on screen is dropped: a slow check, or a cancelled download
   *  reporting late, used to repaint the panel with a result the player had
   *  already replaced (§1.41.5). */
  function acceptUpdateSeq(payload) {
    const seq = Number(payload && payload.seq);
    if (!Number.isFinite(seq) || seq <= 0) return true;  // host without seq
    if (seq < state.updateSeq) return false;
    state.updateSeq = seq;
    return true;
  }

  /** "GUGUOVA-1.18.0-single.exe" → [1,18,0]; null when no version is readable. */
  function versionFromAssetName(name) {
    const match = String(name || '').match(/(\d+)\.(\d+)(?:\.(\d+))?/);
    if (!match) return null;
    return [Number(match[1]), Number(match[2]), Number(match[3] || 0)];
  }

  function versionParts(value) {
    const match = String(value || '').match(/(\d+)\.(\d+)(?:\.(\d+))?/);
    if (!match) return [0, 0, 0];
    return [Number(match[1]), Number(match[2]), Number(match[3] || 0)];
  }

  function versionIsNewer(left, right) {
    const a = Array.isArray(left) ? left : versionParts(left);
    const b = Array.isArray(right) ? right : versionParts(right);
    for (let i = 0; i < 3; i += 1) {
      if (a[i] !== b[i]) return a[i] > b[i];
    }
    return false;
  }

  /**
   * A package sitting in updates/ that nobody installed means the swap never
   * completed (blocked script, killed waiter, reboot mid-upgrade). The panel
   * opens on "已下载 · 重启后自动完成升级" instead of pretending nothing
   * happened, so the player is one click from finishing it (§1.41.5).
   */
  function adoptPendingUpdate(pending) {
    if (!pending || !pending.path) return false;
    const version = versionFromAssetName(pending.name);
    if (!version || !versionIsNewer(version, state.version)) return false;
    state.update = {
      phase: 'done',
      path: pending.path,
      name: pending.name,
      latest: version.join('.')
    };
    updateRender();
    // A package that never got installed is worth a badge on the bell: the
    // player closed the app mid-upgrade and nothing else would remind them.
    noticeUpdate(version.join('.'), state.version, 'done');
    return true;
  }

  function onUpdateStatus(payload) {
    if (!acceptUpdateSeq(payload)) return;
    const { seq, ...rest } = payload;
    state.update = { ...(state.update || {}), ...rest };
    updateRender();
    if (payload.phase === 'result' && payload.available) {
      toast(`发现新版本 v${payload.latest} · 设置里可下载`, 'cloud');
      noticeUpdate(payload.latest, payload.current, 'result');
    } else if (payload.phase === 'done') {
      toast('更新包已下载', 'check');
      noticeUpdate(payload.latest || (state.update || {}).latest, state.version, 'done');
    } else if (payload.phase === 'error') {
      toast(payload.error || '更新检查失败', 'alert');
    }
  }

  /**
   * The check runs on its own (or silently after boot), so a toast that fades
   * in six seconds was the only trace a new version existed. A notice keeps it
   * in the bell until the player acts, and clicking it lands on the update
   * block instead of asking them to go find it.
   * One notice per version per run: the daily check re-fires on every focus.
   */
  function noticeUpdate(latest, current, phase) {
    const version = String(latest || '').trim();
    if (!version) return;
    const key = `${version}:${phase}`;
    if (state.updateNotice === key) return;
    state.updateNotice = key;
    if (phase === 'done') {
      pushNotice({
        title: `更新包已就绪 · v${version}`,
        sub: '到「设置 → 关于」点「重启并升级」就能换上',
        icon: 'check',
        color: 'var(--accent-text, var(--accent))',
        action: 'update'
      });
      return;
    }
    pushNotice({
      title: `检测到新版本 v${version}`,
      sub: `当前 v${current || state.version} · 点这里去「设置 → 关于」下载`,
      icon: 'cloud',
      color: 'var(--accent-text, var(--accent))',
      action: 'update'
    });
  }

  /** Jump to the version block from a notification. */
  function revealUpdateBlock() {
    const block = els.settingsUpdateBlock;
    if (!block) return;
    try {
      block.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch (error) {
      block.scrollIntoView();
    }
    block.classList.add('is-flash');
    setTimeout(() => block.classList.remove('is-flash'), 1400);
    if (els.updateCheckBtn && !els.updateCheckBtn.hidden) {
      try { els.updateCheckBtn.focus({ preventScroll: true }); } catch (error) {}
    }
  }

  function onUpdateProgress(payload) {
    if (!acceptUpdateSeq(payload)) return;
    const percent = Math.max(0, Math.min(100, payload.percent || 0));
    if (els.updateProgressFill) els.updateProgressFill.style.width = `${percent}%`;
    if (els.updateProgressPct) els.updateProgressPct.textContent = `${percent}%`;
  }

  async function checkForUpdates() {
    const phase = (state.update || {}).phase;
    // Clicking twice queues two checks whose answers race each other.
    if (phase === 'checking' || phase === 'downloading') return;
    const result = await call('checkUpdate');
    if (result && result.ok === false) toast(result.error || '无法启动检查', 'alert');
  }

  /**
   * Replace the running exe with the downloaded build and come back up on it.
   * Windows will not let a process overwrite its own image, so the native side
   * leaves a detached waiter behind: it waits for this process to exit, swaps
   * the file, wipes the download cache and starts the new build. The page only
   * has to ask — the app closes itself a moment later.
   */
  async function applyUpdateAndRestart() {
    const info = state.update || {};
    if (!info.path) {
      audio.error();
      toast('没有已下载的更新包', 'alert');
      return;
    }
    const label = info.latest ? `v${info.latest}` : '新版本';
    /* A running game is allowed to keep running — the launcher is not the game —
       but this process owns the play clock and the scaling engine, so both stop
       the moment the window closes. Naming the games beats a generic "请先退出
       游戏" the player has no way to act on (§1.41.5). */
    const running = [...state.running.keys()].map((id) => findGame(id)).filter(Boolean);
    const runningNote = running.length
      ? `\n注意：${running.map((game) => `《${shortName(game) || game.name}》`).join('、')}正在运行。启动器退出后这次游玩将不再计时（游戏本身不受影响）。`
      : '';
    const choice = await window.NovaOverlays.dialog({
      title: `重启并升级到 ${label}`,
      text: '启动器会关闭，用下载好的版本替换当前程序，然后自动重新打开。游戏库、主题与设置都不会改动，下载的安装包会在替换后清理。' + runningNote,
      icon: 'up',
      actions: [
        { label: running.length ? '结束计时并升级' : '重启并升级', value: 'go', style: 'primary' },
        { label: '稍后再说', value: null }
      ]
    });
    if (choice !== 'go') return;
    audio.select();
    state.update = { ...info, phase: 'restarting' };
    updateRender();
    const result = await call('applyUpdate', { path: info.path });
    if (!result || !result.ok) {
      state.update = { ...info, phase: 'done' };
      updateRender();
      audio.error();
      toast(result?.error || '无法自动升级，请手动运行下载的安装包', 'alert');
    }
    // On success the host exits within a second; nothing else to do here.
  }

  function toggleUpdateAuto() {
    state.settings.autoCheckUpdates = !(state.settings.autoCheckUpdates === true);
    setPrefSwitch(els.updateAutoRow, els.updateAutoSwitch, state.settings.autoCheckUpdates);
    saveSettings();
    audio.toggle();
    toast(state.settings.autoCheckUpdates ? '每天自动检查更新已开启' : '每天自动检查更新已关闭', 'check');
  }

  function showExportResult(title, path, detail) {
    return window.NovaOverlays.dialog({
      title,
      text: `${detail || ''}\n${path}`,
      icon: 'check',
      actions: [
        { label: '在资源管理器中显示', value: 'reveal', icon: 'folder' },
        { label: '知道了', value: 'ok', style: 'primary' }
      ]
    }).then((choice) => {
      if (choice === 'reveal') call('revealPath', { path });
    });
  }

  async function exportPack() {
    if (!els.settingsExport || els.settingsExport.disabled) return;
    audio.select();
    els.settingsExport.disabled = true;
    const label = els.settingsExport.querySelector('span');
    if (label) label.textContent = '正在导出…';
    const result = await call('exportPack');
    els.settingsExport.disabled = false;
    if (label) label.textContent = '导出数据包';
    if (!result || !result.ok) {
      toast(result?.error || '导出失败', 'alert');
      return;
    }
    if (state.storage) state.storage.lastBackupUtc = new Date().toISOString();
    renderSettings();
    await showExportResult('数据包已导出', result.path,
      `${result.games} 款游戏 · ${result.mediaFiles} 个封面 · ${formatBytes(result.size)}`);
  }

  async function exportRecords() {
    audio.select();
    const result = await call('exportRecords');
    if (!result || !result.ok) {
      toast(result?.error || '导出失败', 'alert');
      return;
    }
    await showExportResult('游玩记录已导出', result.path, 'CSV 可用 Excel 或文本编辑器打开。');
  }

  /**
   * 反馈用：一份描述「当时在跑什么」的 txt——版本、宿主、系统、WebView2、
   * 档位、主题、库规模，加上 nova.log 末尾 400 行与最近报错。玩家把这个
   * 文件发过来，绝大部分「打不开 / 卡住 / 闪退」就能直接定位。
   */
  async function exportDiagnostics() {
    if (els.settingsExportLog && els.settingsExportLog.disabled) return;
    audio.select();
    const button = els.settingsExportLog;
    const label = button ? button.querySelector('span') : null;
    if (button) button.disabled = true;
    if (label) label.textContent = '正在整理…';
    const result = await call('exportLog');
    if (button) button.disabled = false;
    if (label) label.textContent = '导出启动器日志';
    if (!result || !result.ok) {
      audio.error();
      toast(result?.error || '导出日志失败', 'alert');
      return;
    }
    await showExportResult('启动器日志已导出', result.path,
      `${formatBytes(result.size)} · 把这个 txt 直接发给作者，里面没有存档、封面和账号信息。`);
  }

  /**
   * Merge Steam's own playtime into the library and repaint every surface
   * that prints hours. The native side does the same merge at boot and after
   * a session ends; this is the manual escape hatch for a running Steam
   * client that has not flushed its numbers yet.
   */
  function applyPlaytimeUpdates(entries) {
    if (!Array.isArray(entries) || !entries.length) return false;
    let touched = false;
    entries.forEach((entry) => {
      const game = findGame(entry.id);
      if (!game) return;
      if (typeof entry.playtimeSeconds === 'number' && entry.playtimeSeconds > (game.playtimeSeconds || 0)) {
        game.playtimeSeconds = entry.playtimeSeconds;
        touched = true;
      }
      if (entry.lastPlayedUtc) {
        const next = new Date(entry.lastPlayedUtc).getTime();
        const current = game.lastPlayedUtc ? new Date(game.lastPlayedUtc).getTime() : 0;
        if (Number.isFinite(next) && next > current) {
          game.lastPlayedUtc = entry.lastPlayedUtc;
          touched = true;
        }
      }
    });
    if (!touched) return false;
    refreshLive();
    if (state.overlay === 'details') populateDetails(currentGame());
    if (state.view === 'settings') renderSettings();
    return true;
  }

  async function syncSteamPlaytime() {
    audio.select();
    const result = await call('syncSteamPlaytime');
    if (!result || !result.ok) {
      audio.error();
      toast(result?.error || '无法读取 Steam 游玩时间', 'alert');
      return;
    }
    if (!result.steamRoot) {
      toast('没有找到 Steam 安装目录', 'alert');
      return;
    }
    const changed = applyPlaytimeUpdates(result.games || []);
    if (changed) {
      audio.confirm();
      toast(`已同步 ${result.updated} 款游戏的 Steam 游玩时间`, 'check');
    } else {
      audio.select();
      toast('Steam 没有新的游玩记录', 'check');
    }
  }

  async function importPack() {
    if (!window.NovaOverlays || !window.NovaOverlays.pickerOpen) return;
    const path = await window.NovaOverlays.pickerOpen({
      filter: 'pack',
      title: '选择数据包',
      note: '选择 .nova-pack 或 .zip；导入前会自动备份本机库',
      startPath: (state.storage && (state.storage.exports || state.storage.root)) || state.dataFolder || ''
    });
    if (!path) return;
    const mode = await window.NovaOverlays.dialog({
      title: '导入数据包',
      text: '「合并」保留本机游戏并按 Steam ID / 路径 / 名称去重；「替换」用数据包覆盖本机游戏库与设置。导入前会自动备份当前 library.json。',
      icon: 'up',
      actions: [
        { label: '合并到本机', value: 'merge', style: 'primary', icon: 'shuffle' },
        { label: '替换本机库', value: 'replace', icon: 'alert' },
        { label: '取消', value: null }
      ]
    });
    if (!mode) return;
    const result = await call('importPack', { path, mode });
    if (!result || !result.ok) {
      toast(result?.error || '导入失败', 'alert');
      return;
    }
    const missing = result.missing ? `其中 ${result.missing} 款需要重新指定程序路径。` : '所有游戏程序路径都可用。';
    await window.NovaOverlays.dialog({
      title: '导入完成',
      text: `共 ${result.games} 款游戏：新增 ${result.added}，合并 ${result.replaced}，封面 ${result.mediaFiles} 个。${missing}`,
      icon: 'check',
      actions: [{ label: '重新载入界面', value: 'reload', style: 'primary' }]
    });
    location.reload();
  }


  function openAppearance() {
    if (state.overlay) return;
    closePopovers();
    setView('appearance');
  }

  function closeAppearance(options = {}) {
    if (state.view !== 'appearance') return;
    setView('home');
  }

  function openSettings() {
    if (state.overlay) return;
    closePopovers();
    setView('settings');
  }

  function closeSettings() {
    if (state.view !== 'settings') return;
    setView('home');
  }

/* ============================================================
   APP PART 20 · prefs —— 偏好开关（声音/动效/全屏/休眠）+ 通知 NOTIFICATIONS
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     SOUND / MOTION / FULLSCREEN / SLEEP
     ============================================================ */

  function syncSoundUI() {
    const on = state.settings.sound;
    if (els.soundSwitch) els.soundSwitch.classList.toggle('on', on);
    if (els.soundRow) els.soundRow.setAttribute('aria-checked', String(on));
    const profileUse = els.soundRow ? $('use', els.soundRow) : null;
    if (profileUse) profileUse.setAttribute('href', on ? '#i-sound-on' : '#i-sound-off');
    if (els.appearanceSoundSwitch) els.appearanceSoundSwitch.classList.toggle('on', on);
    if (els.appearanceSoundRow) els.appearanceSoundRow.setAttribute('aria-checked', String(on));
    const appearanceUse = els.appearanceSoundRow ? $('use', els.appearanceSoundRow) : null;
    if (appearanceUse) appearanceUse.setAttribute('href', on ? '#i-sound-on' : '#i-sound-off');
    const unified = !!state.settings.unifiedSfx;
    setPrefSwitch(els.settingsUnifiedSfxRow, els.settingsUnifiedSfxSwitch, unified);
  }

  /** Re-apply which sound set is audible without waiting for a theme switch. */
  async function setUnifiedSfx(on) {
    state.settings.unifiedSfx = on;
    saveSettings();
    syncSoundUI();
    if (on) {
      audio.themePools.clear();
    } else {
      const theme = window.NovaTheme ? window.NovaTheme.find(state.theme) : null;
      await audio.warmTheme(state.theme, theme && theme.sounds);
    }
    audio.toggle();
    toast(on ? '音效 · 使用默认统一音效' : '音效 · 跟随当前主题', 'sound-on');
  }

  function setSound(on, announce = true) {
    state.settings.sound = on;
    saveSettings();
    syncSoundUI();
    if (announce) {
      if (on) audio.select();
      toast(on ? '界面音效已开启' : '界面音效已关闭', on ? 'sound-on' : 'sound-off');
    }
  }

  function syncMotionUI() {
    if (window.NovaMotion) {
      window.NovaMotion.configure({
        calm: state.settings.calm,
        reduceMotion: state.settings.reduceMotion
      });
    } else {
      document.documentElement.classList.toggle('reduce-motion', state.settings.reduceMotion);
      document.documentElement.classList.toggle('calm', state.settings.calm);
    }
    if (els.appearanceMotionSwitch) els.appearanceMotionSwitch.classList.toggle('on', state.settings.reduceMotion);
    if (els.appearanceMotionRow) els.appearanceMotionRow.setAttribute('aria-checked', String(state.settings.reduceMotion));
    if (els.appearanceCalmSwitch) els.appearanceCalmSwitch.classList.toggle('on', state.settings.calm);
    if (els.appearanceCalmRow) els.appearanceCalmRow.setAttribute('aria-checked', String(state.settings.calm));
    if (els.calmSwitch) els.calmSwitch.classList.toggle('on', state.settings.calm);
    if (els.calmRow) els.calmRow.setAttribute('aria-checked', String(state.settings.calm));
  }

  /* ---- the switcher strip measures itself --------------------------------
     The strip floats over the cover, so the stage reserves its height. That
     height is not a constant: a two-line game name adds ~16px, a narrow
     window adds a third line, and the tile count decides whether the strip
     scrolls. A hard-coded 128px matched the demo library and buried the
     action row on a real one. Measure it, write it back as --im-dock-h, and
     re-measure whenever the strip's own box changes. */
  let dockObserver = null;

  function syncDockHeight() {
    const dock = document.querySelector('.view-home .dock');
    if (!dock) return;
    const height = Math.round(dock.getBoundingClientRect().height);
    if (!height) return;
    const next = `${height}px`;
    if (document.documentElement.style.getPropertyValue('--im-dock-h') !== next) {
      document.documentElement.style.setProperty('--im-dock-h', next);
    }
  }

  function watchDockHeight() {
    const dock = document.querySelector('.view-home .dock');
    if (!dock) return;
    if (!dockObserver && 'ResizeObserver' in window) {
      dockObserver = new ResizeObserver(() => syncDockHeight());
      dockObserver.observe(dock);
    }
    syncDockHeight();
  }

  function setCalm(on, announce = true) {
    state.settings.calm = on;
    saveSettings();
    syncMotionUI();
    // Turning calm on clears reduce-motion as a side effect; that must not
    // add a second cue on top of the one for this click.
    if (on && state.settings.reduceMotion) setReduceMotion(false, false, { silent: true });
    syncSoundUI();
    // The cue follows the click, not the toast: the appearance page toggles
    // the same switch without a toast and still needs to sound.
    audio.toggle();
    // Entering or leaving the immersive layout changes the strip's box; the
    // stage padding has to follow in the same frame, not after a resize.
    syncDockHeight();
    if (!on) immersiveRing(null);
    requestAnimationFrame(ensureActiveTileVisible);
    if (announce) {
      toast(on ? '沉稳模式已开启 · 更少动画，更多留白' : '沉稳模式已关闭', 'moon');
    }
  }

  function setReduceMotion(on, announce = true, options = {}) {
    state.settings.reduceMotion = on;
    saveSettings();
    syncMotionUI();
    if (options.silent !== true) audio.toggle();
    if (announce) toast(on ? '已开启减少动效' : '已关闭减少动效', 'spark');
  }

  function syncFullscreenLabels() {
    const active = !!state.fullscreen || !!document.fullscreenElement;
    if (els.fullscreenLabel) els.fullscreenLabel.textContent = active ? '退出全屏' : '全屏显示';
    const appearanceLabel = els.appearanceFullscreenRow ? $('.pref-label span', els.appearanceFullscreenRow) : null;
    if (appearanceLabel) appearanceLabel.textContent = active ? '退出全屏' : '全屏显示';
  }

  async function toggleFullscreen(closeMenu = false, silent = false) {
    const next = !state.fullscreen;
    await applyFullscreen(next, silent);
    if (closeMenu) closePopovers();
  }

  function applyFullscreenState(on) {
    state.fullscreen = on;
    document.documentElement.classList.toggle('is-fullscreen', on);
    syncFullscreenLabels();
    // Maximize and fullscreen are the same window mode, so one icon serves both.
    syncMaxButton(on);
    syncDetailScaleRow();
    syncHeroScaleRow();
    if (on) {
      document.documentElement.classList.remove('idle');
      scheduleFullscreenIdle();
    }
  }

  let fullscreenIdleTimer = null;

  function scheduleFullscreenIdle() {
    clearTimeout(fullscreenIdleTimer);
    if (!state.fullscreen) return;
    fullscreenIdleTimer = setTimeout(() => {
      if (state.fullscreen) document.documentElement.classList.add('idle');
    }, 3200);
  }

  /** The window's close button and Alt+F4 both land here. */
  async function askClose() {
    if (state.settings.closeToTray) {
      call('hideToTray');
      toast('已最小化到托盘 · 游戏仍在计时', 'moon');
      return;
    }
    const choice = await window.NovaOverlays.dialog({
      title: '关闭 GUGUOVA',
      text: '可以最小化到托盘，让游戏继续计时。',
      icon: 'power',
      actions: [
        { label: '最小化到托盘', value: 'tray', icon: 'moon' },
        { label: '退出程序', value: 'quit', style: 'danger', icon: 'close' },
        { label: '取消', value: 'cancel', style: 'primary' }
      ]
    });
    if (choice === 'quit') call('quitNow');
    else if (choice === 'tray') call('hideToTray');
  }

  async function applyFullscreen(on, silent = false) {
    state.fullscreen = on;
    document.documentElement.classList.toggle('is-fullscreen', on);
    document.documentElement.classList.remove('idle');
    syncFullscreenLabels();

    if (on) {
      document.body.classList.add('fullscreen-entering');
      setTimeout(() => document.body.classList.remove('fullscreen-entering'), 520);
    }

    if (hasBridge) {
      const result = await call('setFullscreen', { on });
      if (result && result.ok === false && !silent) {
        toast('无法切换全屏');
      }
    } else if (on) {
      try { await document.documentElement.requestFullscreen(); } catch (error) {}
    } else if (document.fullscreenElement) {
      try { await document.exitFullscreen(); } catch (error) {}
    }

    if (!silent) toast(on ? '全屏已开启' : '全屏已关闭', 'fullscreen');
  }

  function enterSleep() {
    if (state.overlay) return;
    state.lastFocus = els.profileBtn;
    closePopovers();
    updateClock();
    state.overlay = 'sleep';
    els.sleepOverlay.classList.add('is-open');
    els.sleepOverlay.setAttribute('aria-hidden', 'false');
    els.app.inert = true;
    audio.sleep();
    try { els.sleepOverlay.focus({ preventScroll: true }); } catch (error) {}
  }

  function exitSleep() {
    if (state.overlay !== 'sleep') return;
    els.sleepOverlay.classList.remove('is-open');
    els.sleepOverlay.setAttribute('aria-hidden', 'true');
    state.overlay = null;
    els.app.inert = false;
    audio.select();
    restoreFocus();
  }

  function syncMaxButton(maximized) {
    const use = els.maxBtn.querySelector('use');
    if (use) use.setAttribute('href', maximized ? '#i-restore' : '#i-square');
    els.maxBtn.setAttribute('aria-label', maximized ? '还原' : '最大化');
  }

  /* ============================================================
     NOTIFICATIONS
     ============================================================ */

  function pushNotice(notice) {
    notices.unshift({ id: ++noticeSeq, unread: true, time: Date.now(), ...notice });
    if (notices.length > 12) notices.length = 12;
    renderNotifications();
    els.bellDot.classList.remove('is-hidden');
  }

  function noticeTime(notice) {
    const diff = Date.now() - notice.time;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
    return `${Math.floor(diff / 3600000)} 小时前`;
  }

  function renderNotifications() {
    const hasUnread = notices.some((notice) => notice.unread);
    els.bellDot.classList.toggle('is-hidden', !hasUnread);
    els.markReadBtn.disabled = !hasUnread;
    els.notifFootText.textContent = notices.length ? `${notices.length} 条通知 · 本地生成` : '游戏库已就绪';

    if (!notices.length) {
      els.notifList.innerHTML = `
        <div class="notif-empty">
          <svg class="ic" aria-hidden="true"><use href="#i-bell"/></svg>
          <span>还没有通知</span>
          <em>启动游戏、结束会话时会在这里留下记录。</em>
        </div>`;
      return;
    }

    els.notifList.innerHTML = notices.map((notice, index) => `
      <button class="notif-item ${notice.unread ? '' : 'is-read'}" data-notice="${index}">
        <span class="notif-icon" style="--n-color:${notice.color || '#ffb45e'}">
          <svg class="ic" aria-hidden="true"><use href="#i-${notice.icon || 'spark'}"/></svg>
        </span>
        <div class="notif-copy">
          <div class="notif-title">${esc(notice.title)}</div>
          <div class="notif-sub">${esc(notice.sub || '')}</div>
          <div class="notif-time">${esc(noticeTime(notice))}</div>
        </div>
        <span class="notif-unread" aria-hidden="true"></span>
      </button>
    `).join('');
  }

  function openPopover(which) {
    const panel = which === 'notif' ? els.notifPanel : els.profileMenu;
    const button = which === 'notif' ? els.notifBtn : els.profileBtn;
    const wasOpen = panel.classList.contains('is-open');
    closePopovers();
    if (wasOpen) return;
    if (which === 'notif') renderNotifications();
    panel.classList.add('is-open');
    panel.setAttribute('aria-hidden', 'false');
    button.setAttribute('aria-expanded', 'true');
    audio.select();
  }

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

/* ============================================================
   APP PART 22 · editor —— 编辑器 —— 表单/保存/封面预览 + 格式化资料 DOSSIER（14 标签导出导入）
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     EDITOR
     ============================================================ */

  function editorLogoText() {
    const name = els.fLogo.value.trim() || els.fName.value.trim() || 'GUGUOVA';
    return name.toUpperCase();
  }

  function clampNumber(value, min, max) {
    const number = Number(value);
    return Math.max(min, Math.min(max, Number.isFinite(number) ? number : min));
  }

  function parseHeroPosition(value) {
    const match = String(value || '').match(/([\d.]+)%\s+([\d.]+)%/);
    return {
      x: match ? clampNumber(parseFloat(match[1]), 0, 100) : 50,
      y: match ? clampNumber(parseFloat(match[2]), 0, 100) : 45
    };
  }

  function framingFor(game) {
    const position = parseHeroPosition(game && game.heroPosition);
    return {
      x: position.x,
      y: position.y,
      zoom: clampNumber(game && game.heroZoom, 1, 2.4)
    };
  }

  /**
   * object-position chooses the crop; the translate makes the crop
   * pannable once the player zooms in. translate percentages are of the
   * image's own box, so at zoom z the maximum travel is (z-1)/2.
   */
  function applyHeroFraming(image, framing, stopDrift = false) {
    if (!image) return;
    const x = clampNumber(framing && framing.x, 0, 100);
    const y = clampNumber(framing && framing.y, 0, 100);
    const zoom = clampNumber(framing && framing.zoom, 1, 2.4);
    image.style.objectPosition = `${x}% ${y}%`;
    if (zoom > 1.0001) {
      image.style.transformOrigin = '50% 50%';
      image.style.transform = `translate(${(50 - x) * (zoom - 1)}%, ${(50 - y) * (zoom - 1)}%) scale(${zoom})`;
      if (stopDrift) image.style.animation = 'none';
    } else {
      image.style.transform = '';
      image.style.transformOrigin = '';
      if (stopDrift) image.style.animation = '';
    }
  }

  function syncEditorFraming() {
    const framing = state.editorFraming;
    applyHeroFraming(els.editorPreviewImg, framing);
    if (els.framingZoom) els.framingZoom.textContent = `${Math.round(framing.zoom * 100)}%`;
  }

  function bindEditorFraming() {
    if (!els.editorPreview || !els.editorFraming) return;

    els.editorFraming.addEventListener('click', (event) => {
      const button = event.target.closest('[data-frame]');
      if (!button) return;
      const framing = state.editorFraming;
      const action = button.dataset.frame;
      if (action === 'left') framing.x -= 2;
      else if (action === 'right') framing.x += 2;
      else if (action === 'up') framing.y -= 2;
      else if (action === 'down') framing.y += 2;
      else if (action === 'zoom-in') framing.zoom += 0.1;
      else if (action === 'zoom-out') framing.zoom -= 0.1;
      else if (action === 'reset') { framing.x = 50; framing.y = 45; framing.zoom = 1; }
      framing.x = clampNumber(framing.x, 0, 100);
      framing.y = clampNumber(framing.y, 0, 100);
      framing.zoom = clampNumber(framing.zoom, 1, 2.4);
      syncEditorFraming();
      audio.toggle();
      event.stopPropagation();
    });

    let drag = null;
    els.editorPreview.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button')) return;
      const rect = els.editorPreview.getBoundingClientRect();
      drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        width: Math.max(1, rect.width),
        height: Math.max(1, rect.height),
        framing: { x: state.editorFraming.x, y: state.editorFraming.y, zoom: state.editorFraming.zoom }
      };
      try { els.editorPreview.setPointerCapture(event.pointerId); } catch (error) {}
      els.editorPreview.classList.add('is-framing');
      event.preventDefault();
    });

    els.editorPreview.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      state.editorFraming.x = clampNumber(drag.framing.x - (dx / drag.width) * 120, 0, 100);
      state.editorFraming.y = clampNumber(drag.framing.y - (dy / drag.height) * 120, 0, 100);
      syncEditorFraming();
    });

    const endDrag = (event) => {
      if (!drag || (event.pointerId != null && event.pointerId !== drag.pointerId)) return;
      drag = null;
      els.editorPreview.classList.remove('is-framing');
      try { els.editorPreview.releasePointerCapture(event.pointerId); } catch (error) {}
    };
    els.editorPreview.addEventListener('pointerup', endDrag);
    els.editorPreview.addEventListener('pointercancel', endDrag);

    els.editorPreview.addEventListener('wheel', (event) => {
      if (state.overlay !== 'editor') return;
      event.preventDefault();
      const step = event.deltaY < 0 ? 0.08 : -0.08;
      state.editorFraming.zoom = clampNumber(state.editorFraming.zoom + step, 1, 2.4);
      syncEditorFraming();
    }, { passive: false });
  }

  function syncEditorPreview() {
    const name = els.fLogo.value.trim() || els.fName.value.trim() || 'GUGUOVA';
    setLogo(els.editorLogo, currentGame(), 'editor-logo', {
      text: name.toUpperCase(),
      recipe: els.fTypeRecipe ? els.fTypeRecipe.value : ''
    });
    els.editorPreviewHint.textContent = els.editorPreviewImg.getAttribute('src')
      ? '拖动画面 / 滚轮缩放 · 保存后应用'
      : (els.fExe.value ? '保存后从真实封面或程序图标生成' : '从可执行文件或图片生成封面');
  }

  /* ============================================================
     FORMAT DOSSIER · import / export
     One block of labelled text that carries every editor field:
       名称：DNF-Season1-Act4
       类型：动作 / RPG
       详细描述：…（可多行）
     Import fills only the fields the text actually names — a missing line
     leaves the form untouched. Lines that do not start with a known label
     continue the previous field, so a long description can span paragraphs.
     ============================================================ */

  const DOSSIER_FIELDS = [
    { keys: ['游戏程序', '程序', 'exe'], id: 'fExe', path: true },
    { keys: ['第二游戏程序', '备用游戏程序', 'exe2'], id: 'fExe2', path: true },
    { keys: ['游戏启动器', '启动器', '登录器'], id: 'fLauncher', path: true },
    { keys: ['名称', '名字', '游戏名'], id: 'fName' },
    { keys: ['中文名', '中文名称', '中文'], id: 'fZh' },
    { keys: ['类型', '类别'], id: 'fGenre' },
    { keys: ['字标文字', '字标', '标题文字'], id: 'fLogo' },
    { keys: ['字标方案', '标题字体'], id: 'fTypeRecipe', select: true },
    { keys: ['年龄分级', '分级', '年龄'], id: 'fAge' },
    { keys: ['游玩模式', '模式'], id: 'fMode' },
    { keys: ['一句话介绍', '简介', '介绍'], id: 'fTagline' },
    { keys: ['详细描述', '描述'], id: 'fDesc' },
    { keys: ['启动参数', '参数'], id: 'fArgs' },
    { keys: ['工作目录', '目录'], id: 'fWorkDir', path: true },
    { keys: ['封面', '封面图片', '图片', '主视觉'], id: 'fImage', path: true }
  ];

  function parseDossier(text) {
    const out = {};
    let current = null;
    String(text || '').split(/\r?\n/).forEach((rawLine) => {
      const line = rawLine.trim();
      if (!line) {
        if (current && out[current]) out[current] += '\n';
        return;
      }
      // Label = up to the first colon (full or half width). Only a RECOGNISED
      // label starts a field: an unrecognized line belongs to the previous
      // field's text, which is what keeps multi-line descriptions intact.
      const split = line.match(/^([^：:]{1,10})[：:]\s*(.*)$/);
      const field = split && DOSSIER_FIELDS.find((entry) => entry.keys.includes(split[1].trim()));
      if (field) {
        current = field.id;
        out[current] = (out[current] ? `${out[current]}\n` : '') + split[2].trim();
      } else if (current) {
        out[current] += `\n${line}`;
      }
    });
    DOSSIER_FIELDS.forEach((field) => {
      if (field.path && out[field.id]) out[field.id] = cleanPath(out[field.id]);
      // A select field travels as its human-readable option label; map it
      // back to the option value. An unknown label is dropped, never clobbered.
      if (field.select && out[field.id]) {
        const select = els[field.id];
        const match = select ? Array.from(select.options).find((option) =>
          option.textContent.trim() === out[field.id] || option.value === out[field.id]) : null;
        if (match) out[field.id] = match.value;
        else delete out[field.id];
      }
    });
    return out;
  }

  /** Applies dossier text to the form. onlyEmpty fills just the blanks —
      that is the save-time merge, where a value the player typed wins and
      the pasted material must never clobber it. */
  function applyDossierToForm({ onlyEmpty = false } = {}) {
    const parsed = parseDossier(els.dossierText.value);
    const applied = [];
    DOSSIER_FIELDS.forEach((field) => {
      const value = parsed[field.id];
      // A line the text does not name leaves that field exactly as it was.
      if (value === undefined || !String(value).trim()) return;
      const input = els[field.id];
      if (!input) return;
      if (onlyEmpty && String(input.value || '').trim()) return;
      input.value = value;
      applied.push(field.keys[0]);
    });
    return { applied, parsed };
  }

  function importDossier() {
    const { applied, parsed } = applyDossierToForm();
    if (!applied.length) {
      toast('没有识别到可导入的资料', 'info');
      return;
    }
    syncEditorPreview();
    if (parsed.fImage) previewImageFromPath(parsed.fImage);
    toast(`已导入 ${applied.length} 项：${applied.slice(0, 4).join('、')}${applied.length > 4 ? '…' : ''}`, 'check');
  }

  function exportDossier() {
    const lines = [];
    DOSSIER_FIELDS.forEach((field) => {
      const input = els[field.id];
      if (!input) return;
      let value = String(input.value || '').trim();
      if (field.select && value) {
        const match = Array.from(input.options).find((option) => option.value === value);
        if (match) value = match.textContent.trim();
      }
      // Every label is written, empty or not: the export doubles as a
      // fill-in template, and import skips labels whose value is blank —
      // so a complete text can never clobber a target form either.
      lines.push(`${field.keys[0]}：${value}`);
    });
    if (!lines.length) {
      toast('当前表单还没有内容', 'info');
      return;
    }
    els.dossierText.value = lines.join('\n');
    els.dossierText.select();
    try { navigator.clipboard.writeText(els.dossierText.value); } catch (e) { /* selection is the fallback */ }
    toast('资料已导出到文本框并复制', 'copy');
  }

  function setEditorError(message) {
    if (!message) {
      els.editorError.hidden = true;
      els.editorError.textContent = '';
      return;
    }
    els.editorError.hidden = false;
    els.editorError.textContent = message;
  }

  function resetEditorFields() {
    els.fExe.value = '';
    els.fExe2.value = '';
    els.fLauncher.value = '';
    els.fName.value = '';
    els.fZh.value = '';
    els.fGenre.value = '';
    els.fLogo.value = '';
    els.fTagline.value = '';
    els.fImage.value = '';
    els.fArgs.value = '';
    els.fWorkDir.value = '';
    els.fDesc.value = '';
    els.fAge.value = '';
    els.fMode.value = '';
    // Stale dossier text from a previous session would get merged into the
    // next game on save — the paste belongs to the game it was written for.
    els.dossierText.value = '';
    if (els.fTypeRecipe) els.fTypeRecipe.value = '';
    els.editorPreviewImg.classList.remove('is-loaded');
    els.editorPreviewImg.removeAttribute('src');
    els.editorSwatches.innerHTML = '';
    state.editorFraming = { x: 50, y: 45, zoom: 1 };
    syncEditorFraming();
    setEditorError('');
  }

  function openEditor(game = null) {
    const allowed = !state.overlay || state.overlay === 'scanner' || state.overlay === 'details';
    if (!allowed) return;
    if (state.overlay === 'scanner') closeScanner({ focus: false, sound: false });
    if (state.overlay === 'details') closeDetails({ focus: false, sound: false });

    state.lastFocus = document.activeElement;
    state.editorMode = game ? 'edit' : 'create';
    state.editorId = game ? game.id : null;
    state.editorManifest = null;
    resetEditorFields();

    if (game) {
      els.editorTitle.textContent = '编辑游戏';
      els.editorMode.textContent = '编辑';
      els.editorSaveLabel.textContent = '保存修改';
      els.editorDelete.hidden = false;
      els.fExe.value = game.exePath || '';
      els.fExe2.value = game.exePath2 || '';
      els.fLauncher.value = game.launcherPath || '';
      els.fName.value = game.name || '';
      els.fZh.value = game.zh || '';
      els.fGenre.value = game.genre || '';
      els.fLogo.value = game.logo || '';
      els.fTagline.value = game.tagline || '';
      els.fArgs.value = game.args || '';
      els.fWorkDir.value = game.workDir || '';
      els.fDesc.value = game.description || '';
      els.fAge.value = game.ageRating || '';
      els.fMode.value = game.mode || '';
      if (els.fTypeRecipe) els.fTypeRecipe.value = game.typeRecipe || '';
      state.editorFraming = framingFor(game);
      if (game.heroUrl) {
        els.editorPreviewImg.src = game.heroUrl;
        els.editorPreviewImg.onload = () => {
          els.editorPreviewImg.classList.add('is-loaded');
          syncEditorFraming();
        };
        (game.colors || []).forEach((color) => {
          const swatch = document.createElement('i');
          swatch.style.background = color;
          els.editorSwatches.appendChild(swatch);
        });
      }
    } else {
      els.editorTitle.textContent = '添加游戏';
      els.editorMode.textContent = '添加';
      els.editorSaveLabel.textContent = '添加到游戏库';
      els.editorDelete.hidden = true;
    }

    syncEditorPreview();
    syncEditorFraming();
    state.overlay = 'editor';
    openSurface('editor');
    audio.select();
    setTimeout(() => {
      const target = game ? els.fName : els.fExe;
      try { target.focus({ preventScroll: true }); } catch (error) {}
    }, 120);
  }

  function closeEditor(options = {}) {
    if (state.overlay !== 'editor') return;
    const { focus = true, sound = true } = options;
    closeSurface('editor');
    state.overlay = null;
    if (sound) audio.back();
    if (focus) restoreFocus();
  }

  async function saveEditor() {
    // Material pasted into the dossier but never imported must not die
    // silently: a save with "封面：…" still sitting in the textarea used to
    // add the game with a generated icon cover and no error anywhere. Fill
    // the blanks from the paste first — typed values always win.
    const merged = applyDossierToForm({ onlyEmpty: true });
    if (merged.applied.length) {
      if (merged.parsed.fImage && !String(els.fImage.value || '').trim()) {
        previewImageFromPath(merged.parsed.fImage);
      }
      syncEditorPreview();
      toast(`已从格式化资料补全 ${merged.applied.length} 项`, 'check');
    }

    const exePath = cleanPath(els.fExe.value);
    const imagePath = cleanPath(els.fImage.value);
    if (!exePath) {
      setEditorError('请先选择游戏的可执行文件（.exe）。');
      return;
    }
    if (!els.fName.value.trim()) {
      const suggested = exePath.split(/[\\/]/).pop().replace(/\.exe$/i, '').replace(/[_-]/g, ' ');
      els.fName.value = suggested;
    }

    const payload = {
      id: state.editorId || undefined,
      exePath,
      exePath2: cleanPath(els.fExe2.value),
      launcherPath: cleanPath(els.fLauncher.value),
      name: els.fName.value.trim(),
      zh: els.fZh.value.trim(),
      genre: els.fGenre.value.trim(),
      logoText: els.fLogo.value.trim(),
      tagline: els.fTagline.value.trim(),
      imagePath: imagePath || undefined,
      args: els.fArgs.value.trim(),
      workDir: cleanPath(els.fWorkDir.value),
      description: els.fDesc.value.trim(),
      ageRating: els.fAge.value.trim() || '全年龄',
      mode: els.fMode.value.trim() || '单人',
      typeRecipe: els.fTypeRecipe ? els.fTypeRecipe.value : '',
      heroPosition: `${Math.round(state.editorFraming.x)}% ${Math.round(state.editorFraming.y)}%`,
      heroZoom: Number(state.editorFraming.zoom.toFixed(2)),
      manifestPath: state.editorManifest || undefined
    };

    els.editorSave.disabled = true;
    const label = els.editorSaveLabel.textContent;
    els.editorSaveLabel.textContent = state.editorMode === 'edit' ? '正在保存…' : '正在生成封面…';

    const result = state.editorMode === 'edit'
      ? await call('updateGame', payload)
      : await call('createGame', payload);

    els.editorSave.disabled = false;
    els.editorSaveLabel.textContent = label;

    if (!result || !result.ok) {
      setEditorError(result?.error || '保存失败，请检查文件路径。');
      audio.error();
      return;
    }

    if (state.editorMode === 'edit') {
      const game = findGame(state.editorId);
      if (game) Object.assign(game, result.game);
      toast(`《${shortName(result.game)}》已更新`, 'check');
      closeEditor({ focus: false, sound: false });
      rebuildAfterLibraryChange(false);
      audio.select();
    } else {
      state.games.push(result.game);
      const index = state.games.length - 1;
      closeEditor({ focus: false, sound: false });
      rebuildAfterLibraryChange(false);
      selectGame(index, { sound: false, initial: true });
      setBackdrop(result.game);
      applyAccent(result.game);
      renderHero(result.game, true);
      audio.select();
      toast(`已添加《${shortName(result.game)}》`, 'check');
    }
  }

/* ============================================================
   APP PART 23 · themes —— 主题管理 —— 清单读取、切换、播种与主题弹窗
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     THEMES
     A theme swaps the whole shell: colours, borders, buttons and
     icons. Themes live in the user theme folder and never execute code.
     ============================================================ */

  const THEME_USAGE_KEY = 'nova.themeUsage';
  const THEME_COLLAPSE_KEY = 'nova.themeCollapsed';
  const THEME_PINNED_LIMIT = 6;

  function readThemeUsage() {
    try {
      const parsed = JSON.parse(localStorage.getItem(THEME_USAGE_KEY) || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  function recordThemeUse(id) {
    if (!id) return;
    try {
      const usage = readThemeUsage();
      usage[id] = (Number(usage[id]) || 0) + 1;
      localStorage.setItem(THEME_USAGE_KEY, JSON.stringify(usage));
    } catch (error) {}
  }

  function themeCollapsed() {
    try {
      const saved = localStorage.getItem(THEME_COLLAPSE_KEY);
      return saved === null ? true : saved === '1';
    } catch (error) {
      return true;
    }
  }

  function setThemeCollapsed(value) {
    try { localStorage.setItem(THEME_COLLAPSE_KEY, value ? '1' : '0'); } catch (error) {}
  }

  /* ------------------------------------------------------------
     Theme order is a session snapshot.
     ------------------------------------------------------------
     Usage used to be re-sorted on every render, so clicking a theme
     moved every card under the pointer — the next click landed on a
     different theme. Now the "frequently used first" order is frozen
     when the theme list is first read (and on an explicit refresh);
     usage keeps counting for the next launch, but the grid never
     reshuffles mid-session. New themes are appended, never inserted.
     ------------------------------------------------------------ */

  let themeOrder = null;

  /**
   * Fixed shelf: the first cards never move regardless of usage counts.
   * A theme opts in with `"pinned": <n>` in theme.json; ties keep the
   * built-in order, so a new theme ships its position as data instead of
   * needing a line here. Themes without the field sort by usage below.
   */
  function themePins(themes) {
    return themes
      .map((theme, index) => ({ id: theme.id, pin: Number(theme.pinned), index }))
      .filter((entry) => Number.isFinite(entry.pin) && entry.pin > 0)
      .sort((a, b) => a.pin - b.pin || a.index - b.index)
      .map((entry) => entry.id);
  }

  function computeThemeOrder(themes) {
    const usage = readThemeUsage();
    const byId = new Map(themes.map((theme) => [theme.id, theme]));
    const pins = themePins(themes);
    const head = pins.map((id) => byId.get(id)).filter(Boolean);
    const tail = themes
      .filter((theme) => !pins.includes(theme.id))
      .sort((a, b) => {
        const delta = (Number(usage[b.id]) || 0) - (Number(usage[a.id]) || 0);
        if (delta) return delta;
        return String(a.name || a.id).localeCompare(String(b.name || b.id), 'zh-Hans-CN');
      });
    return [...head, ...tail].map((theme) => theme.id);
  }

  function orderedThemes() {
    if (!window.NovaTheme) return [];
    const all = window.NovaTheme.themes;
    if (!themeOrder) themeOrder = computeThemeOrder(all);
    const byId = new Map(all.map((theme) => [theme.id, theme]));
    const out = [];
    themeOrder.forEach((id) => {
      const theme = byId.get(id);
      if (theme) { out.push(theme); byId.delete(id); }
    });
    // Themes added since the snapshot go to the end, in manifest order.
    all.forEach((theme) => { if (byId.has(theme.id)) out.push(theme); });
    return out;
  }

  function freezeThemeOrder() {
    if (!window.NovaTheme) return;
    themeOrder = computeThemeOrder(window.NovaTheme.themes);
  }

  function renderThemes() {
    if (!els.themeGrid || !window.NovaTheme) return;
    const allThemes = window.NovaTheme.themes;
    const themes = orderedThemes();
    const activeId = window.NovaTheme.activeId;
    const collapsed = themeCollapsed();
    let visible = collapsed ? themes.slice(0, THEME_PINNED_LIMIT) : themes;

    // The active theme must always stay reachable. Append it instead of
    // replacing the last card: replacing moved a card the user may be
    // aiming at and made the grid feel unstable.
    if (collapsed && activeId && !visible.some((theme) => theme.id === activeId)) {
      const activeTheme = themes.find((theme) => theme.id === activeId);
      if (activeTheme) visible = [...visible, activeTheme];
    }

    els.themeCountTag.textContent = `${allThemes.length} 套`;
    if (els.themeToggle) {
      const canFold = allThemes.length > THEME_PINNED_LIMIT;
      els.themeToggle.hidden = !canFold;
      els.themeToggle.setAttribute('aria-expanded', String(!collapsed));
      if (els.themeToggleLabel) {
        els.themeToggleLabel.textContent = collapsed
          ? `展开全部 ${allThemes.length} 套`
          : '收起，只看常用';
      }
    }

    els.themeGrid.innerHTML = visible.map((theme) => {
      const active = theme.id === activeId;
      const broken = theme.ok === false;
      const preview = theme.previewUrl
        ? `<img src="${esc(theme.previewUrl)}" alt="" draggable="false">`
        : '<span class="theme-placeholder"><svg class="ic" aria-hidden="true"><use href="#i-spark"/></svg></span>';
      return `
        <button class="theme-card${active ? ' is-active' : ''}${broken ? ' is-broken' : ''}"
                data-theme="${esc(theme.id)}" type="button"
                aria-pressed="${active ? 'true' : 'false'}"
                ${broken ? 'disabled' : ''}
                data-tip="${esc(broken ? theme.error : theme.description || theme.name)}">
          <span class="theme-preview">${preview}</span>
          <span class="theme-meta">
            <span class="theme-name">${esc(theme.name)}</span>
            <span class="theme-sub">${esc(broken ? theme.error : `${theme.author} · v${theme.version}`)}</span>
          </span>
          ${active ? '<span class="theme-active-tag">使用中</span>' : ''}
        </button>`;
    }).join('');
  }

  /* ------------------------------------------------------------
     Theme switch curtain
     ------------------------------------------------------------
     The shutter is painted with the incoming theme's accent, covers the
     window while the stylesheet is swapped, then opens. That hides the
     one expensive frame (a full style recalculation across ~2k theme
     selectors) behind deliberate motion instead of a visible freeze.
     ------------------------------------------------------------ */

  let curtainTimer = 0;
  let themeSwitching = false;

  // Each theme owns a different shutter: doors, page turn, CRT, ink blot…
  // The hold time must match the longest cover phase, otherwise the style
  // swap becomes visible. A theme declares it in theme.json as `curtainMs`;
  // the default below covers a theme that has not mapped the slot yet.
  const CURTAIN_HOLD_DEFAULT = 420;

  function curtainHold(theme) {
    const value = Number(theme && theme.curtainMs);
    return Number.isFinite(value) && value >= 200 && value <= 1200
      ? value
      : CURTAIN_HOLD_DEFAULT;
  }

  function curtainThemeName(theme) {
    return String(theme.name || theme.id || 'GUGUOVA').split('·')[0].trim() || 'GUGUOVA';
  }

  function playThemeCurtain(theme) {
    return new Promise((resolve) => {
      if (!els.themeCurtain || state.settings.reduceMotion ||
          (state.system && state.system.tier === 'safe')) { resolve(); return; }
      const tokens = theme.tokens || {};
      els.themeCurtain.dataset.variant = theme.id || 'nova';
      els.themeCurtain.style.setProperty('--tc-accent', tokens['--accent'] || '#ffa477');
      els.themeCurtain.style.setProperty('--tc-accent-2', tokens['--accent-2'] || '#ff6f6f');
      if (els.themeCurtainName) els.themeCurtainName.textContent = curtainThemeName(theme);
      els.themeCurtain.classList.remove('is-reveal', 'is-cover');
      els.themeCurtain.classList.add('is-on');
      // Paint the new variant's closed state before starting the transition.
      // On the first switch the browser has not computed these transforms yet,
      // so starting in the same frame made the cover look truncated.
      void els.themeCurtain.offsetWidth;
      clearTimeout(curtainTimer);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!els.themeCurtain || !els.themeCurtain.classList.contains('is-on')) { resolve(); return; }
        els.themeCurtain.classList.add('is-cover');
        curtainTimer = setTimeout(resolve, curtainHold(theme));
      }));
    });
  }

  function revealThemeCurtain() {
    if (!els.themeCurtain || !els.themeCurtain.classList.contains('is-cover')) return;
    els.themeCurtain.classList.remove('is-cover');
    els.themeCurtain.classList.add('is-reveal');
    clearTimeout(curtainTimer);
    curtainTimer = setTimeout(() => {
      els.themeCurtain.classList.remove('is-on', 'is-reveal', 'is-cover');
    }, 520);
  }

  async function applyTheme(id, options = {}) {
    if (!window.NovaTheme || themeSwitching) return;
    const theme = window.NovaTheme.find(id);
    if (!theme || theme.ok === false) {
      if (!options.silent) toast(theme?.error || '这个主题不可用', 'alert');
      return;
    }
    const before = window.NovaTheme.activeId;
    const animate = !options.silent && before !== id && !state.settings.reduceMotion &&
      !(state.system && state.system.tier === 'safe');
    // warmTheme replaces the live cues before the curtain closes. Keep the
    // decoded buffers so a failed save can restore them without another fetch.
    const previousCues = animate ? new Map(audio.themePools) : null;
    let applied = false;
    themeSwitching = true;
    try {
      if (animate) {
        await audio.warmTheme(id, theme.sounds);
        audio.theme();
        await playThemeCurtain(theme);
      }

      const result = await window.NovaTheme.activate(id, options);
      if (!result?.ok) {
        if (!options.silent) toast(result?.error || '主题加载失败', 'alert');
        return;
      }

      applied = true;
      state.theme = result.theme.id;
      if (options.persist !== false) state.settings.theme = state.theme;
      // Silent switches (restoring the saved theme at boot, or a fallback after
      // a broken theme) still need that theme's launch cues from now on.
      if (!animate) await audio.warmTheme(state.theme, result.theme.sounds);
      if (!options.silent && before !== state.theme) recordThemeUse(state.theme);
      renderThemes();
      if (before !== state.theme) {
        applyStyleModeUI();
        applyAccent(currentGame());
        refitLogos();
        // A theme may rename fixed phrases (DUSK: 上次游玩 → 上次委托), so the
        // hero and an open detail sheet must be repainted with the new lexicon.
        if (stageGame()) renderHero(stageGame(), false);
        if (state.overlay === 'details') populateDetails(currentGame());
        if (state.appearanceEditing) requestAnimationFrame(layoutAppearanceCrop);
        // The theme changes nav paddings and font metrics. Without this the
        // sliding highlight keeps the previous width/offset until the next
        // view switch, which reads as a white pill stuck over another tab.
        setNav(state.view || document.documentElement.dataset.view || 'home', { instant: true });
        setTimeout(() => { refitLogos(); setNav(document.documentElement.dataset.view || 'home', { instant: true }); }, 350);
        audio.select();
        if (!options.silent) toast(`界面主题 · ${result.theme.name}`, 'spark');
      }

      if (animate) {
        // Hold the curtain for two frames so the new styles are painted
        // underneath before the shutter opens.
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }
    } catch (error) {
      console.warn('Theme switch failed', error);
      if (!options.silent) toast(applied ? '主题已切换，部分界面未刷新' : '主题切换失败，请重试', 'alert');
    } finally {
      themeSwitching = false;
      if (animate) {
        if (!applied) {
          audio.themeId = before;
          audio.themePools = previousCues;
        }
        revealThemeCurtain();
      }
    }
  }

  /** Replay a theme's opening animation (and its beat-matched sequence)
      without switching to that theme. */
  async function previewThemeIntro(id) {
    if (!window.NovaIntro || !window.NovaTheme) return;
    if (state.overlay === 'launch' || state.overlay === 'sleep') return;
    if (window.NovaIntro.active) return;
    const theme = window.NovaTheme.find(id);
    if (!theme || theme.ok === false) return;

    audio.select();
    closeContextMenu();
    closePopovers();
    // Decode first so the first hit lands with the first frame, not 80ms late.
    await audio.playPreviewBoot(theme.sounds);
    const played = window.NovaIntro.play({ intro: theme.intro || 'gilded' });
    played.then(() => audio.stopLong('boot', 0.3));
  }

  async function startThemes() {
    if (!window.NovaTheme || !hasBridge) return;
    await window.NovaTheme.start({ call, styleMode: state.settings.styleMode });

    // Freeze the "frequently used first" order for this session before the
    // first render, so cards never move while the user is clicking.
    freezeThemeOrder();

    // The host remembers the active theme; apply it before first paint settles.
    const preferred = window.NovaTheme.find(state.settings.theme);
    const restored = preferred.ok === false ? window.NovaTheme.find('nova') : preferred;
    // Decode this theme's cues while fetching its two sheets, not afterwards.
    // The opening still waits for its own sounds, and skipping still stops it.
    await Promise.all([
      window.NovaTheme.activate(restored.id, { silent: true, persist: false }),
      audio.warmTheme(restored.id, restored.sounds)
    ]);
    state.theme = window.NovaTheme.activeId;
    renderThemes();
    applyStyleModeUI();
    applyAccent(currentGame());
    renderHero(stageGame(), false);
    updateRail();

    // Warm the stylesheet cache after the first frame: the first switch to
    // any theme then only costs a style swap, not a disk read.
    const warm = () => { if (window.NovaTheme) window.NovaTheme.preloadAll(); };
    if (window.requestIdleCallback) requestIdleCallback(warm, { timeout: 2500 });
    else setTimeout(warm, 900);
  }

  /** "挂机 10 分钟后暂停计时" — 0 in the host means off. */
  function bindIdleSwitch() {
    if (!els.settingsIdleRow) return;
    const sync = () => {
      const on = (state.settings.idlePauseMinutes || 0) > 0;
      setPrefSwitch(els.settingsIdleRow, els.settingsIdleSwitch, on);
    };
    sync();
    els.settingsIdleRow.addEventListener('click', () => {
      state.settings.idlePauseMinutes = (state.settings.idlePauseMinutes || 0) > 0 ? 0 : 10;
      sync();
      saveSettings();
      audio.select();
      toast(state.settings.idlePauseMinutes > 0 ? '挂机 10 分钟后暂停计时' : '挂机不再暂停计时（按墙钟记录）', 'info');
    });
  }

  function bindSettings() {
    if (els.settingsSaveName) els.settingsSaveName.addEventListener('click', savePlayerName);
    if (els.settingsUseSystemName) els.settingsUseSystemName.addEventListener('click', useSystemPlayerName);
    if (els.settingsPlayerName) {
      els.settingsPlayerName.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          savePlayerName();
        }
      });
    }
    if (els.settingsTrayRow) els.settingsTrayRow.addEventListener('click', toggleTraySetting);
    if (els.settingsChangeAvatar) els.settingsChangeAvatar.addEventListener('click', chooseAvatar);
    if (els.settingsAvatarButton) els.settingsAvatarButton.addEventListener('click', chooseAvatar);
    if (els.settingsClearAvatar) els.settingsClearAvatar.addEventListener('click', clearAvatar);
    if (els.settingsAutoBackupRow) els.settingsAutoBackupRow.addEventListener('click', toggleAutoBackup);
    if (els.updateCheckBtn) els.updateCheckBtn.addEventListener('click', checkForUpdates);
    if (els.updateDownloadBtn) {
      els.updateDownloadBtn.addEventListener('click', () => {
        const info = state.update || {};
        if (!info.assetUrl || !info.assetName) return;
        call('downloadUpdate', { url: info.assetUrl, name: info.assetName });
      });
    }
    if (els.updateApplyBtn) els.updateApplyBtn.addEventListener('click', applyUpdateAndRestart);
    if (els.updateFolderBtn) els.updateFolderBtn.addEventListener('click', () => call('openUpdateFolder'));
    if (els.updateAutoRow) els.updateAutoRow.addEventListener('click', toggleUpdateAuto);
    if (els.settingsStartupRow) els.settingsStartupRow.addEventListener('click', toggleStartup);
    if (els.settingsStartupFullscreenRow) els.settingsStartupFullscreenRow.addEventListener('click', toggleStartupFullscreen);
    if (els.settingsMinimizeRow) els.settingsMinimizeRow.addEventListener('click', toggleMinimizeSetting);
    if (els.settingsLauncherTimeout) els.settingsLauncherTimeout.addEventListener('change', () => {
      const minutes = Math.min(240, Math.max(1, Math.round(Number(els.settingsLauncherTimeout.value) || 30)));
      els.settingsLauncherTimeout.value = String(minutes);
      state.settings.launcherKillTimeoutMinutes = minutes;
      saveSettings();
      toast(`启动器超时强杀：${minutes} 分钟`, 'check');
    });
    if (els.settingsHotkeyRow) els.settingsHotkeyRow.addEventListener('click', () => {
      if (state.hotkeyRecording) cancelHotkeyRecording();
      else beginHotkeyRecording();
    });
    if (els.settingsAutoEngineRow) els.settingsAutoEngineRow.addEventListener('click', toggleAutoEngine);
    if (els.settingsMagpieRestart) els.settingsMagpieRestart.addEventListener('click', async () => {
      audio.select();
      await call('restartScalingEngine');
      toast('正在重启缩放引擎…', 'spark');
    });
    if (els.settingsScaleSetupRow) els.settingsScaleSetupRow.addEventListener('click', openEngineDialog);
    if (els.engineClose) els.engineClose.addEventListener('click', closeEngineDialog);
    if (els.engineDone) els.engineDone.addEventListener('click', closeEngineDialog);
    if (els.engineSave) els.engineSave.addEventListener('click', saveEngineDialog);
    if (els.engineReset) els.engineReset.addEventListener('click', resetEngineDialog);
    if (els.engineOpenFull) els.engineOpenFull.addEventListener('click', openFullMagpie);
    if (els.engine3dRow) els.engine3dRow.addEventListener('click', toggleEngine3d);
    if (els.engineScaleTabs) {
      els.engineScaleTabs.addEventListener('click', (event) => {
        const tab = event.target.closest('.scale-tab');
        if (tab) applyScaleMode(tab.dataset.scaleMode);
      });
    }
    if (els.engineScaleAlgorithm) els.engineScaleAlgorithm.addEventListener('change', applyScaleAlgorithm);
    if (els.engineAdvanced) els.engineAdvanced.addEventListener('toggle', () => {
      if (!els.engineAdvanced.open || !state.engineOptions) return;
      const modes = state.engineOptions.modes || [];
      const wanted = state.settings.scaleAlgorithm || '';
      const active = wanted ? modes.find((mode) => mode.name === wanted) : null;
      renderEngineModeList(modes, active ? active.index : Number(state.engineOptions.scalingMode ?? 0));
    });
    if (els.engineScaleSize) els.engineScaleSize.addEventListener('change', applyScaleSize);
    if (els.engineScaleDelay) els.engineScaleDelay.addEventListener('change', applyScaleDelay);
    if (els.engineScaleWinW) els.engineScaleWinW.addEventListener('change', applyScaleWindowSize);
    if (els.engineScaleWinH) els.engineScaleWinH.addEventListener('change', applyScaleWindowSize);
    [els.engineScaleCustomFactor, els.engineScaleCustomW, els.engineScaleCustomH].forEach((input) => {
      if (input) input.addEventListener('change', applyScaleCustomSize);
    });
    if (els.engineAutoRow) els.engineAutoRow.addEventListener('click', () => {
      const next = els.engineAutoRow.getAttribute('aria-checked') !== 'true';
      setPrefSwitch(els.engineAutoRow, els.engineAutoSwitch, next);
      audio.toggle();
    });
    if (els.engineOverlay) {
      els.engineOverlay.addEventListener('pointerdown', (event) => {
        if (event.target === els.engineOverlay) closeEngineDialog();
      });
    }
    if (els.settingsMagpieStart) els.settingsMagpieStart.addEventListener('click', async () => {
      audio.select();
      await call('startMagpie');
      toast('正在启动缩放引擎…', 'spark');
    });
    if (els.settingsMagpiePick) els.settingsMagpiePick.addEventListener('click', pickMagpieExe);
    if (els.settingsSteamFix) els.settingsSteamFix.addEventListener('click', fixSteamFromSettings);
    if (els.settingsSyncPlaytime) els.settingsSyncPlaytime.addEventListener('click', syncSteamPlaytime);
    if (els.settingsUnifiedSfxRow) els.settingsUnifiedSfxRow.addEventListener('click', () => setUnifiedSfx(!state.settings.unifiedSfx));
    if (els.settingsFullscreenRow) els.settingsFullscreenRow.addEventListener('click', () => applyFullscreen(!state.fullscreen));
    if (els.settingsTier) els.settingsTier.addEventListener('change', changeCompatibilityTier);
    if (els.settingsTagCount) els.settingsTagCount.addEventListener('change', () => {
      state.settings.libraryTagCount = Math.min(3, Math.max(1, Number(els.settingsTagCount.value) || 3));
      saveSettings();
      audio.toggle();
      renderLibrary();
      toast(`封面标签：${state.settings.libraryTagCount} 个`, 'check');
    });
    if (els.settingsExport) els.settingsExport.addEventListener('click', exportPack);
    if (els.settingsImport) els.settingsImport.addEventListener('click', importPack);
    if (els.settingsCsv) els.settingsCsv.addEventListener('click', exportRecords);
    if (els.settingsOpenData) els.settingsOpenData.addEventListener('click', () => { audio.select(); call('openDataFolder'); });
    if (els.settingsOpenBackups) els.settingsOpenBackups.addEventListener('click', () => { audio.select(); call('openBackupsFolder'); });
    if (els.settingsExportLog) els.settingsExportLog.addEventListener('click', exportDiagnostics);
    if (els.settingsOpenLogFolder) els.settingsOpenLogFolder.addEventListener('click', () => { audio.select(); call('openLogFolder'); });
    if (els.libSort) {
      els.libSort.addEventListener('change', () => {
        state.settings.librarySort = els.libSort.value;
        // A newly chosen field starts at its own reading order instead of
        // inheriting the previous field's arrow: "名称 倒序" by itself would
        // look like a bug the first time a player picks 名称.
        state.settings.librarySortDir = SORT_DEFAULT_DIR[els.libSort.value] || 'asc';
        saveSettings();
        renderLibrary();
        audio.select();
      });
    }
    if (els.libSortDir) {
      els.libSortDir.addEventListener('click', () => {
        const mode = state.settings.librarySort || 'recent';
        state.settings.librarySortDir = sortDir(mode) === 'desc' ? 'asc' : 'desc';
        saveSettings();
        renderLibrary();
        audio.select();
      });
    }
    if (els.settingsRow) {
      els.settingsRow.addEventListener('click', () => {
        closePopovers();
        openSettings();
      });
    }
  }

  /**
   * Theme cards used to carry a `title`, which the host renders as a stock
   * dark tooltip — the one surface that ignored the active theme entirely.
   * This is the themed replacement; it reuses the context menu's material.
   */
  function showThemeTip(card) {
    const tip = els.themeTip;
    const text = card && card.dataset.tip;
    if (!tip || !text) return;
    tip.textContent = text;
    tip.classList.add('is-open');
    tip.setAttribute('aria-hidden', 'false');
    const r = card.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const gap = 10;
    let x = r.x + r.width / 2 - t.width / 2;
    x = Math.max(8, Math.min(x, window.innerWidth - t.width - 8));
    let y = r.y - t.height - gap;
    if (y < 8) y = Math.min(r.bottom + gap, window.innerHeight - t.height - 8);
    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(y)}px`;
  }

  function hideThemeTip() {
    if (!els.themeTip) return;
    els.themeTip.classList.remove('is-open');
    els.themeTip.setAttribute('aria-hidden', 'true');
  }

  function bindThemePanel() {
    if (els.themeToggle) {
      els.themeToggle.addEventListener('click', () => {
        setThemeCollapsed(!themeCollapsed());
        renderThemes();
        audio.select();
      });
    }

    els.themeGrid.addEventListener('click', (event) => {
      const card = event.target.closest('[data-theme]');
      if (!card || card.disabled) return;
      applyTheme(card.dataset.theme);
    });

    // Warm the stylesheet as soon as the pointer or focus lands on a card.
    const warmCard = (event) => {
      const card = event.target.closest('[data-theme]');
      if (card && window.NovaTheme) window.NovaTheme.preload(card.dataset.theme);
    };
    els.themeGrid.addEventListener('pointerover', warmCard, { passive: true });
    els.themeGrid.addEventListener('focusin', warmCard);

    els.themeGrid.addEventListener('pointerover', (event) => {
      const card = event.target.closest('.theme-card[data-tip]');
      if (card) showThemeTip(card);
    });
    els.themeGrid.addEventListener('pointerout', (event) => {
      const to = event.relatedTarget instanceof Element ? event.relatedTarget : null;
      if (!to || !to.closest('.theme-card')) hideThemeTip();
    });
    els.themeGrid.addEventListener('focusin', (event) => {
      const card = event.target.closest('.theme-card[data-tip]');
      if (card) showThemeTip(card);
    });
    els.themeGrid.addEventListener('focusout', () => hideThemeTip());
    window.addEventListener('scroll', () => hideThemeTip(), true);

    els.themeRefresh.addEventListener('click', async () => {
      if (!window.NovaTheme) return;
      await window.NovaTheme.refresh();
      // A newly installed theme joins the end of the frozen order; existing
      // cards keep their positions.
      if (!themeOrder) freezeThemeOrder();
      const stillThere = window.NovaTheme.find(state.theme);
      if (!stillThere || stillThere.ok === false) await applyTheme('nova', { silent: true });
      renderThemes();
      audio.select();
      toast(`已刷新 · ${window.NovaTheme.themes.length} 套主题`, 'shuffle');
    });

    els.themeFolder.addEventListener('click', async () => {
      const result = await call('openThemesFolder');
      audio.open();
      if (result && result.folder) toast('已打开主题文件夹', 'folder');
    });  }

/* ============================================================
   APP PART 24 · context —— 右键菜单（定位被右键的游戏）+ 清单采纳 MANIFEST ADOPTION
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     CONTEXT MENU
     The browser menu is disabled by the host; this is the themed
     replacement. It only offers actions that make sense here.
     ============================================================ */

  const menuState = { items: [], index: -1 };

  function closeContextMenu() {
    if (!state.menuOpen) return;
    state.menuOpen = false;
    menuState.index = -1;
    els.contextMenu.classList.remove('is-open');
    els.contextMenu.setAttribute('aria-hidden', 'true');
  }

  function contextItemsFor(target) {
    const scope = padScope();
    const items = [];

    // Right-clicking a theme card adds its preview to the normal menu instead
    // of replacing it: the page-level actions still apply there.
    const themeCard = target.closest('.theme-card[data-theme]');
    const themeId = themeCard ? themeCard.dataset.theme : null;

    if (scope === 'editor') {
      const field = target.closest('input, textarea');
      if (field && !field.readOnly) {
        const hasSelection = field.selectionStart !== field.selectionEnd;
        items.push({ label: '剪切', key: 'Ctrl+X', action: () => document.execCommand('cut') });
        items.push({ label: '复制', key: 'Ctrl+C', action: () => document.execCommand('copy'), disabled: !hasSelection });
        items.push({ label: '粘贴', key: 'Ctrl+V', action: () => document.execCommand('paste') });
        items.push({ separator: true });
        items.push({ label: '全选', key: 'Ctrl+A', action: () => field.select() });
      }
      return items;
    }

    // Right-clicking a library card or a rail tile scopes the game entries to
    // THAT game: without this the menu answered with the current game, so
    // every "游戏详情" opened the same title no matter which card was clicked.
    const libCard = target.closest('.lib-card[data-game]');
    const railTile = target.closest('.tile[data-index]');
    const scopedGame = libCard
      ? findGame(libCard.dataset.game)
      : railTile
        ? state.games[Number(railTile.dataset.index)] || null
        : null;
    /* Inside the library the menu answers for the card under the cursor and
       nothing else. Falling back to the home selection opened a different
       game from the one you were pointing at — or a hidden one — whenever the
       grid's empty space was right-clicked (§1.41.5). */
    const inLibrary = state.view === 'library';
    /* The detail sheet is already that game's page: an entry that reopens the
       same sheet can only be a dead no-op, so it is left out there. */
    const inDetails = state.overlay === 'details';
    const gameForMenu = scopedGame || (inLibrary ? null : stageGame());

    const theme = window.NovaTheme && window.NovaTheme.find(state.theme);
    items.push({ label: theme ? `界面主题 · ${theme.name}` : '界面主题', icon: 'spark', action: openAppearance });
    if (!inDetails) {
      items.push({
        label: '游戏详情',
        icon: 'info',
        action: () => {
          if (scopedGame && scopedGame.id !== currentGame()?.id) chooseGameById(scopedGame.id, { sound: false });
          openDetails();
        },
        disabled: !gameForMenu
      });
    }
    items.push({ label: '在资源管理器中显示', icon: 'folder', action: () => gameForMenu && call('revealGame', { id: gameForMenu.id }), disabled: !gameForMenu?.exists });
    if (themeId && window.NovaTheme) {
      const card = window.NovaTheme.find(themeId);
      const active = window.NovaTheme.activeId === themeId;
      items.push({
        label: `播放「${card.name}」启动动画`,
        icon: 'play',
        action: () => previewThemeIntro(themeId)
      });
      items.push({
        label: active ? '正在使用这套主题' : '使用这套主题',
        icon: 'check',
        disabled: active,
        action: () => applyTheme(themeId)
      });
    }
    items.push({ separator: true });
    items.push({ label: state.fullscreen ? '退出全屏' : '全屏', key: 'F', icon: 'fullscreen', action: () => toggleFullscreen() });
    items.push({ label: '睡眠模式', icon: 'moon', action: enterSleep });
    if (inLibrary && !state.overlay && libCard && scopedGame) {
      const { id, hidden } = scopedGame;
      items.push({
        label: hidden ? '取消隐藏' : '隐藏游戏',
        icon: hidden ? 'eye' : 'eye-off',
        action: () => setGameHidden(id, !hidden)
      });
    }
    items.push({ separator: true });
    items.push({ label: '打开数据文件夹', icon: 'folder', action: () => call('openDataFolder') });
    return items;
  }

  function openContextMenu(x, y) {
    const target = document.elementFromPoint(x, y) || document.body;
    const items = contextItemsFor(target).filter((item) => !item.disabled || item.separator);
    if (!items.length) return;

    menuState.items = items;
    menuState.index = -1;
    els.contextMenu.innerHTML = items.map((item, index) => {
      if (item.separator) return '<span class="menu-separator" role="separator"></span>';
      const icon = item.icon ? `<svg class="ic" aria-hidden="true"><use href="#i-${item.icon}"/></svg>` : '<span class="menu-icon-gap"></span>';
      const key = item.key ? `<span class="menu-key">${esc(item.key)}</span>` : '';
      return `<button class="context-item${item.disabled ? ' is-disabled' : ''}" role="menuitem" data-menu="${index}" type="button"${item.disabled ? ' disabled' : ''}>${icon}<span class="menu-label">${esc(item.label)}</span>${key}</button>`;
    }).join('');

    els.contextMenu.classList.add('is-open');
    els.contextMenu.setAttribute('aria-hidden', 'false');
    state.menuOpen = true;

    // Keep the menu inside the viewport.
    const rect = els.contextMenu.getBoundingClientRect();
    const left = Math.min(x, window.innerWidth - rect.width - 10);
    const top = Math.min(y, window.innerHeight - rect.height - 10);
    els.contextMenu.style.left = `${Math.max(8, left)}px`;
    els.contextMenu.style.top = `${Math.max(8, top)}px`;

    setTimeout(() => {
      const first = $('.context-item:not(.is-disabled)', els.contextMenu);
      if (first) first.focus({ preventScroll: true });
    }, 60);
  }

  function runMenuItem(index) {
    const item = menuState.items[index];
    if (!item || item.disabled) return;
    closeContextMenu();
    audio.select();
    item.action();
  }

  function bindNativeGuards() {
    document.addEventListener('dragstart', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target || !target.closest('input, textarea')) event.preventDefault();
    }, true);
    document.addEventListener('dragover', (event) => event.preventDefault(), true);
    document.addEventListener('drop', (event) => event.preventDefault(), true);
  }

  function bindContextMenu() {
    document.addEventListener('contextmenu', (event) => {
      // Text fields keep their edit actions; everywhere else uses the themed menu.
      event.preventDefault();
      if (state.overlay === 'launch' || state.overlay === 'sleep') return;
      openContextMenu(event.clientX, event.clientY);
    });

    els.contextMenu.addEventListener('click', (event) => {
      const button = event.target.closest('[data-menu]');
      if (!button) return;
      runMenuItem(Number(button.dataset.menu));
    });

    document.addEventListener('pointerdown', (event) => {
      if (state.menuOpen && !event.target.closest('#contextMenu')) closeContextMenu();
    }, true);

    document.addEventListener('keydown', (event) => {
      if (!state.menuOpen) return;
      const usable = menuState.items
        .map((item, index) => (item.separator || item.disabled ? -1 : index))
        .filter((index) => index >= 0);
      if (!usable.length) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeContextMenu();
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const current = usable.indexOf(menuState.index);
        const next = event.key === 'ArrowDown'
          ? usable[(current + 1 + usable.length) % usable.length]
          : usable[(current - 1 + usable.length) % usable.length];
        menuState.index = next;
        const button = els.contextMenu.querySelector(`[data-menu="${next}"]`);
        if (button) button.focus({ preventScroll: true });
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (menuState.index < 0) runMenuItem(usable[0]);
        else runMenuItem(menuState.index);
      }
    }, true);

    window.addEventListener('blur', closeContextMenu);
  }

  /* ============================================================
     MANIFEST ADOPTION
     docs/INTEGRATION.md: when an exe ships a nova-game.json we can fill
     the whole form from it instead of asking the user to retype metadata.
     ============================================================ */

  async function adoptExecutable(path, options = {}) {
    els.fExe.value = path;
    if (!els.fWorkDir.value.trim()) els.fWorkDir.value = path.replace(/[\\/][^\\/]+$/, '');

    const manifest = await call('readManifest', { exePath: path });
    if (manifest && manifest.ok && manifest.data) {
      const data = manifest.data;
      els.fName.value = data.name || els.fName.value;
      els.fZh.value = data.zh || '';
      els.fLogo.value = data.logo || '';
      els.fGenre.value = data.genre || '';
      els.fTagline.value = data.tagline || '';
      els.fDesc.value = data.description || '';
      els.fArgs.value = data.args || '';
      els.fWorkDir.value = data.workdir || els.fWorkDir.value;
      if (data.hero) els.fImage.value = data.hero;
      state.editorManifest = manifest.manifestPath;
      els.editorPreviewHint.textContent = '已读取 nova-game.json · 封面与信息来自清单';
      if (!options.quiet) toast('已读取游戏清单 · 信息自动填入', 'disc');
    } else {
      state.editorManifest = null;
      if (!els.fName.value.trim()) {
        const name = path.split(/[\\/]/).pop().replace(/\.exe$/i, '').replace(/[_-]/g, ' ');
        els.fName.value = name;
      }
      if (!options.quiet && manifest && manifest.error === '没有找到 nova-game.json') {
        els.editorPreviewHint.textContent = '未找到清单 · 将根据程序图标生成封面';
      } else if (!options.quiet && manifest && manifest.error) {
        setEditorError(manifest.error);
      }
    }
    syncEditorPreview();
  }

  /** A file dropped on the window (the host resolves paths — the page cannot)
   * lands here: open the editor with everything prefilled. */
  function onDropImport(payload) {
    if (!payload || payload.ok === false) {
      toast(payload?.error || '没有找到可执行文件', 'alert');
      audio.error();
      return;
    }
    if (state.overlay && state.overlay !== 'scanner' && state.overlay !== 'details' && state.overlay !== 'import') {
      toast('请先关闭当前窗口，再添加游戏', 'info');
      return;
    }
    if (state.overlay === 'scanner') closeScanner({ focus: false, sound: false });
    if (state.overlay === 'details') closeDetails({ focus: false, sound: false });

    openEditor();
    adoptExecutable(payload.exePath, { quiet: true });
    if (payload.workDir) els.fWorkDir.value = payload.workDir;
    syncEditorPreview();
    toast('已从拖入的文件预填 · 确认后入库', 'spark');
  }

/* ============================================================
   APP PART 25 · import —— 入库窗口 IMPORT SHEET + 扫描器 SCANNER + 库变更重建
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     IMPORT SHEET
     Every "add a game" entry point lands here first: the top-bar +,
     the library header button, the empty library and the first-run
     prompt. Two ways in — scan what the machine already has, or pick
     an exe by hand — and the choice is remembered for the session so
     the sheet never re-opens on the wrong card.
     ============================================================ */

  const PLATFORM_LABELS = {
    steam: 'Steam',
    epic: 'Epic Games',
    gog: 'GOG',
    ubisoft: 'Ubisoft Connect',
    ea: 'EA app',
    xbox: 'Xbox',
    battlenet: '战网'
  };

  const PLATFORM_SHORT = {
    steam: 'STEAM',
    epic: 'EPIC',
    gog: 'GOG',
    ubisoft: 'UBISOFT',
    ea: 'EA',
    xbox: 'XBOX',
    battlenet: 'BATTLE.NET'
  };

  /** Which launcher owns this entry; 'manual' when nothing does. */
  function platformOf(game) {
    if (!game) return 'manual';
    return PLATFORM_LABELS[game.source] ? game.source : 'manual';
  }

  function isPlatformGame(game) {
    return platformOf(game) !== 'manual';
  }

  /** "Steam" / "Epic Games" / … / "手动添加" — the one place the UI asks. */
  function sourceLabel(game) {
    const platform = platformOf(game);
    return platform === 'manual' ? '手动添加' : PLATFORM_LABELS[platform];
  }

  function platformShort(game) {
    return PLATFORM_SHORT[platformOf(game)] || '';
  }

  function openImport(options = {}) {
    if (state.overlay) return;
    state.importFirstRun = options.firstRun === true;
    state.importSummary = null;
    state.importMode = 'auto';

    els.importKicker.textContent = state.importFirstRun ? 'FIRST RUN · LIBRARY' : 'LIBRARY · IMPORT';
    els.importTitle.textContent = state.importFirstRun ? '要把已有的游戏收进来吗？' : '添加游戏';
    els.importSub.textContent = '正在检查本机已安装的平台…';
    els.importDetected.hidden = true;
    els.importDetected.innerHTML = '';
    els.importLater.hidden = !state.importFirstRun;
    els.importAutoTag.hidden = false;

    chooseImportMode('auto', { silent: true });

    state.lastFocus = document.activeElement;
    state.overlay = 'import';
    openSurface('import');
    audio.open();
    setTimeout(() => {
      try { els.importAuto.focus({ preventScroll: true }); } catch (error) {}
    }, 120);

    loadImportSummary();
  }

  function closeImport(options = {}) {
    if (state.overlay !== 'import') return;
    const { focus = true, sound = true } = options;
    closeSurface('import');
    state.overlay = null;
    if (sound) audio.back();
    if (focus) restoreFocus();
  }

  async function loadImportSummary() {
    const summary = await call('platformSummary');
    if (state.overlay !== 'import') return;
    if (!summary || !summary.ok) {
      els.importSub.textContent = '没能读取本机平台，可以直接手动添加游戏。';
      chooseImportMode('manual', { silent: true });
      return;
    }

    state.importSummary = summary;
    const platforms = (summary.platforms || []).filter((platform) => platform.count > 0);
    const total = platforms.reduce((sum, platform) => sum + platform.count, 0);

    if (!platforms.length) {
      els.importSub.textContent = '没有检测到已安装的平台，先手动添加这款游戏吧。';
      els.importDetected.hidden = true;
      els.importAutoTag.hidden = true;
      chooseImportMode('manual', { silent: true });
      return;
    }

    // "约" is honest: the cheap probe counts manifest entries, and the full
    // scan drops the ones whose install folder or exe is gone.
    els.importSub.textContent = `检测到 ${platforms.length} 个平台，约 ${total} 款已安装游戏。`;
    els.importDetected.innerHTML = platforms.map((platform) => `
      <span class="import-platform"><span>${esc(platform.shortLabel || platform.label)}</span><b>${platform.count}</b></span>
    `).join('');
    els.importDetected.hidden = false;
    chooseImportMode('auto', { silent: true });
  }

  function chooseImportMode(mode, options = {}) {
    const next = mode === 'manual' ? 'manual' : 'auto';
    if (state.importMode === next && !options.silent) {
      audio.select();
      return;
    }
    state.importMode = next;
    const auto = next === 'auto';
    els.importAuto.classList.toggle('is-active', auto);
    els.importManual.classList.toggle('is-active', !auto);
    els.importAuto.setAttribute('aria-checked', String(auto));
    els.importManual.setAttribute('aria-checked', String(!auto));
    els.importAutoTag.hidden = !auto;
    els.importGo.textContent = auto ? '开始扫描' : '填写信息';
    els.importNote.textContent = auto
      ? '只读取已安装信息，勾选后才写入游戏库；不会移动或删除任何游戏文件。'
      : '选择 EXE 后会读取同名 nova-game.json；没有清单时用程序图标生成封面。';
    if (!options.silent) audio.select();
  }

  function advanceImport() {
    const mode = state.importMode;
    const firstRun = state.importFirstRun;
    dismissFirstRun();
    closeImport({ focus: false, sound: false });
    if (firstRun) toast('以后随时可以从右上角的 + 添加游戏', 'info');
    if (mode === 'auto') openScanner();
    else openEditor();
  }

  /** The first-run prompt is asked once. The host owns the flag so a library
   * export/import keeps the answer, and a failed call must not block the UI. */
  function dismissFirstRun() {
    if (!state.firstRun) return;
    state.firstRun = false;
    call('dismissFirstRun').catch(() => {});
  }

  /** Opens the sheet once, after the opening ritual — a modal painted over the
   * intro would fight it, and the intro is the one place that owns the screen. */
  function maybeAskFirstRun() {
    if (!state.firstRun || state.overlay) return;
    openImport({ firstRun: true });
  }

  /* ============================================================
     SCANNER
     ============================================================ */

  const scanSelection = new Set();

  function openScanner() {
    if (state.overlay) return;
    state.lastFocus = document.activeElement;
    scanSelection.clear();
    state.scan = null;
    els.scannerList.innerHTML = '';
    state.overlay = 'scanner';
    openSurface('scanner');
    audio.select();
    startScan();
  }

  function closeScanner(options = {}) {
    if (state.overlay !== 'scanner') return;
    const { focus = true, sound = true } = options;
    closeSurface('scanner');
    state.overlay = null;
    if (sound) audio.back();
    if (focus) restoreFocus();
  }

  async function startScan() {
    state.scanning = true;
    els.scannerStatus.hidden = false;
    els.scannerSpinner.hidden = false;
    els.scannerStatusText.textContent = '正在扫描…';
    els.scannerImport.disabled = true;
    els.scannerImportLabel.textContent = '扫描中…';
    if (els.scannerSub) els.scannerSub.textContent = '正在读取各个平台的已安装游戏…';
    els.scannerList.innerHTML = '';
    if (els.scanBulk) els.scanBulk.hidden = true;
    if (els.scannerSearchRow) els.scannerSearchRow.hidden = false;
    if (els.scannerSearch) els.scannerSearch.value = '';
    state.scanQuery = '';

    const [result, manifests] = await Promise.all([call('scanLibrary'), call('scanManifests')]);
    state.scanning = false;
    state.manifestScan = manifests && manifests.ok ? manifests : null;

    if (!result || !result.ok) {
      els.scannerStatusText.textContent = result?.error || '扫描失败';
      els.scannerSpinner.hidden = true;
      els.scannerImportLabel.textContent = '导入所选';
      return;
    }

    state.scan = result;
    renderScanResults(result, state.manifestScan);
  }

  function scanRowMatches(item, query) {
    if (!query) return true;
    return `${item.name || ''} ${item.detail || ''}`.toLowerCase().includes(query);
  }

  function renderScanResults(result, manifestScan) {
    const query = state.scanQuery.trim().toLowerCase();
    const groups = (result.groups || [])
      .map((group) => ({ ...group, items: (group.items || []).filter((item) => scanRowMatches(item, query)) }))
      .filter((group) => group.items.length);
    const shortcuts = (result.shortcuts || []).filter((item) => scanRowMatches(item, query));
    const manifests = ((manifestScan && manifestScan.items) || []).filter((item) => scanRowMatches(item, query));
    if (els.scanBulk) els.scanBulk.hidden = groups.length + shortcuts.length + manifests.length === 0;
    const totalShown = groups.reduce((sum, group) => sum + group.items.length, 0);
    els.scannerSpinner.hidden = true;
    els.scannerStatus.hidden = !(groups.length || shortcuts.length || manifests.length);

    const summary = groups.map((group) => `${group.label} ${group.items.length}`);
    if (shortcuts.length) summary.push(`快捷方式 ${shortcuts.length}`);
    if (manifests.length) summary.push(`清单 ${manifests.length}`);
    els.scannerStatusText.textContent = summary.length ? summary.join(' · ') : '没有找到可导入的游戏';

    if (!groups.length && !shortcuts.length && !manifests.length) {
      els.scannerList.innerHTML = `
        <div class="scanner-empty">
          <svg class="ic" aria-hidden="true"><use href="#i-folder"/></svg>
          <strong>没有找到可导入的游戏</strong>
          <span>${result.steamRoot ? '已读取 Steam、Epic、GOG、Ubisoft、EA、Xbox 与战网，没有识别到已安装的游戏。' : '没有检测到平台客户端，也可以手动添加任意程序。'}</span>
        </div>`;
      els.scannerImport.disabled = true;
      els.scannerImportLabel.textContent = '导入所选';
      return;
    }

    if (els.scannerSub) {
      els.scannerSub.textContent = totalShown || shortcuts.length
        ? '按平台分组；点一下勾选，再一次性入库。'
        : '扫描已安装的游戏。';
    }

    const rows = [];
    if (manifests.length) {
      rows.push(scanGroupTitle('带清单的游戏', `${manifests.length} 款`, { group: 'manifest', selectable: manifests.length }));
      manifests.forEach((item, index) => rows.push(scanManifestRow(item, index)));
    }

    groups.forEach((group) => {
      const pending = group.items.filter((item) => !item.imported);
      const imported = group.items.filter((item) => item.imported);
      // The count, not the install root: a 40-character Steam path next to the
      // platform name turned the header into a second status line.
      rows.push(scanGroupTitle(group.label, `${group.items.length} 款`, {
        group: group.id,
        selectable: pending.length,
        clientMissing: group.clientInstalled === false
      }));
      pending.forEach((item) => rows.push(scanRow(item)));
      imported.forEach((item) => rows.push(scanRow(item, true)));
    });

    if (shortcuts.length) {
      rows.push(scanGroupTitle('本机快捷方式', 'START MENU', { group: 'exe', selectable: shortcuts.length }));
      shortcuts.forEach((item, index) => rows.push(scanShortcutRow(item, index)));
    }

    els.scannerList.innerHTML = rows.join('');
    // A cover the shell cannot load must never show the browser's broken-image
    // icon; drop the <img> and the disc glyph underneath becomes the thumb.
    $$('.scan-thumb img', els.scannerList).forEach((img) => {
      img.addEventListener('error', () => img.remove(), { once: true });
    });
    updateScanSelection();
  }

  /** Group header doubles as the "select everything in this platform" control.
   * It is a real button so the pad can reach it; the label is a fixed
   * 全选 + count and the checked rows carry the state. */
  function scanGroupTitle(label, note, options = {}) {
    const group = options.group;
    const selectable = options.selectable || 0;
    let action = '';
    if (group && selectable > 0) {
      action = `<button class="scan-pick" data-pick-group="${esc(group)}" type="button" aria-pressed="false">全选 ${selectable}</button>`;
    }
    const missing = options.clientMissing ? '<i class="scan-client-missing">客户端未安装</i>' : '';
    return `<div class="scan-group-title"><span>${esc(label)}<em>${esc(note || '')}</em></span>${missing}${action}</div>`;
  }

  function scanGroupKeys(group) {
    if (group === 'exe') return (state.scan?.shortcuts || []).map((item, index) => `exe:${index}`);
    if (group === 'manifest') return (state.manifestScan?.items || []).map((item, index) => `manifest:${index}`);
    const found = (state.scan?.groups || []).find((entry) => entry.id === group);
    if (!found) return [];
    return found.items.filter((item) => !item.imported).map((item) => item.key);
  }

  function scanManifestRow(item, index) {
    const key = `manifest:${index}`;
    const checked = scanSelection.has(key);
    return `
      <button class="scan-row ${checked ? 'is-checked' : ''}" data-scan="${key}" type="button">
        <span class="scan-thumb"><svg class="ic" aria-hidden="true"><use href="#i-disc"/></svg></span>
        <span class="scan-copy">
          <span class="scan-name">${esc(item.name || '未命名')}</span>
          <span class="scan-sub">${esc(item.tagline || item.manifestPath || '')}</span>
        </span>
        <span class="scan-source">清单</span>
        <span class="scan-check"><svg class="ic" aria-hidden="true"><use href="#i-check"/></svg></span>
      </button>`;
  }

  function scanRow(item, done = false) {
    const checked = scanSelection.has(item.key);
    // The disc glyph always sits underneath: a cover that 404s (cache cleaned,
    // moved library) removes itself on error and the fallback shows instead of
    // a broken-image glyph.
    return `
      <button class="scan-row ${checked ? 'is-checked' : ''} ${done ? 'is-imported' : ''}" data-scan="${esc(item.key)}" ${done ? 'disabled' : ''} type="button">
        <span class="scan-thumb">
          <svg class="ic" aria-hidden="true"><use href="#i-disc"/></svg>
          ${item.coverUrl ? `<img src="${esc(item.coverUrl)}" alt="" loading="lazy">` : ''}
        </span>
        <span class="scan-copy">
          <span class="scan-name">${esc(item.name)}</span>
          <span class="scan-sub">${esc(item.detail || '')}</span>
        </span>
        <span class="scan-source">${esc(PLATFORM_SHORT[item.platform] || '')}</span>
        <span class="scan-check"><svg class="ic" aria-hidden="true"><use href="${done ? '#i-check' : '#i-check'}"/></svg></span>
      </button>`;
  }

  function scanShortcutRow(item, index) {
    const key = `exe:${index}`;
    const checked = scanSelection.has(key);
    return `
      <button class="scan-row ${checked ? 'is-checked' : ''}" data-scan="${key}" type="button">
        <span class="scan-thumb"><svg class="ic" aria-hidden="true"><use href="#i-gamepad"/></svg></span>
        <span class="scan-copy">
          <span class="scan-name">${esc(item.name)}</span>
          <span class="scan-sub">${esc(item.folder || '')}</span>
        </span>
        <span class="scan-source">EXE</span>
        <span class="scan-check"><svg class="ic" aria-hidden="true"><use href="#i-check"/></svg></span>
      </button>`;
  }

  /** Every row the player could add right now: pending platform entries,
   *  manifests and Start-Menu shortcuts. Imported rows never take part. */
  function scanAllKeys() {
    const keys = [];
    (state.scan?.groups || []).forEach((group) => {
      (group.items || []).forEach((item) => { if (!item.imported) keys.push(item.key); });
    });
    (state.manifestScan?.items || []).forEach((item, index) => keys.push(`manifest:${index}`));
    (state.scan?.shortcuts || []).forEach((item, index) => keys.push(`exe:${index}`));
    return keys;
  }

  /** One click covers everything importable; the next click clears it. */
  function toggleScanAll() {
    const keys = scanAllKeys();
    if (!keys.length) return;
    const all = keys.every((key) => scanSelection.has(key));
    if (all) {
      keys.forEach((key) => scanSelection.delete(key));
    } else {
      keys.forEach((key) => scanSelection.add(key));
    }
    $$('.scan-row', els.scannerList).forEach((row) => {
      if (keys.includes(row.dataset.scan)) row.classList.toggle('is-checked', !all);
    });
    updateScanSelection();
    audio.select();
  }

  function updateScanSelection() {
    els.scannerImport.disabled = scanSelection.size === 0;
    els.scannerImportLabel.textContent = scanSelection.size ? `导入所选 (${scanSelection.size})` : '导入所选';
    // Group headers keep one fixed label; the checked rows themselves are the
    // state. aria-pressed carries it for the pad and screen readers.
    $$('.scan-pick', els.scannerList).forEach((button) => {
      const group = button.dataset.pickGroup;
      const keys = scanGroupKeys(group);
      if (!keys.length) return;
      const all = keys.every((key) => scanSelection.has(key));
      button.textContent = `全选 ${keys.length}`;
      button.setAttribute('aria-pressed', String(all));
    });

    // Bulk row: same three-state contract as the group headers, but across
    // every group — and the counter shows the player what a click would do.
    if (els.scanBulk && els.scanSelectAll) {
      const total = scanAllKeys().length;
      els.scanBulk.hidden = total === 0;
      if (total) {
        // The label never changes — the checkbox is the switch. "已选 X / Y"
        // next to it tells the player what the next click will do.
        const all = scanSelection.size > 0 && scanSelection.size === total;
        els.scanSelectAll.setAttribute('aria-checked', String(all));
        els.scanSelectAllLabel.textContent = '全选';
        els.scanBulkCount.textContent = `已选 ${scanSelection.size} / ${total}`;
      } else {
        els.scanSelectAll.setAttribute('aria-checked', 'false');
        els.scanBulkCount.textContent = '已选 0 项';
      }
    }
  }

  function toggleScanRow(key) {
    if (scanSelection.has(key)) scanSelection.delete(key);
    else scanSelection.add(key);
    $$('.scan-row', els.scannerList).forEach((row) => {
      if (row.dataset.scan === key) row.classList.toggle('is-checked', scanSelection.has(key));
    });
    updateScanSelection();
  }

  function toggleScanGroup(group) {
    const keys = scanGroupKeys(group);
    if (!keys.length) return;
    const all = keys.every((key) => scanSelection.has(key));
    keys.forEach((key) => {
      if (all) scanSelection.delete(key);
      else scanSelection.add(key);
    });
    $$('.scan-row', els.scannerList).forEach((row) => {
      if (keys.includes(row.dataset.scan)) row.classList.toggle('is-checked', !all);
    });
    updateScanSelection();
    audio.select();
  }

  async function importSelected() {
    const knownIds = new Set(state.games.map((game) => game.id));
    const keys = [];
    const exePaths = [];
    const manifestItems = [];
    scanSelection.forEach((key) => {
      if (key.startsWith('exe:')) {
        const item = state.scan?.shortcuts?.[Number(key.slice(4))];
        if (item) exePaths.push(item);
      } else if (key.startsWith('manifest:')) {
        const item = state.manifestScan?.items?.[Number(key.slice(9))];
        if (item) manifestItems.push(item);
      } else if (key.includes(':')) {
        keys.push(key);
      }
    });
    if (!keys.length && !exePaths.length && !manifestItems.length) return;

    els.scannerImport.disabled = true;
    els.scannerImportLabel.textContent = '正在导入…';

    let added = 0;
    if (keys.length) {
      const result = await call('importCandidates', { keys });
      if (result && result.ok) added += result.added || 0;
    }
    for (const item of manifestItems) {
      const result = await call('createGame', {
        exePath: item.exePath,
        manifestPath: item.manifestPath
      });
      if (result && result.ok) {
        state.games.push(result.game);
        added += 1;
      }
    }
    for (const item of exePaths) {
      const result = await call('createGame', {
        exePath: item.exePath,
        name: item.name,
        zh: '',
        genre: '本机游戏'
      });
      if (result && result.ok) {
        state.games.push(result.game);
        added += 1;
      }
    }

    scanSelection.clear();
    const boot = await call('boot');
    if (boot && boot.games) {
      state.games = boot.games;
      rebuildAfterLibraryChange(false);
      if (state.games.length) {
        const latest = state.games[state.games.length - 1];
        const index = state.games.findIndex((game) => game.id === latest.id);
        if (index >= 0) {
          state.index = index;
          applyAccent(latest);
          setBackdrop(latest);
          renderHero(latest, true);
          updateRail();
          centerTile(index);
        }
      }
    }

    audio.select();
    toast(added ? `已导入 ${added} 款游戏` : '没有新增游戏', added ? 'check' : 'info');
    closeScanner({ focus: false, sound: false });
    if (!state.overlay) renderHero(stageGame(), false);

    // A batch worth naming deserves a receipt: what landed, and how many
    // rows were skipped because they were already in the library.
    if (added > 0) {
      const names = state.games
        .filter((game) => !knownIds.has(game.id))
        .map((game) => game.zh || game.name)
        .filter(Boolean);
      if (names.length && window.NovaOverlays) {
        const head = names.slice(0, 8).join('、');
        const rest = names.length > 8 ? ` 等 ${names.length} 款` : '';
        window.NovaOverlays.dialog({
          title: `已入库 ${added} 款游戏`,
          text: `${head}${rest}`,
          icon: 'check',
          actions: [{ label: '完成', value: true, style: 'primary' }]
        });
      }
    }
  }

  /* ============================================================
     LIBRARY-CHANGED REBUILD
     ============================================================ */

  function rebuildAfterLibraryChange(resetIndex = true) {
    if (resetIndex) {
      if (!state.games.length) state.index = 0;
      else state.index = Math.max(0, Math.min(state.index, state.games.length - 1));
    }
    /* Rebuilds follow hide/unhide too, so the pointer must never rest on a
       game the shelf no longer shows — except while the detail sheet is open
       on that very game. Moving it there made the sheet's own hide switch jump
       back to "off" the moment you flipped it, because the switch reads the
       current game. The move happens on close instead (closeDetails). */
    if (!state.overlay && state.games[state.index] && state.games[state.index].hidden) {
      const nextShelf = resolveShelfIndex(state.index, 1);
      if (nextShelf >= 0) state.index = nextShelf;
    }
    buildRail();
    buildAppearanceSwitcher();
    updateRail();
    /* `stageGame()` and not `currentGame()`: after the last visible game is
       hidden the pointer still sits on it (the detail sheet needs that), but
       the stage must fall back to the empty state instead of advertising a
       game that no longer has a tile. */
    const game = stageGame();
    /* The hero follows the shelf even while the detail sheet is open. Skipping
       it there left the page showing the game the player had just hidden as
       soon as the sheet closed (user report). Only the backdrop waits, because
       repainting it under an open sheet is wasted work. */
    renderHero(game, false);
    if (!state.overlay) {
      applyAccent(game);
      // The last hidden game must also leave the background and theme art.
      if (game) setBackdrop(game);
      else buildBackdrop();
    }
    document.body.classList.toggle('is-empty', shelfCount() === 0);
    if (state.view === 'library') renderLibrary();
    if (state.view === 'appearance') renderAppearance();
    if (!game) {
      els.gameLogo.textContent = 'GUGUOVA';
      els.gameTagline.textContent = '选择游戏开始。';
    }
  }

/* ============================================================
   APP PART 26 · input —— 键盘 KEYBOARD + 手柄适配 GAMEPAD ADAPTER
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     KEYBOARD
     ============================================================ */

  function isTypingTarget(target) {
    return target instanceof Element && !!target.closest('input, textarea, select, [contenteditable="true"]');
  }

  function isButtonTarget(target) {
    return target instanceof Element && !!target.closest('button, a, input, [tabindex]');
  }

  function bindKeyboard() {
    document.addEventListener('keydown', (event) => {
      // The intro owns the first input only to skip itself.
      if (window.NovaIntro && window.NovaIntro.active) {
        event.preventDefault();
        window.NovaIntro.skip();
        return;
      }
      // The hotkey recorder owns every key while it is armed.
      if (state.hotkeyRecording) {
        if (event.key === 'Escape') {
          event.preventDefault();
          cancelHotkeyRecording();
          return;
        }
        const vk = vkForHotkey(event.key);
        if (!vk) return;
        const modifiers = (event.altKey ? 0x400 : 0) | (event.ctrlKey ? 0x200 : 0) |
          (event.shiftKey ? 0x800 : 0) | (event.metaKey ? 0x100 : 0);
        if (!modifiers) {
          if (els.settingsHotkeyHint) els.settingsHotkeyHint.textContent = '至少加一个修饰键';
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        commitHotkey(modifiers | vk);
        return;
      }

      // In-app dialog and file browser own the keyboard while open.
      if (window.NovaOverlays && window.NovaOverlays.dialogOpen()) return;
      if (window.NovaOverlays && window.NovaOverlays.pickerOpenState()) {
        if (window.NovaOverlays.pickerKey(event.key)) event.preventDefault();
        return;
      }

      // The appearance preview's framing editor owns the arrow keys and
      // +/- while it is open; otherwise they would switch games.
      if (state.appearanceEditing) {
        if (event.key === 'Escape') {
          event.preventDefault();
          setAppearanceEditing(false);
          return;
        }
        const frameAction = {
          ArrowLeft: 'left',
          ArrowRight: 'right',
          ArrowUp: 'up',
          ArrowDown: 'down',
          '+': 'zoom-in',
          '=': 'zoom-in',
          '-': 'zoom-out',
          '0': 'reset'
        }[event.key];
        if (frameAction) {
          event.preventDefault();
          stepAppearanceFraming(frameAction);
          return;
        }
      }

      if (state.overlay === 'sleep') {
        event.preventDefault();
        exitSleep();
        return;
      }

      if (state.overlay === 'editor' || state.overlay === 'scanner') {
        if (event.key === 'Escape') {
          event.preventDefault();
          if (state.overlay === 'editor') closeEditor();
          else closeScanner();
        }
        return;
      }

      if (state.overlay === 'launch') {
        // Only Esc leaves the launch surface. Every other key used to close
        // it once the overlay reached "ready", which meant a stray keystroke
        // (or a click on the overlay) dropped the player out of the launch
        // sequence by accident. Gamepad B still maps to a deliberate Back.
        if (event.key === 'Escape') {
          event.preventDefault();
          closeLaunch();
        }
        return;
      }

      if (state.overlay === 'share') {
        if (event.key === 'Escape') {
          event.preventDefault();
          closeShareDialog();
        }
        return;
      }

      if (state.overlay === 'engine') {
        if (event.key === 'Escape') {
          event.preventDefault();
          closeEngineDialog();
        }
        return;
      }

      if (state.overlay === 'import') {
        if (event.key === 'Escape') {
          event.preventDefault();
          dismissFirstRun();
          closeImport();
        }
        return;
      }

      if (event.key === 'Escape') {
        if (state.view === 'appearance') {
          event.preventDefault();
          closeAppearance();
          return;
        }
        if (state.overlay === 'details') {
          event.preventDefault();
          if (state.manageOpen) closeManage();
          else closeDetails();
          return;
        }
        if (state.view === 'library') {
          event.preventDefault();
          closeLibrary();
          return;
        }
        if (state.menuOpen) {
          event.preventDefault();
          closeContextMenu();
          return;
        }
        if (state.fullscreen) {
          event.preventDefault();
          applyFullscreen(false);
          return;
        }
        closePopovers();
        return;
      }

      if (state.view === 'appearance') {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          selectGame(state.index - 1, { sound: true, animate: true });
          return;
        }
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          selectGame(state.index + 1, { sound: true, animate: true });
          return;
        }
        if (event.key === 't' || event.key === 'T') {
          event.preventDefault();
          closeAppearance();
          return;
        }
        if (event.key === 'r' || event.key === 'R') {
          event.preventDefault();
          shuffleTypeDirection();
          return;
        }
        return;
      }

      if (state.overlay === 'details') {
        if (isTypingTarget(event.target)) return;
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          selectGame(state.index - 1, { sound: true, scroll: true });
          return;
        }
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          selectGame(state.index + 1, { sound: true, scroll: true });
          return;
        }
        if (event.key === 'm' || event.key === 'M') {
          event.preventDefault();
          if (state.manageOpen) closeManage();
          else openManage();
          return;
        }
        if (event.key === 'Enter' && !isButtonTarget(event.target)) {
          event.preventDefault();
          handlePrimary();
          return;
        }
        return;
      }

      if (state.view === 'library') {
        if (event.key === '/' && event.target !== els.libSearch) {
          event.preventDefault();
          els.libSearch.focus();
          return;
        }
        if (event.key === 'Enter' && event.target === els.libSearch) {
          event.preventDefault();
          openFirstLibraryResult();
          return;
        }
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;

      // Calm home: arrows belong to the two focus rows first, so the player
      // can walk onto a button and press Enter instead of having to remember
      // a shortcut. The guard used to be `state.fullscreen`; since 沉稳模式
      // owns the immersive layout, fullscreen alone no longer has those rows
      // and the guard silently disabled keyboard navigation. immersiveStep
      // returns false outside calm, so the switch below still sees the key.
      if (state.view === 'home') {
        const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
        if (step && immersiveStep(step[0], step[1])) {
          event.preventDefault();
          return;
        }
      }

      switch (event.key) {
        case 'ArrowLeft':
        case 'a':
        case 'A':
          if (event.key === 'a' || event.key === 'A') {
            event.preventDefault();
            openScanner();
            break;
          }
          event.preventDefault();
          selectGame(state.index - 1, { sound: true, scroll: true });
          break;
        case 'ArrowRight':
        case 'd':
        case 'D':
          event.preventDefault();
          selectGame(state.index + 1, { sound: true, scroll: true });
          break;
        case 'Enter':
        case ' ':
          if (isButtonTarget(event.target)) return;
          event.preventDefault();
          handlePrimary();
          break;
        case 'i':
        case 'I':
          event.preventDefault();
          openDetails();
          break;
        case 'l':
        case 'L':
          event.preventDefault();
          if (state.view === 'library') setView('home');
          else openLibrary();
          break;
        case 't':
        case 'T':
          event.preventDefault();
          if (state.view === 'appearance') setView('home');
          else openAppearance();
          break;
        case 's':
        case 'S':
          if (event.ctrlKey || event.metaKey) return;
          event.preventDefault();
          if (state.view === 'settings') setView('home');
          else openSettings();
          break;
        case '/':
          event.preventDefault();
          openLibrary({ search: true });
          break;
        case 'n':
        case 'N':
          event.preventDefault();
          openPopover('notif');
          break;
        case 'm':
        case 'M':
          event.preventDefault();
          setSound(!state.settings.sound);
          break;
        case 'f':
        case 'F':
          event.preventDefault();
          toggleFullscreen();
          break;
        default:
          break;
      }
    });
  }

  function openFirstLibraryResult() {
    const first = els.libGrid.querySelector('.lib-card');
    if (first) first.click();
    else toast('没有匹配的游戏');
  }

  /* ============================================================
     GAMEPAD ADAPTER
     The pad module owns polling and layout; this adapter maps its
     abstract actions to whatever surface is currently in front.
     ============================================================ */

  function padScope() {
    if (state.overlay === 'sleep') return 'sleep';
    if (state.overlay === 'launch') return 'launch';
    if (state.overlay === 'editor') return 'editor';
    if (state.overlay === 'import') return 'import';
    if (state.overlay === 'scanner') return 'scanner';
    if (state.view === 'appearance') return 'appearance';
    if (state.view === 'settings') return 'settings';
    if (state.view === 'library') return 'library';
    if (state.overlay === 'details') return 'details';
    if (els.notifPanel.classList.contains('is-open')) return 'notifications';
    if (els.profileMenu.classList.contains('is-open')) return 'profile';
    return 'home';
  }

  function padDialogOpen() { return !!document.querySelector('.dialog-overlay.is-open'); }
  function padPickerOpen() { return !!document.querySelector('.picker-overlay.is-open'); }

  /** The focus surface under the pad: dialog > picker > overlay > current view. */
  function padSurface() {
    const dialog = document.querySelector('.dialog-overlay.is-open');
    if (dialog) return dialog;
    const picker = document.querySelector('.picker-overlay.is-open');
    if (picker) return picker;
    if (state.overlay === 'details') return $('.detail-modal', els.detailsOverlay) || els.detailsOverlay;
    if (state.overlay === 'editor') return $('.editor-shell', els.editorOverlay) || els.editorOverlay;
    if (state.overlay === 'import') return $('.import-shell', els.importOverlay) || els.importOverlay;
    if (state.overlay === 'scanner') return $('.scanner-shell', els.scannerOverlay) || els.scannerOverlay;
    if (els.notifPanel.classList.contains('is-open')) return els.notifPanel;
    if (els.profileMenu.classList.contains('is-open')) return els.profileMenu;
    if (state.view === 'settings') return $('#settingsView .settings-options') || $('#settingsView');
    if (state.view === 'appearance') return els.appearanceOptions || els.appearanceOverlay;
    if (state.view === 'library') return $('.lib-shell', els.libraryOverlay) || els.libraryOverlay;
    return els.homeView;
  }

  function padFocusableList() {
    const surface = padSurface();
    if (!surface) return [];
    const selector = 'button:not([disabled]), a[href], select:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.from(surface.querySelectorAll(selector)).filter((element) => {
      if (element.hasAttribute('data-pad-skip')) return false;
      if (element.closest('[hidden], [aria-hidden="true"]')) return false;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const style = getComputedStyle(element);
      return style.visibility !== 'hidden' && style.display !== 'none';
    });
  }

  let padFocused = null;

  function padSetFocus(element) {
    if (!element) return;
    if (padFocused && padFocused !== element) padFocused.classList.remove('is-pad-focus');
    padFocused = element;
    element.classList.add('is-pad-focus');
    if (window.NovaFocus && window.NovaFocus.setModality) window.NovaFocus.setModality('gamepad');
    try { element.focus({ preventScroll: true }); } catch (error) {}
    try { element.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (error) {}
  }

  function padEnsureFocus() {
    const list = padFocusableList();
    if (!list.length) { padFocused = null; return null; }
    const active = document.activeElement;
    if (active && list.includes(active)) padFocused = active;
    if (!padFocused || !list.includes(padFocused)) padSetFocus(list[0]);
    return padFocused;
  }

  function padMoveFocus(dx, dy) {
    const list = padFocusableList();
    if (!list.length) return;
    const active = padEnsureFocus();
    if (!active) return;
    // Linear DOM order: the settings board is two columns, so geometric
    // navigation skipped whole groups. Reading order guarantees every option
    // is reachable and matches what the player sees in the tab order.
    const index = Math.max(0, list.indexOf(active));
    const dir = (dx + dy) >= 0 ? 1 : -1;
    const next = list[(index + dir + list.length) % list.length];
    padSetFocus(next);
    audio.move(dir);
  }

  function padActivate() {
    const element = padEnsureFocus();
    if (!element) return;
    if (element.tagName === 'SELECT') {
      if (element.options.length) {
        element.selectedIndex = (element.selectedIndex + 1) % element.options.length;
        element.dispatchEvent(new Event('change', { bubbles: true }));
        audio.select();
      }
      return;
    }
    if (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA') {
      try { element.focus(); element.select(); } catch (error) {}
      toast('手柄模式下请用键盘输入', 'keyboard');
      return;
    }
    element.click();
  }

  function padHintsFor(scope) {
    if (padDialogOpen()) return [['a', '确认'], ['b', '取消'], ['←→', '选择']];
    if (padPickerOpen()) return [['a', '选择'], ['b', '取消'], ['↑↓', '移动']];
    const hints = {
      home: [['a', '启动'], ['y', '详情'], ['x', '收藏'], ['lb/rb', '换游戏'], ['menu', '游戏库'], ['view', '通知'], ['ls', '外观'], ['rs', '设置']],
      details: [['a', '选择'], ['b', '返回'], ['x', '收藏'], ['y', '管理'], ['←→↑↓', '移动']],
      library: [['a', '打开'], ['b', '返回'], ['←→↑↓', '移动']],
      appearance: [['a', '选择'], ['b', '返回'], ['←→↑↓', '移动'], ['lb/rb', '换游戏'], ['y', '重排字标']],
      settings: [['a', '选择'], ['b', '返回'], ['←→↑↓', '移动'], ['lb/rb', '翻页']],
      launch: [['b', '返回']],
      editor: [['a', '选择'], ['b', '关闭'], ['←→↑↓', '移动']],
      scanner: [['a', '选择'], ['b', '关闭'], ['←→↑↓', '移动']],
      sleep: [['a', '唤醒']],
      notifications: [['a', '选择'], ['b', '关闭'], ['↑↓', '移动']],
      profile: [['a', '选择'], ['b', '关闭'], ['↑↓', '移动']]
    };
    return hints[scope] || hints.home;
  }

  function refreshPadHints() {
    try {
      if (!window.NovaPad || !window.NovaPad.connected) return;
      window.NovaPad.hints(padHintsFor(padScope()));
      padEnsureFocus();
    } catch (error) {
      // Controller UI must never interrupt launch or navigation.
    }
  }

  function moveLibraryPadFocus(delta) {
    const cards = $$('.lib-card', els.libGrid);
    if (!cards.length) return;
    state.libPadIndex = (state.libPadIndex + delta + cards.length) % cards.length;
    const card = cards[state.libPadIndex];
    audio.move(delta);
    try {
      card.focus({ preventScroll: false });
      card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch (error) {}
  }

  function openLibraryCardByIndex(delta) {
    const cards = $$('.lib-card', els.libGrid);
    if (!cards.length) return;
    const focused = document.activeElement instanceof Element ? document.activeElement.closest('.lib-card') : null;
    const current = focused ? cards.indexOf(focused) : state.libPadIndex;
    state.libPadIndex = (current + delta + cards.length) % cards.length;
    const card = cards[state.libPadIndex];
    if (card) {
      try { card.focus({ preventScroll: false }); card.scrollIntoView({ block: 'nearest' }); } catch (error) {}
    }
  }

  const PAD_FOCUS_SCOPES = new Set(['settings', 'appearance', 'library', 'details', 'editor', 'scanner', 'notifications', 'profile']);

  function padVertical(delta) {
    const scope = padScope();
    if (padDialogOpen() || padPickerOpen() || PAD_FOCUS_SCOPES.has(scope)) {
      padMoveFocus(0, delta);
    }
  }

  function padPage(dir) {
    const scope = padScope();
    if (scope === 'home') { selectGame(state.index + dir, { sound: true, scroll: true }); return; }
    if (scope === 'appearance') {
      selectGame(state.index + dir, { sound: true, animate: true });
      return;
    }
    const scroller = document.querySelector('.picker-overlay.is-open .picker-list')
      || document.querySelector('.dialog-overlay.is-open .dialog-card')
      || padSurface();
    if (scroller && scroller.scrollBy) {
      scroller.scrollBy({ top: dir * 240, behavior: state.settings.reduceMotion ? 'auto' : 'smooth' });
    }
  }

/* ============================================================
   APP PART 27 · immersive —— 沉稳模式双焦点行导航（键盘与手柄共用）+ 长按强杀 FORCE KILL
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     IMMERSIVE NAV · two focus rows, pad and keyboard share them
     ------------------------------------------------------------
     The fullscreen home is a console surface: the action cluster
     and the icon strip are the only two places focus can be, and
     ↑/↓ moves between them while ←/→ walks inside one. In the strip
     ←/→ keeps its old meaning (switch game), because that is what a
     player already expects from the windowed page.
     ============================================================ */

  const IMMERSIVE_ACTIONS = ['.hero-inner #playBtn', '.hero-inner #detailBtn',
    '.hero-inner #homeEngineBtn', '.hero-inner #homeScaleRow'];

  /* The immersive page belongs to 沉稳模式, not to fullscreen. Fullscreen is a
     window state the player may want on its own (just a bigger view of the
     normal page); binding the layout to it replaced that page with a second
     design nobody asked for. */
  function immersiveHome() {
    return state.view === 'home' && state.settings.calm &&
      !state.overlay && !state.manageOpen && !state.menuOpen &&
      !document.querySelector('.dialog-overlay.is-open') &&
      !document.querySelector('.picker-overlay.is-open');
  }

  function immersiveActionEls() {
    const root = els.homeView || document;
    return IMMERSIVE_ACTIONS
      .map((sel) => root.querySelector(sel))
      .filter((el) => el && el.offsetParent !== null && !el.disabled);
  }

  function immersiveTileEls() {
    const root = els.homeView || document;
    return Array.from(root.querySelectorAll('.rail .tile')).filter((el) => el.offsetParent !== null);
  }

  let immersiveRingEl = null;

  /** Draw the pad ring on whatever we just moved to, without pretending
      the input device changed. */
  function immersiveRing(el) {
    if (immersiveRingEl && immersiveRingEl !== el) immersiveRingEl.classList.remove('is-pad-focus');
    immersiveRingEl = el;
    if (!el) return;
    el.classList.add('is-pad-focus');
    try { el.focus({ preventScroll: true }); } catch (error) {}
    try { el.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (error) {}
  }

  function immersiveStep(dx, dy) {
    if (!immersiveHome()) return false;
    const actions = immersiveActionEls();
    const tiles = immersiveTileEls();
    const active = document.activeElement;
    const inActions = !!(active && active.closest && active.closest('.hero-inner'));
    const inStrip = !!(active && active.closest && active.closest('.rail'));

    // ↓ from the actions (or from nowhere) lands on the strip.
    if (dy > 0) {
      if (inActions || !inStrip) {
        const target = tiles.find((t) => t.classList.contains('is-active')) || tiles[0];
        if (target) { immersiveRing(target); audio.move(1); return true; }
        return false;
      }
      return false;
    }
    // ↑ from the strip goes back to the actions, to the primary button.
    if (dy < 0) {
      if (inStrip) {
        const target = actions[0] || actions[actions.length - 1];
        if (target) { immersiveRing(target); audio.move(-1); return true; }
        return false;
      }
      return false;
    }
    // ←/→ inside the actions wraps; inside the strip it switches games.
    if (inActions) {
      const index = actions.indexOf(active);
      if (index === -1) { immersiveRing(actions[0]); return true; }
      const next = actions[(index + dx + actions.length) % actions.length];
      immersiveRing(next);
      audio.move(dx);
      return true;
    }
    if (inStrip) {
      selectGame(state.index + dx, { sound: true, scroll: true });
      const tile = immersiveTileEls().find((t) => t.classList.contains('is-active'));
      if (tile) immersiveRing(tile);
      return true;
    }
    // Nothing focused yet: first arrow press puts the ring on the primary
    // action instead of silently switching games.
    if (actions.length) { immersiveRing(actions[0]); return true; }
    return false;
  }

  function immersiveActivate() {
    if (!immersiveHome()) return false;
    const active = document.activeElement;
    if (!active || !active.closest || !active.closest('.hero-inner, .rail')) return false;
    if (active.tagName === 'BUTTON' || active.getAttribute('role') === 'checkbox') {
      active.click();
      return true;
    }
    return false;
  }

  const padApp = {
    nav(delta) {
      const scope = padScope();
      if (padDialogOpen() || padPickerOpen() || PAD_FOCUS_SCOPES.has(scope)) { padMoveFocus(delta, 0); return; }
      if (scope === 'home' && immersiveStep(delta, 0)) return;
      if (scope === 'home') selectGame(state.index + delta, { sound: true, scroll: true });
    },
    navVertical(delta) {
      if (padScope() === 'home' && immersiveStep(0, delta)) return;
      padVertical(delta);
    },
    confirm() {
      const scope = padScope();
      if (padDialogOpen() || padPickerOpen() || PAD_FOCUS_SCOPES.has(scope)) { padActivate(); return; }
      if (scope === 'home' && immersiveActivate()) { audio.select(); return; }
      if (scope === 'sleep') { exitSleep(); return; }
      if (scope === 'launch') { return; }
      handlePrimary();
    },
    back() {
      if (padDialogOpen()) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return;
      }
      if (padPickerOpen()) {
        const close = document.getElementById('pickerClose');
        if (close) close.click();
        return;
      }
      const scope = padScope();
      if (scope === 'sleep') { exitSleep(); return; }
      if (scope === 'launch') { closeLaunch(); return; }
      if (scope === 'editor') { closeEditor(); return; }
      if (scope === 'scanner') { closeScanner(); return; }
      if (scope === 'appearance') { closeAppearance(); return; }
      if (scope === 'settings') { closeSettings(); return; }
      if (scope === 'details') {
        if (state.manageOpen) closeManage();
        else closeDetails();
        return;
      }
      if (scope === 'library') { closeLibrary(); return; }
      closePopovers();
    },
    favorite() {
      const scope = padScope();
      if (scope === 'home' || scope === 'details' || scope === 'library') toggleFavorite(currentGame());
    },
    manage() {
      const scope = padScope();
      if (scope === 'appearance') { shuffleTypeDirection(); return; }
      if (scope === 'details') {
        if (state.manageOpen) closeManage();
        else openManage();
      }
    },
    library() {
      const scope = padScope();
      if (scope === 'home') openLibrary();
      else if (scope === 'library') closeLibrary();
    },
    appearance() {
      const scope = padScope();
      if (scope === 'home') openAppearance();
      else if (scope === 'appearance') closeAppearance();
    },
    notifications() {
      const scope = padScope();
      if (scope === 'home') openPopover('notif');
      else if (scope === 'notifications') closePopovers();
    },
    settings() {
      if (state.overlay) return;
      if (state.view === 'settings') closeSettings();
      else openSettings();
    },
    pageUp() { padPage(-1); },
    pageDown() { padPage(1); },
    padConnected(layout, id) {
      audio.select();
      toast(`${layout === 'playstation' ? 'PlayStation' : 'Xbox'} 手柄已连接 · 方向键移动 / ${layout === 'playstation' ? '✕' : 'A'} 选择`, 'gamepad');
      if (window.NovaFocus && window.NovaFocus.refresh) window.NovaFocus.refresh();
      padEnsureFocus();
      refreshPadHints();
    },
    padDisconnected() {
      toast('手柄已断开 · 可使用键盘', 'gamepad');
    }
  };

  function syncInputStatus(label) {
    if (els.profileStatus) els.profileStatus.textContent = label ? `${label} 已连接` : '本地游戏库';
  }

  function startGamepad() {
    if (!window.NovaPad) return;
    window.NovaPad.start(padApp, els.inputStatus);
  }

  /* ============================================================
     FORCE KILL · long-press the running button (developer mode)
     ============================================================ */

  const FORCE_KILL_MS = 3000;

  function canForceKill(game) {
    // Administrator mode: the launcher runs elevated, so the kill can reach
    // any game process — Task Manager style. No developer flag involved.
    const session = game && state.running.get(game.id);
    return !!session && !session.observed && state.elevated;
  }

  function ensureHoldCover(button) {
    let cover = button.querySelector('.btn-hold-cover');
    if (!cover) {
      cover = document.createElement('span');
      cover.className = 'btn-hold-cover';
      button.appendChild(cover);
    }
    return cover;
  }

  function cancelForceHold(button) {
    if (!state.forceKill.active) return;
    state.forceKill.active = false;
    cancelAnimationFrame(state.forceKill.raf);
    button.classList.remove('is-holding');
    button.style.removeProperty('--hold-p');
  }

  function beginForceHold(button, game) {
    ensureHoldCover(button);
    const start = performance.now();
    state.forceKill.active = true;
    button.classList.add('is-holding');
    button.style.setProperty('--hold-p', '0');
    const step = (now) => {
      if (!state.forceKill.active) return;
      const pct = Math.min(1, (now - start) / FORCE_KILL_MS);
      // The theme's sweep layer starts fully in and retreats backwards;
      // the CSS drives both the layer position and the label ink off this
      // one variable.
      button.style.setProperty('--hold-p', pct.toFixed(4));
      if (pct >= 1) {
        state.forceKill.active = false;
        button.classList.remove('is-holding');
        button.style.removeProperty('--hold-p');
        // Swallow the click this release will produce: the hold already ran
        // its action, the manage panel should not open on top of it.
        state.forceKill.suppressClick = true;
        forceStopGame(game);
        return;
      }
      state.forceKill.raf = requestAnimationFrame(step);
    };
    state.forceKill.raf = requestAnimationFrame(step);
  }

  async function forceStopGame(game) {
    toast(`正在强制结束《${shortName(game)}》…`, 'stop');
    const result = await call('stop', { id: game.id });
    if (!result || !result.ok) {
      toast(result?.error || '强制结束失败', 'alert');
    }
  }

  function bindForceKill() {
    const button = els.playBtn;
    if (!button || button.dataset.forceKillBound) return;
    button.dataset.forceKillBound = '1';
    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      const game = currentGame();
      if (!canForceKill(game)) return;
      beginForceHold(button, game);
    });
    for (const type of ['pointerup', 'pointerleave', 'pointercancel']) {
      button.addEventListener(type, () => cancelForceHold(button));
    }
  }

/* ============================================================
   APP PART 28 · events —— 主按钮 PRIMARY ACTION + 全部事件委托 EVENTS
   这是 src/app/ 分片之一：由 tools/build-app.js 按文件名序拼回 src/app.js。
   所有分片共享同一个 IIFE 闭包（跨分片直接引用函数与 state）。
   改代码请改分片，改完运行 node tools/build-app.js；直接编辑 app.js 会被覆盖。
   ============================================================ */

  /* ============================================================
     PRIMARY ACTION
     ============================================================ */

  async function handlePrimary() {
    if (state.forceKill.suppressClick) {
      // The click that follows a completed force-kill hold must not also
      // open the manage panel.
      state.forceKill.suppressClick = false;
      return;
    }
    const game = stageGame();
    if (!game) {
      openScanner();
      return;
    }
    if (state.running.get(game.id)?.observed) {
      if (state.overlay !== 'details') openDetails();
      toast('游戏正在运行，已开始计时', 'gamepad');
      return;
    }
    if (state.running.has(game.id)) {
      openDetails();
      setTimeout(openManage, 200);
      toast('游戏正在运行 · 可在管理面板中结束进程', 'gamepad');
      return;
    }
    if (!game.exists && !launcherOnly(game)) {
      toast('找不到游戏程序，请在管理面板中重新指定', 'alert');
      openDetails();
      setTimeout(openManage, 180);
      return;
    }
    if (state.overlay === 'details') closeDetails({ focus: false, sound: false });
    launchGame(game);
  }

  /* ============================================================
     EVENTS
     ============================================================ */

  function bindEvents() {
    bindEditorFraming();
    bindAppearanceFraming();

    /* window chrome */
    const dragZone = () => {
      document.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        if (event.clientY > 34) return;
        if (event.target.closest('button, a, input, textarea, select, [tabindex]')) return;
        call('beginDrag');
      });
      document.addEventListener('dblclick', async (event) => {
        if (event.clientY > 34) return;
        if (event.target.closest('button, a, input, textarea, select, [tabindex]')) return;
        await call('toggleMaximizeWindow');
        const result = await call('fullscreenState');
        if (result) applyFullscreenState(!!result.fullscreen);
      });
    };
    dragZone();

    // Hidden developer switch: test entries stay in the library file but are
    // filtered out of the normal UI. Ctrl+Shift+D shows them again.
    document.addEventListener('keydown', (event) => {
      if (!event.ctrlKey || !event.shiftKey || String(event.key).toLowerCase() !== 'd') return;
      event.preventDefault();
      const next = !state.developerMode;
      call('saveSettings', { developerMode: next }).then(() => {
        if (state.developerModeEnv && !next) {
          toast('NOVA_DEV=1 已强制开启开发者模式', 'spark');
        } else {
          toast(next ? '开发者模式已开启 · 正在重新载入' : '开发者模式已关闭 · 正在重新载入', 'check');
        }
        setTimeout(() => location.reload(), 650);
      });
    }, true);

    els.minBtn.addEventListener('click', () => call('minimizeWindow'));
    els.maxBtn.addEventListener('click', async () => {
      await call('toggleMaximizeWindow');
      const result = await call('fullscreenState');
      if (result) applyFullscreenState(!!result.fullscreen);
    });
    els.closeBtn.addEventListener('click', () => call('closeWindow'));
    call('windowState').then((result) => { if (result) syncMaxButton(!!result.maximized); });

    els.playBtn.addEventListener('click', handlePrimary);
    bindForceKill();
    els.detailPlay.addEventListener('click', handlePrimary);
    els.detailBtn.addEventListener('click', openDetails);
    if (els.homeEngineBtn) els.homeEngineBtn.addEventListener('click', openEngineDialog);
    if (els.engineScaleRow) els.engineScaleRow.addEventListener('click', toggleGameScale);
    if (els.homeScaleRow) els.homeScaleRow.addEventListener('click', toggleGameScale);
    els.questCard.addEventListener('click', openDetails);
    els.detailsClose.addEventListener('click', () => closeDetails());
    els.detailsOverlay.addEventListener('pointerdown', (event) => {
      if (event.target === els.detailsOverlay) closeDetails();
    });

    els.detailFav.addEventListener('click', () => toggleFavorite(currentGame()));
    if (els.detailScaleRow) els.detailScaleRow.addEventListener('click', toggleGameScale);
    if (els.manageHiddenRow) els.manageHiddenRow.addEventListener('click', toggleManageHidden);
    els.detailManage.addEventListener('click', () => {
      if (state.manageOpen) closeManage();
      else openManage();
    });
    els.manageClose.addEventListener('click', () => closeManage());
    if (els.manageToggle) {
      els.manageToggle.addEventListener('click', () => {
        audio.toggle();
        setManageBodyCollapsed(!state.manageCollapsed);
      });
    }
    els.manageDoneBtn.addEventListener('click', () => closeManage());
    els.removeGameBtn.addEventListener('click', handleRemoveGame);
    els.editRow.addEventListener('click', () => {
      const game = currentGame();
      if (!game) return;
      closeDetails({ focus: false, sound: false });
      openEditor(game);
    });
    els.resetArtRow.addEventListener('click', resetArtwork);
    if (els.refreshArtRow) els.refreshArtRow.addEventListener('click', refreshSteamArtwork);
    if (els.manageSteamModes) {
      els.manageSteamModes.addEventListener('click', (event) => {
        const button = event.target.closest('.steam-mode');
        if (!button || button.disabled) return;
        setLaunchMode(button.dataset.mode);
      });
    }
    els.revealBtn.addEventListener('click', () => {
      const game = currentGame();
      if (game) call('revealGame', { id: game.id });
    });

    // The launch surface is deliberately click-proof: a stray click (including
    // the one that opened it) must not cancel a launch. Esc is the only exit.
    els.sleepOverlay.addEventListener('pointerdown', exitSleep);

    els.libBack.addEventListener('click', () => closeLibrary());
    els.libSearch.addEventListener('input', () => {
      state.libQuery = els.libSearch.value;
      renderLibrary();
    });
    els.libFilters.addEventListener('click', (event) => {
      const button = event.target.closest('.filter');
      if (!button) return;
      state.libFilter = button.dataset.filter;
      state.libPadIndex = 0;
      renderLibrary();
      audio.toggle();
    });
    if (els.libGenre) els.libGenre.addEventListener('change', () => {
      state.libGenre = els.libGenre.value || '';
      state.libPadIndex = 0;
      renderLibrary();
      audio.toggle();
    });
    const favouriteActivate = (event) => {
      const fav = event.target.closest('.lib-fav');
      if (!fav) return false;
      // The heart sits inside the card <button>: without this the browser
      // also runs the button's activation for the same click — a synthetic
      // click at the button — and the detail view opened on every toggle.
      event.preventDefault();
      toggleFavorite(findGame(fav.dataset.fav));
      return true;
    };
    els.libGrid.addEventListener('keydown', (event) => {
      // The heart is a span[role=button]: Enter / Space activate it the way
      // they would a real button.
      if (event.key !== 'Enter' && event.key !== ' ') return;
      if (favouriteActivate(event)) event.preventDefault();
    });
    els.libGrid.addEventListener('click', (event) => {
      if (favouriteActivate(event)) return;
      const card = event.target.closest('.lib-card');
      if (!card) return;
      closeLibrary({ focus: false, sound: false });
      chooseGameById(card.dataset.game);
      setTimeout(() => {
        try { els.playBtn.focus({ preventScroll: true }); } catch (error) {}
      }, 120);
    });
    els.clearFilters.addEventListener('click', () => {
      if (!state.games.length) {
        openScanner();
        return;
      }
      if (state.libEmptyAction === 'show-hidden') {
        // The search did match something — it is all hidden. Clearing the
        // query into another empty grid would look like a no-op, so jump to
        // the only tab that can show those games.
        state.libFilter = 'hidden';
        state.libQuery = '';
        state.libGenre = '';
        els.libSearch.value = '';
        state.libPadIndex = 0;
        renderLibrary();
        audio.select();
        return;
      }
      state.libFilter = 'all';
      state.libQuery = '';
      state.libGenre = '';
      els.libSearch.value = '';
      state.libPadIndex = 0;
      renderLibrary();
      audio.select();
    });
    els.libAdd.addEventListener('click', () => openImport());

    $$('.nav-btn').forEach((button) => {
      button.addEventListener('click', () => {
        if (state.overlay) return;
        const view = button.dataset.nav;
        if (view === 'library') openLibrary();
        else if (view === 'appearance') openAppearance();
        else if (view === 'settings') openSettings();
        else setView('home');
      });
    });

    if (els.layoutBtn) {
      els.layoutBtn.addEventListener('click', () => {
        audio.select();
        toggleLayout();
      });
    }

    els.allBtn.addEventListener('click', () => openLibrary());
    els.searchBtn.addEventListener('click', () => openLibrary({ search: true }));
    if (els.shotBtn) els.shotBtn.addEventListener('click', () => openShareDialog());
    if (els.shareClose) els.shareClose.addEventListener('click', () => closeShareDialog());
    if (els.shareChoices) {
      els.shareChoices.addEventListener('click', (event) => {
        const button = event.target.closest('.share-choice');
        if (button) chooseShareVariant(button.dataset.variant);
      });
    }
    if (els.shareExport) els.shareExport.addEventListener('click', () => exportShareCard());
    if (els.shareFraming) {
      // Pressing an arrow steps once and then keeps going. The hold is what
      // the control is for — one tap is a nudge, holding is how you walk the
      // picture all the way across.
      let pointerHandled = null;
      els.shareFraming.addEventListener('pointerdown', (event) => {
        const button = event.target.closest('button[data-frame]');
        if (!button || event.button !== 0 || button.disabled) return;
        pointerHandled = { button, at: performance.now() };
        beginShareFrameHold(button, button.dataset.frame);
      });
      els.shareFraming.addEventListener('click', (event) => {
        const button = event.target.closest('button[data-frame]');
        if (!button || button.disabled) return;
        // A pointer press already stepped on pointerdown; only keyboard
        // activation (Enter / Space) lands here without one.
        if (pointerHandled && pointerHandled.button === button
          && performance.now() - pointerHandled.at < 900) return;
        stepShareFraming(button.dataset.frame);
      });
      ['pointerup', 'pointercancel'].forEach((type) => {
        window.addEventListener(type, () => stopShareFrameHold());
      });
      window.addEventListener('blur', () => stopShareFrameHold({ silent: true }));
    }
    if (els.shareMount) {
      // The card itself is the fastest framing control: press and drag the
      // cover, scroll to zoom, double-click to go back to the hero crop.
      els.shareMount.addEventListener('pointerdown', (event) => {
        if (state.overlay !== 'share') return;
        beginShareDrag(event);
      });
      els.shareMount.addEventListener('pointermove', (event) => moveShareDrag(event));
      els.shareMount.addEventListener('pointerup', (event) => endShareDrag(event));
      els.shareMount.addEventListener('pointercancel', (event) => endShareDrag(event));
      els.shareMount.addEventListener('wheel', (event) => {
        if (state.overlay !== 'share' || !shareFraming) return;
        event.preventDefault();
        const step = event.deltaMode === 1 ? .12 : .06;
        zoomShareFraming(event.deltaY > 0 ? -step : step);
      }, { passive: false });
      els.shareMount.addEventListener('dblclick', () => {
        if (state.overlay !== 'share') return;
        if (performance.now() - shareDragEndedAt < 320) return;
        stepShareFraming('reset');
      });
    }
    document.addEventListener('keydown', (event) => {
      if (event.defaultPrevented) return;
      handleShareKeydown(event);
    });
    if (els.toastAction) {
      els.toastAction.addEventListener('click', () => {
        const action = toastAction;
        toastAction = null;
        hideToast();
        if (action && typeof action.run === 'function') action.run();
      });
    }
    if (els.shareTint) els.shareTint.addEventListener('click', () => toggleShareTint());
    if (els.shareLongPage) {
      els.shareLongPage.addEventListener('click', () => {
        closeShareDialog();
        // The page export has its own overlay guard; it runs on the next
        // frame so the dialog is already gone when the layout is released.
        requestAnimationFrame(() => exportScreenshot());
      });
    }
    if (els.shareOverlay) {
      els.shareOverlay.addEventListener('pointerdown', (event) => {
        if (event.target === els.shareOverlay) closeShareDialog();
      });
    }
    window.addEventListener('resize', () => {
      if (state.overlay === 'share') fitSharePreview();
    });
    els.addBtn.addEventListener('click', () => openImport());
    els.railAddCard.addEventListener('click', () => openImport());
    els.brandBtn.addEventListener('click', () => {
      if (state.overlay) return;
      selectGame(0, { sound: true, scroll: true });
      setView('home');
    });

    els.notifBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      openPopover('notif');
    });
    els.profileBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      openPopover('profile');
    });
    els.markReadBtn.addEventListener('click', () => {
      notices.forEach((notice) => { notice.unread = false; });
      renderNotifications();
      audio.select();
      toast('所有通知已标记为已读');
    });
    els.notifList.addEventListener('click', (event) => {
      const item = event.target.closest('.notif-item');
      if (!item) return;
      const notice = notices[Number(item.dataset.notice)];
      if (!notice) return;
      notice.unread = false;
      renderNotifications();
      closePopovers();
      audio.select();
      if (notice.gameId && findGame(notice.gameId)) {
        chooseGameById(notice.gameId);
        setView('home');
        toast(`已切换至《${findGame(notice.gameId).zh || findGame(notice.gameId).name}》`);
      } else if (notice.action === 'update') {
        //「检测到新版本」点开就落到版本那一块，不用玩家自己在设置里翻。
        openSettings();
        requestAnimationFrame(() => revealUpdateBlock());
      }
    });

    els.appearanceRow.addEventListener('click', openAppearance);
    els.soundRow.addEventListener('click', () => setSound(!state.settings.sound));
    els.fullscreenRow.addEventListener('click', () => toggleFullscreen(true));
    els.sleepRow.addEventListener('click', enterSleep);
    els.quitRow.addEventListener('click', async () => {
      const quit = await window.NovaOverlays.dialog({
        title: '退出 GUGUOVA？',
        text: '游戏进程不会被关闭。',
        icon: 'power',
        tone: 'warning',
        actions: [
          { label: '退出', value: true, style: 'danger', icon: 'close' },
          { label: '取消', value: false }
        ]
      });
      if (quit) call('quitNow');
    });
    els.dataFolderBtn.addEventListener('click', () => { audio.select(); call('openDataFolder'); });
    els.dataFolderBtn.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        audio.select();
        call('openDataFolder');
      }
    });

    if (els.appearanceClose) {
      els.appearanceClose.addEventListener('click', () => closeAppearance());
    }
    els.appearanceOverlay.addEventListener('pointerdown', (event) => {
      if (event.target === els.appearanceOverlay) closeAppearance();
    });
    els.styleChoices.addEventListener('click', (event) => {
      const button = event.target.closest('.style-choice');
      if (!button) return;
      setStyleMode(button.dataset.style, { silent: true });
    });
    els.typeShuffleBtn.addEventListener('click', shuffleTypeDirection);
    els.appearanceOptions.addEventListener('scroll', updateAppearanceScrollState, { passive: true });
    els.appearanceSwitcher.addEventListener('click', (event) => {
      const chip = event.target.closest('.game-chip');
      if (!chip) return;
      selectGame(Number(chip.dataset.index), { sound: true, animate: true });
    });
    els.appearanceSoundRow.addEventListener('click', () => setSound(!state.settings.sound, false));
    els.appearanceMotionRow.addEventListener('click', () => setReduceMotion(!state.settings.reduceMotion, false));
    els.appearanceCalmRow.addEventListener('click', () => setCalm(!state.settings.calm, false));
    els.calmRow.addEventListener('click', () => setCalm(!state.settings.calm));
    els.appearanceFullscreenRow.addEventListener('click', () => toggleFullscreen(false, true));
    els.fullscreenPill.addEventListener('click', () => toggleFullscreen());

    // Auto-hide the fullscreen exit pill while the pointer is still.
    document.addEventListener('pointermove', () => {
      if (!state.fullscreen) return;
      document.documentElement.classList.remove('idle');
      scheduleFullscreenIdle();
    }, { passive: true });
    els.openDataRow.addEventListener('click', () => { audio.select(); call('openDataFolder'); });

    /* editor */
    els.editorClose.addEventListener('click', () => closeEditor());
    els.editorCancel.addEventListener('click', () => closeEditor());
    els.editorOverlay.addEventListener('pointerdown', (event) => {
      if (event.target === els.editorOverlay) closeEditor();
    });
    els.editorSave.addEventListener('click', saveEditor);
    els.editorDelete.addEventListener('click', () => {
      if (state.overlay === 'editor' && state.editorId) removeGameFromLibrary(state.editorId);
    });
    els.fPickExe.addEventListener('click', async () => {
      const path = await window.NovaOverlays.pickerOpen({ filter: 'exe' });
      if (path) await adoptExecutable(path);
    });
    els.fPickLauncher.addEventListener('click', async () => {
      const path = await window.NovaOverlays.pickerOpen({ filter: 'exe' });
      if (path) els.fLauncher.value = path;
    });
    els.fPickExe2.addEventListener('click', async () => {
      const path = await window.NovaOverlays.pickerOpen({ filter: 'exe' });
      if (path) els.fExe2.value = path;
    });

    /* genre combo · 可输可选：input keeps free typing, the chevron lists the
       types already present in the library. The popup reuses the themed
       --menu-* tokens so it reads like every other dropdown. */
    const genreCombo = $('#genreCombo');
    const genreMenu = document.createElement('div');
    genreMenu.className = 'nova-select-menu genre-menu';
    genreMenu.setAttribute('role', 'listbox');
    genreMenu.hidden = true;
    genreCombo.appendChild(genreMenu);
    const closeGenreMenu = () => { genreMenu.hidden = true; };
    const openGenreMenu = () => {
      const typed = els.fGenre.value.trim().toLowerCase();
      const options = libraryTypeOptions().filter((type) => !typed || type.toLowerCase().includes(typed));
      genreMenu.innerHTML = options.length
        ? options.map((type) => `<button type="button" class="nova-select-option" role="option">${esc(type)}</button>`).join('')
        : '<div class="genre-menu-empty">还没有可选择的类型 · 直接输入新类型</div>';
      genreMenu.hidden = false;
    };
    els.fGenrePick.addEventListener('click', (event) => {
      event.stopPropagation();
      if (genreMenu.hidden) openGenreMenu(); else closeGenreMenu();
    });
    genreMenu.addEventListener('click', (event) => {
      const option = event.target.closest('.nova-select-option');
      if (!option) return;
      els.fGenre.value = option.textContent.trim();
      closeGenreMenu();
      try { els.fGenre.focus({ preventScroll: true }); } catch (error) {}
    });
    els.fGenre.addEventListener('input', () => {
      if (!genreMenu.hidden) openGenreMenu();
    });
    document.addEventListener('pointerdown', (event) => {
      if (genreMenu.hidden) return;
      if (!genreCombo.contains(event.target)) closeGenreMenu();
    });
    els.fExe.addEventListener('change', () => {
      const value = els.fExe.value.trim();
      if (value) adoptExecutable(value, { quiet: true });
    });
    // One entry for every way a cover path enters the field: the picker, a
    // typed path + Enter, or the format dossier. The host thumbnails the file
    // and returns a data URL, so the preview updates the moment a path is
    // usable — not after a save round-trip.
    function previewImageFromPath(rawPath) {
      const path = cleanPath(rawPath);
      if (!path) {
        els.editorPreviewImg.classList.remove('is-loaded');
        els.editorPreviewImg.removeAttribute('src');
        els.editorPreviewHint.textContent = els.fExe.value
          ? '保存后从真实封面或程序图标生成'
          : '从可执行文件或图片生成封面';
        return;
      }
      els.fImage.value = path;
      call('readImagePreview', { path }).then((preview) => {
        if (preview && preview.ok) {
          els.editorPreviewImg.onload = () => els.editorPreviewImg.classList.add('is-loaded');
          els.editorPreviewImg.src = preview.url;
          els.editorPreviewHint.textContent = '拖动画面 / 滚轮缩放 · 保存后应用';
        } else {
          els.editorPreviewHint.textContent = (preview && preview.error) || '无法读取这张图片';
        }
      });
    }

    els.fPickImage.addEventListener('click', async () => {
      const path = await window.NovaOverlays.pickerOpen({ filter: 'image' });
      if (!path) return;
      previewImageFromPath(path);
    });
    // Typing / pasting a path and pressing Enter must behave exactly like the
    // picker — before this, the field only came alive through the picker and
    // a hand-typed path silently did nothing until save.
    els.fImage.addEventListener('change', () => previewImageFromPath(els.fImage.value));
    els.fImage.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        previewImageFromPath(els.fImage.value);
      }
    });

    /* format dossier */
    els.dossierImport.addEventListener('click', importDossier);
    els.dossierExport.addEventListener('click', exportDossier);
    els.dossierText.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        importDossier();
      }
    });
    [els.fName, els.fLogo].forEach((input) => input.addEventListener('input', syncEditorPreview));
    if (els.fTypeRecipe) els.fTypeRecipe.addEventListener('change', syncEditorPreview);

    /* import sheet */
    els.importClose.addEventListener('click', () => closeImport());
    els.importLater.addEventListener('click', () => {
      dismissFirstRun();
      closeImport();
      toast('随时可以从右上角的 + 添加游戏', 'info');
    });
    els.importOverlay.addEventListener('pointerdown', (event) => {
      if (event.target !== els.importOverlay) return;
      dismissFirstRun();
      closeImport();
    });
    els.importChoices.addEventListener('click', (event) => {
      const choice = event.target.closest('.import-choice');
      if (!choice) return;
      chooseImportMode(choice.dataset.mode);
    });
    els.importGo.addEventListener('click', advanceImport);

    /* scanner */
    els.scannerClose.addEventListener('click', () => closeScanner());
    els.scannerOverlay.addEventListener('pointerdown', (event) => {
      if (event.target === els.scannerOverlay) closeScanner();
    });
    els.scannerRescan.addEventListener('click', () => { scanSelection.clear(); startScan(); });
    els.scannerManual.addEventListener('click', () => {
      closeScanner({ focus: false, sound: false });
      openEditor();
    });
    els.scannerImport.addEventListener('click', importSelected);
    els.scanSelectAll.addEventListener('click', toggleScanAll);
    els.scannerSearch.addEventListener('input', () => {
      state.scanQuery = els.scannerSearch.value || '';
      if (state.scan) renderScanResults(state.scan, state.manifestScan);
    });
    els.scannerList.addEventListener('click', (event) => {
      const pick = event.target.closest('.scan-pick');
      if (pick) {
        toggleScanGroup(pick.dataset.pickGroup);
        return;
      }
      const row = event.target.closest('.scan-row');
      if (!row || row.disabled) return;
      toggleScanRow(row.dataset.scan);
      audio.select();
    });

    document.addEventListener('pointerdown', (event) => {
      if (event.target.closest('#notifPanel, #notifBtn, #profileMenu, #profileBtn')) return;
      closePopovers();
    }, true);

    els.rail.addEventListener('pointerover', (event) => {
      if (event.pointerType !== 'mouse' || state.overlay) return;
      const tile = event.target.closest('.tile');
      if (!tile) return;
      const index = Number(tile.dataset.index);
      if (index === state.index) return;
      clearTimeout(state.hoverTimer);
      state.hoverTimer = setTimeout(() => selectGame(index, { sound: false }), 140);
    });
    els.rail.addEventListener('pointerleave', () => clearTimeout(state.hoverTimer));
    els.rail.addEventListener('focusin', (event) => {
      const tile = event.target.closest('.tile');
      if (!tile) return;
      const index = Number(tile.dataset.index);
      if (index !== state.index) selectGame(index, { sound: false, scroll: true });
    });
    els.rail.addEventListener('click', (event) => {
      const tile = event.target.closest('.tile');
      if (!tile) return;
      clearTimeout(state.hoverTimer);
      selectGame(Number(tile.dataset.index), { sound: true, scroll: true });
    });
    els.rail.addEventListener('keydown', (event) => {
      if ((event.key === 'Enter' || event.key === ' ') && event.target.closest('.tile')) {
        event.preventDefault();
        event.stopPropagation();
        handlePrimary();
      }
    });
    els.rail.addEventListener('wheel', (event) => {
      if (state.overlay) return;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (Math.abs(delta) < 3) return;
      event.preventDefault();
      const now = performance.now();
      if (now < state.wheelLock) return;
      state.wheelLock = now + 260;
      selectGame(state.index + (delta > 0 ? 1 : -1), { sound: true, scroll: true });
    }, { passive: false });

    document.addEventListener('fullscreenchange', syncFullscreenLabels);
  }

  function initParallax() {
    if (state.settings.reduceMotion) return;
    if (state.system && state.system.tier !== 'full') return;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    let frame = null;
    let targetX = 0;
    let targetY = 0;
    window.addEventListener('pointermove', (event) => {
      if (state.overlay || state.settings.reduceMotion) return;
      targetX = (event.clientX / window.innerWidth - .5) * -14;
      targetY = (event.clientY / window.innerHeight - .5) * -8;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        els.sceneStack.style.transform = `translate3d(${targetX}px, ${targetY}px, 0) scale(1.02)`;
        frame = null;
      });
    });
  }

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
    state.settings = settingsFromBoot(boot);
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
      cover.src = `assets/startup/${art.id}.${art.jpeg === true ? 'jpg' : 'png'}`;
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
    applyAccent(stageGame());
    // Every game hidden is the same empty shelf as no game at all; the stage
    // helper also keeps a hidden entry off the hero (§1.41.5).
    renderHero(stageGame(), false);
    applyStyleModeUI();
    syncSoundUI();
    syncFullscreenLabels();
    renderNotifications();
    syncInputStatus(null);
    setNav('home');

    if (hasBridge) {
      call('fullscreenState').then((result) => {
        if (result) applyFullscreenState(!!result.fullscreen);
      });
    }

    if (stageGame()) setBackdrop(stageGame(), true);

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
