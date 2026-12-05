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

