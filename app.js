/* ==========================================================================
   台股分析 — Frontend Application Logic
   Pure ES6+, zero external dependencies, high-DPI Canvas K-Line Chart
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_KEY = 'tw_stock_watchlist_v1';
  const TABS = ['watchlist', 'analysis', 'dividends'];

  const COLORS = {
    up: '#ef4444',
    upBright: '#f25555',
    upVolume: 'rgba(239, 68, 68, 0.30)',
    down: '#22c55e',
    downVolume: 'rgba(34, 197, 94, 0.30)',
    flat: '#9ca3af',
    ma20: '#facc15',
    ma60: '#3b82f6',
    grid: 'rgba(255, 255, 255, 0.06)',
    axisText: '#6b7280',
    crosshair: 'rgba(212, 175, 106, 0.55)',
    divider: 'rgba(255, 255, 255, 0.08)',
  };

  /* ------------------------------------------------------------------------
     Application State
     ------------------------------------------------------------------------ */
  const state = {
    data: null,
    watchlist: [],
    activeTab: 'watchlist',
    selectedTicker: null,
    klineRange: '3m', // '3m' (60 days) | '6m' (all days)
    instRange: '1d',  // '1d' | '5d'
    showAllEtfs: false,
    modalOpen: false,
  };

  /* ------------------------------------------------------------------------
     DOM References
     ------------------------------------------------------------------------ */
  const dom = {
    dateBadge: document.getElementById('data-date-badge'),
    lastUpdated: document.getElementById('last-updated'),
    tabBtns: Array.from(document.querySelectorAll('.tab-btn')),
    tabIndicator: document.getElementById('tab-indicator'),
    loadingState: document.getElementById('loading-state'),
    errorState: document.getElementById('error-state'),
    errorDetail: document.getElementById('error-detail'),
    retryBtn: document.getElementById('retry-btn'),

    panels: {
      watchlist: document.getElementById('panel-watchlist'),
      analysis: document.getElementById('panel-analysis'),
      dividends: document.getElementById('panel-dividends'),
    },

    // Tab 1
    watchlistCount: document.getElementById('watchlist-count'),
    watchlistCards: document.getElementById('watchlist-cards'),
    openManageBtn: document.getElementById('open-manage-btn'),

    // Tab 2
    stockSelector: document.getElementById('stock-selector'),
    analysisContent: document.getElementById('analysis-content'),
    analysisHero: document.getElementById('analysis-hero'),
    klineRangeToggle: document.getElementById('kline-range-toggle'),
    crosshairBar: document.getElementById('chart-crosshair-bar'),
    chartWrap: document.getElementById('chart-canvas-wrap'),
    klineCanvas: document.getElementById('kline-canvas'),
    instDateLabel: document.getElementById('inst-date-label'),
    instRangeToggle: document.getElementById('inst-range-toggle'),
    instGrid: document.getElementById('inst-grid'),
    epsBody: document.getElementById('eps-body'),
    backtestPeriod: document.getElementById('backtest-period'),
    backtestBody: document.getElementById('backtest-body'),

    // Tab 3
    dividendsCount: document.getElementById('dividends-count'),
    showAllEtfsToggle: document.getElementById('show-all-etfs-toggle'),
    dividendsList: document.getElementById('dividends-list'),

    // Modal
    modal: document.getElementById('watchlist-modal'),
    modalSubtitle: document.getElementById('modal-subtitle'),
    catalogList: document.getElementById('catalog-list'),
    closeManageBtn: document.getElementById('close-manage-btn'),
    resetWatchlistBtn: document.getElementById('reset-watchlist-btn'),
  };

  /* ------------------------------------------------------------------------
     Null-Safe Formatters & Helpers
     ------------------------------------------------------------------------ */
  function isNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function dirClass(val) {
    if (!isNum(val) || val === 0) return 'val-flat';
    return val > 0 ? 'val-up' : 'val-down';
  }

  function badgeClass(val) {
    if (!isNum(val) || val === 0) return 'is-flat';
    return val > 0 ? 'is-up' : 'is-down';
  }

  function formatPrice(val) {
    if (!isNum(val)) return '—';
    const abs = Math.abs(val);
    let decimals = 2;
    if (abs >= 100) {
      const hasHundredth = Math.abs(Math.round(val * 100) % 10) !== 0;
      decimals = hasHundredth ? 2 : 1;
    }
    return val.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  function formatSignedPrice(val) {
    if (!isNum(val)) return '—';
    if (val === 0) return '0.00';
    const sign = val > 0 ? '+' : '-';
    return `${sign}${formatPrice(Math.abs(val))}`;
  }

  function formatPct(val, { signed = true, decimals = 2 } = {}) {
    if (!isNum(val)) return '—';
    const sign = signed && val > 0 ? '+' : '';
    return `${sign}${val.toFixed(decimals)}%`;
  }

  function formatPE(val) {
    if (!isNum(val)) return '—';
    return val.toFixed(1);
  }

  function formatYield(val) {
    if (!isNum(val)) return '—';
    return `${val.toFixed(2)}%`;
  }

  function formatLots(val, { signed = true, withUnit = true } = {}) {
    if (!isNum(val)) return '—';
    const rounded = Math.round(val);
    const sign = signed && rounded > 0 ? '+' : '';
    const numStr = `${sign}${rounded.toLocaleString('en-US')}`;
    return withUnit ? `${numStr} 張` : numStr;
  }

  function formatDividendCash(val) {
    if (!isNum(val)) return null;
    // Keep at least 2 decimals, up to 4 if precision exists
    const fixed4 = val.toFixed(4);
    const trimmed = fixed4.replace(/0+$/, '');
    const parts = trimmed.split('.');
    const decimals = Math.max(2, (parts[1] || '').length);
    return `${val.toFixed(decimals)} 元`;
  }

  function formatTimestamp(iso) {
    if (!iso || typeof iso !== 'string') return '更新時間 —';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) {
      return `更新 ${iso}`;
    }
    try {
      const fmt = new Intl.DateTimeFormat('zh-TW', {
        timeZone: 'Asia/Taipei',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      return `更新 ${fmt.format(d)}`;
    } catch {
      return `更新 ${iso.slice(0, 16).replace('T', ' ')}`;
    }
  }

  function getCatalogOrder() {
    if (!state.data || !state.data.stocks) return [];
    const stocks = state.data.stocks;
    const order = Array.isArray(state.data.catalog_order)
      ? state.data.catalog_order.filter((t) => Boolean(stocks[t]))
      : [];
    const seen = new Set(order);
    Object.keys(stocks).forEach((t) => {
      if (!seen.has(t)) order.push(t);
    });
    return order;
  }

  function getDefaultWatchlist() {
    if (!state.data || !state.data.stocks) return [];
    const stocks = state.data.stocks;
    if (Array.isArray(state.data.default_watchlist)) {
      const valid = state.data.default_watchlist.filter((t) => Boolean(stocks[t]));
      if (valid.length > 0) return valid;
    }
    return getCatalogOrder().slice(0, 8);
  }

  function loadWatchlist() {
    const stocks = state.data?.stocks || {};
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter((t) => typeof t === 'string' && Boolean(stocks[t]));
        }
      }
    } catch {
      // Ignore storage errors (private mode / quota)
    }
    return getDefaultWatchlist();
  }

  function saveWatchlist() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state.watchlist));
    } catch {
      // Ignore storage errors
    }
  }

  function ensureValidSelectedTicker() {
    const stocks = state.data?.stocks || {};
    if (state.selectedTicker && stocks[state.selectedTicker]) {
      return;
    }
    if (state.watchlist.length > 0 && stocks[state.watchlist[0]]) {
      state.selectedTicker = state.watchlist[0];
      return;
    }
    const catalog = getCatalogOrder();
    state.selectedTicker = catalog.length > 0 ? catalog[0] : null;
  }

  /* ------------------------------------------------------------------------
     High-DPI HTML5 Canvas K-Line Chart
     ------------------------------------------------------------------------ */
  class KlineChart {
    constructor(canvas, wrap, crosshairBar) {
      this.canvas = canvas;
      this.wrap = wrap;
      this.crosshairBar = crosshairBar;
      this.ctx = canvas.getContext('2d');
      this.candles = [];
      this.hoverIndex = null;
      this.plotRect = null;
      this.stepX = 0;
      this.isPointerDown = false;
      this.resizeObserver = null;

      this._bindEvents();
    }

    setData(candles) {
      this.candles = Array.isArray(candles)
        ? candles.filter((c) => c && isNum(c.open) && isNum(c.high) && isNum(c.low) && isNum(c.close))
        : [];
      this.hoverIndex = null;
      this.render();
    }

    _bindEvents() {
      const getIndexFromClientX = (clientX) => {
        if (!this.plotRect || this.candles.length === 0) return null;
        const rect = this.canvas.getBoundingClientRect();
        const x = clientX - rect.left;
        const rel = x - this.plotRect.left;
        const idx = Math.floor(rel / this.stepX);
        return Math.max(0, Math.min(this.candles.length - 1, idx));
      };

      // Mouse interaction
      this.canvas.addEventListener('mousemove', (e) => {
        if (this.candles.length === 0) return;
        const idx = getIndexFromClientX(e.clientX);
        if (idx !== this.hoverIndex) {
          this.hoverIndex = idx;
          this.render();
        }
      });

      this.canvas.addEventListener('mouseleave', () => {
        if (this.hoverIndex !== null) {
          this.hoverIndex = null;
          this.render();
        }
      });

      // Touch interaction (tap or horizontal drag)
      this.canvas.addEventListener(
        'touchstart',
        (e) => {
          if (this.candles.length === 0 || !e.touches[0]) return;
          this.isPointerDown = true;
          const idx = getIndexFromClientX(e.touches[0].clientX);
          if (idx !== this.hoverIndex) {
            this.hoverIndex = idx;
            this.render();
          }
        },
        { passive: true }
      );

      this.canvas.addEventListener(
        'touchmove',
        (e) => {
          if (!this.isPointerDown || this.candles.length === 0 || !e.touches[0]) return;
          const idx = getIndexFromClientX(e.touches[0].clientX);
          if (idx !== this.hoverIndex) {
            this.hoverIndex = idx;
            this.render();
          }
        },
        { passive: true }
      );

      this.canvas.addEventListener('touchend', () => {
        this.isPointerDown = false;
      });

      // Resize handling
      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(() => {
          if (state.activeTab === 'analysis') {
            this.render();
          }
        });
        this.resizeObserver.observe(this.wrap);
      } else {
        window.addEventListener('resize', () => {
          if (state.activeTab === 'analysis') {
            this.render();
          }
        });
      }
    }

    _updateCrosshairBar() {
      if (this.candles.length === 0) {
        this.crosshairBar.innerHTML =
          '<div class="crosshair-row"><span class="ch-k">暫無 K 線資料</span></div>';
        return;
      }
      const idx = this.hoverIndex !== null ? this.hoverIndex : this.candles.length - 1;
      const c = this.candles[idx];
      const isUp = c.close >= c.open;
      const closeCls = isUp ? 'val-up' : 'val-down';

      this.crosshairBar.innerHTML = `
        <div class="crosshair-row">
          <span class="crosshair-date">${escapeHtml(c.date || '—')}</span>
          <span class="ch-kv"><span class="ch-k">開</span><span class="ch-v">${formatPrice(c.open)}</span></span>
          <span class="ch-kv"><span class="ch-k">高</span><span class="ch-v">${formatPrice(c.high)}</span></span>
          <span class="ch-kv"><span class="ch-k">低</span><span class="ch-v">${formatPrice(c.low)}</span></span>
          <span class="ch-kv"><span class="ch-k">收</span><span class="ch-v ${closeCls}">${formatPrice(c.close)}</span></span>
        </div>
        <div class="crosshair-row">
          <span class="ch-kv"><span class="ch-k">20MA</span><span class="ch-v is-ma20">${formatPrice(c.ma20)}</span></span>
          <span class="ch-kv"><span class="ch-k">60MA</span><span class="ch-v is-ma60">${formatPrice(c.ma60)}</span></span>
          <span class="ch-kv"><span class="ch-k">量</span><span class="ch-v">${formatLots(c.volume_lots, { signed: false, withUnit: true })}</span></span>
        </div>
      `;
    }

    render() {
      this._updateCrosshairBar();

      const width = this.wrap.clientWidth;
      const height = this.wrap.clientHeight;
      if (!width || !height) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
      this.canvas.style.width = `${width}px`;
      this.canvas.style.height = `${height}px`;

      const ctx = this.ctx;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      if (this.candles.length === 0) {
        ctx.fillStyle = COLORS.axisText;
        ctx.font = '12px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('暫無 K 線資料', width / 2, height / 2);
        return;
      }

      const pad = { top: 8, right: 50, bottom: 20, left: 4 };
      const plotW = Math.max(10, width - pad.left - pad.right);
      const totalH = Math.max(10, height - pad.top - pad.bottom);

      // Reserve bottom 18% of drawable height for subtle volume bars
      const volGap = 8;
      const volH = Math.round(totalH * 0.18);
      const priceH = totalH - volH - volGap;
      const priceTop = pad.top;
      const priceBottom = priceTop + priceH;
      const volTop = priceBottom + volGap;
      const volBottom = volTop + volH;

      this.plotRect = { left: pad.left, top: priceTop, width: plotW, height: totalH };

      // Compute price range including high/low and visible MA20/MA60
      let minP = Infinity;
      let maxP = -Infinity;
      let maxVol = 0;

      for (const c of this.candles) {
        if (c.low < minP) minP = c.low;
        if (c.high > maxP) maxP = c.high;
        if (isNum(c.ma20)) {
          if (c.ma20 < minP) minP = c.ma20;
          if (c.ma20 > maxP) maxP = c.ma20;
        }
        if (isNum(c.ma60)) {
          if (c.ma60 < minP) minP = c.ma60;
          if (c.ma60 > maxP) maxP = c.ma60;
        }
        if (isNum(c.volume_lots) && c.volume_lots > maxVol) {
          maxVol = c.volume_lots;
        }
      }

      if (maxP <= minP) {
        maxP = minP + 1;
      }
      const pMargin = (maxP - minP) * 0.07;
      minP -= pMargin;
      maxP += pMargin;

      const priceToY = (p) => priceTop + ((maxP - p) / (maxP - minP)) * priceH;

      // Gridlines & right price axis (4 intervals = 5 labels)
      const gridLevels = 4;
      ctx.font = '10.5px "SF Mono", ui-monospace, Menlo, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      for (let i = 0; i <= gridLevels; i++) {
        const ratio = i / gridLevels;
        const y = Math.round(priceTop + ratio * priceH) + 0.5;
        const priceVal = maxP - ratio * (maxP - minP);

        ctx.strokeStyle = COLORS.grid;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + plotW, y);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.fillStyle = COLORS.axisText;
        ctx.fillText(formatPrice(priceVal), width - 2, y);
      }

      // Subtle separator between price area and volume area
      ctx.strokeStyle = COLORS.divider;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, Math.round(volTop - volGap / 2) + 0.5);
      ctx.lineTo(pad.left + plotW, Math.round(volTop - volGap / 2) + 0.5);
      ctx.stroke();

      // Candle sizing
      const n = this.candles.length;
      const stepX = plotW / n;
      this.stepX = stepX;
      const bodyW = Math.max(1.5, Math.min(8, stepX * 0.66));

      // Draw Volume Bars & Candlesticks
      for (let i = 0; i < n; i++) {
        const c = this.candles[i];
        const cx = pad.left + (i + 0.5) * stepX;
        const isUp = c.close >= c.open;

        // Volume bar
        if (maxVol > 0 && isNum(c.volume_lots) && c.volume_lots > 0) {
          const vh = Math.max(1, (c.volume_lots / maxVol) * volH);
          ctx.fillStyle = isUp ? COLORS.upVolume : COLORS.downVolume;
          ctx.fillRect(cx - bodyW / 2, volBottom - vh, bodyW, vh);
        }

        // Candlestick wick
        const yHigh = priceToY(c.high);
        const yLow = priceToY(c.low);
        const yOpen = priceToY(c.open);
        const yClose = priceToY(c.close);
        const color = isUp ? COLORS.up : COLORS.down;

        const wickX = Math.round(cx) + 0.5;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(wickX, yHigh);
        ctx.lineTo(wickX, yLow);
        ctx.stroke();

        // Candlestick body
        const bodyTop = Math.min(yOpen, yClose);
        const bodyHeight = Math.max(1.2, Math.abs(yClose - yOpen));
        ctx.fillStyle = color;
        ctx.fillRect(cx - bodyW / 2, bodyTop, bodyW, bodyHeight);
      }

      // Draw Moving Average Lines (60MA first, then 20MA on top)
      this._drawMaLine(ctx, 'ma60', COLORS.ma60, pad.left, stepX, priceToY);
      this._drawMaLine(ctx, 'ma20', COLORS.ma20, pad.left, stepX, priceToY);

      // X-axis date ticks (start, middle, end)
      ctx.fillStyle = COLORS.axisText;
      ctx.font = '10px "SF Mono", ui-monospace, Menlo, monospace';
      ctx.textBaseline = 'top';
      const dateY = volBottom + 5;

      const formatShortDate = (d) => (d && d.length >= 10 ? d.slice(5) : d || '');
      const tickIndices = n <= 2 ? [0, n - 1] : [0, Math.floor((n - 1) / 2), n - 1];
      const uniqueTicks = Array.from(new Set(tickIndices));

      uniqueTicks.forEach((idx, pos) => {
        const cx = pad.left + (idx + 0.5) * stepX;
        const label = formatShortDate(this.candles[idx].date);
        if (pos === 0) {
          ctx.textAlign = 'left';
          ctx.fillText(label, pad.left, dateY);
        } else if (pos === uniqueTicks.length - 1) {
          ctx.textAlign = 'right';
          ctx.fillText(label, pad.left + plotW, dateY);
        } else {
          ctx.textAlign = 'center';
          ctx.fillText(label, cx, dateY);
        }
      });

      // Interactive Crosshair
      if (this.hoverIndex !== null && this.candles[this.hoverIndex]) {
        const c = this.candles[this.hoverIndex];
        const cx = Math.round(pad.left + (this.hoverIndex + 0.5) * stepX) + 0.5;
        const cy = Math.round(priceToY(c.close)) + 0.5;

        ctx.save();
        ctx.strokeStyle = COLORS.crosshair;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);

        // Vertical line
        ctx.beginPath();
        ctx.moveTo(cx, priceTop);
        ctx.lineTo(cx, volBottom);
        ctx.stroke();

        // Horizontal line at close
        ctx.beginPath();
        ctx.moveTo(pad.left, cy);
        ctx.lineTo(pad.left + plotW, cy);
        ctx.stroke();
        ctx.setLineDash([]);

        // Price tag on right axis
        const tagText = formatPrice(c.close);
        const tagW = pad.right - 2;
        const tagH = 16;
        const tagX = pad.left + plotW + 2;
        const tagY = Math.max(priceTop, Math.min(priceBottom - tagH, cy - tagH / 2));

        ctx.fillStyle = '#2b2f38';
        ctx.strokeStyle = COLORS.crosshair;
        ctx.lineWidth = 1;
        ctx.fillRect(tagX, tagY, tagW, tagH);
        ctx.strokeRect(tagX, tagY, tagW, tagH);

        ctx.fillStyle = '#f3f4f6';
        ctx.font = '10px "SF Mono", ui-monospace, Menlo, monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(tagText, width - 3, tagY + tagH / 2 + 0.5);

        // Close point highlight dot
        ctx.fillStyle = c.close >= c.open ? COLORS.upBright : COLORS.down;
        ctx.beginPath();
        ctx.arc(cx, cy, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    _drawMaLine(ctx, field, color, padLeft, stepX, priceToY) {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      let drawing = false;
      ctx.beginPath();
      for (let i = 0; i < this.candles.length; i++) {
        const val = this.candles[i][field];
        if (!isNum(val)) {
          drawing = false;
          continue;
        }
        const x = padLeft + (i + 0.5) * stepX;
        const y = priceToY(val);
        if (!drawing) {
          ctx.moveTo(x, y);
          drawing = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  const klineChart = new KlineChart(dom.klineCanvas, dom.chartWrap, dom.crosshairBar);

  /* ------------------------------------------------------------------------
     Tab Navigation
     ------------------------------------------------------------------------ */
  function setActiveTab(tabName) {
    if (!TABS.includes(tabName)) return;
    state.activeTab = tabName;

    const idx = TABS.indexOf(tabName);
    dom.tabIndicator.style.transform = `translateX(${idx * 100}%)`;

    dom.tabBtns.forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    if (!state.data) return;

    TABS.forEach((t) => {
      dom.panels[t].classList.toggle('is-hidden', t !== tabName);
    });

    if (tabName === 'watchlist') {
      renderWatchlist();
    } else if (tabName === 'analysis') {
      ensureValidSelectedTicker();
      renderAnalysis();
      // Ensure canvas measures cleanly after display becomes visible
      requestAnimationFrame(() => klineChart.render());
    } else if (tabName === 'dividends') {
      renderDividends();
    }
  }

  /* ------------------------------------------------------------------------
     Header Rendering
     ------------------------------------------------------------------------ */
  function renderHeader() {
    const dataDate = state.data?.data_date;
    dom.dateBadge.textContent = dataDate ? `資料日期 ${dataDate}` : '資料日期 —';
    dom.lastUpdated.textContent = formatTimestamp(state.data?.generated_at);
  }

  /* ------------------------------------------------------------------------
     TAB 1: 自選股 Rendering
     ------------------------------------------------------------------------ */
  function renderWatchlist() {
    const stocks = state.data?.stocks || {};
    const list = state.watchlist.filter((t) => Boolean(stocks[t]));

    dom.watchlistCount.textContent = `自選標的 · ${list.length} 檔`;

    if (list.length === 0) {
      dom.watchlistCards.innerHTML = `
        <div class="empty-card">
          <h3 class="empty-title">尚未加入任何自選股</h3>
          <p class="empty-desc">點擊下方按鈕從台股與 ETF 清單中挑選想追蹤的標的。</p>
          <button type="button" class="btn-gold-outline" id="empty-add-btn">＋ 管理自選</button>
        </div>
      `;
      const btn = document.getElementById('empty-add-btn');
      if (btn) btn.addEventListener('click', openModal);
      return;
    }

    const html = list
      .map((ticker) => {
        const s = stocks[ticker];
        const foreign5d = isNum(s.foreign_5d_lots)
          ? s.foreign_5d_lots
          : s.institutional && isNum(s.institutional.foreign_5d_lots)
            ? s.institutional.foreign_5d_lots
            : null;

        const ma60Tag =
          s.below_ma60 === true ? '<span class="ma60-pill">跌破季線</span>' : '';

        return `
          <button type="button" class="stock-card" data-ticker="${escapeHtml(s.ticker)}">
            <div class="stock-card-top">
              <div class="stock-identity">
                <div class="stock-name-row">
                  <span class="stock-name">${escapeHtml(s.name || s.ticker)}</span>
                  <span class="stock-ticker">${escapeHtml(s.ticker)}</span>
                  ${ma60Tag}
                </div>
              </div>
              <div class="stock-price-col">
                <span class="stock-close tabular-nums ${dirClass(s.change_pct)}">${formatPrice(s.close)}</span>
                <span class="pct-badge tabular-nums ${badgeClass(s.change_pct)}">${formatPct(s.change_pct)}</span>
              </div>
            </div>
            <div class="stock-metrics-row">
              <div class="metric-cell">
                <span class="metric-label">本益比</span>
                <span class="metric-val tabular-nums">${formatPE(s.pe)}</span>
              </div>
              <div class="metric-cell">
                <span class="metric-label">殖利率</span>
                <span class="metric-val tabular-nums">${formatYield(s.yield_pct)}</span>
              </div>
              <div class="metric-cell">
                <span class="metric-label">外資近5日</span>
                <span class="metric-val tabular-nums ${dirClass(foreign5d)}">${formatLots(foreign5d)}</span>
              </div>
            </div>
          </button>
        `;
      })
      .join('');

    dom.watchlistCards.innerHTML = html;
  }

  /* ------------------------------------------------------------------------
     TAB 2: 個股分析 Rendering
     ------------------------------------------------------------------------ */
  function renderAnalysis() {
    const stocks = state.data?.stocks || {};
    ensureValidSelectedTicker();

    // Build selector chips from user watchlist (if selected ticker isn't in watchlist, include it first)
    const chipTickers = state.watchlist.filter((t) => Boolean(stocks[t]));
    if (state.selectedTicker && !chipTickers.includes(state.selectedTicker) && stocks[state.selectedTicker]) {
      chipTickers.unshift(state.selectedTicker);
    }

    if (chipTickers.length === 0) {
      dom.stockSelector.innerHTML = '';
      dom.analysisContent.classList.add('is-hidden');
      return;
    }

    dom.analysisContent.classList.remove('is-hidden');

    dom.stockSelector.innerHTML = chipTickers
      .map((ticker) => {
        const s = stocks[ticker];
        const active = ticker === state.selectedTicker;
        return `
          <button
            type="button"
            class="stock-chip ${active ? 'is-active' : ''}"
            role="option"
            aria-selected="${active}"
            data-ticker="${escapeHtml(ticker)}"
          >
            <span>${escapeHtml(s.name || ticker)}</span>
            <span class="chip-ticker">${escapeHtml(ticker)}</span>
          </button>
        `;
      })
      .join('');

    // Scroll active chip into view smoothly
    const activeChip = dom.stockSelector.querySelector('.stock-chip.is-active');
    if (activeChip && typeof activeChip.scrollIntoView === 'function') {
      activeChip.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }

    const stock = stocks[state.selectedTicker];
    if (!stock) return;

    renderAnalysisHero(stock);
    renderAnalysisKline(stock);
    renderAnalysisInstitutional(stock);
    renderAnalysisEps(stock);
    renderAnalysisBacktest(stock);
  }

  function renderAnalysisHero(s) {
    const ma60Tag = s.below_ma60 === true ? '<span class="ma60-pill">跌破季線</span>' : '';
    const changeVal = isNum(s.change) ? formatSignedPrice(s.change) : '—';
    const pctVal = isNum(s.change_pct) ? formatPct(s.change_pct) : '—';
    const changeCombined =
      isNum(s.change) && isNum(s.change_pct)
        ? `${changeVal} (${pctVal})`
        : isNum(s.change_pct)
          ? pctVal
          : '—';

    const priceColor = dirClass(isNum(s.change_pct) ? s.change_pct : s.change);

    dom.analysisHero.innerHTML = `
      <div class="hero-top">
        <div class="hero-title-row">
          <h2 class="hero-name">${escapeHtml(s.name || s.ticker)}</h2>
          <span class="hero-ticker">${escapeHtml(s.ticker)}</span>
          ${ma60Tag}
        </div>
      </div>
      <div class="hero-price-row">
        <span class="hero-close tabular-nums ${priceColor}">${formatPrice(s.close)}</span>
        <span class="hero-change tabular-nums ${priceColor}">${changeCombined}</span>
      </div>
      <div class="hero-ma-strip">
        <div class="hero-stat">
          <span class="hero-stat-label"><i class="dot dot-ma20"></i>20MA 月線</span>
          <span class="hero-stat-val tabular-nums">${formatPrice(s.ma20)}</span>
        </div>
        <div class="hero-stat">
          <span class="hero-stat-label"><i class="dot dot-ma60"></i>60MA 季線</span>
          <span class="hero-stat-val tabular-nums">${formatPrice(s.ma60)}</span>
        </div>
        <div class="hero-stat">
          <span class="hero-stat-label">成交量</span>
          <span class="hero-stat-val tabular-nums">${formatLots(s.volume_lots, { signed: false, withUnit: true })}</span>
        </div>
      </div>
    `;
  }

  function renderAnalysisKline(s) {
    const allKline = Array.isArray(s.kline) ? s.kline : [];
    const sliced = state.klineRange === '3m' ? allKline.slice(-60) : allKline;

    // Update toggle UI state
    dom.klineRangeToggle.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.range === state.klineRange);
    });

    klineChart.setData(sliced);
  }

  function renderAnalysisInstitutional(s) {
    const inst = s.institutional || {};
    dom.instDateLabel.textContent = inst.date ? `資料日 ${inst.date} · 單位：張` : '單位：張';

    dom.instRangeToggle.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.inst === state.instRange);
    });

    let foreign, trust, dealer, total;
    if (state.instRange === '1d') {
      foreign = isNum(inst.foreign_lots) ? inst.foreign_lots : null;
      trust = isNum(inst.trust_lots) ? inst.trust_lots : null;
      dealer = isNum(inst.dealer_lots) ? inst.dealer_lots : null;
      if (isNum(inst.total_lots)) {
        total = inst.total_lots;
      } else {
        const nums = [foreign, trust, dealer].filter(isNum);
        total = nums.length > 0 ? nums.reduce((a, b) => a + b, 0) : null;
      }
    } else {
      foreign = isNum(inst.foreign_5d_lots)
        ? inst.foreign_5d_lots
        : isNum(s.foreign_5d_lots)
          ? s.foreign_5d_lots
          : null;
      trust = isNum(inst.trust_5d_lots) ? inst.trust_5d_lots : null;
      dealer = isNum(inst.dealer_5d_lots) ? inst.dealer_5d_lots : null;
      if (isNum(inst.total_5d_lots)) {
        total = inst.total_5d_lots;
      } else {
        const nums = [foreign, trust, dealer].filter(isNum);
        total = nums.length > 0 ? nums.reduce((a, b) => a + b, 0) : null;
      }
    }

    const items = [
      { label: '外資', val: foreign, isTotal: false },
      { label: '投信', val: trust, isTotal: false },
      { label: '自營商', val: dealer, isTotal: false },
      { label: '合計', val: total, isTotal: true },
    ];

    dom.instGrid.innerHTML = items
      .map((item) => {
        const valText = formatLots(item.val, { signed: true, withUnit: false });
        const unitHtml = isNum(item.val) ? '<span class="inst-unit">張</span>' : '';
        return `
          <div class="inst-tile ${item.isTotal ? 'is-total' : ''}">
            <span class="inst-label">${item.label}</span>
            <span class="inst-val tabular-nums ${dirClass(item.val)}">${valText}${unitHtml}</span>
          </div>
        `;
      })
      .join('');
  }

  function renderAnalysisEps(s) {
    const raw = Array.isArray(s.eps_quarters) ? s.eps_quarters : [];
    const valid = raw.filter((q) => q && (q.quarter || isNum(q.eps)));

    if (s.is_etf === true || valid.length === 0) {
      const msg = s.is_etf === true ? 'ETF 無單季 EPS 資料' : '暫無單季 EPS 資料';
      dom.epsBody.innerHTML = `<div class="muted-empty-note">${msg}</div>`;
      return;
    }

    // Sort chronologically (oldest -> newest left-to-right), max 4 quarters
    const quarters = [...valid]
      .sort((a, b) => String(a.quarter || '').localeCompare(String(b.quarter || '')))
      .slice(-4);

    const maxAbs = Math.max(
      0.01,
      ...quarters.map((q) => (isNum(q.eps) ? Math.abs(q.eps) : 0))
    );

    const cols = quarters
      .map((q) => {
        const hasVal = isNum(q.eps);
        const pctH = hasVal ? Math.max(8, Math.round((Math.abs(q.eps) / maxAbs) * 100)) : 0;
        const barCls = hasVal ? (q.eps > 0 ? 'is-up' : q.eps < 0 ? 'is-down' : 'is-flat') : 'is-flat';
        const valStr = hasVal ? `${q.eps.toFixed(2)}<span class="eps-unit"> 元</span>` : '—';
        return `
          <div class="eps-col">
            <span class="eps-val tabular-nums ${dirClass(q.eps)}">${valStr}</span>
            <div class="eps-bar-track">
              <div class="eps-bar-fill ${barCls}" style="height: ${pctH}%"></div>
            </div>
            <span class="eps-quarter tabular-nums">${escapeHtml(q.quarter || '—')}</span>
          </div>
        `;
      })
      .join('');

    dom.epsBody.innerHTML = `<div class="eps-grid">${cols}</div>`;
  }

  function renderAnalysisBacktest(s) {
    const bt = s.backtest;
    if (!bt || (!bt.ma_strategy && !bt.buy_and_hold)) {
      dom.backtestPeriod.textContent = '回測期間 —';
      dom.backtestBody.innerHTML = '<div class="muted-empty-note">暫無策略回測資料</div>';
      return;
    }

    const start = bt.period_start || '—';
    const end = bt.period_end || '—';
    const daysLabel = isNum(bt.trading_days) ? ` · ${bt.trading_days} 交易日` : '';
    dom.backtestPeriod.textContent = `${start} ~ ${end}${daysLabel}`;

    const ma = bt.ma_strategy || {};
    const bh = bt.buy_and_hold || {};

    const maRet = isNum(ma.total_return_pct) ? ma.total_return_pct : null;
    const bhRet = isNum(bh.total_return_pct) ? bh.total_return_pct : null;
    const maDd = isNum(ma.max_drawdown_pct) ? ma.max_drawdown_pct : null;
    const bhDd = isNum(bh.max_drawdown_pct) ? bh.max_drawdown_pct : null;

    const maxRetScale = Math.max(10, Math.abs(maRet || 0), Math.abs(bhRet || 0));
    const maxDdScale = Math.max(10, Math.abs(maDd || 0), Math.abs(bhDd || 0));

    const barRow = (name, val, scale) => {
      const widthPct = isNum(val) ? Math.min(100, Math.max(4, (Math.abs(val) / scale) * 100)) : 0;
      const cls = isNum(val) ? (val > 0 ? 'is-up' : val < 0 ? 'is-down' : 'is-flat') : 'is-flat';
      return `
        <div class="bt-bar-row">
          <span class="bt-bar-name">${escapeHtml(name)}</span>
          <div class="bt-bar-track">
            <div class="bt-bar-fill ${cls}" style="width: ${widthPct.toFixed(1)}%"></div>
          </div>
          <span class="bt-bar-val tabular-nums ${dirClass(val)}">${formatPct(val, { signed: true, decimals: 1 })}</span>
        </div>
      `;
    };

    const tradesNote = isNum(ma.trades) ? `<span class="bt-strategy-meta tabular-nums">進場 ${ma.trades} 次</span>` : '';

    dom.backtestBody.innerHTML = `
      <div class="bt-bars-section">
        <div class="bt-metric-group">
          <div class="bt-metric-title">總報酬比較</div>
          ${barRow('5MA > 20MA 持有', maRet, maxRetScale)}
          ${barRow('一直抱著', bhRet, maxRetScale)}
        </div>
        <div class="bt-metric-group">
          <div class="bt-metric-title">最大回撤比較</div>
          ${barRow('5MA > 20MA 持有', maDd, maxDdScale)}
          ${barRow('一直抱著', bhDd, maxDdScale)}
        </div>
      </div>

      <table class="bt-table">
        <thead>
          <tr>
            <th>策略</th>
            <th>總報酬</th>
            <th>最大回撤</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <span class="bt-strategy-name">5MA &gt; 20MA 持有</span>
              ${tradesNote}
            </td>
            <td class="tabular-nums ${dirClass(maRet)}">${formatPct(maRet, { signed: true, decimals: 1 })}</td>
            <td class="tabular-nums ${dirClass(maDd)}">${formatPct(maDd, { signed: true, decimals: 1 })}</td>
          </tr>
          <tr>
            <td>
              <span class="bt-strategy-name">一直抱著</span>
            </td>
            <td class="tabular-nums ${dirClass(bhRet)}">${formatPct(bhRet, { signed: true, decimals: 1 })}</td>
            <td class="tabular-nums ${dirClass(bhDd)}">${formatPct(bhDd, { signed: true, decimals: 1 })}</td>
          </tr>
        </tbody>
      </table>
    `;
  }

  /* ------------------------------------------------------------------------
     TAB 3: 配息行事曆 Rendering
     ------------------------------------------------------------------------ */
  function renderDividends() {
    const allDividends = Array.isArray(state.data?.dividends) ? state.data.dividends : [];
    const watchlistSet = new Set(state.watchlist);
    const stocks = state.data?.stocks || {};

    dom.showAllEtfsToggle.checked = state.showAllEtfs;

    const filtered = state.showAllEtfs
      ? allDividends
      : allDividends.filter((item) => item && watchlistSet.has(item.ticker));

    // Sort: 即將除息 first, then 已除息 (by ex_date desc), then 待公告
    const rankStatus = (st) => {
      if (st === '即將除息') return 0;
      if (st === '已除息') return 1;
      return 2;
    };
    const sorted = [...filtered].sort((a, b) => {
      const rDiff = rankStatus(a.status) - rankStatus(b.status);
      if (rDiff !== 0) return rDiff;
      return String(b.ex_date || '').localeCompare(String(a.ex_date || ''));
    });

    dom.dividendsCount.textContent = `ETF 配息 · ${sorted.length} 檔`;

    if (sorted.length === 0) {
      dom.dividendsList.innerHTML = state.showAllEtfs
        ? `
          <div class="empty-card">
            <h3 class="empty-title">目前暫無 ETF 配息資料</h3>
            <p class="empty-desc">公開資料更新後將自動顯示於此。</p>
          </div>
        `
        : `
          <div class="empty-card">
            <h3 class="empty-title">自選股中目前沒有 ETF</h3>
            <p class="empty-desc">開啟「顯示全部 ETF」或於自選股加入 ETF 即可查看配息資訊。</p>
            <button type="button" class="btn-gold-outline" id="empty-show-all-etfs">顯示全部 ETF</button>
          </div>
        `;
      const btn = document.getElementById('empty-show-all-etfs');
      if (btn) {
        btn.addEventListener('click', () => {
          state.showAllEtfs = true;
          renderDividends();
        });
      }
      return;
    }

    dom.dividendsList.innerHTML = sorted
      .map((item) => {
        const status = item.status || '待公告';
        const statusCls =
          status === '即將除息'
            ? 'is-upcoming'
            : status === '已除息'
              ? 'is-ex'
              : 'is-pending';

        const exDateStr = item.ex_date ? escapeHtml(item.ex_date) : '待公告';
        const payDateStr = item.pay_date ? escapeHtml(item.pay_date) : '待公告';
        const cashStr = formatDividendCash(item.cash_dividend);

        const freqHtml = item.frequency
          ? `<span class="freq-pill">${escapeHtml(item.frequency)}</span>`
          : '';

        const hasStockDetail = Boolean(stocks[item.ticker]);

        return `
          <article class="div-card ${hasStockDetail ? 'is-clickable' : ''}" data-ticker="${escapeHtml(item.ticker || '')}">
            <div class="div-card-head">
              <div class="div-title-block">
                <div class="div-name-row">
                  <span class="div-name">${escapeHtml(item.name || item.ticker || '—')}</span>
                  <span class="div-ticker">${escapeHtml(item.ticker || '')}</span>
                  ${freqHtml}
                </div>
              </div>
              <span class="status-badge ${statusCls}">${escapeHtml(status)}</span>
            </div>
            <div class="div-grid">
              <div class="div-cell">
                <span class="div-cell-label">除息日</span>
                <span class="div-cell-val tabular-nums ${item.ex_date ? '' : 'is-pending'}">${exDateStr}</span>
              </div>
              <div class="div-cell">
                <span class="div-cell-label">發放日</span>
                <span class="div-cell-val tabular-nums ${item.pay_date ? '' : 'is-pending'}">${payDateStr}</span>
              </div>
              <div class="div-cell">
                <span class="div-cell-label">每單位配息</span>
                <span class="div-cell-val tabular-nums ${cashStr ? 'is-amount' : 'is-pending'}">${cashStr || '待公告'}</span>
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  /* ------------------------------------------------------------------------
     Bottom Sheet Modal (管理自選股)
     ------------------------------------------------------------------------ */
  function renderCatalogModal() {
    const stocks = state.data?.stocks || {};
    const order = getCatalogOrder();
    const selectedSet = new Set(state.watchlist);

    dom.modalSubtitle.textContent = `已選 ${selectedSet.size} / ${order.length} 檔`;

    dom.catalogList.innerHTML = order
      .map((ticker) => {
        const s = stocks[ticker];
        const selected = selectedSet.has(ticker);
        const tagHtml = s.is_etf ? '<span class="catalog-tag">ETF</span>' : '';
        return `
          <button
            type="button"
            class="catalog-item ${selected ? 'is-selected' : ''}"
            data-catalog-ticker="${escapeHtml(ticker)}"
            aria-pressed="${selected}"
          >
            <div class="catalog-left">
              <div class="catalog-name-row">
                <span class="catalog-name">${escapeHtml(s.name || ticker)}</span>
                ${tagHtml}
              </div>
              <span class="catalog-ticker">${escapeHtml(ticker)}</span>
            </div>
            <div class="catalog-right">
              <div class="catalog-price-col">
                <span class="catalog-price tabular-nums">${formatPrice(s.close)}</span>
                <span class="catalog-pct tabular-nums ${dirClass(s.change_pct)}">${formatPct(s.change_pct)}</span>
              </div>
              <span class="check-circle" aria-hidden="true">✓</span>
            </div>
          </button>
        `;
      })
      .join('');
  }

  function openModal() {
    if (!state.data) return;
    state.modalOpen = true;
    renderCatalogModal();
    dom.modal.classList.add('is-open');
    dom.modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    state.modalOpen = false;
    dom.modal.classList.remove('is-open');
    dom.modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    // Watchlist may have changed: refresh chips (analysis) / ETF list (dividends) too
    if (state.data) setActiveTab(state.activeTab);
  }

  function toggleCatalogTicker(ticker) {
    const idx = state.watchlist.indexOf(ticker);
    if (idx >= 0) {
      state.watchlist.splice(idx, 1);
    } else {
      state.watchlist.push(ticker);
    }
    saveWatchlist();
    renderCatalogModal();
    renderWatchlist();
    if (state.activeTab === 'dividends') {
      renderDividends();
    }
  }

  /* ------------------------------------------------------------------------
     Data Loading
     ------------------------------------------------------------------------ */
  async function loadData() {
    dom.errorState.classList.add('is-hidden');
    dom.loadingState.classList.remove('is-hidden');
    TABS.forEach((t) => dom.panels[t].classList.add('is-hidden'));

    try {
      const res = await fetch(`./data.json?t=${Date.now()}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = await res.json();
      if (!json || typeof json !== 'object' || !json.stocks) {
        throw new Error('資料格式異常');
      }

      state.data = json;
      state.watchlist = loadWatchlist();
      ensureValidSelectedTicker();

      dom.loadingState.classList.add('is-hidden');
      renderHeader();
      setActiveTab(state.activeTab);
    } catch (err) {
      dom.loadingState.classList.add('is-hidden');
      dom.errorDetail.textContent = `資料讀取失敗（${err && err.message ? err.message : '未知錯誤'}），請稍後再試。`;
      dom.errorState.classList.remove('is-hidden');
    }
  }

  /* ------------------------------------------------------------------------
     Event Wiring
     ------------------------------------------------------------------------ */
  function bindEvents() {
    // Tab navigation
    dom.tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        setActiveTab(btn.dataset.tab);
      });
    });

    // Retry fetch
    dom.retryBtn.addEventListener('click', loadData);

    // Tab 1: Watchlist card click -> jump to Tab 2 個股分析
    dom.watchlistCards.addEventListener('click', (e) => {
      const card = e.target.closest('.stock-card[data-ticker]');
      if (!card) return;
      const ticker = card.dataset.ticker;
      if (ticker && state.data?.stocks?.[ticker]) {
        state.selectedTicker = ticker;
        setActiveTab('analysis');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });

    // Open / Close / Reset watchlist modal
    dom.openManageBtn.addEventListener('click', openModal);
    dom.closeManageBtn.addEventListener('click', closeModal);
    dom.modal.addEventListener('click', (e) => {
      if (e.target === dom.modal) closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.modalOpen) closeModal();
    });

    dom.resetWatchlistBtn.addEventListener('click', () => {
      state.watchlist = getDefaultWatchlist();
      saveWatchlist();
      renderCatalogModal();
      renderWatchlist();
    });

    dom.catalogList.addEventListener('click', (e) => {
      const btn = e.target.closest('.catalog-item[data-catalog-ticker]');
      if (!btn) return;
      toggleCatalogTicker(btn.dataset.catalogTicker);
    });

    // Tab 2: Stock selector chip click
    dom.stockSelector.addEventListener('click', (e) => {
      const chip = e.target.closest('.stock-chip[data-ticker]');
      if (!chip) return;
      const ticker = chip.dataset.ticker;
      if (ticker && ticker !== state.selectedTicker && state.data?.stocks?.[ticker]) {
        state.selectedTicker = ticker;
        renderAnalysis();
      }
    });

    // Tab 2: K-Line range toggle
    dom.klineRangeToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn[data-range]');
      if (!btn) return;
      const range = btn.dataset.range;
      if (range && range !== state.klineRange) {
        state.klineRange = range;
        const stock = state.data?.stocks?.[state.selectedTicker];
        if (stock) renderAnalysisKline(stock);
      }
    });

    // Tab 2: Institutional range toggle
    dom.instRangeToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn[data-inst]');
      if (!btn) return;
      const inst = btn.dataset.inst;
      if (inst && inst !== state.instRange) {
        state.instRange = inst;
        const stock = state.data?.stocks?.[state.selectedTicker];
        if (stock) renderAnalysisInstitutional(stock);
      }
    });

    // Tab 3: Show all ETFs toggle
    dom.showAllEtfsToggle.addEventListener('change', (e) => {
      state.showAllEtfs = Boolean(e.target.checked);
      renderDividends();
    });

    // Tab 3: Tap ETF card to view analysis if available
    dom.dividendsList.addEventListener('click', (e) => {
      const card = e.target.closest('.div-card.is-clickable[data-ticker]');
      if (!card) return;
      const ticker = card.dataset.ticker;
      if (ticker && state.data?.stocks?.[ticker]) {
        state.selectedTicker = ticker;
        setActiveTab('analysis');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  }

  /* ------------------------------------------------------------------------
     Bootstrap
     ------------------------------------------------------------------------ */
  bindEvents();
  loadData();
})();
