/* ==========================================================================
   台股分析 — Frontend Application Logic
   Pure ES6+, zero external dependencies, high-DPI Canvas K-Line Chart
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_KEY = 'tw_stock_watchlist_v1';
  const TABS = ['watchlist', 'analysis', 'dividends'];
  const FINMIND_ENDPOINT = 'https://api.finmindtrade.com/api/v4/data';
  const MODAL_SEARCH_LIMIT = 60;
  const CALC_SEARCH_LIMIT = 30;
  const CALC_POPULAR_TICKERS = ['00878', '00919', '0056', '00929', '0050', '2330'];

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
    allStocksData: null,
    allStocksMap: new Map(), // ticker -> raw item from all_stocks.json
    universeList: [],        // merged searchable list of all stocks/ETFs
    watchlist: [],
    activeTab: 'watchlist',
    selectedTicker: null,
    klineRange: '3m',        // '3m' (60 days) | '6m' (all up to 130 days)
    instRange: '1d',         // '1d' | '5d'
    showAllEtfs: false,
    modalOpen: false,
    modalQuery: '',
    finmindCache: Object.create(null), // ticker -> { status, kline, ma20, ma60, below_ma60, backtest }

    // Dividend Calculator state
    calcTicker: '00878',
    calcQty: 10,
    calcUnit: 'lots', // 'lots' | 'shares'
    calcQuery: '',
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
    marketCardContainer: document.getElementById('market-card-container'),
    ma60AlertContainer: document.getElementById('ma60-alert-container'),
    watchlistCount: document.getElementById('watchlist-count'),
    watchlistCards: document.getElementById('watchlist-cards'),
    quickSearchBtn: document.getElementById('quick-search-btn'),
    openManageBtn: document.getElementById('open-manage-btn'),

    // Tab 2
    stockSelector: document.getElementById('stock-selector'),
    analysisContent: document.getElementById('analysis-content'),
    analysisHero: document.getElementById('analysis-hero'),
    snapshotNotice: document.getElementById('snapshot-notice'),
    chartCard: document.getElementById('chart-card'),
    chartLoadingOverlay: document.getElementById('chart-loading-overlay'),
    klineRangeToggle: document.getElementById('kline-range-toggle'),
    crosshairBar: document.getElementById('chart-crosshair-bar'),
    chartWrap: document.getElementById('chart-canvas-wrap'),
    klineCanvas: document.getElementById('kline-canvas'),
    instCard: document.getElementById('inst-card'),
    instDateLabel: document.getElementById('inst-date-label'),
    instRangeToggle: document.getElementById('inst-range-toggle'),
    instGrid: document.getElementById('inst-grid'),
    epsCard: document.getElementById('eps-card'),
    epsBody: document.getElementById('eps-body'),
    backtestCard: document.getElementById('backtest-card'),
    backtestPeriod: document.getElementById('backtest-period'),
    backtestBody: document.getElementById('backtest-body'),

    // Tab 3: Dividend Calculator + Calendar
    dividendCalculator: document.getElementById('dividend-calculator'),
    calcDivBadge: document.getElementById('calc-div-badge'),
    calcSelectedBar: document.getElementById('calc-selected-bar'),
    calcStockSearch: document.getElementById('calc-stock-search'),
    calcSearchClear: document.getElementById('calc-search-clear'),
    calcSearchResults: document.getElementById('calc-search-results'),
    calcPopularChips: document.getElementById('calc-popular-chips'),
    calcUnitToggle: document.getElementById('calc-unit-toggle'),
    calcQtyInput: document.getElementById('calc-qty-input'),
    calcQtyUnitSuffix: document.getElementById('calc-qty-unit-suffix'),
    calcPresetChips: document.getElementById('calc-preset-chips'),
    calcResults: document.getElementById('calc-results'),
    dividendsCount: document.getElementById('dividends-count'),
    showAllEtfsToggle: document.getElementById('show-all-etfs-toggle'),
    dividendsList: document.getElementById('dividends-list'),

    // Modal
    modal: document.getElementById('watchlist-modal'),
    modalSubtitle: document.getElementById('modal-subtitle'),
    modalSearchInput: document.getElementById('modal-search-input'),
    modalSearchClear: document.getElementById('modal-search-clear'),
    modalSearchMeta: document.getElementById('modal-search-meta'),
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

  function formatIndexClose(val) {
    if (!isNum(val)) return '—';
    return val.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  function formatSignedPrice(val) {
    if (!isNum(val)) return '—';
    if (val === 0) return '0.00';
    const sign = val > 0 ? '+' : '-';
    return `${sign}${formatPrice(Math.abs(val))}`;
  }

  function formatSignedNumber(val, decimals = 2) {
    if (!isNum(val)) return '—';
    if (val === 0) return (0).toFixed(decimals);
    const sign = val > 0 ? '+' : '-';
    return `${sign}${Math.abs(val).toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}`;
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

  function formatCurrencyInt(val) {
    if (!isNum(val)) return '—';
    return Math.round(val).toLocaleString('en-US');
  }

  function formatDividendCash(val) {
    if (!isNum(val)) return null;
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

  function renderMarketBadges(market, isEtf) {
    const parts = [];
    if (market === 'TWSE') {
      parts.push('<span class="mkt-badge is-twse">上市</span>');
    } else if (market === 'TPEx') {
      parts.push('<span class="mkt-badge is-tpex">上櫃</span>');
    }
    if (isEtf === true) {
      parts.push('<span class="mkt-badge is-etf">ETF</span>');
    }
    return parts.join('');
  }

  /* ------------------------------------------------------------------------
     Unified Stock Index (data.json + all_stocks.json + FinMind cache)
     ------------------------------------------------------------------------ */
  function buildUniverseIndex() {
    state.allStocksMap = new Map();
    const seen = new Set();
    const list = [];

    const allItems = Array.isArray(state.allStocksData?.items) ? state.allStocksData.items : [];
    for (const item of allItems) {
      if (!item || typeof item.t !== 'string' || !item.t) continue;
      state.allStocksMap.set(item.t, item);
    }

    const featuredStocks = state.data?.stocks || {};
    const catalogOrder = getCatalogOrder();

    // Add featured stocks first so they naturally appear at top when ranking ties
    for (const ticker of catalogOrder) {
      const s = featuredStocks[ticker];
      if (!s || seen.has(ticker)) continue;
      seen.add(ticker);
      const snap = state.allStocksMap.get(ticker);
      list.push({
        t: ticker,
        n: s.name || snap?.n || ticker,
        m: s.market || snap?.m || 'TWSE',
        e: Boolean(s.is_etf ?? snap?.e),
        c: isNum(s.close) ? s.close : snap?.c ?? null,
        chg: isNum(s.change) ? s.change : snap?.chg ?? null,
        pct: isNum(s.change_pct) ? s.change_pct : snap?.pct ?? null,
        vol: isNum(s.volume_lots) ? s.volume_lots : snap?.vol ?? null,
        pe: isNum(s.pe) ? s.pe : snap?.pe ?? null,
        yld: isNum(s.yield_pct) ? s.yield_pct : snap?.yld ?? null,
        div12m: isNum(s.trailing_12m_dividend) ? s.trailing_12m_dividend : snap?.div12m ?? null,
        div_cnt: isNum(s.trailing_12m_div_count) ? s.trailing_12m_div_count : snap?.div_cnt ?? 0,
        featured: true,
        tLower: ticker.toLowerCase(),
        nLower: String(s.name || snap?.n || ticker).toLowerCase(),
      });
    }

    for (const item of allItems) {
      if (!item || typeof item.t !== 'string' || !item.t || seen.has(item.t)) continue;
      seen.add(item.t);
      list.push({
        t: item.t,
        n: item.n || item.t,
        m: item.m || 'TWSE',
        e: Boolean(item.e),
        c: isNum(item.c) ? item.c : null,
        chg: isNum(item.chg) ? item.chg : null,
        pct: isNum(item.pct) ? item.pct : null,
        vol: isNum(item.vol) ? item.vol : null,
        pe: isNum(item.pe) ? item.pe : null,
        yld: isNum(item.yld) ? item.yld : null,
        div12m: isNum(item.div12m) ? item.div12m : null,
        div_cnt: isNum(item.div_cnt) ? item.div_cnt : 0,
        featured: false,
        tLower: item.t.toLowerCase(),
        nLower: String(item.n || item.t).toLowerCase(),
      });
    }

    state.universeList = list;
  }

  function getStockRecord(ticker) {
    if (!ticker || typeof ticker !== 'string') return null;
    const featured = state.data?.stocks?.[ticker];
    const snap = state.allStocksMap.get(ticker);

    if (featured) {
      const div12m = isNum(featured.trailing_12m_dividend)
        ? featured.trailing_12m_dividend
        : isNum(snap?.div12m)
          ? snap.div12m
          : null;
      const divCnt = isNum(featured.trailing_12m_div_count)
        ? featured.trailing_12m_div_count
        : isNum(snap?.div_cnt)
          ? snap.div_cnt
          : 0;
      return {
        ...featured,
        ticker: featured.ticker || ticker,
        name: featured.name || snap?.n || ticker,
        market: featured.market || snap?.m || 'TWSE',
        is_etf: Boolean(featured.is_etf ?? snap?.e),
        trailing_12m_dividend: div12m,
        trailing_12m_div_count: divCnt,
        isFeatured: true,
      };
    }

    if (snap) {
      const cached = state.finmindCache[ticker];
      const hasFm = cached && cached.status === 'ready';
      return {
        ticker: snap.t,
        name: snap.n || snap.t,
        market: snap.m || 'TWSE',
        is_etf: Boolean(snap.e),
        close: isNum(snap.c) ? snap.c : null,
        change: isNum(snap.chg) ? snap.chg : null,
        change_pct: isNum(snap.pct) ? snap.pct : null,
        volume_lots: isNum(snap.vol) ? snap.vol : null,
        pe: isNum(snap.pe) ? snap.pe : null,
        yield_pct: isNum(snap.yld) ? snap.yld : null,
        trailing_12m_dividend: isNum(snap.div12m) ? snap.div12m : null,
        trailing_12m_div_count: isNum(snap.div_cnt) ? snap.div_cnt : 0,
        ma20: hasFm ? cached.ma20 : null,
        ma60: hasFm ? cached.ma60 : null,
        below_ma60: hasFm ? cached.below_ma60 : null,
        newly_below_ma60: false,
        kline: hasFm ? cached.kline : null,
        backtest: hasFm ? cached.backtest : null,
        institutional: null,
        eps_quarters: null,
        summary_line: null,
        isFeatured: false,
      };
    }

    return null;
  }

  function buildSummaryLine(s) {
    if (!s) return '';
    if (typeof s.summary_line === 'string' && s.summary_line.trim()) {
      return s.summary_line.trim();
    }
    // Strictly factual snapshot one-liner from real fields only
    const parts = [];
    if (isNum(s.change_pct)) {
      if (s.change_pct > 0) {
        parts.push(`今日收漲 ${s.change_pct.toFixed(2)}%`);
      } else if (s.change_pct < 0) {
        parts.push(`今日收跌 ${Math.abs(s.change_pct).toFixed(2)}%`);
      } else {
        parts.push('今日平盤收報');
      }
    }
    if (isNum(s.volume_lots)) {
      parts.push(`成交量 ${Math.round(s.volume_lots).toLocaleString('en-US')} 張`);
    }
    if (isNum(s.yield_pct)) {
      parts.push(`目前殖利率 ${s.yield_pct.toFixed(2)}%`);
    } else if (isNum(s.pe)) {
      parts.push(`本益比 ${s.pe.toFixed(1)} 倍`);
    }
    if (parts.length === 0) return '當日收盤快照資料。';
    return `${parts.join('，')}。`;
  }

  function searchUniverse(rawQuery, limit = MODAL_SEARCH_LIMIT) {
    const q = String(rawQuery || '').trim().toLowerCase();
    if (!q) return { items: [], total: 0 };

    const scored = [];
    for (const item of state.universeList) {
      let rank = -1;
      if (item.tLower === q) rank = 0;
      else if (item.tLower.startsWith(q)) rank = 1;
      else if (item.nLower.startsWith(q)) rank = 2;
      else if (item.tLower.includes(q)) rank = 3;
      else if (item.nLower.includes(q)) rank = 4;

      if (rank >= 0) {
        scored.push({ item, rank });
      }
    }

    scored.sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.item.featured !== b.item.featured) return a.item.featured ? -1 : 1;
      const volA = isNum(a.item.vol) ? a.item.vol : -1;
      const volB = isNum(b.item.vol) ? b.item.vol : -1;
      if (volA !== volB) return volB - volA;
      return a.item.t.localeCompare(b.item.t);
    });

    return {
      items: scored.slice(0, limit).map((x) => x.item),
      total: scored.length,
    };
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
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const seen = new Set();
          const valid = [];
          for (const t of parsed) {
            if (typeof t === 'string' && !seen.has(t) && Boolean(getStockRecord(t))) {
              seen.add(t);
              valid.push(t);
            }
          }
          return valid;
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
    if (state.selectedTicker && Boolean(getStockRecord(state.selectedTicker))) {
      return;
    }
    for (const t of state.watchlist) {
      if (getStockRecord(t)) {
        state.selectedTicker = t;
        return;
      }
    }
    const catalog = getCatalogOrder();
    state.selectedTicker = catalog.length > 0 ? catalog[0] : null;
  }

  function ensureValidCalcTicker() {
    if (state.calcTicker && Boolean(getStockRecord(state.calcTicker))) {
      return;
    }
    if (getStockRecord('00878')) {
      state.calcTicker = '00878';
      return;
    }
    const withDiv = state.universeList.find((x) => isNum(x.div12m) && x.div12m > 0);
    if (withDiv) {
      state.calcTicker = withDiv.t;
      return;
    }
    state.calcTicker = state.universeList[0]?.t || null;
  }

  /* ------------------------------------------------------------------------
     Client-Side FinMind Fetch & Indicators (for non-featured tickers)
     ------------------------------------------------------------------------ */
  function computeSma(closes, period) {
    const out = [];
    let sum = 0;
    for (let i = 0; i < closes.length; i++) {
      sum += closes[i];
      if (i >= period) sum -= closes[i - period];
      out.push(i >= period - 1 ? Math.round((sum / period) * 100) / 100 : null);
    }
    return out;
  }

  function computeMaxDrawdown(equity) {
    let peak = equity[0];
    let dd = 0;
    for (let i = 0; i < equity.length; i++) {
      if (equity[i] > peak) peak = equity[i];
      const cur = equity[i] / peak - 1;
      if (cur < dd) dd = cur;
    }
    return Math.round(dd * 10000) / 100;
  }

  function computeClientBacktest(dates, closes, ma5, ma20) {
    const n = closes.length;
    // Find first index where ma20[t - 1] is available (index 20)
    let firstValidIdx = -1;
    for (let i = 1; i < n; i++) {
      if (isNum(ma5[i - 1]) && isNum(ma20[i - 1])) {
        firstValidIdx = i;
        break;
      }
    }
    if (firstValidIdx < 0) return null;
    const availableDays = n - firstValidIdx;
    if (availableDays < 20) return null;

    const days = Math.min(240, availableDays);
    const start = n - days;
    if (start < 1 || !isNum(ma5[start - 1]) || !isNum(ma20[start - 1])) return null;

    const eqA = [1.0];
    const eqB = [1.0];
    let trades = 0;
    let holding = false;

    for (let t = start; t < n; t++) {
      const prevClose = closes[t - 1];
      if (!isNum(prevClose) || prevClose <= 0) return null;
      const r = closes[t] / prevClose - 1;
      const sig = ma5[t - 1] > ma20[t - 1];
      if (sig && !holding) trades += 1;
      holding = sig;
      eqA.push(eqA[eqA.length - 1] * (sig ? 1 + r : 1));
      eqB.push(eqB[eqB.length - 1] * (1 + r));
    }

    return {
      period_start: dates[start - 1],
      period_end: dates[n - 1],
      trading_days: days,
      ma_strategy: {
        name: '5MA > 20MA 持有',
        total_return_pct: Math.round((eqA[eqA.length - 1] - 1) * 10000) / 100,
        max_drawdown_pct: computeMaxDrawdown(eqA),
        trades,
      },
      buy_and_hold: {
        name: '一直抱著',
        total_return_pct: Math.round((eqB[eqB.length - 1] - 1) * 10000) / 100,
        max_drawdown_pct: computeMaxDrawdown(eqB),
      },
    };
  }

  function getStartDateIso(daysAgo) {
    let base = new Date();
    const dataDateStr = state.data?.data_date || state.allStocksData?.data_date;
    if (typeof dataDateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dataDateStr)) {
      const parsed = new Date(`${dataDateStr}T00:00:00+08:00`);
      if (!Number.isNaN(parsed.getTime())) base = parsed;
    }
    const target = new Date(base.getTime() - daysAgo * 86400000);
    const y = target.getFullYear();
    const m = String(target.getMonth() + 1).padStart(2, '0');
    const d = String(target.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  async function fetchFinMindKline(ticker) {
    const existing = state.finmindCache[ticker];
    if (existing && (existing.status === 'loading' || existing.status === 'ready' || existing.status === 'failed')) {
      return;
    }

    state.finmindCache[ticker] = { status: 'loading' };

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? window.setTimeout(() => controller.abort(), 8500) : null;

    try {
      // Request ~390 calendar days (~260 trading days) so 60MA warm-up + 130-day K-line + ~1Y backtest work cleanly
      const startDate = getStartDateIso(390);
      const url = `${FINMIND_ENDPOINT}?dataset=TaiwanStockPrice&data_id=${encodeURIComponent(ticker)}&start_date=${encodeURIComponent(startDate)}`;
      const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
      if (!res.ok) throw new Error('FinMind HTTP error');

      const json = await res.json();
      const rows = Array.isArray(json?.data) ? json.data : [];
      if (json?.status !== 200 || rows.length === 0) {
        throw new Error('FinMind empty');
      }

      // Normalize, validate, deduplicate by date, sort ascending
      const byDate = new Map();
      for (const r of rows) {
        if (!r || typeof r.date !== 'string') continue;
        const open = Number(r.open);
        const high = Number(r.max);
        const low = Number(r.min);
        const close = Number(r.close);
        const volShares = Number(r.Trading_Volume);
        if (
          !Number.isFinite(open) ||
          !Number.isFinite(high) ||
          !Number.isFinite(low) ||
          !Number.isFinite(close) ||
          close <= 0
        ) {
          continue;
        }
        byDate.set(r.date, {
          date: r.date,
          open,
          high,
          low,
          close,
          volume_lots: Number.isFinite(volShares) ? Math.round(volShares / 1000) : null,
        });
      }

      const sorted = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
      if (sorted.length < 5) {
        throw new Error('Insufficient bars');
      }

      const dates = sorted.map((b) => b.date);
      const closes = sorted.map((b) => b.close);
      const ma5 = computeSma(closes, 5);
      const ma20 = computeSma(closes, 20);
      const ma60 = computeSma(closes, 60);

      const enriched = sorted.map((b, i) => ({
        ...b,
        ma5: ma5[i],
        ma20: ma20[i],
        ma60: ma60[i],
      }));

      const last = enriched[enriched.length - 1];
      const backtest = computeClientBacktest(dates, closes, ma5, ma20);

      state.finmindCache[ticker] = {
        status: 'ready',
        kline: enriched.slice(-130),
        ma20: last.ma20,
        ma60: last.ma60,
        below_ma60: isNum(last.ma60) ? last.close < last.ma60 : null,
        backtest,
      };
    } catch {
      // Fail gracefully with zero console errors
      state.finmindCache[ticker] = { status: 'failed' };
    } finally {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (state.activeTab === 'analysis' && state.selectedTicker === ticker) {
        renderAnalysis();
        requestAnimationFrame(() => klineChart.render());
      }
    }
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

      const pad = { top: 8, right: 52, bottom: 20, left: 4 };
      const plotW = Math.max(10, width - pad.left - pad.right);
      const totalH = Math.max(10, height - pad.top - pad.bottom);

      const volGap = 8;
      const volH = Math.round(totalH * 0.18);
      const priceH = totalH - volH - volGap;
      const priceTop = pad.top;
      const priceBottom = priceTop + priceH;
      const volTop = priceBottom + volGap;
      const volBottom = volTop + volH;

      this.plotRect = { left: pad.left, top: priceTop, width: plotW, height: totalH };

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

      ctx.strokeStyle = COLORS.divider;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, Math.round(volTop - volGap / 2) + 0.5);
      ctx.lineTo(pad.left + plotW, Math.round(volTop - volGap / 2) + 0.5);
      ctx.stroke();

      const n = this.candles.length;
      const stepX = plotW / n;
      this.stepX = stepX;
      const bodyW = Math.max(1.5, Math.min(8, stepX * 0.66));

      for (let i = 0; i < n; i++) {
        const c = this.candles[i];
        const cx = pad.left + (i + 0.5) * stepX;
        const isUp = c.close >= c.open;

        if (maxVol > 0 && isNum(c.volume_lots) && c.volume_lots > 0) {
          const vh = Math.max(1, (c.volume_lots / maxVol) * volH);
          ctx.fillStyle = isUp ? COLORS.upVolume : COLORS.downVolume;
          ctx.fillRect(cx - bodyW / 2, volBottom - vh, bodyW, vh);
        }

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

        const bodyTop = Math.min(yOpen, yClose);
        const bodyHeight = Math.max(1.2, Math.abs(yClose - yOpen));
        ctx.fillStyle = color;
        ctx.fillRect(cx - bodyW / 2, bodyTop, bodyW, bodyHeight);
      }

      this._drawMaLine(ctx, 'ma60', COLORS.ma60, pad.left, stepX, priceToY);
      this._drawMaLine(ctx, 'ma20', COLORS.ma20, pad.left, stepX, priceToY);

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

      if (this.hoverIndex !== null && this.candles[this.hoverIndex]) {
        const c = this.candles[this.hoverIndex];
        const cx = Math.round(pad.left + (this.hoverIndex + 0.5) * stepX) + 0.5;
        const cy = Math.round(priceToY(c.close)) + 0.5;

        ctx.save();
        ctx.strokeStyle = COLORS.crosshair;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);

        ctx.beginPath();
        ctx.moveTo(cx, priceTop);
        ctx.lineTo(cx, volBottom);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(pad.left, cy);
        ctx.lineTo(pad.left + plotW, cy);
        ctx.stroke();
        ctx.setLineDash([]);

        const tagText = formatPrice(c.close);
        const tagW = pad.right - 2;
        const tagH = 16;
        const tagX = pad.left + plotW + 2;
        const tagY = Math.max(priceTop, Math.min(priceBottom - tagH, cy - tagH / 2));

        ctx.fillStyle = '#1e2636';
        ctx.strokeStyle = COLORS.crosshair;
        ctx.lineWidth = 1;
        ctx.fillRect(tagX, tagY, tagW, tagH);
        ctx.strokeRect(tagX, tagY, tagW, tagH);

        ctx.fillStyle = '#f3f4f6';
        ctx.font = '10px "SF Mono", ui-monospace, Menlo, monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(tagText, width - 3, tagY + tagH / 2 + 0.5);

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
     Tab Navigation & Jump Helpers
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
      renderMarketCard();
      renderMa60AlertBanner();
      renderWatchlist();
    } else if (tabName === 'analysis') {
      ensureValidSelectedTicker();
      renderAnalysis();
      requestAnimationFrame(() => klineChart.render());
    } else if (tabName === 'dividends') {
      ensureValidCalcTicker();
      renderDividendCalculator();
      renderDividends();
    }
  }

  function jumpToAnalysis(ticker) {
    if (!ticker || !getStockRecord(ticker)) return;
    state.selectedTicker = ticker;
    setActiveTab('analysis');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function jumpToCalculator(ticker) {
    if (ticker && getStockRecord(ticker)) {
      state.calcTicker = ticker;
    }
    state.calcQuery = '';
    if (dom.calcStockSearch) dom.calcStockSearch.value = '';
    if (dom.calcSearchClear) dom.calcSearchClear.classList.add('is-hidden');
    if (dom.calcSearchResults) dom.calcSearchResults.classList.add('is-hidden');
    setActiveTab('dividends');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ------------------------------------------------------------------------
     Header Rendering
     ------------------------------------------------------------------------ */
  function renderHeader() {
    const dataDate = state.data?.data_date || state.allStocksData?.data_date;
    dom.dateBadge.textContent = dataDate ? `資料日期 ${dataDate}` : '資料日期 —';
    dom.lastUpdated.textContent = formatTimestamp(state.data?.generated_at);
  }

  /* ------------------------------------------------------------------------
     UPGRADE 4: Market & Sectors Top Card
     ------------------------------------------------------------------------ */
  function renderMarketCard() {
    const market = state.data?.market;
    if (!market || (!market.taiex && !market.tpex)) {
      dom.marketCardContainer.innerHTML = '';
      return;
    }

    const indices = [market.taiex, market.tpex].filter(Boolean);
    const indexHtml = indices
      .map((idx) => {
        const name = idx.short_name || idx.name || '—';
        const cls = dirClass(isNum(idx.change_pct) ? idx.change_pct : idx.change);
        const chgStr = isNum(idx.change) ? formatSignedNumber(idx.change, 2) : '—';
        const pctStr = isNum(idx.change_pct) ? `(${formatPct(idx.change_pct)})` : '';
        return `
          <div class="index-tile">
            <span class="index-name">${escapeHtml(name)}</span>
            <span class="index-close tabular-nums ${cls}">${formatIndexClose(idx.close)}</span>
            <span class="index-delta tabular-nums ${cls}">${chgStr} ${pctStr}</span>
          </div>
        `;
      })
      .join('');

    const topSectors = Array.isArray(market.sectors_top) ? market.sectors_top.slice(0, 3) : [];
    const bottomSectors = Array.isArray(market.sectors_bottom) ? market.sectors_bottom.slice(0, 3) : [];

    const renderSectorPills = (list) =>
      list
        .map((sec) => {
          const sName = sec?.short_name || sec?.name || '—';
          const pct = sec?.change_pct;
          return `
            <span class="sector-pill tabular-nums ${badgeClass(pct)}">
              <span class="sector-pill-name">${escapeHtml(sName)}</span>
              <span>${formatPct(pct)}</span>
            </span>
          `;
        })
        .join('');

    const sectorsHtml =
      topSectors.length > 0 || bottomSectors.length > 0
        ? `
          <div class="market-sectors">
            ${
              topSectors.length > 0
                ? `
                  <div class="sector-row">
                    <span class="sector-label">今日最強類股</span>
                    <div class="sector-pills">${renderSectorPills(topSectors)}</div>
                  </div>
                `
                : ''
            }
            ${
              bottomSectors.length > 0
                ? `
                  <div class="sector-row">
                    <span class="sector-label">今日最弱類股</span>
                    <div class="sector-pills">${renderSectorPills(bottomSectors)}</div>
                  </div>
                `
                : ''
            }
          </div>
        `
        : '';

    const marketDate = market.date ? escapeHtml(market.date) : '';

    dom.marketCardContainer.innerHTML = `
      <article class="market-card" aria-label="台股大盤與類股概況">
        <div class="market-card-head">
          <span class="market-card-title"><i class="market-live-dot" aria-hidden="true"></i>台股大盤概況</span>
          ${marketDate ? `<span class="market-date tabular-nums">${marketDate}</span>` : ''}
        </div>
        <div class="market-indices ${indices.length === 1 ? 'is-single' : ''}">
          ${indexHtml}
        </div>
        ${sectorsHtml}
      </article>
    `;
  }

  /* ------------------------------------------------------------------------
     UPGRADE 6: 60MA Breakdown Alert Banner
     ------------------------------------------------------------------------ */
  function renderMa60AlertBanner() {
    const alerts = state.data?.alerts;
    const newlyBelow = Array.isArray(alerts?.newly_below_ma60) ? alerts.newly_below_ma60 : [];

    if (newlyBelow.length > 0) {
      const itemsHtml = newlyBelow
        .map((item) => {
          const ticker = item?.ticker || '';
          const name = item?.name || ticker || '—';
          const pctHtml = isNum(item?.change_pct)
            ? `<span class="tabular-nums ${dirClass(item.change_pct)}">${formatPct(item.change_pct)}</span>`
            : '';
          return `
            <button type="button" class="ma60-alert-item" data-alert-ticker="${escapeHtml(ticker)}">
              <span class="ma60-alert-left">
                <span class="ma60-alert-name">${escapeHtml(name)}</span>
                <span class="ma60-alert-ticker">${escapeHtml(ticker)}</span>
              </span>
              <span class="ma60-alert-right tabular-nums">
                <span class="ma60-alert-prices">收 ${formatPrice(item?.close)} / 季線 ${formatPrice(item?.ma60)}</span>
                ${pctHtml}
                <span class="ma60-alert-arrow" aria-hidden="true">›</span>
              </span>
            </button>
          `;
        })
        .join('');

      dom.ma60AlertContainer.innerHTML = `
        <section class="ma60-alert-card" aria-label="今日新跌破季線提醒">
          <div class="ma60-alert-head">
            <span class="ma60-alert-title"><i class="alert-dot" aria-hidden="true"></i>今日新跌破季線</span>
            <span class="ma60-alert-count tabular-nums">${newlyBelow.length} 檔</span>
          </div>
          <div class="ma60-alert-list">${itemsHtml}</div>
        </section>
      `;
      return;
    }

    // Calm active monitor status pill when no new breakdowns today
    const belowCount = Array.isArray(alerts?.below_ma60_watchlist)
      ? alerts.below_ma60_watchlist.length
      : null;
    const metaNote =
      isNum(belowCount) && belowCount > 0
        ? `季線下 ${belowCount} 檔`
        : '季線監控中';

    dom.ma60AlertContainer.innerHTML = `
      <div class="ma60-calm-pill" role="status">
        <span class="ma60-calm-left">
          <i class="calm-dot" aria-hidden="true"></i>
          <span>今日自選股無新跌破季線</span>
        </span>
        <span class="ma60-calm-meta tabular-nums">${metaNote}</span>
      </div>
    `;
  }

  /* ------------------------------------------------------------------------
     TAB 1: 自選股 Rendering
     ------------------------------------------------------------------------ */
  function renderWatchlist() {
    const list = state.watchlist.filter((t) => Boolean(getStockRecord(t)));

    dom.watchlistCount.textContent = `自選標的 · ${list.length} 檔`;

    if (list.length === 0) {
      dom.watchlistCards.innerHTML = `
        <div class="empty-card">
          <h3 class="empty-title">尚未加入任何自選股</h3>
          <p class="empty-desc">點擊下方按鈕搜尋全市場台股與 ETF，加入想追蹤的標的。</p>
          <button type="button" class="btn-gold-outline" id="empty-add-btn">＋ 搜尋並加入自選</button>
        </div>
      `;
      const btn = document.getElementById('empty-add-btn');
      if (btn) btn.addEventListener('click', () => openModal(true));
      return;
    }

    const html = list
      .map((ticker) => {
        const s = getStockRecord(ticker);
        if (!s) return '';

        const foreign5d = s.isFeatured
          ? isNum(s.foreign_5d_lots)
            ? s.foreign_5d_lots
            : s.institutional && isNum(s.institutional.foreign_5d_lots)
              ? s.institutional.foreign_5d_lots
              : null
          : null;

        let ma60Tag = '';
        if (s.newly_below_ma60 === true) {
          ma60Tag = '<span class="ma60-pill is-new">新跌破季線</span>';
        } else if (s.below_ma60 === true) {
          ma60Tag = '<span class="ma60-pill">跌破季線</span>';
        }

        const mktBadges = !s.isFeatured
          ? renderMarketBadges(s.market, s.is_etf)
          : s.is_etf
            ? '<span class="mkt-badge is-etf">ETF</span>'
            : '';

        const thirdMetricLabel = s.isFeatured ? '外資近5日' : '成交量';
        const thirdMetricVal = s.isFeatured
          ? formatLots(foreign5d)
          : formatLots(s.volume_lots, { signed: false, withUnit: true });
        const thirdMetricCls = s.isFeatured ? dirClass(foreign5d) : '';

        const summaryLine = buildSummaryLine(s);
        const summaryHtml = summaryLine
          ? `<div class="summary-quote">${escapeHtml(summaryLine)}</div>`
          : '';

        const hasDiv12m = isNum(s.trailing_12m_dividend) && s.trailing_12m_dividend > 0;
        const divStr = hasDiv12m ? formatDividendCash(s.trailing_12m_dividend) : null;
        const cardFooterHtml = hasDiv12m
          ? `
            <div class="stock-card-footer">
              <span class="card-div-hint tabular-nums">近一年現金配息 ${escapeHtml(divStr || '—')}</span>
              <button type="button" class="btn-calc-mini" data-calc-ticker="${escapeHtml(s.ticker)}">試算配息</button>
            </div>
          `
          : '';

        return `
          <article class="stock-card" role="button" tabindex="0" data-ticker="${escapeHtml(s.ticker)}">
            <div class="stock-card-top">
              <div class="stock-identity">
                <div class="stock-name-row">
                  <span class="stock-name">${escapeHtml(s.name || s.ticker)}</span>
                  <span class="stock-ticker">${escapeHtml(s.ticker)}</span>
                  ${mktBadges}
                  ${ma60Tag}
                </div>
              </div>
              <div class="stock-price-col">
                <span class="stock-close tabular-nums ${dirClass(s.change_pct)}">${formatPrice(s.close)}</span>
                <span class="pct-badge tabular-nums ${badgeClass(s.change_pct)}">${formatPct(s.change_pct)}</span>
              </div>
            </div>
            ${summaryHtml}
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
                <span class="metric-label">${thirdMetricLabel}</span>
                <span class="metric-val tabular-nums ${thirdMetricCls}">${thirdMetricVal}</span>
              </div>
            </div>
            ${cardFooterHtml}
          </article>
        `;
      })
      .join('');

    dom.watchlistCards.innerHTML = html;
  }

  /* ------------------------------------------------------------------------
     TAB 2: 個股分析 Rendering
     ------------------------------------------------------------------------ */
  function renderAnalysis() {
    ensureValidSelectedTicker();

    const chipTickers = state.watchlist.filter((t) => Boolean(getStockRecord(t)));
    if (state.selectedTicker && !chipTickers.includes(state.selectedTicker) && getStockRecord(state.selectedTicker)) {
      chipTickers.unshift(state.selectedTicker);
    }

    if (chipTickers.length === 0) {
      dom.stockSelector.innerHTML = '';
      dom.analysisContent.classList.add('is-hidden');
      return;
    }

    dom.analysisContent.classList.remove('is-hidden');

    const chipsHtml = chipTickers
      .map((ticker) => {
        const s = getStockRecord(ticker);
        const active = ticker === state.selectedTicker;
        return `
          <button
            type="button"
            class="stock-chip ${active ? 'is-active' : ''}"
            role="option"
            aria-selected="${active}"
            data-ticker="${escapeHtml(ticker)}"
          >
            <span>${escapeHtml(s?.name || ticker)}</span>
            <span class="chip-ticker">${escapeHtml(ticker)}</span>
          </button>
        `;
      })
      .join('');

    dom.stockSelector.innerHTML =
      chipsHtml +
      `<button type="button" class="stock-chip is-search-chip" data-action="open-search">＋ 搜尋其他標的</button>`;

    const activeChip = dom.stockSelector.querySelector('.stock-chip.is-active');
    if (activeChip && typeof activeChip.scrollIntoView === 'function') {
      activeChip.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }

    const stock = getStockRecord(state.selectedTicker);
    if (!stock) return;

    renderAnalysisHero(stock);

    if (stock.isFeatured) {
      dom.snapshotNotice.classList.add('is-hidden');
      dom.chartCard.classList.remove('is-hidden');
      dom.chartLoadingOverlay.classList.add('is-hidden');
      dom.instCard.classList.remove('is-hidden');
      dom.epsCard.classList.remove('is-hidden');
      dom.backtestCard.classList.remove('is-hidden');

      renderAnalysisKline(stock);
      renderAnalysisInstitutional(stock);
      renderAnalysisEps(stock);
      renderAnalysisBacktest(stock);
      return;
    }

    // Snapshot-only stock from all_stocks.json: trigger on-demand FinMind fetch
    const cached = state.finmindCache[stock.ticker];
    if (!cached) {
      fetchFinMindKline(stock.ticker);
    }

    const fmState = state.finmindCache[stock.ticker]?.status || 'loading';

    if (fmState === 'loading') {
      dom.snapshotNotice.classList.add('is-hidden');
      dom.chartCard.classList.remove('is-hidden');
      dom.chartLoadingOverlay.classList.remove('is-hidden');
      dom.instCard.classList.add('is-hidden');
      dom.epsCard.classList.add('is-hidden');
      dom.backtestCard.classList.add('is-hidden');
      klineChart.setData([]);
    } else if (fmState === 'ready') {
      dom.chartLoadingOverlay.classList.add('is-hidden');
      dom.chartCard.classList.remove('is-hidden');
      dom.backtestCard.classList.remove('is-hidden');
      dom.instCard.classList.add('is-hidden');
      dom.epsCard.classList.add('is-hidden');

      dom.snapshotNotice.classList.remove('is-hidden');
      dom.snapshotNotice.innerHTML = `
        <span class="snapshot-notice-icon" aria-hidden="true">i</span>
        <p class="snapshot-notice-text">已載入近期 K 線與策略回測；三大法人與近四季財報資料提供予精選熱門標的。</p>
      `;

      renderAnalysisKline(stock);
      renderAnalysisBacktest(stock);
    } else {
      // FinMind failed or returned no data -> graceful snapshot-only notice
      dom.chartLoadingOverlay.classList.add('is-hidden');
      dom.chartCard.classList.add('is-hidden');
      dom.instCard.classList.add('is-hidden');
      dom.epsCard.classList.add('is-hidden');
      dom.backtestCard.classList.add('is-hidden');

      dom.snapshotNotice.classList.remove('is-hidden');
      dom.snapshotNotice.innerHTML = `
        <span class="snapshot-notice-icon" aria-hidden="true">i</span>
        <p class="snapshot-notice-text">目前顯示當日收盤快照；完整 K 線、法人與財報資料提供予精選熱門標的</p>
      `;
    }
  }

  function renderAnalysisHero(s) {
    let ma60Tag = '';
    if (s.newly_below_ma60 === true) {
      ma60Tag = '<span class="ma60-pill is-new">新跌破季線</span>';
    } else if (s.below_ma60 === true) {
      ma60Tag = '<span class="ma60-pill">跌破季線</span>';
    }

    const mktBadges = renderMarketBadges(s.market, s.is_etf);
    const changeVal = isNum(s.change) ? formatSignedPrice(s.change) : '—';
    const pctVal = isNum(s.change_pct) ? formatPct(s.change_pct) : '—';
    const changeCombined =
      isNum(s.change) && isNum(s.change_pct)
        ? `${changeVal} (${pctVal})`
        : isNum(s.change_pct)
          ? pctVal
          : '—';

    const priceColor = dirClass(isNum(s.change_pct) ? s.change_pct : s.change);
    const summaryLine = buildSummaryLine(s);
    const summaryHtml = summaryLine
      ? `<div class="summary-quote">${escapeHtml(summaryLine)}</div>`
      : '';

    const inWatchlist = state.watchlist.includes(s.ticker);
    const hasDiv12m = isNum(s.trailing_12m_dividend) && s.trailing_12m_dividend > 0;
    const div12mStr = hasDiv12m ? formatDividendCash(s.trailing_12m_dividend) : '—';

    const statsHtml = s.isFeatured
      ? `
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
          <div class="hero-stat">
            <span class="hero-stat-label">本益比</span>
            <span class="hero-stat-val tabular-nums">${formatPE(s.pe)}</span>
          </div>
          <div class="hero-stat">
            <span class="hero-stat-label">殖利率</span>
            <span class="hero-stat-val tabular-nums">${formatYield(s.yield_pct)}</span>
          </div>
          <div class="hero-stat">
            <span class="hero-stat-label">近一年配息</span>
            <span class="hero-stat-val tabular-nums">${escapeHtml(div12mStr || '—')}</span>
          </div>
        </div>
      `
      : `
        <div class="hero-ma-strip">
          <div class="hero-stat">
            <span class="hero-stat-label">成交量</span>
            <span class="hero-stat-val tabular-nums">${formatLots(s.volume_lots, { signed: false, withUnit: true })}</span>
          </div>
          <div class="hero-stat">
            <span class="hero-stat-label">本益比</span>
            <span class="hero-stat-val tabular-nums">${formatPE(s.pe)}</span>
          </div>
          <div class="hero-stat">
            <span class="hero-stat-label">殖利率</span>
            <span class="hero-stat-val tabular-nums">${formatYield(s.yield_pct)}</span>
          </div>
          <div class="hero-stat">
            <span class="hero-stat-label"><i class="dot dot-ma20"></i>20MA 月線</span>
            <span class="hero-stat-val tabular-nums">${formatPrice(s.ma20)}</span>
          </div>
          <div class="hero-stat">
            <span class="hero-stat-label"><i class="dot dot-ma60"></i>60MA 季線</span>
            <span class="hero-stat-val tabular-nums">${formatPrice(s.ma60)}</span>
          </div>
          <div class="hero-stat">
            <span class="hero-stat-label">近一年配息</span>
            <span class="hero-stat-val tabular-nums">${escapeHtml(div12mStr || '—')}</span>
          </div>
        </div>
      `;

    dom.analysisHero.innerHTML = `
      <div class="hero-top">
        <div class="hero-title-row">
          <h2 class="hero-name">${escapeHtml(s.name || s.ticker)}</h2>
          <span class="hero-ticker">${escapeHtml(s.ticker)}</span>
          ${mktBadges}
          ${ma60Tag}
        </div>
        <div class="hero-actions">
          ${
            hasDiv12m
              ? `<button type="button" class="btn-calc-mini" data-hero-calc="${escapeHtml(s.ticker)}">試算配息</button>`
              : ''
          }
          <button type="button" class="btn-gold-outline" data-hero-watch="${escapeHtml(s.ticker)}">
            ${inWatchlist ? '✓ 已自選' : '＋ 自選'}
          </button>
        </div>
      </div>
      <div class="hero-price-row">
        <span class="hero-close tabular-nums ${priceColor}">${formatPrice(s.close)}</span>
        <span class="hero-change tabular-nums ${priceColor}">${changeCombined}</span>
      </div>
      ${summaryHtml}
      ${statsHtml}
    `;
  }

  function renderAnalysisKline(s) {
    const allKline = Array.isArray(s.kline) ? s.kline : [];
    const sliced = state.klineRange === '3m' ? allKline.slice(-60) : allKline;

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
     UPGRADE 2: 存股配息試算 (Dividend Calculator)
     ------------------------------------------------------------------------ */
  function renderDividendCalculator() {
    ensureValidCalcTicker();
    const s = getStockRecord(state.calcTicker);

    // Sync unit toggle & suffix
    dom.calcUnitToggle.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.unit === state.calcUnit);
    });
    dom.calcQtyUnitSuffix.textContent = state.calcUnit === 'lots' ? '張' : '股';

    // Sync preset chip highlight
    dom.calcPresetChips.querySelectorAll('.preset-chip').forEach((btn) => {
      const lots = Number(btn.dataset.lots);
      const isActive = state.calcUnit === 'lots' && isNum(state.calcQty) && state.calcQty === lots;
      btn.classList.toggle('is-active', isActive);
    });

    // Quick-pick popular tickers
    const quickList = CALC_POPULAR_TICKERS.filter((t) => Boolean(getStockRecord(t)));
    dom.calcPopularChips.innerHTML = quickList
      .map((t) => {
        const rec = getStockRecord(t);
        const active = t === state.calcTicker;
        return `
          <button type="button" class="calc-ticker-chip ${active ? 'is-active' : ''}" data-calc-pick="${escapeHtml(t)}">
            ${escapeHtml(t)} ${escapeHtml(rec?.name ? rec.name.slice(0, 4) : '')}
          </button>
        `;
      })
      .join('');

    if (!s) {
      dom.calcSelectedBar.innerHTML = '<span class="calc-selected-sub">請先搜尋並選擇標的</span>';
      dom.calcResults.innerHTML = '';
      return;
    }

    const div12m = isNum(s.trailing_12m_dividend) && s.trailing_12m_dividend > 0 ? s.trailing_12m_dividend : null;
    const divCnt = isNum(s.trailing_12m_div_count) ? s.trailing_12m_div_count : 0;
    const close = isNum(s.close) && s.close > 0 ? s.close : null;

    dom.calcDivBadge.textContent = div12m
      ? `近一年配息 ${formatDividendCash(div12m)}`
      : '近一年無配息';

    const subText = div12m
      ? `近一年實際現金配息 ${formatDividendCash(div12m)}${divCnt > 0 ? `（共 ${divCnt} 次）` : ''}`
      : '近一年無現金配息紀錄';

    dom.calcSelectedBar.innerHTML = `
      <div class="calc-selected-left">
        <div class="calc-selected-name-row">
          <span class="calc-selected-name">${escapeHtml(s.name || s.ticker)}</span>
          <span class="calc-selected-ticker">${escapeHtml(s.ticker)}</span>
          ${renderMarketBadges(s.market, s.is_etf)}
        </div>
        <span class="calc-selected-sub tabular-nums">${escapeHtml(subText)}</span>
      </div>
      <div class="calc-selected-right">
        <span class="calc-selected-price tabular-nums">${formatPrice(close)}</span>
        <span class="calc-selected-pct tabular-nums ${dirClass(s.change_pct)}">${formatPct(s.change_pct)}</span>
      </div>
    `;

    // Calculate live values strictly from actual trailing 12m cash dividend & close price
    const rawQty = isNum(state.calcQty) && state.calcQty >= 0 ? state.calcQty : null;
    const shares = rawQty !== null ? (state.calcUnit === 'lots' ? rawQty * 1000 : rawQty) : null;

    const marketValue = shares !== null && close !== null ? shares * close : null;

    if (!div12m) {
      dom.calcResults.innerHTML = `
        <div class="calc-nodiv-banner">近一年無現金配息紀錄</div>
        <div class="calc-output-grid">
          <div class="calc-stat-tile">
            <span class="calc-stat-label">預估年領股息（元）</span>
            <span class="calc-stat-val tabular-nums">—</span>
          </div>
          <div class="calc-stat-tile">
            <span class="calc-stat-label">平均每月領息（元）</span>
            <span class="calc-stat-val tabular-nums">—</span>
          </div>
          <div class="calc-stat-tile">
            <span class="calc-stat-label">目前殖利率（%）</span>
            <span class="calc-stat-val tabular-nums">—</span>
          </div>
          <div class="calc-stat-tile">
            <span class="calc-stat-label">投入市值估算（元）</span>
            <span class="calc-stat-val tabular-nums">${marketValue !== null ? `${formatCurrencyInt(marketValue)}<span class="calc-stat-unit">元</span>` : '—'}</span>
          </div>
        </div>
      `;
      return;
    }

    const annualDiv = shares !== null ? shares * div12m : null;
    const monthlyDiv = annualDiv !== null ? annualDiv / 12 : null;
    const yieldPct = close !== null ? (div12m / close) * 100 : null;

    dom.calcResults.innerHTML = `
      <div class="calc-output-grid">
        <div class="calc-stat-tile is-primary">
          <span class="calc-stat-label">預估年領股息（元）</span>
          <span class="calc-stat-val tabular-nums">${annualDiv !== null ? `${formatCurrencyInt(annualDiv)}<span class="calc-stat-unit">元</span>` : '—'}</span>
        </div>
        <div class="calc-stat-tile">
          <span class="calc-stat-label">平均每月領息（元）</span>
          <span class="calc-stat-val tabular-nums">${monthlyDiv !== null ? `${formatCurrencyInt(monthlyDiv)}<span class="calc-stat-unit">元</span>` : '—'}</span>
        </div>
        <div class="calc-stat-tile">
          <span class="calc-stat-label">目前殖利率（%）</span>
          <span class="calc-stat-val tabular-nums">${yieldPct !== null ? `${yieldPct.toFixed(2)}%` : '—'}</span>
        </div>
        <div class="calc-stat-tile">
          <span class="calc-stat-label">投入市值估算（元）</span>
          <span class="calc-stat-val tabular-nums">${marketValue !== null ? `${formatCurrencyInt(marketValue)}<span class="calc-stat-unit">元</span>` : '—'}</span>
        </div>
      </div>
    `;
  }

  function renderCalcSearchDropdown() {
    const q = state.calcQuery.trim();
    dom.calcSearchClear.classList.toggle('is-hidden', q.length === 0);

    if (!q) {
      dom.calcSearchResults.classList.add('is-hidden');
      dom.calcSearchResults.innerHTML = '';
      return;
    }

    const { items } = searchUniverse(q, CALC_SEARCH_LIMIT);
    dom.calcSearchResults.classList.remove('is-hidden');

    if (items.length === 0) {
      dom.calcSearchResults.innerHTML =
        '<div class="muted-empty-note">找不到符合的台股或 ETF，請確認代號或名稱</div>';
      return;
    }

    dom.calcSearchResults.innerHTML = items
      .map((item) => {
        const divStr = isNum(item.div12m) && item.div12m > 0 ? formatDividendCash(item.div12m) : null;
        return `
          <button type="button" class="calc-option-btn" role="option" data-calc-select="${escapeHtml(item.t)}">
            <span class="calc-option-left">
              <span class="calc-option-title">
                <span>${escapeHtml(item.n)}</span>
                ${renderMarketBadges(item.m, item.e)}
              </span>
              <span class="calc-option-meta tabular-nums">${escapeHtml(item.t)} · 收盤 ${formatPrice(item.c)}</span>
            </span>
            <span class="calc-option-right tabular-nums">
              ${
                divStr
                  ? `<span class="calc-option-div">近1年 ${escapeHtml(divStr)}</span>`
                  : '<span class="calc-option-nodiv">無配息紀錄</span>'
              }
            </span>
          </button>
        `;
      })
      .join('');
  }

  /* ------------------------------------------------------------------------
     TAB 3: 配息行事曆 Rendering
     ------------------------------------------------------------------------ */
  function renderDividends() {
    const allDividends = Array.isArray(state.data?.dividends) ? state.data.dividends : [];
    const watchlistSet = new Set(state.watchlist);

    dom.showAllEtfsToggle.checked = state.showAllEtfs;

    const filtered = state.showAllEtfs
      ? allDividends
      : allDividends.filter((item) => item && watchlistSet.has(item.ticker));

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
            <h3 class="empty-title">自選股中目前沒有精選 ETF</h3>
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

        const hasStockDetail = Boolean(getStockRecord(item.ticker));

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
     UPGRADE 1: Bottom Sheet Modal (管理自選股 + 全市場搜尋)
     ------------------------------------------------------------------------ */
  function renderCatalogRow(item, selected) {
    return `
      <button
        type="button"
        class="catalog-item ${selected ? 'is-selected' : ''}"
        data-catalog-ticker="${escapeHtml(item.t)}"
        aria-pressed="${selected}"
      >
        <div class="catalog-left">
          <div class="catalog-name-row">
            <span class="catalog-name">${escapeHtml(item.n || item.t)}</span>
            ${renderMarketBadges(item.m, item.e)}
          </div>
          <span class="catalog-ticker">${escapeHtml(item.t)}</span>
        </div>
        <div class="catalog-right">
          <div class="catalog-price-col">
            <span class="catalog-price tabular-nums">${formatPrice(item.c)}</span>
            <span class="catalog-pct tabular-nums ${dirClass(item.pct)}">${formatPct(item.pct)}</span>
          </div>
          <span class="catalog-toggle-pill">${selected ? '✓ 已加入' : '＋ 加入'}</span>
        </div>
      </button>
    `;
  }

  function renderCatalogModal() {
    const selectedSet = new Set(state.watchlist);
    const totalMarket = state.universeList.length;
    const query = state.modalQuery.trim();

    dom.modalSubtitle.textContent = `已選 ${selectedSet.size} 檔 · 全市場共 ${totalMarket.toLocaleString('en-US')} 檔`;
    dom.modalSearchClear.classList.toggle('is-hidden', query.length === 0);

    if (query.length > 0) {
      const { items, total } = searchUniverse(query, MODAL_SEARCH_LIMIT);
      dom.modalSearchMeta.textContent =
        total > 0
          ? `找到 ${total.toLocaleString('en-US')} 檔符合「${query}」${total > MODAL_SEARCH_LIMIT ? `（顯示前 ${MODAL_SEARCH_LIMIT} 筆）` : ''}`
          : `找不到符合「${query}」的標的`;

      if (items.length === 0) {
        dom.catalogList.innerHTML =
          '<div class="muted-empty-note">查無符合標的，請嘗試輸入股票代號（如 2330、00878）或中文簡稱。</div>';
        return;
      }

      const moreHint =
        total > MODAL_SEARCH_LIMIT
          ? '<div class="catalog-more-hint">輸入更完整的代號或名稱可縮小搜尋範圍</div>'
          : '';

      dom.catalogList.innerHTML =
        items.map((item) => renderCatalogRow(item, selectedSet.has(item.t))).join('') + moreHint;
      return;
    }

    // Empty search query: show custom non-catalog selected tickers (if any) + featured catalog
    dom.modalSearchMeta.textContent = `支援搜尋全市場 ${totalMarket.toLocaleString('en-US')} 檔上市、上櫃與 ETF`;

    const featuredSet = new Set(getCatalogOrder());
    const customSelected = state.watchlist
      .filter((t) => !featuredSet.has(t))
      .map((t) => state.universeList.find((x) => x.t === t))
      .filter(Boolean);

    const featuredItems = getCatalogOrder()
      .map((t) => state.universeList.find((x) => x.t === t))
      .filter(Boolean);

    let html = '';
    if (customSelected.length > 0) {
      html += `<div class="catalog-section-label">已加入的其他市場標的（${customSelected.length}）</div>`;
      html += customSelected.map((item) => renderCatalogRow(item, true)).join('');
    }

    html += `<div class="catalog-section-label">精選熱門標的（${featuredItems.length}）</div>`;
    html += featuredItems.map((item) => renderCatalogRow(item, selectedSet.has(item.t))).join('');

    dom.catalogList.innerHTML = html;
  }

  function openModal(focusSearch = false) {
    if (!state.data) return;
    state.modalOpen = true;
    state.modalQuery = '';
    dom.modalSearchInput.value = '';
    renderCatalogModal();
    dom.modal.classList.add('is-open');
    dom.modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';

    if (focusSearch) {
      window.setTimeout(() => {
        try {
          dom.modalSearchInput.focus();
        } catch {
          // Ignore focus errors on mobile WebViews
        }
      }, 220);
    }
  }

  function closeModal() {
    state.modalOpen = false;
    dom.modal.classList.remove('is-open');
    dom.modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    if (state.data) setActiveTab(state.activeTab);
  }

  function toggleWatchlistTicker(ticker) {
    if (!ticker || !getStockRecord(ticker)) return;
    const idx = state.watchlist.indexOf(ticker);
    if (idx >= 0) {
      state.watchlist.splice(idx, 1);
    } else {
      state.watchlist.push(ticker);
    }
    saveWatchlist();
    if (state.modalOpen) renderCatalogModal();
    renderWatchlist();
    if (state.activeTab === 'analysis') renderAnalysis();
    if (state.activeTab === 'dividends') renderDividends();
  }

  /* ------------------------------------------------------------------------
     Data Loading (data.json + all_stocks.json)
     ------------------------------------------------------------------------ */
  async function loadData() {
    dom.errorState.classList.add('is-hidden');
    dom.loadingState.classList.remove('is-hidden');
    TABS.forEach((t) => dom.panels[t].classList.add('is-hidden'));

    const ts = Date.now();
    const [dataRes, allRes] = await Promise.allSettled([
      fetch(`./data.json?t=${ts}`, { cache: 'no-store' }).then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      }),
      fetch(`./all_stocks.json?t=${ts}`, { cache: 'no-store' }).then(async (r) => {
        if (!r.ok) return null;
        return r.json();
      }),
    ]);

    if (
      dataRes.status !== 'fulfilled' ||
      !dataRes.value ||
      typeof dataRes.value !== 'object' ||
      !dataRes.value.stocks
    ) {
      const errMsg =
        dataRes.status === 'rejected' && dataRes.reason && dataRes.reason.message
          ? dataRes.reason.message
          : '資料格式異常';
      dom.loadingState.classList.add('is-hidden');
      dom.errorDetail.textContent = `資料讀取失敗（${errMsg}），請稍後再試。`;
      dom.errorState.classList.remove('is-hidden');
      return;
    }

    state.data = dataRes.value;
    state.allStocksData =
      allRes.status === 'fulfilled' && allRes.value && Array.isArray(allRes.value.items)
        ? allRes.value
        : null;

    buildUniverseIndex();
    state.watchlist = loadWatchlist();
    ensureValidSelectedTicker();
    ensureValidCalcTicker();

    dom.loadingState.classList.add('is-hidden');
    renderHeader();
    setActiveTab(state.activeTab);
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

    // Tab 1: 60MA Alert item click -> jump to Tab 2 個股分析
    dom.ma60AlertContainer.addEventListener('click', (e) => {
      const btn = e.target.closest('.ma60-alert-item[data-alert-ticker]');
      if (!btn) return;
      jumpToAnalysis(btn.dataset.alertTicker);
    });

    // Tab 1: Watchlist card click (or mini 試算配息 button)
    dom.watchlistCards.addEventListener('click', (e) => {
      const calcBtn = e.target.closest('.btn-calc-mini[data-calc-ticker]');
      if (calcBtn) {
        e.stopPropagation();
        jumpToCalculator(calcBtn.dataset.calcTicker);
        return;
      }
      const card = e.target.closest('.stock-card[data-ticker]');
      if (!card) return;
      jumpToAnalysis(card.dataset.ticker);
    });

    dom.watchlistCards.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('.stock-card[data-ticker]');
      if (!card || e.target.closest('button')) return;
      e.preventDefault();
      jumpToAnalysis(card.dataset.ticker);
    });

    // Open / Close / Reset watchlist modal
    dom.quickSearchBtn.addEventListener('click', () => openModal(true));
    dom.openManageBtn.addEventListener('click', () => openModal(false));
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

    // Modal live search
    dom.modalSearchInput.addEventListener('input', (e) => {
      state.modalQuery = e.target.value || '';
      renderCatalogModal();
    });

    dom.modalSearchClear.addEventListener('click', () => {
      state.modalQuery = '';
      dom.modalSearchInput.value = '';
      renderCatalogModal();
      dom.modalSearchInput.focus();
    });

    dom.catalogList.addEventListener('click', (e) => {
      const btn = e.target.closest('.catalog-item[data-catalog-ticker]');
      if (!btn) return;
      toggleWatchlistTicker(btn.dataset.catalogTicker);
    });

    // Tab 2: Stock selector chip click (or search trigger chip)
    dom.stockSelector.addEventListener('click', (e) => {
      const searchChip = e.target.closest('.stock-chip[data-action="open-search"]');
      if (searchChip) {
        openModal(true);
        return;
      }
      const chip = e.target.closest('.stock-chip[data-ticker]');
      if (!chip) return;
      const ticker = chip.dataset.ticker;
      if (ticker && ticker !== state.selectedTicker && getStockRecord(ticker)) {
        state.selectedTicker = ticker;
        renderAnalysis();
        requestAnimationFrame(() => klineChart.render());
      }
    });

    // Tab 2: Hero quick actions (試算配息 / 自選 toggle)
    dom.analysisHero.addEventListener('click', (e) => {
      const calcBtn = e.target.closest('[data-hero-calc]');
      if (calcBtn) {
        jumpToCalculator(calcBtn.dataset.heroCalc);
        return;
      }
      const watchBtn = e.target.closest('[data-hero-watch]');
      if (watchBtn) {
        toggleWatchlistTicker(watchBtn.dataset.heroWatch);
      }
    });

    // Tab 2: K-Line range toggle
    dom.klineRangeToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn[data-range]');
      if (!btn) return;
      const range = btn.dataset.range;
      if (range && range !== state.klineRange) {
        state.klineRange = range;
        const stock = getStockRecord(state.selectedTicker);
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
        const stock = getStockRecord(state.selectedTicker);
        if (stock) renderAnalysisInstitutional(stock);
      }
    });

    // Tab 3: Dividend Calculator — Searchable Picker
    dom.calcStockSearch.addEventListener('input', (e) => {
      state.calcQuery = e.target.value || '';
      renderCalcSearchDropdown();
    });

    dom.calcSearchClear.addEventListener('click', () => {
      state.calcQuery = '';
      dom.calcStockSearch.value = '';
      renderCalcSearchDropdown();
      dom.calcStockSearch.focus();
    });

    dom.calcSearchResults.addEventListener('click', (e) => {
      const opt = e.target.closest('.calc-option-btn[data-calc-select]');
      if (!opt) return;
      const ticker = opt.dataset.calcSelect;
      if (ticker && getStockRecord(ticker)) {
        state.calcTicker = ticker;
        state.calcQuery = '';
        dom.calcStockSearch.value = '';
        renderCalcSearchDropdown();
        renderDividendCalculator();
      }
    });

    dom.calcPopularChips.addEventListener('click', (e) => {
      const chip = e.target.closest('.calc-ticker-chip[data-calc-pick]');
      if (!chip) return;
      const ticker = chip.dataset.calcPick;
      if (ticker && getStockRecord(ticker)) {
        state.calcTicker = ticker;
        state.calcQuery = '';
        dom.calcStockSearch.value = '';
        renderCalcSearchDropdown();
        renderDividendCalculator();
      }
    });

    // Tab 3: Dividend Calculator — Unit Toggle (張 <-> 股)
    dom.calcUnitToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn[data-unit]');
      if (!btn) return;
      const newUnit = btn.dataset.unit;
      if (!newUnit || newUnit === state.calcUnit) return;

      const cur = isNum(state.calcQty) && state.calcQty >= 0 ? state.calcQty : 0;
      if (newUnit === 'shares' && state.calcUnit === 'lots') {
        state.calcQty = Math.round(cur * 1000);
      } else if (newUnit === 'lots' && state.calcUnit === 'shares') {
        state.calcQty = Math.round((cur / 1000) * 1000) / 1000;
      }
      state.calcUnit = newUnit;
      dom.calcQtyInput.value = String(state.calcQty);
      renderDividendCalculator();
    });

    // Tab 3: Dividend Calculator — Quantity Input
    dom.calcQtyInput.addEventListener('input', (e) => {
      const raw = String(e.target.value || '').trim();
      if (raw === '') {
        state.calcQty = null;
      } else {
        const parsed = Number(raw);
        state.calcQty = Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
      }
      renderDividendCalculator();
    });

    // Tab 3: Dividend Calculator — Quick Preset Chips (1張 / 5張 / 10張 / 50張)
    dom.calcPresetChips.addEventListener('click', (e) => {
      const btn = e.target.closest('.preset-chip[data-lots]');
      if (!btn) return;
      const lots = Number(btn.dataset.lots);
      if (!Number.isFinite(lots)) return;
      state.calcUnit = 'lots';
      state.calcQty = lots;
      dom.calcQtyInput.value = String(lots);
      renderDividendCalculator();
    });

    // Tab 3: Show all ETFs toggle
    dom.showAllEtfsToggle.addEventListener('change', (e) => {
      state.showAllEtfs = Boolean(e.target.checked);
      renderDividends();
    });

    // Tab 3: Tap ETF card to view analysis
    dom.dividendsList.addEventListener('click', (e) => {
      const card = e.target.closest('.div-card.is-clickable[data-ticker]');
      if (!card) return;
      jumpToAnalysis(card.dataset.ticker);
    });
  }

  /* ------------------------------------------------------------------------
     Bootstrap
     ------------------------------------------------------------------------ */
  bindEvents();
  loadData();
})();
