/* ==========================================================================
   えだまめちゃんオンリー？？　ペンギンガチャ！
   Humboldt Gacha Engine (R / SR / SSR), Cutscene, Short SSR Fanfare & Stats
   ========================================================================== */

(() => {
  'use strict';

  // -------------------- Configuration --------------------
  const RATES = {
    NORMAL_SLOT: { SSR: 0.03, SR: 0.10, R: 0.87 }, // Slots 1-9
    TENTH_SLOT:  { SSR: 0.05, SR: 0.95, R: 0.00 }, // Slot 10: SR+ Guaranteed (SSR/SECRET chance UP!)
  };

  const CARDS = Array.isArray(window.PENGUIN_CARDS) ? window.PENGUIN_CARDS : [];
  const CARD_MAP = new Map(CARDS.map((c) => [c.id, c]));
  const isRainbowRarity = (r) => r === 'SSR' || r === 'SECRET';
  const POOL_BY_RARITY = {
    RAINBOW: CARDS.filter((c) => isRainbowRarity(c.rarity)),
    SECRET:  CARDS.filter((c) => c.rarity === 'SECRET'),
    SSR:     CARDS.filter((c) => c.rarity === 'SSR'),
    SR:      CARDS.filter((c) => c.rarity === 'SR'),
    R:       CARDS.filter((c) => c.rarity === 'R'),
  };

  // -------------------- Session State (persisted until game end) --------------------
  const state = {
    soundEnabled: true,
    totalPulls: 0,
    totalBatches: 0,
    rarityCounts: { SECRET: 0, SSR: 0, SR: 0, R: 0 },
    ownedCounts: {},
    history: [],
    currentBatch: [],
    isAnimating: false,
    skipRequested: false,
    pendingTimers: [],
    dexFilterRarity: 'ALL',
    dexFilterOwned: 'ALL',
    detailCardId: null,
    detailMode: 'card',
  };

  // -------------------- Web Audio API Synthesizer --------------------
  const AudioFX = (() => {
    let ctx = null;

    function ensureCtx() {
      if (!state.soundEnabled) return null;
      if (!ctx) {
        const AudioContextCls = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextCls) return null;
        ctx = new AudioContextCls();
      }
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return ctx;
    }

    function tone(freq, startOffset, duration, type = 'sine', peakGain = 0.12, endFreq = null) {
      const c = ensureCtx();
      if (!c) return;
      const t0 = c.currentTime + startOffset;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (endFreq !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + duration);
      }
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(peakGain, t0 + Math.min(0.02, duration * 0.22));
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(t0);
      osc.stop(t0 + duration + 0.03);
    }

    return {
      unlock() {
        ensureCtx();
      },
      click() {
        tone(760, 0, 0.07, 'triangle', 0.08, 1080);
      },
      summonStart() {
        tone(240, 0.0, 0.85, 'sine', 0.085, 480);
        tone(360, 0.10, 0.80, 'triangle', 0.065, 720);
        tone(523.25, 0.24, 0.65, 'sine', 0.055, 1046.5);
      },
      tierShift(tier) {
        if (tier === 'SR') {
          tone(587.33, 0.0, 0.18, 'triangle', 0.11);
          tone(880, 0.07, 0.26, 'sine', 0.12);
          tone(1174.66, 0.14, 0.34, 'triangle', 0.1);
        } else if (tier === 'SSR') {
          // Crisp short shimmer signal (~0.42s)
          tone(523.25, 0.00, 0.12, 'triangle', 0.11);
          tone(783.99, 0.08, 0.14, 'triangle', 0.12);
          tone(1046.5, 0.16, 0.28, 'sine', 0.13);
          tone(1567.98, 0.17, 0.28, 'triangle', 0.08);
        }
      },
      burst(tier) {
        const base = tier === 'SSR' ? 523.25 : tier === 'SR' ? 440 : 392;
        tone(base * 0.5, 0, 0.30, 'sawtooth', 0.05, base * 0.25);
        tone(base, 0.02, 0.34, 'triangle', 0.12, base * 2);
        tone(base * 1.5, 0.05, 0.40, 'sine', 0.1);
      },
      flip(rarity, stepIndex = 0) {
        if (rarity === 'R') {
          const pitch = 520 + (stepIndex % 5) * 35;
          tone(pitch, 0, 0.12, 'triangle', 0.075, pitch * 1.25);
        } else if (rarity === 'SR') {
          tone(659.25, 0, 0.16, 'triangle', 0.1);
          tone(987.77, 0.06, 0.24, 'sine', 0.11);
          tone(1318.51, 0.12, 0.30, 'triangle', 0.09);
        } else if (rarity === 'SSR' || rarity === 'SECRET') {
          // Short, punchy brass-chime fanfare ("Ta-Ta-Ta-TAAAN!" ~0.60s)
          tone(523.25, 0.00, 0.09, 'sawtooth', 0.065); // C5
          tone(523.25, 0.00, 0.10, 'triangle', 0.09);
          tone(659.25, 0.095, 0.09, 'sawtooth', 0.065); // E5
          tone(659.25, 0.095, 0.10, 'triangle', 0.09);
          tone(783.99, 0.19, 0.09, 'sawtooth', 0.07);  // G5
          tone(783.99, 0.19, 0.10, 'triangle', 0.095);
          // Final bright chord hit (C6 + E6 + G5)
          tone(1046.50, 0.29, 0.32, 'triangle', 0.13);
          tone(1046.50, 0.29, 0.30, 'sawtooth', 0.055);
          tone(1318.51, 0.30, 0.31, 'sine', 0.09);
          tone(783.99,  0.29, 0.30, 'triangle', 0.07);
        }
      },
      complete(hasSSR) {
        if (hasSSR) {
          [523.25, 659.25, 783.99, 1046.5].forEach((f) => tone(f, 0, 0.55, 'triangle', 0.065));
        } else {
          tone(523.25, 0, 0.20, 'sine', 0.07);
          tone(659.25, 0.08, 0.24, 'sine', 0.07);
          tone(783.99, 0.16, 0.34, 'triangle', 0.08);
        }
      },
    };
  })();

  // -------------------- Ambient Coastal Sunlight Motes + Burst Canvas --------------------
  const ParticleFX = (() => {
    const canvas = document.getElementById('fx-canvas');
    const ctx = canvas.getContext('2d');
    let w = 0;
    let h = 0;
    const motes = [];
    const bursts = [];

    function resize() {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
    }

    function initMotes() {
      motes.length = 0;
      const count = Math.min(64, Math.max(26, Math.floor(window.innerWidth / 24)));
      const tints = ['255, 232, 168', '165, 245, 255', '255, 250, 224'];
      for (let i = 0; i < count; i++) {
        motes.push({
          x: Math.random() * w,
          y: Math.random() * h,
          r: 1.2 + Math.random() * 2.5,
          vy: -(0.2 + Math.random() * 0.55), // Gentle sunlit sea-breeze drift upward
          vx: (Math.random() - 0.3) * 0.45,
          alpha: 0.18 + Math.random() * 0.45,
          tint: tints[i % tints.length],
          phase: Math.random() * Math.PI * 2,
        });
      }
    }

    function spawnBurst(tier, cx = w / 2, cy = h / 2) {
      const normalized = tier === 'SECRET' ? 'SSR' : tier;
      const palettes = {
        R:   ['#baf6ff', '#49d9e8', '#ffffff'],
        SR:  ['#fff4b8', '#ffbe3b', '#ff8c2b', '#ffffff'],
        SSR: ['#ff80cf', '#ffe97d', '#6ef7dc', '#7eb3ff', '#ffffff'],
      };
      const colors = palettes[normalized] || palettes.R;
      const count = normalized === 'SSR' ? 110 : normalized === 'SR' ? 62 : 34;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = (normalized === 'SSR' ? 3.5 : 2.2) + Math.random() * (normalized === 'SSR' ? 9.5 : 6);
        bursts.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 1.2,
          size: 3 + Math.random() * (normalized === 'SSR' ? 6 : 4),
          color: colors[Math.floor(Math.random() * colors.length)],
          life: 1.0,
          decay: 0.012 + Math.random() * 0.016,
          spin: Math.random() * Math.PI,
        });
      }
    }

    function tick() {
      ctx.clearRect(0, 0, w, h);

      for (const m of motes) {
        m.phase += 0.025;
        m.x += m.vx + Math.sin(m.phase) * 0.18;
        m.y += m.vy;
        if (m.y < -8) { m.y = h + 8; m.x = Math.random() * w; }
        if (m.x < -8) m.x = w + 8;
        if (m.x > w + 8) m.x = -8;
        const twinkle = m.alpha * (0.65 + 0.35 * Math.sin(m.phase * 1.4));
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${m.tint}, ${twinkle})`;
        ctx.fill();
      }

      for (let i = bursts.length - 1; i >= 0; i--) {
        const p = bursts[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.982;
        p.vy = p.vy * 0.982 + 0.06;
        p.life -= p.decay;
        if (p.life <= 0) {
          bursts.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.spin + p.life * 3);
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(0, -p.size);
        ctx.lineTo(p.size * 0.65, 0);
        ctx.lineTo(0, p.size);
        ctx.lineTo(-p.size * 0.65, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      requestAnimationFrame(tick);
    }

    resize();
    initMotes();
    window.addEventListener('resize', () => { resize(); initMotes(); });
    requestAnimationFrame(tick);

    return { spawnBurst };
  })();

  // -------------------- DOM Refs --------------------
  const dom = {
    screens: {
      title: document.getElementById('screen-title'),
      summon: document.getElementById('screen-summon'),
      results: document.getElementById('screen-results'),
      summary: document.getElementById('screen-summary'),
    },
    hdrSessionPill: document.getElementById('header-session-pill'),
    hdrTotalPulls: document.getElementById('hdr-total-pulls'),
    hdrUniqueCount: document.getElementById('hdr-unique-count'),
    hdrCatalogTotal: document.getElementById('hdr-catalog-total'),
    titleCardCount: document.getElementById('title-card-count'),
    titleLeadCount: document.getElementById('title-lead-count'),
    titleCardFan: document.getElementById('title-card-fan'),

    btnHomeLogo: document.getElementById('btn-home-logo'),
    btnStartGacha: document.getElementById('btn-start-gacha'),
    btnTitleRates: document.getElementById('btn-title-rates'),
    btnTitleCollection: document.getElementById('btn-title-collection'),
    btnOpenRates: document.getElementById('btn-open-rates'),
    btnOpenCollection: document.getElementById('btn-open-collection'),
    btnToggleSound: document.getElementById('btn-toggle-sound'),
    soundIcon: document.getElementById('sound-icon'),
    soundLabel: document.getElementById('sound-label'),

    summonStage: document.getElementById('summon-stage'),
    summonKicker: document.getElementById('summon-kicker'),
    summonMessage: document.getElementById('summon-message'),
    summonFlashLayer: document.getElementById('summon-flash-layer'),
    btnSkipSummon: document.getElementById('btn-skip-summon'),

    resultsBatchTag: document.getElementById('results-batch-tag'),
    resultsHeading: document.getElementById('results-heading'),
    batchBadges: document.getElementById('batch-badges'),
    btnRevealAll: document.getElementById('btn-reveal-all'),
    resultsGrid: document.getElementById('results-grid'),
    continuePanel: document.getElementById('continue-panel'),
    continueDesc: document.getElementById('continue-desc'),
    btnPullAgain: document.getElementById('btn-pull-again'),
    btnResultsCollection: document.getElementById('btn-results-collection'),
    btnEndGame: document.getElementById('btn-end-game'),

    statTotalPulls: document.getElementById('stat-total-pulls'),
    statTotalBatches: document.getElementById('stat-total-batches'),
    statSsrCount: document.getElementById('stat-ssr-count'),
    statSsrRate: document.getElementById('stat-ssr-rate'),
    statSrCount: document.getElementById('stat-sr-count'),
    statSrRate: document.getElementById('stat-sr-rate'),
    statRCount: document.getElementById('stat-r-count'),
    statRRate: document.getElementById('stat-r-rate'),
    statUnique: document.getElementById('stat-unique'),
    statCatalog: document.getElementById('stat-catalog'),
    statCompPct: document.getElementById('stat-comp-pct'),

    summaryRankTitle: document.getElementById('summary-rank-title'),
    summaryRankComment: document.getElementById('summary-rank-comment'),
    sumTotalPulls: document.getElementById('sum-total-pulls'),
    sumUniqueKinds: document.getElementById('sum-unique-kinds'),
    sumSsr: document.getElementById('sum-ssr'),
    sumSr: document.getElementById('sum-sr'),
    sumR: document.getElementById('sum-r'),
    summaryCardsGrid: document.getElementById('summary-cards-grid'),
    btnResetToTitle: document.getElementById('btn-reset-to-title'),
    btnResumeFromSummary: document.getElementById('btn-resume-from-summary'),

    srSpotlight: document.getElementById('sr-spotlight'),
    srSpotlightImg: document.getElementById('sr-spotlight-img'),
    srSpotlightName: document.getElementById('sr-spotlight-name'),
    srSpotlightSub: document.getElementById('sr-spotlight-sub'),
    btnCloseSrSpotlight: document.getElementById('btn-close-sr-spotlight'),

    modalCardDetail: document.getElementById('modal-card-detail'),
    detailCardFrame: document.getElementById('detail-card-frame'),
    detailCardImg: document.getElementById('detail-card-img'),
    btnViewCard: document.getElementById('btn-view-card'),
    btnViewCutout: document.getElementById('btn-view-cutout'),
    detailRarityPill: document.getElementById('detail-rarity-pill'),
    detailCardId: document.getElementById('detail-card-id'),
    detailOwnedCount: document.getElementById('detail-owned-count'),
    detailCardTag: document.getElementById('detail-card-tag'),
    detailCardName: document.getElementById('detail-card-name'),
    detailCardSubtitle: document.getElementById('detail-card-subtitle'),
    detailCardFlavor: document.getElementById('detail-card-flavor'),
    detailSourceFile: document.getElementById('detail-source-file'),

    modalRates: document.getElementById('modal-rates'),
    ratesSummaryTbody: document.getElementById('rates-summary-tbody'),
    ratesCardsList: document.getElementById('rates-cards-list'),

    modalCollection: document.getElementById('modal-collection'),
    collectionProgressText: document.getElementById('collection-progress-text'),
    tabModeDex: document.getElementById('tab-mode-dex'),
    tabModeHistory: document.getElementById('tab-mode-history'),
    collectionDexView: document.getElementById('collection-dex-view'),
    collectionHistoryView: document.getElementById('collection-history-view'),
    filterRarityGroup: document.getElementById('filter-rarity-group'),
    filterOwnedGroup: document.getElementById('filter-owned-group'),
    dexGrid: document.getElementById('dex-grid'),
    historyList: document.getElementById('history-list'),
  };

  // -------------------- Helpers --------------------
  function schedule(fn, ms) {
    const id = setTimeout(fn, ms);
    state.pendingTimers.push(id);
    return id;
  }

  function clearScheduled() {
    while (state.pendingTimers.length > 0) {
      clearTimeout(state.pendingTimers.pop());
    }
  }

  function showScreen(name) {
    Object.entries(dom.screens).forEach(([key, el]) => {
      el.classList.toggle('active', key === name);
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function formatPct(value, total) {
    if (!total) return '0.0%';
    return `${((value / total) * 100).toFixed(1)}%`;
  }

  function uniqueOwnedCount() {
    return Object.keys(state.ownedCounts).length;
  }

  function pickRandom(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  // -------------------- Gacha Probability Engine --------------------
  function rollSingleSlot(isTenthSlot) {
    const table = isTenthSlot ? RATES.TENTH_SLOT : RATES.NORMAL_SLOT;
    const r = Math.random();
    if (r < table.SSR && POOL_BY_RARITY.RAINBOW.length > 0) {
      return pickRandom(POOL_BY_RARITY.RAINBOW);
    }
    if (r < table.SSR + table.SR && POOL_BY_RARITY.SR.length > 0) {
      return pickRandom(POOL_BY_RARITY.SR);
    }
    if (POOL_BY_RARITY.R.length > 0) {
      return pickRandom(POOL_BY_RARITY.R);
    }
    return pickRandom(POOL_BY_RARITY.SR.length > 0 ? POOL_BY_RARITY.SR : POOL_BY_RARITY.RAINBOW);
  }

  function executeTenPull() {
    const results = [];
    const seenBeforeBatch = new Set(Object.keys(state.ownedCounts));
    const seenInBatch = new Set();

    for (let i = 0; i < 10; i++) {
      const isTenth = i === 9;
      const card = rollSingleSlot(isTenth);
      const isNew = !seenBeforeBatch.has(card.id) && !seenInBatch.has(card.id);
      seenInBatch.add(card.id);

      state.totalPulls += 1;
      state.rarityCounts[card.rarity] = (state.rarityCounts[card.rarity] || 0) + 1;
      state.ownedCounts[card.id] = (state.ownedCounts[card.id] || 0) + 1;

      results.push({
        slotIndex: i,
        card,
        isNew,
        isGuaranteedSlot: isTenth,
      });
    }

    state.totalBatches += 1;
    state.currentBatch = results;
    state.history.unshift({
      batchNo: state.totalBatches,
      cards: results.map((r) => r.card),
    });

    return results;
  }

  // -------------------- Header & Cumulative UI Sync --------------------
  function syncSessionUI() {
    const catalogSize = CARDS.length;
    const unique = uniqueOwnedCount();
    const topRainbowCount = (state.rarityCounts.SSR || 0) + (state.rarityCounts.SECRET || 0);

    dom.hdrCatalogTotal.textContent = catalogSize;
    dom.titleCardCount.textContent = catalogSize;
    if (dom.titleLeadCount) dom.titleLeadCount.textContent = catalogSize;
    dom.statCatalog.textContent = catalogSize;

    if (state.totalPulls > 0) {
      dom.hdrSessionPill.classList.remove('hidden');
      dom.hdrTotalPulls.textContent = state.totalPulls;
      dom.hdrUniqueCount.textContent = unique;
    } else {
      dom.hdrSessionPill.classList.add('hidden');
    }

    dom.statTotalPulls.textContent = state.totalPulls;
    dom.statTotalBatches.textContent = `${state.totalBatches}回（10連）`;
    dom.statSsrCount.textContent = topRainbowCount;
    dom.statSsrRate.textContent = formatPct(topRainbowCount, state.totalPulls);
    dom.statSrCount.textContent = state.rarityCounts.SR;
    dom.statSrRate.textContent = formatPct(state.rarityCounts.SR, state.totalPulls);
    dom.statRCount.textContent = state.rarityCounts.R;
    dom.statRRate.textContent = formatPct(state.rarityCounts.R, state.totalPulls);
    dom.statUnique.textContent = unique;
    dom.statCompPct.textContent = `${Math.round((unique / Math.max(1, catalogSize)) * 100)}%`;

    if (unique === catalogSize && catalogSize > 0) {
      dom.continueDesc.textContent = `おめでとうございます！全${catalogSize}種類（シークレット含む）コンプリート達成！`;
    } else {
      const remaining = catalogSize - unique;
      dom.continueDesc.textContent = `全${catalogSize}種コンプリートまであと ${remaining} 種！累計結果はゲーム終了まで保持されます。`;
    }
  }

  // -------------------- Title Showcase --------------------
  function renderTitleShowcase() {
    const ssrPool = POOL_BY_RARITY.SSR.length ? POOL_BY_RARITY.SSR : CARDS;
    const srPool = POOL_BY_RARITY.SR.length >= 2 ? POOL_BY_RARITY.SR : CARDS;
    const ssrCard = pickRandom(ssrPool);
    const srLeft = srPool[0] || CARDS[1] || ssrCard;
    const srRight = srPool[srPool.length - 1] !== srLeft ? srPool[srPool.length - 1] : (srPool[1] || CARDS[0] || ssrCard);
    const featured = [
      { card: srLeft, cls: 'pos-left' },
      { card: ssrCard, cls: 'pos-center' },
      { card: srRight, cls: 'pos-right' },
    ];

    dom.titleCardFan.innerHTML = '';
    featured.forEach(({ card, cls }) => {
      if (!card) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `fan-card ${cls}`;
      btn.setAttribute('aria-label', `${card.displayId} ${card.name} の詳細を見る`);
      btn.innerHTML = `<img src="./${card.image}" alt="${card.name}" />`;
      btn.addEventListener('click', () => {
        AudioFX.click();
        openCardDetail(card.id);
      });
      dom.titleCardFan.appendChild(btn);
    });
  }

  // -------------------- Summon Cutscene & 10-Card Reveal --------------------
  function startGachaSequence() {
    if (state.isAnimating) return;
    AudioFX.unlock();
    AudioFX.click();
    clearScheduled();

    state.isAnimating = true;
    state.skipRequested = false;

    const batch = executeTenPull();
    const hasSecret = batch.some((item) => item.card.rarity === 'SECRET');
    const hasRainbow = batch.some((item) => isRainbowRarity(item.card.rarity));
    const hasSR = batch.some((item) => item.card.rarity === 'SR');
    const topTier = hasRainbow ? 'SSR' : hasSR ? 'SR' : 'R';
    const useUpgradeFakeout = hasRainbow && Math.random() < 0.55;

    dom.summonStage.dataset.tier = 'R';
    dom.summonStage.classList.remove('shake');
    dom.summonFlashLayer.classList.remove('flash-go');
    dom.summonKicker.textContent = 'COASTAL SUMMON';
    dom.summonMessage.textContent = '岩とサボテンの浜辺から呼び出しています…';
    showScreen('summon');

    AudioFX.summonStart();
    ParticleFX.spawnBurst('R');

    if (topTier === 'SR' || useUpgradeFakeout) {
      schedule(() => {
        if (state.skipRequested) return;
        dom.summonStage.dataset.tier = 'SR';
        dom.summonKicker.textContent = '★ SUNRISE SIGNAL! ★';
        dom.summonMessage.textContent = '水平線からまばゆい朝陽が昇り始めた！！';
        AudioFX.tierShift('SR');
        ParticleFX.spawnBurst('SR');
      }, 760);
    }

    if (hasRainbow) {
      const ssrDelay = useUpgradeFakeout ? 1520 : 860;
      schedule(() => {
        if (state.skipRequested) return;
        dom.summonStage.dataset.tier = 'SSR';
        dom.summonStage.classList.add('shake');
        dom.summonKicker.textContent = useUpgradeFakeout
          ? '★ 虹色昇格!! ★'
          : hasSecret ? '★ RAINBOW SECRET SIGNAL!! ★' : '★ RAINBOW SSR SIGNAL!! ★';
        dom.summonMessage.textContent = useUpgradeFakeout
          ? '朝陽が七色の虹へ昇格！！伝説の気配がする！！'
          : '七色の虹が海辺を照らし出した！！最高レア確定！！';
        AudioFX.tierShift('SSR');
        ParticleFX.spawnBurst('SSR');
      }, ssrDelay);
    }

    const burstTime = hasRainbow && useUpgradeFakeout ? 2400 : 1760;
    schedule(() => {
      if (state.skipRequested) return;
      dom.summonFlashLayer.classList.add('flash-go');
      AudioFX.burst(topTier);
      ParticleFX.spawnBurst(topTier);
    }, burstTime);

    schedule(() => {
      if (state.skipRequested) return;
      enterResultsScreen(batch, false);
    }, burstTime + 400);
  }

  function skipSummonToResults() {
    if (!state.isAnimating) return;
    state.skipRequested = true;
    clearScheduled();
    AudioFX.click();
    enterResultsScreen(state.currentBatch, true);
  }

  function enterResultsScreen(batch, instantReveal) {
    clearScheduled();
    showScreen('results');

    dom.resultsBatchTag.textContent = `第${state.totalBatches}回 10連ガチャ結果`;
    dom.resultsHeading.textContent = '召喚結果';
    dom.batchBadges.innerHTML = '';
    dom.continuePanel.classList.toggle('is-locked', !instantReveal);
    dom.btnRevealAll.classList.toggle('hidden', instantReveal);

    dom.resultsGrid.innerHTML = '';
    const slotElements = batch.map((entry) => {
      const { card, isNew, isGuaranteedSlot, slotIndex } = entry;
      const slot = document.createElement('div');
      slot.className = 'gacha-slot';
      slot.dataset.rarity = card.rarity;
      slot.dataset.slotIndex = String(slotIndex);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'flip-card';
      btn.setAttribute('aria-label', `${card.displayId} ${card.name}（${card.rarity}）`);
      btn.innerHTML = `
        <div class="flip-face flip-back">
          <img src="./assets/parts/card_back.png" alt="未開放カード" />
        </div>
        <div class="flip-face flip-front">
          <img src="./${card.image}" alt="${card.displayId} ${card.name}" />
          ${isNew ? '<span class="new-ribbon">NEW!</span>' : ''}
        </div>
      `;

      btn.addEventListener('click', () => {
        if (!btn.classList.contains('is-flipped')) {
          flipSingleSlot(btn, entry);
          return;
        }
        AudioFX.click();
        openCardDetail(card.id);
      });

      const footer = document.createElement('div');
      footer.className = 'slot-footer';
      if (isGuaranteedSlot) {
        footer.innerHTML = '<span class="guarantee-tag">10枠目 SR以上確定</span>';
      } else {
        footer.textContent = `#${slotIndex + 1}`;
      }

      slot.appendChild(btn);
      slot.appendChild(footer);
      dom.resultsGrid.appendChild(slot);
      return { btn, entry };
    });

    if (instantReveal) {
      slotElements.forEach(({ btn }) => btn.classList.add('is-flipped'));
      finishBatchReveal(batch);
      return;
    }

    let delay = 220;
    let firstRainbowShown = false;

    slotElements.forEach(({ btn, entry }, idx) => {
      const stepDelay = delay;
      schedule(() => {
        if (!btn.classList.contains('is-flipped')) {
          flipSingleSlot(btn, entry, idx);
        }
        if (isRainbowRarity(entry.card.rarity) && !firstRainbowShown) {
          firstRainbowShown = true;
          openSsrSpotlight(entry.card);
        }
      }, stepDelay);

      delay += isRainbowRarity(entry.card.rarity) ? 400 : entry.card.rarity === 'SR' ? 240 : 150;
    });

    schedule(() => {
      finishBatchReveal(batch);
    }, delay + 240);
  }

  function flipSingleSlot(btn, entry, idx = 0) {
    btn.classList.add('is-flipped');
    AudioFX.flip(entry.card.rarity, idx);
    if (entry.card.rarity === 'SR' || isRainbowRarity(entry.card.rarity)) {
      const rect = btn.getBoundingClientRect();
      ParticleFX.spawnBurst(entry.card.rarity, rect.left + rect.width / 2, rect.top + rect.height / 2);
    }
  }

  function revealAllImmediately() {
    clearScheduled();
    AudioFX.click();
    dom.resultsGrid.querySelectorAll('.flip-card').forEach((btn) => {
      btn.classList.add('is-flipped');
    });
    finishBatchReveal(state.currentBatch);
  }

  function finishBatchReveal(batch) {
    state.isAnimating = false;
    dom.btnRevealAll.classList.add('hidden');
    dom.continuePanel.classList.remove('is-locked');

    const counts = { SECRET: 0, SSR: 0, SR: 0, R: 0 };
    batch.forEach((b) => { counts[b.card.rarity] = (counts[b.card.rarity] || 0) + 1; });

    const badgeHtml = [];
    if (counts.SECRET > 0) badgeHtml.push(`<span class="batch-badge batch-badge-ssr">SECRET ×${counts.SECRET}</span>`);
    if (counts.SSR > 0)    badgeHtml.push(`<span class="batch-badge batch-badge-ssr">SSR ×${counts.SSR}</span>`);
    if (counts.SR > 0)     badgeHtml.push(`<span class="batch-badge batch-badge-sr">SR ×${counts.SR}</span>`);
    if (counts.R > 0)      badgeHtml.push(`<span class="batch-badge batch-badge-r">R ×${counts.R}</span>`);
    dom.batchBadges.innerHTML = badgeHtml.join('');

    if (counts.SECRET > 0) {
      dom.resultsHeading.textContent = '★ 幻のSECRET降臨！！ ★';
    } else if (counts.SSR > 0) {
      dom.resultsHeading.textContent = '★ 虹の奇跡・SSR降臨！！ ★';
    } else if (counts.SR >= 2) {
      dom.resultsHeading.textContent = '朝陽のSR大量ゲット！！';
    } else {
      dom.resultsHeading.textContent = '10連召喚 完了！';
    }

    syncSessionUI();
    AudioFX.complete(counts.SSR + counts.SECRET > 0);
  }

  // -------------------- SSR / SECRET Spotlight Overlay --------------------
  function openSsrSpotlight(card) {
    const kicker = dom.srSpotlight.querySelector('.sr-spotlight-kicker');
    if (kicker) {
      kicker.textContent = card.rarity === 'SECRET' ? '★ SECRET GET!! ★' : '★ RAINBOW SSR GET!! ★';
    }
    dom.srSpotlightImg.src = `./${card.image}`;
    dom.srSpotlightName.textContent = `${card.displayId} ${card.name}`;
    dom.srSpotlightSub.textContent = `${card.subtitle} — ${card.flavor}`;
    dom.srSpotlight.classList.remove('hidden');
    ParticleFX.spawnBurst('SSR');
  }

  function closeSsrSpotlight() {
    AudioFX.click();
    dom.srSpotlight.classList.add('hidden');
  }

  // -------------------- Final Summary Screen (Game End) --------------------
  function openFinalSummary() {
    AudioFX.click();
    clearScheduled();
    state.isAnimating = false;

    const total = state.totalPulls;
    const secret = state.rarityCounts.SECRET || 0;
    const ssr = state.rarityCounts.SSR || 0;
    const topRainbow = secret + ssr;
    const sr = state.rarityCounts.SR || 0;
    const r = state.rarityCounts.R || 0;
    const unique = uniqueOwnedCount();
    const catalog = CARDS.length;

    let rankTitle = '浜辺の飼育員見習い';
    let rankComment = 'えだまめちゃんとの旅はまだ始まったばかり！またいつでも引きに来てください。';

    if (unique === catalog && topRainbow >= 2) {
      rankTitle = '伝説のえだまめちゃん神（ゴッド）';
      rankComment = `全${catalog}種コンプリート＆最高レア ${topRainbow}枚！もはやフンボルト海流の支配者レベルの豪運です！`;
    } else if (unique === catalog) {
      rankTitle = '全種コンプ達成・ペンギンマスター';
      rankComment = `見事、全${catalog}種類のえだまめちゃんを完全制覇しました！`;
    } else if (secret >= 1) {
      rankTitle = 'シークレット発見者・伝説の目撃者';
      rankComment = `幻のシークレットカードを${secret}枚お迎え！！超レアな奇跡を引き当てました！`;
    } else if (topRainbow >= 1 && total <= 30) {
      rankTitle = '神引きレインボー召喚士';
      rankComment = `わずか${total}連で虹枠を引き当てる驚異の引き強！！`;
    } else if (topRainbow >= 1) {
      rankTitle = '虹を目撃せし飼育員';
      rankComment = `虹エフェクトの最高レアを${topRainbow}枚お迎え！素晴らしいガチャ運でした。`;
    } else if (total >= 100) {
      rankTitle = '不屈のサボテン海辺ダイバー';
      rankComment = `${total}連の熱意に拍手！次こそきっと七色の虹が見えるはず…！`;
    } else if (sr >= Math.max(3, Math.ceil(total * 0.25))) {
      rankTitle = '朝陽に愛されし飼育員';
      rankComment = `朝陽のSRカードが絶好調！えだまめちゃんにとても好かれています。`;
    }

    dom.summaryRankTitle.textContent = rankTitle;
    dom.summaryRankComment.textContent = rankComment;
    dom.sumTotalPulls.textContent = `${total}連`;
    dom.sumUniqueKinds.textContent = `${unique} / ${catalog}種`;
    dom.sumSsr.textContent = secret > 0
      ? `${topRainbow}枚 (内SEC ${secret})`
      : `${topRainbow}枚 (${formatPct(topRainbow, total)})`;
    dom.sumSr.textContent = `${sr}枚 (${formatPct(sr, total)})`;
    dom.sumR.textContent = `${r}枚 (${formatPct(r, total)})`;

    const rarityOrder = { SECRET: 0, SSR: 1, SR: 2, R: 3 };
    const acquired = CARDS
      .filter((c) => (state.ownedCounts[c.id] || 0) > 0)
      .sort((a, b) => (rarityOrder[a.rarity] - rarityOrder[b.rarity]) || a.id.localeCompare(b.id));

    dom.summaryCardsGrid.innerHTML = '';
    if (acquired.length === 0) {
      dom.summaryCardsGrid.innerHTML = '<p class="history-empty">まだカードを獲得していません。</p>';
    } else {
      acquired.forEach((card) => {
        const count = state.ownedCounts[card.id];
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.className = 'dex-tile';
        tile.innerHTML = `
          <div class="dex-thumb">
            <img src="./${card.image}" alt="${card.name}" loading="lazy" />
            <span class="dex-count-badge">×${count}</span>
          </div>
          <div class="dex-meta">
            <span class="dex-meta-name">${card.displayId} ${card.name}</span>
          </div>
        `;
        tile.addEventListener('click', () => {
          AudioFX.click();
          openCardDetail(card.id);
        });
        dom.summaryCardsGrid.appendChild(tile);
      });
    }

    showScreen('summary');
  }

  function resetSessionToTitle() {
    AudioFX.click();
    clearScheduled();
    state.totalPulls = 0;
    state.totalBatches = 0;
    state.rarityCounts = { SECRET: 0, SSR: 0, SR: 0, R: 0 };
    state.ownedCounts = {};
    state.history = [];
    state.currentBatch = [];
    state.isAnimating = false;
    syncSessionUI();
    renderTitleShowcase();
    showScreen('title');
  }

  // -------------------- Modals: Card Detail --------------------
  function openCardDetail(cardId) {
    const card = CARD_MAP.get(cardId);
    if (!card) return;
    state.detailCardId = cardId;
    state.detailMode = 'card';

    dom.detailRarityPill.textContent = card.rarity;
    dom.detailRarityPill.dataset.rarity = card.rarity;
    dom.detailCardId.textContent = card.displayId;
    dom.detailOwnedCount.textContent = `累計獲得: ${state.ownedCounts[card.id] || 0}枚`;
    dom.detailCardTag.textContent = `◆ ${card.tag} ◆`;
    dom.detailCardName.textContent = card.name;
    dom.detailCardSubtitle.textContent = card.subtitle;
    dom.detailCardFlavor.textContent = card.flavor;
    dom.detailSourceFile.textContent = card.sourceFile || '—';

    updateDetailVisual();
    dom.modalCardDetail.classList.remove('hidden');
  }

  function updateDetailVisual() {
    const card = CARD_MAP.get(state.detailCardId);
    if (!card) return;
    const isCutout = state.detailMode === 'cutout';
    dom.detailCardFrame.classList.toggle('is-cutout', isCutout);
    dom.detailCardImg.src = `./${isCutout ? card.cutout : card.image}`;
    dom.detailCardImg.alt = `${card.name} (${isCutout ? '透過切り抜き素材' : 'カード画像'})`;
    dom.btnViewCard.classList.toggle('active', !isCutout);
    dom.btnViewCutout.classList.toggle('active', isCutout);
  }

  // -------------------- Modals: Drop Rates --------------------
  function openRatesModal() {
    AudioFX.click();

    const rainbowTotal = Math.max(1, POOL_BY_RARITY.RAINBOW.length);
    const secCount = POOL_BY_RARITY.SECRET.length;
    const ssrCount = POOL_BY_RARITY.SSR.length;
    const secNormalRate = (RATES.NORMAL_SLOT.SSR * (secCount / rainbowTotal) * 100).toFixed(2);
    const ssrNormalRate = (RATES.NORMAL_SLOT.SSR * (ssrCount / rainbowTotal) * 100).toFixed(2);
    const secTenthRate = (RATES.TENTH_SLOT.SSR * (secCount / rainbowTotal) * 100).toFixed(2);
    const ssrTenthRate = (RATES.TENTH_SLOT.SSR * (ssrCount / rainbowTotal) * 100).toFixed(2);

    const rows = [
      { key: 'SECRET', label: 'SECRET（シークレット・虹）', count: secCount, nPct: `${secNormalRate}%`, tPct: `${secTenthRate}%` },
      { key: 'SSR',    label: 'SSR（虹エフェクト）',        count: ssrCount, nPct: `${ssrNormalRate}%`, tPct: `${ssrTenthRate}%` },
      { key: 'SR',     label: 'SR（朝陽エフェクト）',       count: POOL_BY_RARITY.SR.length, nPct: `${(RATES.NORMAL_SLOT.SR * 100).toFixed(1)}%`, tPct: `${(RATES.TENTH_SLOT.SR * 100).toFixed(1)}%` },
      { key: 'R',      label: 'R（岩とサボテンの浜辺）',    count: POOL_BY_RARITY.R.length,  nPct: `${(RATES.NORMAL_SLOT.R * 100).toFixed(1)}%`,  tPct: `${(RATES.TENTH_SLOT.R * 100).toFixed(1)}%` },
    ];

    dom.ratesSummaryTbody.innerHTML = rows.map((row) => `
      <tr>
        <td><span class="rarity-pill" data-rarity="${row.key}">${row.key}</span> ${row.label}</td>
        <td>${row.count}種</td>
        <td><strong>${row.nPct}</strong></td>
        <td><strong>${row.tPct}</strong></td>
      </tr>
    `).join('');

    const rarityOrder = { SECRET: 0, SSR: 1, SR: 2, R: 3 };
    const sorted = [...CARDS].sort((a, b) => (rarityOrder[a.rarity] - rarityOrder[b.rarity]) || a.id.localeCompare(b.id));

    dom.ratesCardsList.innerHTML = sorted.map((card) => {
      const isTop = isRainbowRarity(card.rarity);
      const poolLen = isTop ? rainbowTotal : Math.max(1, POOL_BY_RARITY[card.rarity].length);
      const rateKey = isTop ? 'SSR' : card.rarity;
      const normalEach = ((RATES.NORMAL_SLOT[rateKey] / poolLen) * 100).toFixed(3);
      const tenthEach = ((RATES.TENTH_SLOT[rateKey] / poolLen) * 100).toFixed(3);
      const isHiddenSecret = card.rarity === 'SECRET' && !(state.ownedCounts[card.id] > 0);
      return `
        <div class="rates-card-row">
          <span class="rarity-pill" data-rarity="${card.rarity}">${card.rarity}</span>
          <code>${card.displayId}</code>
          <span><strong>${isHiddenSecret ? '？？？ (シークレット)' : card.name}</strong> ${isHiddenSecret ? '' : `<small style="color:var(--text-muted)">(${card.subtitle})</small>`}</span>
          <span class="rates-card-pct">通常 ${normalEach}% / 10枠目 ${tenthEach}%</span>
        </div>
      `;
    }).join('');

    dom.modalRates.classList.remove('hidden');
  }

  // -------------------- Modals: Collection & Pull History --------------------
  function openCollectionModal(mode = 'dex') {
    AudioFX.click();
    switchCollectionMode(mode);
    renderDexGrid();
    renderHistoryList();
    dom.modalCollection.classList.remove('hidden');
  }

  function switchCollectionMode(mode) {
    const isDex = mode === 'dex';
    dom.tabModeDex.classList.toggle('active', isDex);
    dom.tabModeDex.setAttribute('aria-selected', String(isDex));
    dom.tabModeHistory.classList.toggle('active', !isDex);
    dom.tabModeHistory.setAttribute('aria-selected', String(!isDex));
    dom.collectionDexView.classList.toggle('hidden', !isDex);
    dom.collectionHistoryView.classList.toggle('hidden', isDex);
  }

  function renderDexGrid() {
    const unique = uniqueOwnedCount();
    const total = CARDS.length;
    dom.collectionProgressText.textContent =
      `獲得状況: ${unique} / ${total}種（${Math.round((unique / Math.max(1, total)) * 100)}%）｜ 累計 ${state.totalPulls}連`;

    const filtered = CARDS.filter((card) => {
      if (state.dexFilterRarity !== 'ALL' && card.rarity !== state.dexFilterRarity) return false;
      const owned = (state.ownedCounts[card.id] || 0) > 0;
      if (state.dexFilterOwned === 'OWNED' && !owned) return false;
      if (state.dexFilterOwned === 'MISSING' && owned) return false;
      return true;
    });

    dom.dexGrid.innerHTML = '';
    if (filtered.length === 0) {
      dom.dexGrid.innerHTML = '<p class="history-empty">該当するカードがありません。</p>';
      return;
    }

    filtered.forEach((card) => {
      const count = state.ownedCounts[card.id] || 0;
      const isOwned = count > 0;
      const showLocked = state.totalPulls > 0 && !isOwned;

      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = `dex-tile ${showLocked ? 'is-locked' : ''}`;
      tile.innerHTML = `
        <div class="dex-thumb">
          <img src="./${card.image}" alt="${showLocked ? '未獲得カード' : card.name}" loading="lazy" />
          ${showLocked ? `<div class="dex-lock-badge"><span>???</span><span>${card.displayId}</span></div>` : ''}
          ${isOwned ? `<span class="dex-count-badge">×${count}</span>` : ''}
        </div>
        <div class="dex-meta">
          <span class="dex-meta-name">${showLocked ? `${card.displayId} 未獲得` : `${card.displayId} ${card.name}`}</span>
          <span class="rarity-pill" data-rarity="${card.rarity}" style="padding:1px 7px;font-size:0.7rem;">${card.rarity}</span>
        </div>
      `;
      tile.addEventListener('click', () => {
        if (showLocked) {
          AudioFX.click();
          return;
        }
        AudioFX.click();
        openCardDetail(card.id);
      });
      dom.dexGrid.appendChild(tile);
    });
  }

  function renderHistoryList() {
    if (state.history.length === 0) {
      dom.historyList.innerHTML = '<p class="history-empty">まだガチャ履歴がありません。「10連ガチャを引く」からスタートしましょう！</p>';
      return;
    }

    dom.historyList.innerHTML = '';
    state.history.forEach((batch) => {
      const sec = batch.cards.filter((c) => c.rarity === 'SECRET').length;
      const ssr = batch.cards.filter((c) => c.rarity === 'SSR').length;
      const sr = batch.cards.filter((c) => c.rarity === 'SR').length;
      const r = 10 - sec - ssr - sr;
      const secStr = sec > 0 ? `SECRET: ${sec} / ` : '';
      const cardEl = document.createElement('div');
      cardEl.className = 'history-batch-card';
      cardEl.innerHTML = `
        <div class="history-batch-head">
          <span>第${batch.batchNo}回（10連）</span>
          <span>${secStr}SSR: ${ssr} / SR: ${sr} / R: ${r}</span>
        </div>
        <div class="history-mini-grid"></div>
      `;
      const grid = cardEl.querySelector('.history-mini-grid');
      batch.cards.forEach((c) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'history-mini-btn';
        b.title = `${c.displayId} ${c.name} (${c.rarity})`;
        b.innerHTML = `<img src="./${c.image}" alt="${c.name}" loading="lazy" />`;
        b.addEventListener('click', () => {
          AudioFX.click();
          openCardDetail(c.id);
        });
        grid.appendChild(b);
      });
      dom.historyList.appendChild(cardEl);
    });
  }

  // -------------------- Event Wiring --------------------
  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }

  function bindEvents() {
    dom.btnStartGacha.addEventListener('click', startGachaSequence);
    dom.btnPullAgain.addEventListener('click', startGachaSequence);
    dom.btnResumeFromSummary.addEventListener('click', startGachaSequence);

    dom.btnSkipSummon.addEventListener('click', skipSummonToResults);
    dom.btnRevealAll.addEventListener('click', revealAllImmediately);
    dom.btnEndGame.addEventListener('click', openFinalSummary);
    dom.btnResetToTitle.addEventListener('click', resetSessionToTitle);
    dom.btnCloseSrSpotlight.addEventListener('click', closeSsrSpotlight);

    dom.btnHomeLogo.addEventListener('click', () => {
      if (state.isAnimating) return;
      AudioFX.click();
      if (state.totalPulls > 0 && dom.screens.results.classList.contains('active')) {
        openFinalSummary();
      } else {
        showScreen('title');
      }
    });

    dom.btnOpenRates.addEventListener('click', openRatesModal);
    dom.btnTitleRates.addEventListener('click', openRatesModal);
    dom.btnOpenCollection.addEventListener('click', () => openCollectionModal('dex'));
    dom.btnTitleCollection.addEventListener('click', () => openCollectionModal('dex'));
    dom.btnResultsCollection.addEventListener('click', () => openCollectionModal('dex'));

    dom.btnToggleSound.addEventListener('click', () => {
      state.soundEnabled = !state.soundEnabled;
      dom.btnToggleSound.setAttribute('aria-pressed', String(state.soundEnabled));
      dom.soundIcon.textContent = state.soundEnabled ? '🔊' : '🔇';
      dom.soundLabel.textContent = state.soundEnabled ? 'SE ON' : 'SE OFF';
      if (state.soundEnabled) AudioFX.click();
    });

    dom.btnViewCard.addEventListener('click', () => {
      AudioFX.click();
      state.detailMode = 'card';
      updateDetailVisual();
    });
    dom.btnViewCutout.addEventListener('click', () => {
      AudioFX.click();
      state.detailMode = 'cutout';
      updateDetailVisual();
    });

    dom.tabModeDex.addEventListener('click', () => {
      AudioFX.click();
      switchCollectionMode('dex');
    });
    dom.tabModeHistory.addEventListener('click', () => {
      AudioFX.click();
      switchCollectionMode('history');
    });

    dom.filterRarityGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-chip');
      if (!btn) return;
      AudioFX.click();
      state.dexFilterRarity = btn.dataset.rarity;
      dom.filterRarityGroup.querySelectorAll('.filter-chip').forEach((el) => {
        el.classList.toggle('active', el === btn);
      });
      renderDexGrid();
    });

    dom.filterOwnedGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-chip');
      if (!btn) return;
      AudioFX.click();
      state.dexFilterOwned = btn.dataset.owned;
      dom.filterOwnedGroup.querySelectorAll('.filter-chip').forEach((el) => {
        el.classList.toggle('active', el === btn);
      });
      renderDexGrid();
    });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        AudioFX.click();
        closeModal(btn.dataset.closeModal);
      });
    });

    document.querySelectorAll('.modal-overlay').forEach((overlay) => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
          AudioFX.click();
          overlay.classList.add('hidden');
        }
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-overlay:not(.hidden)').forEach((el) => el.classList.add('hidden'));
        if (!dom.srSpotlight.classList.contains('hidden')) {
          closeSsrSpotlight();
        }
      }
    });
  }

  // -------------------- Init --------------------
  renderTitleShowcase();
  syncSessionUI();
  bindEvents();
})();
