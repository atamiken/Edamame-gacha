/* ==========================================================================
   ペンギンガチャ（仮） - Gacha Engine, Cutscene, Synth Audio & Session Stats
   ========================================================================== */

(() => {
  'use strict';

  // -------------------- Configuration --------------------
  const RATES = {
    NORMAL_SLOT: { SR: 0.01, R: 0.05, N: 0.94 }, // Slots 1-9
    TENTH_SLOT:  { SR: 0.01, R: 0.99, N: 0.00 }, // Slot 10: R+ Guaranteed
  };

  const CARDS = Array.isArray(window.PENGUIN_CARDS) ? window.PENGUIN_CARDS : [];
  const CARD_MAP = new Map(CARDS.map((c) => [c.id, c]));
  const POOL_BY_RARITY = {
    SR: CARDS.filter((c) => c.rarity === 'SR'),
    R:  CARDS.filter((c) => c.rarity === 'R'),
    N:  CARDS.filter((c) => c.rarity === 'N'),
  };

  // -------------------- Session State (persisted until game end) --------------------
  const state = {
    soundEnabled: true,
    totalPulls: 0,
    totalBatches: 0,
    rarityCounts: { SR: 0, R: 0, N: 0 },
    ownedCounts: {},       // { "001": 3, ... }
    history: [],           // [{ batchNo, timestamp, cards: [...] }]
    currentBatch: [],      // [{ card, isNew, isGuaranteedSlot }]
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
      gain.gain.linearRampToValueAtTime(peakGain, t0 + Math.min(0.025, duration * 0.25));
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
        // Crystalline rising chord
        tone(220, 0.0, 0.9, 'sine', 0.09, 440);
        tone(330, 0.12, 0.85, 'triangle', 0.07, 660);
        tone(523.25, 0.28, 0.7, 'sine', 0.06, 1046.5);
      },
      tierShift(tier) {
        if (tier === 'R') {
          tone(587.33, 0.0, 0.22, 'triangle', 0.11);
          tone(880, 0.08, 0.35, 'sine', 0.12);
          tone(1174.66, 0.16, 0.45, 'triangle', 0.1);
        } else if (tier === 'SR') {
          // Dramatic rainbow promotion fanfare!
          const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
          notes.forEach((f, idx) => {
            tone(f, idx * 0.065, 0.55, idx % 2 === 0 ? 'triangle' : 'sine', 0.12);
          });
        }
      },
      burst(tier) {
        const base = tier === 'SR' ? 523.25 : tier === 'R' ? 440 : 392;
        tone(base * 0.5, 0, 0.4, 'sawtooth', 0.06, base * 0.25);
        tone(base, 0.02, 0.45, 'triangle', 0.13, base * 2);
        tone(base * 1.5, 0.06, 0.55, 'sine', 0.11);
      },
      flip(rarity, stepIndex = 0) {
        if (rarity === 'N') {
          const pitch = 520 + (stepIndex % 5) * 35;
          tone(pitch, 0, 0.12, 'triangle', 0.075, pitch * 1.25);
        } else if (rarity === 'R') {
          tone(659.25, 0, 0.18, 'triangle', 0.1);
          tone(987.77, 0.06, 0.28, 'sine', 0.11);
          tone(1318.51, 0.12, 0.36, 'triangle', 0.09);
        } else if (rarity === 'SR') {
          const fanfare = [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98, 2093.0];
          fanfare.forEach((n, i) => {
            tone(n, i * 0.07, 0.65, i === fanfare.length - 1 ? 'sine' : 'triangle', 0.12);
          });
        }
      },
      complete(hasSR) {
        if (hasSR) {
          [523.25, 659.25, 783.99, 1046.5].forEach((f) => tone(f, 0, 0.75, 'triangle', 0.07));
        } else {
          tone(523.25, 0, 0.22, 'sine', 0.07);
          tone(659.25, 0.08, 0.26, 'sine', 0.07);
          tone(783.99, 0.16, 0.38, 'triangle', 0.08);
        }
      },
    };
  })();

  // -------------------- Ambient Snow + Particle Burst Canvas --------------------
  const ParticleFX = (() => {
    const canvas = document.getElementById('fx-canvas');
    const ctx = canvas.getContext('2d');
    let w = 0;
    let h = 0;
    const snow = [];
    const bursts = [];

    function resize() {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
    }

    function initSnow() {
      snow.length = 0;
      const count = Math.min(72, Math.max(30, Math.floor(window.innerWidth / 22)));
      for (let i = 0; i < count; i++) {
        snow.push({
          x: Math.random() * w,
          y: Math.random() * h,
          r: 1.2 + Math.random() * 2.6,
          vy: 0.35 + Math.random() * 0.85,
          vx: (Math.random() - 0.5) * 0.4,
          alpha: 0.22 + Math.random() * 0.5,
        });
      }
    }

    function spawnBurst(tier, cx = w / 2, cy = h / 2) {
      const palettes = {
        N:  ['#b8f0ff', '#5ed4ff', '#ffffff'],
        R:  ['#fff2a6', '#ffd15c', '#5ed4ff', '#ffffff'],
        SR: ['#ff80cf', '#ffe97d', '#6ef7dc', '#7eb3ff', '#ffffff'],
      };
      const colors = palettes[tier] || palettes.N;
      const count = tier === 'SR' ? 110 : tier === 'R' ? 60 : 34;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = (tier === 'SR' ? 3.5 : 2.2) + Math.random() * (tier === 'SR' ? 9.5 : 6);
        bursts.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 1.2,
          size: 3 + Math.random() * (tier === 'SR' ? 6 : 4),
          color: colors[Math.floor(Math.random() * colors.length)],
          life: 1.0,
          decay: 0.012 + Math.random() * 0.016,
          spin: Math.random() * Math.PI,
        });
      }
    }

    function tick() {
      ctx.clearRect(0, 0, w, h);

      // Snowflakes
      for (const s of snow) {
        s.x += s.vx;
        s.y += s.vy;
        if (s.y > h + 6) { s.y = -6; s.x = Math.random() * w; }
        if (s.x < -6) s.x = w + 6;
        if (s.x > w + 6) s.x = -6;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(210, 240, 255, ${s.alpha})`;
        ctx.fill();
      }

      // Burst particles (diamonds / sparkles)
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
    initSnow();
    window.addEventListener('resize', () => { resize(); initSnow(); });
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
    statSrCount: document.getElementById('stat-sr-count'),
    statSrRate: document.getElementById('stat-sr-rate'),
    statRCount: document.getElementById('stat-r-count'),
    statRRate: document.getElementById('stat-r-rate'),
    statNCount: document.getElementById('stat-n-count'),
    statNRate: document.getElementById('stat-n-rate'),
    statUnique: document.getElementById('stat-unique'),
    statCatalog: document.getElementById('stat-catalog'),
    statCompPct: document.getElementById('stat-comp-pct'),

    summaryRankTitle: document.getElementById('summary-rank-title'),
    summaryRankComment: document.getElementById('summary-rank-comment'),
    sumTotalPulls: document.getElementById('sum-total-pulls'),
    sumUniqueKinds: document.getElementById('sum-unique-kinds'),
    sumSr: document.getElementById('sum-sr'),
    sumR: document.getElementById('sum-r'),
    sumN: document.getElementById('sum-n'),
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
    let rarity = 'N';
    if (r < table.SR && POOL_BY_RARITY.SR.length > 0) {
      rarity = 'SR';
    } else if (r < table.SR + table.R && POOL_BY_RARITY.R.length > 0) {
      rarity = 'R';
    } else if (POOL_BY_RARITY.N.length > 0) {
      rarity = 'N';
    } else {
      rarity = POOL_BY_RARITY.R.length > 0 ? 'R' : 'SR';
    }
    return pickRandom(POOL_BY_RARITY[rarity]);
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

    dom.hdrCatalogTotal.textContent = catalogSize;
    dom.titleCardCount.textContent = catalogSize;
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
    dom.statSrCount.textContent = state.rarityCounts.SR;
    dom.statSrRate.textContent = formatPct(state.rarityCounts.SR, state.totalPulls);
    dom.statRCount.textContent = state.rarityCounts.R;
    dom.statRRate.textContent = formatPct(state.rarityCounts.R, state.totalPulls);
    dom.statNCount.textContent = state.rarityCounts.N;
    dom.statNRate.textContent = formatPct(state.rarityCounts.N, state.totalPulls);
    dom.statUnique.textContent = unique;
    dom.statCompPct.textContent = `${Math.round((unique / Math.max(1, catalogSize)) * 100)}%`;

    if (unique === catalogSize && catalogSize > 0) {
      dom.continueDesc.textContent = 'おめでとうございます！全種類コンプリート達成！（累計記録はゲーム終了まで保持されます）';
    } else {
      const remaining = catalogSize - unique;
      dom.continueDesc.textContent = `全種コンプリートまであと ${remaining} 種！累計結果はゲーム終了まで保持されます。`;
    }
  }

  // -------------------- Title Showcase --------------------
  function renderTitleShowcase() {
    const srCard = POOL_BY_RARITY.SR[0] || CARDS[0];
    const rLeft = POOL_BY_RARITY.R[0] || CARDS[1] || srCard;
    const rRight = POOL_BY_RARITY.R[1] || POOL_BY_RARITY.N[0] || srCard;
    const featured = [
      { card: rLeft, cls: 'pos-left' },
      { card: srCard, cls: 'pos-center' },
      { card: rRight, cls: 'pos-right' },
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
    const hasSR = batch.some((item) => item.card.rarity === 'SR');
    const hasR = batch.some((item) => item.card.rarity === 'R');
    const topTier = hasSR ? 'SR' : hasR ? 'R' : 'N';
    // 55% chance of dramatic Gold -> Rainbow upgrade fakeout when SR is pulled!
    const useUpgradeFakeout = hasSR && Math.random() < 0.55;

    // Reset cutscene stage
    dom.summonStage.dataset.tier = 'N';
    dom.summonStage.classList.remove('shake');
    dom.summonFlashLayer.classList.remove('flash-go');
    dom.summonKicker.textContent = 'PENGUIN SUMMON';
    dom.summonMessage.textContent = '氷の結晶が共鳴しています…';
    showScreen('summon');

    AudioFX.summonStart();
    ParticleFX.spawnBurst('N');

    if (topTier === 'R' || useUpgradeFakeout) {
      schedule(() => {
        if (state.skipRequested) return;
        dom.summonStage.dataset.tier = 'R';
        dom.summonKicker.textContent = 'RARE SIGNAL!';
        dom.summonMessage.textContent = '結晶が黄金色に輝き出した！！';
        AudioFX.tierShift('R');
        ParticleFX.spawnBurst('R');
      }, 780);
    }

    if (hasSR) {
      const srDelay = useUpgradeFakeout ? 1550 : 880;
      schedule(() => {
        if (state.skipRequested) return;
        dom.summonStage.dataset.tier = 'SR';
        dom.summonStage.classList.add('shake');
        dom.summonKicker.textContent = useUpgradeFakeout ? '★ 昇格演出!! ★' : '★ SUPER RARE SIGNAL!! ★';
        dom.summonMessage.textContent = useUpgradeFakeout
          ? 'まさかの虹色昇格！！伝説の気配がする！！'
          : '七色のオーロラが爆発した！！SR確定！！';
        AudioFX.tierShift('SR');
        ParticleFX.spawnBurst('SR');
      }, srDelay);
    }

    const burstTime = hasSR && useUpgradeFakeout ? 2450 : 1800;
    schedule(() => {
      if (state.skipRequested) return;
      dom.summonFlashLayer.classList.add('flash-go');
      AudioFX.burst(topTier);
      ParticleFX.spawnBurst(topTier);
    }, burstTime);

    schedule(() => {
      if (state.skipRequested) return;
      enterResultsScreen(batch, false);
    }, burstTime + 420);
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

    // Build 10 flip cards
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
        footer.innerHTML = '<span class="guarantee-tag">10枠目 R以上確定</span>';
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

    // Staggered dramatic reveal choreography
    let delay = 220;
    let firstSRShown = false;

    slotElements.forEach(({ btn, entry }, idx) => {
      const stepDelay = delay;
      schedule(() => {
        if (!btn.classList.contains('is-flipped')) {
          flipSingleSlot(btn, entry, idx);
        }
        if (entry.card.rarity === 'SR' && !firstSRShown) {
          firstSRShown = true;
          openSrSpotlight(entry.card);
        }
      }, stepDelay);

      delay += entry.card.rarity === 'SR' ? 420 : entry.card.rarity === 'R' ? 250 : 155;
    });

    schedule(() => {
      finishBatchReveal(batch);
    }, delay + 260);
  }

  function flipSingleSlot(btn, entry, idx = 0) {
    btn.classList.add('is-flipped');
    AudioFX.flip(entry.card.rarity, idx);
    if (entry.card.rarity === 'R' || entry.card.rarity === 'SR') {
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

    const counts = { SR: 0, R: 0, N: 0 };
    batch.forEach((b) => { counts[b.card.rarity] += 1; });

    const badgeHtml = [];
    if (counts.SR > 0) badgeHtml.push(`<span class="batch-badge batch-badge-sr">SR ×${counts.SR}</span>`);
    if (counts.R > 0)  badgeHtml.push(`<span class="batch-badge batch-badge-r">R ×${counts.R}</span>`);
    if (counts.N > 0)  badgeHtml.push(`<span class="batch-badge batch-badge-n">N ×${counts.N}</span>`);
    dom.batchBadges.innerHTML = badgeHtml.join('');

    if (counts.SR > 0) {
      dom.resultsHeading.textContent = '★ 奇跡のSR降臨！！ ★';
    } else if (counts.R >= 2) {
      dom.resultsHeading.textContent = 'レア大量ゲット！！';
    } else {
      dom.resultsHeading.textContent = '10連召喚 完了！';
    }

    syncSessionUI();
    AudioFX.complete(counts.SR > 0);
  }

  // -------------------- SR Spotlight Overlay --------------------
  function openSrSpotlight(card) {
    dom.srSpotlightImg.src = `./${card.image}`;
    dom.srSpotlightName.textContent = `${card.displayId} ${card.name}`;
    dom.srSpotlightSub.textContent = `${card.subtitle} — ${card.flavor}`;
    dom.srSpotlight.classList.remove('hidden');
    ParticleFX.spawnBurst('SR');
  }

  function closeSrSpotlight() {
    AudioFX.click();
    dom.srSpotlight.classList.add('hidden');
  }

  // -------------------- Final Summary Screen (Game End) --------------------
  function openFinalSummary() {
    AudioFX.click();
    clearScheduled();
    state.isAnimating = false;

    const total = state.totalPulls;
    const sr = state.rarityCounts.SR;
    const r = state.rarityCounts.R;
    const n = state.rarityCounts.N;
    const unique = uniqueOwnedCount();
    const catalog = CARDS.length;

    // Parody gacha luck rank
    let rankTitle = '氷原の飼育員見習い';
    let rankComment = 'えだまめちゃんとの旅はまだ始まったばかり！またいつでも引きに来てください。';

    if (unique === catalog && sr >= 2) {
      rankTitle = '伝説のえだまめちゃん神（ゴッド）';
      rankComment = `全${catalog}種コンプリート＆SR ${sr}枚！もはや南極の支配者レベルの豪運です！`;
    } else if (unique === catalog) {
      rankTitle = '全種コンプ達成・ペンギンマスター';
      rankComment = `見事、全${catalog}種類のえだまめちゃんを完全制覇しました！`;
    } else if (sr >= 1 && total <= 30) {
      rankTitle = '神引きオーロラ召喚士';
      rankComment = `わずか${total}連で1%のSRを引き当てる驚異の引き強！！`;
    } else if (sr >= 1) {
      rankTitle = '奇跡を目撃せし飼育員';
      rankComment = `SR「伝説のふわふわヒナ時代」を無事お迎え！素晴らしいガチャ運でした。`;
    } else if (total >= 100) {
      rankTitle = '不屈の沼ダイバー';
      rankComment = `${total}連の熱意に拍手！次こそきっと虹色のオーロラが見えるはず…！`;
    } else if (r >= Math.max(2, Math.ceil(total * 0.18))) {
      rankTitle = '黄金バケツの愛されし者';
      rankComment = `Rカードの排出率が絶好調！えだまめちゃんに好かれています。`;
    }

    dom.summaryRankTitle.textContent = rankTitle;
    dom.summaryRankComment.textContent = rankComment;
    dom.sumTotalPulls.textContent = `${total}連`;
    dom.sumUniqueKinds.textContent = `${unique} / ${catalog}種`;
    dom.sumSr.textContent = `${sr}枚 (${formatPct(sr, total)})`;
    dom.sumR.textContent = `${r}枚 (${formatPct(r, total)})`;
    dom.sumN.textContent = `${n}枚 (${formatPct(n, total)})`;

    // Render all unique acquired cards sorted SR -> R -> N -> ID
    const rarityOrder = { SR: 0, R: 1, N: 2 };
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
    state.rarityCounts = { SR: 0, R: 0, N: 0 };
    state.ownedCounts = {};
    state.history = [];
    state.currentBatch = [];
    state.isAnimating = false;
    syncSessionUI();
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

  // -------------------- Modals: Drop Rates (Dynamic for 10~150+ cards) --------------------
  function openRatesModal() {
    AudioFX.click();

    const tiers = [
      { key: 'SR', label: 'SR（スーパーレア）' },
      { key: 'R',  label: 'R（レア）' },
      { key: 'N',  label: 'N（ノーマル）' },
    ];

    dom.ratesSummaryTbody.innerHTML = tiers.map(({ key, label }) => {
      const count = POOL_BY_RARITY[key].length;
      const normalPct = `${(RATES.NORMAL_SLOT[key] * 100).toFixed(1)}%`;
      const tenthPct = `${(RATES.TENTH_SLOT[key] * 100).toFixed(1)}%`;
      return `
        <tr>
          <td><span class="rarity-pill" data-rarity="${key}">${key}</span> ${label}</td>
          <td>${count}種</td>
          <td><strong>${normalPct}</strong></td>
          <td><strong>${tenthPct}</strong></td>
        </tr>
      `;
    }).join('');

    const rarityOrder = { SR: 0, R: 1, N: 2 };
    const sorted = [...CARDS].sort((a, b) => (rarityOrder[a.rarity] - rarityOrder[b.rarity]) || a.id.localeCompare(b.id));

    dom.ratesCardsList.innerHTML = sorted.map((card) => {
      const poolLen = Math.max(1, POOL_BY_RARITY[card.rarity].length);
      const normalEach = ((RATES.NORMAL_SLOT[card.rarity] / poolLen) * 100).toFixed(3);
      const tenthEach = ((RATES.TENTH_SLOT[card.rarity] / poolLen) * 100).toFixed(3);
      return `
        <div class="rates-card-row">
          <span class="rarity-pill" data-rarity="${card.rarity}">${card.rarity}</span>
          <code>${card.displayId}</code>
          <span><strong>${card.name}</strong> <small style="color:var(--text-muted)">(${card.subtitle})</small></span>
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
      // On title screen before any pulls, let players preview lineup clearly; once playing, silhouette unowned!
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
      const sr = batch.cards.filter((c) => c.rarity === 'SR').length;
      const r = batch.cards.filter((c) => c.rarity === 'R').length;
      const cardEl = document.createElement('div');
      cardEl.className = 'history-batch-card';
      cardEl.innerHTML = `
        <div class="history-batch-head">
          <span>第${batch.batchNo}回（10連）</span>
          <span>SR: ${sr} / R: ${r} / N: ${10 - sr - r}</span>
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
    dom.btnCloseSrSpotlight.addEventListener('click', closeSrSpotlight);

    dom.btnHomeLogo.addEventListener('click', () => {
      if (state.isAnimating) return;
      AudioFX.click();
      if (state.totalPulls > 0 && dom.screens.results.classList.contains('active')) {
        // Confirm end or stay? Jump to summary so cumulative stats aren't silently lost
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

    // Detail card / cutout switcher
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

    // Collection mode tabs & filters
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

    // Modal close buttons & backdrop clicks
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

    // Escape key closes modals
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-overlay:not(.hidden)').forEach((el) => el.classList.add('hidden'));
        if (!dom.srSpotlight.classList.contains('hidden')) {
          closeSrSpotlight();
        }
      }
    });
  }

  // -------------------- Init --------------------
  renderTitleShowcase();
  syncSessionUI();
  bindEvents();
})();
