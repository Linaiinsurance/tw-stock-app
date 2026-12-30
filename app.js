/* 林會長的 AI 教室・台股儀表板 — Batch 1 v3 前端
 * 純 vanilla JS，使用全域 echarts（./vendor/echarts.min.js）。
 * 資料：./data.json（精選個股完整資料）＋ ./all_stocks.json（全市場快照）
 *       其他個股由 FinMind 免費 API 即時載入（記憶體＋localStorage 快取），失敗一律顯示 —。
 * 全站紅漲綠跌；只用規則型描述，不構成任何投資建議。
 */
(function () {
  'use strict';

  /* ================================================================
   * 0. 常數與狀態
   * ================================================================ */
  var LS = {
    theme: 'tw3:theme',
    watch: 'tw3:watchlist',
    fmPrefix: 'tw3fm:'
  };
  var FINMIND = 'https://api.finmindtrade.com/api/v4/data';
  var FM_TTL = 12 * 3600 * 1000;          // FinMind 快取 12 小時
  var DEFAULT_TICKER = '2330';
  var CAPITAL = 1000000;                  // 回測本金
  var STRATEGIES = {
    ma5_20: '5MA / 20MA 均線交叉',
    ma10_60: '10MA / 60MA 均線交叉',
    rsi_30_70: 'RSI 30 進 / 70 出',
    breakout_20: '20 日新高突破（10 日低出場）',
    ma60_trend: '站上季線持有（跌破出場）'
  };
  var PERIOD_BARS = { '1y': 245, '3y': 735, '5y': 1225 };
  var COMING = {
    momentum: ['主力動能', '追蹤主力資金連續進出與動能強弱，規劃於下一批上線。'],
    'kline-lab': ['K線工作台', '自由疊加技術指標、畫線與多週期 K 線，規劃於下一批上線。'],
    compare: ['雙股對比', '兩檔股票走勢、估值、籌碼並排比較，規劃於下一批上線。'],
    starlink: ['產業星鏈', '以產業上下游關係圖呈現族群連動，規劃於後續批次上線。'],
    'sector-cmp': ['產業比較', '各類股漲跌、成交值與估值橫向比較，規劃於後續批次上線。'],
    bubble: ['資金泡泡圖', '以泡泡大小呈現資金流向與成交熱度，規劃於後續批次上線。'],
    fundamental: ['基本面', '營收、毛利率、EPS 等基本面趨勢圖表，規劃於後續批次上線。'],
    valuation: ['財報估值', '本益比、淨值比歷史區間與估值位階，規劃於後續批次上線。'],
    'chip-risk': ['籌碼風險', '融資融券、大戶持股與籌碼集中度風險，規劃於後續批次上線。'],
    'ai-report': ['AI研判', '整合多項規則指標的白話報告，規劃於後續批次上線。'],
    alerts: ['持倉警示', '自選股跌破均線、量能異常等規則提醒，規劃於後續批次上線。'],
    mission: ['任務報告', '每日盤後自動彙整的觀察清單，規劃於後續批次上線。']
  };

  var S = {
    data: null,            // data.json
    all: null,             // all_stocks.json
    allItems: [],
    allMap: {},
    ticker: DEFAULT_TICKER,
    range: 120,
    view: 'overview',
    series: null,          // 目前個股完整序列（含指標）
    charts: {},
    mem: {},               // FinMind 記憶體快取
    scrSort: { key: 'val', dir: -1 },
    scrRows: [],
    bt: null,
    loadToken: 0
  };
  var CUSTOM = {};          // Batch 2 以後透過 TWApp.registerView 註冊的視圖
  var CHART_LABELS = {};    // 自訂圖表匯出標題

  /* ================================================================
   * 1. 小工具
   * ================================================================ */
  var $ = function (id) { return document.getElementById(id); };
  var qsa = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var isNum = function (v) { return typeof v === 'number' && isFinite(v); };
  var DASH = '—';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(v, d) {
    if (!isNum(v)) return DASH;
    d = d == null ? 2 : d;
    return v.toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function fmtInt(v) { return isNum(v) ? Math.round(v).toLocaleString('zh-TW') : DASH; }
  function fmtPct(v, d) {
    if (!isNum(v)) return DASH;
    return (v > 0 ? '+' : '') + fmt(v, d == null ? 2 : d) + '%';
  }
  function fmtSigned(v, d) { return isNum(v) ? (v > 0 ? '+' : '') + fmt(v, d) : DASH; }
  function priceDigits(p) { return !isNum(p) ? 2 : p >= 1000 ? 0 : p >= 100 ? 1 : 2; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function dirClass(v) { return !isNum(v) || v === 0 ? 'is-flat' : v > 0 ? 'is-up' : 'is-down'; }
  function setText(id, txt) { var el = $(id); if (el) el.textContent = txt; return el; }
  function setHTML(id, html) { var el = $(id); if (el) el.innerHTML = html; return el; }
  function setDir(el, v) {
    if (!el) return;
    el.classList.remove('is-up', 'is-down', 'is-flat');
    el.classList.add(dirClass(v));
  }
  function lsGet(k, def) {
    try { var v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch (e) { return def; }
  }
  function lsSet(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; }
  }
  function isoDate(d) {
    var z = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate());
  }
  function addDays(iso, n) {
    var d = new Date(iso + 'T00:00:00');
    d.setDate(d.getDate() + n);
    return isoDate(d);
  }
  function refDate() { return (S.data && S.data.data_date) || (S.all && S.all.data_date) || isoDate(new Date()); }
  function isEtfCode(t) { return /^00/.test(String(t)); }
  function download(name, blob) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function csvCell(v) {
    var s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function downloadCSV(name, header, rows) {
    var body = [header].concat(rows).map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
    download(name, new Blob(['﻿' + body], { type: 'text/csv;charset=utf-8' }));
  }
  function toast(msg) {
    var el = $('app-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'app-toast';
      el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;left:50%;bottom:84px;transform:translateX(-50%);z-index:9999;' +
        'padding:10px 18px;border-radius:12px;background:rgba(20,24,48,.92);color:#fff;font-size:14px;' +
        'box-shadow:0 6px 24px rgba(0,0,0,.25);transition:opacity .3s;pointer-events:none;opacity:0';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = '1';
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.style.opacity = '0'; }, 2600);
  }

  /* ================================================================
   * 2. 主題
   * ================================================================ */
  var THEME_FALLBACK = {
    indigo: { up: '#f25f73', down: '#27c281', text: '#e6e9ff', sub: '#9aa3d6', grid: 'rgba(155,170,255,0.12)',
      card: '#181d38', bg: '#0e1123', primary: '#7e87ff', primary2: '#a3abff', accent: '#f5b84a', accent2: '#4fc3f7' },
    paper: { up: '#d93848', down: '#159960', text: '#1d2b3e', sub: '#5b6b82', grid: 'rgba(37,80,122,0.12)',
      card: '#ffffff', bg: '#eef2f8', primary: '#25507a', primary2: '#4a7bb0', accent: '#c98a12', accent2: '#2a8fbd' }
  };
  function currentTheme() {
    var t = document.documentElement.getAttribute('data-theme');
    return t === 'paper' ? 'paper' : 'indigo';
  }
  function palette() {
    var fb = THEME_FALLBACK[currentTheme()];
    var cs = getComputedStyle(document.documentElement);
    var v = function (name, def) { var x = cs.getPropertyValue(name); return x && x.trim() ? x.trim() : def; };
    return {
      up: v('--up', fb.up), down: v('--down', fb.down), text: v('--text', fb.text),
      sub: v('--text-sub', v('--muted', fb.sub)), grid: fb.grid, card: v('--card', fb.card),
      bg: v('--bg', fb.bg), primary: v('--primary', fb.primary), primary2: v('--primary-2', fb.primary2),
      accent: fb.accent, accent2: fb.accent2,
      ma: { ma5: '#f5b84a', ma10: '#e879f9', ma20: '#4fc3f7', ma60: currentTheme() === 'paper' ? '#25507a' : '#a3abff' }
    };
  }
  function applyTheme(t, persist) {
    t = t === 'paper' ? 'paper' : 'indigo';
    document.documentElement.setAttribute('data-theme', t);
    if (document.body) document.body.setAttribute('data-theme', t);
    var sel = $('theme-select');
    if (sel) sel.value = t;
    var btn = $('theme-toggle-btn');
    if (btn) {
      btn.setAttribute('aria-pressed', t === 'paper' ? 'true' : 'false');
      btn.title = t === 'paper' ? '切換為靛夜主題' : '切換為藍灰紙感主題';
    }
    if (persist) lsSet(LS.theme, t);
    rerenderCharts();
  }
  function rerenderCharts() {
    // 主題改變：以新配色重畫目前畫面上的所有圖
    if (!S.data && !S.all) return;
    if (S.view === 'overview' && S.series) renderOverviewCharts();
    if (S.view === 'backtest' && S.bt) renderBacktestChart(S.bt);
    var cv = CUSTOM[S.view];
    if (cv) {
      try { if (cv.onTheme) cv.onTheme(); else if (cv.render) cv.render(); } catch (e) { /* 單一視圖失敗不影響其他 */ }
    }
    resizeCharts();
  }

  /* ================================================================
   * 3. ECharts 管理
   * ================================================================ */
  function hasEcharts() { return typeof window.echarts !== 'undefined' && window.echarts && window.echarts.init; }
  function chart(id, mobileH, desktopH) {
    var el = $(id);
    if (!el || !hasEcharts()) return null;
    if (el.clientHeight < 60) el.style.height = (window.innerWidth < 768 ? (mobileH || 260) : (desktopH || 320)) + 'px';
    var c = S.charts[id];
    if (c && !c.isDisposed() && c.getDom() === el) return c;
    c = window.echarts.init(el, null, { renderer: 'canvas' });
    S.charts[id] = c;
    return c;
  }
  function resizeCharts() {
    Object.keys(S.charts).forEach(function (k) {
      var c = S.charts[k];
      if (c && !c.isDisposed()) { try { c.resize(); } catch (e) { /* 隱藏中的容器 */ } }
    });
  }
  function noData(id, msg) {
    var c = chart(id);
    if (!c) return;
    var p = palette();
    c.setOption({
      backgroundColor: 'transparent',
      title: { text: msg || '資料暫不可用（—）', left: 'center', top: 'middle',
        textStyle: { color: p.sub, fontSize: 14, fontWeight: 'normal' } },
      series: []
    }, true);
  }
  function baseOpt(p) {
    return {
      backgroundColor: 'transparent',
      animationDuration: 500,
      textStyle: { fontFamily: '"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif', color: p.text },
      tooltip: { backgroundColor: p.card, borderColor: p.grid, textStyle: { color: p.text, fontSize: 12 },
        confine: true }
    };
  }
  function axisStyle(p) {
    return {
      axisLine: { lineStyle: { color: p.grid } },
      axisTick: { show: false },
      axisLabel: { color: p.sub, fontSize: 11 },
      splitLine: { lineStyle: { color: p.grid } }
    };
  }
  function merge(a, b) { var o = {}; var k; for (k in a) o[k] = a[k]; for (k in b) o[k] = b[k]; return o; }

  /* ================================================================
   * 4. 資料載入
   * ================================================================ */
  function fetchJSON(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error(url + ' HTTP ' + r.status);
      return r.json();
    });
  }
  function indexAll(all) {
    S.all = all || null;
    S.allItems = (all && Array.isArray(all.items)) ? all.items : [];
    S.allMap = {};
    S.allItems.forEach(function (it) {
      // 舊版 schema 沒有 val / pb：前端即時估算成交值（億）
      if (!isNum(it.val) && isNum(it.c) && isNum(it.vol)) it.val = Math.round(it.c * it.vol * 1000 / 1e6) / 100;
      if (it.pb === undefined) it.pb = null;
      S.allMap[it.t] = it;
    });
  }
  function stockName(t) {
    var s = S.data && S.data.stocks && S.data.stocks[t];
    if (s && s.name) return s.name;
    var a = S.allMap[t];
    return a ? a.n : '';
  }

  /* --- FinMind（記憶體 + localStorage 快取） --- */
  function fmCacheKey(ds, t, start) { return LS.fmPrefix + ds + ':' + t + ':' + start; }
  function fmPurge() {
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(LS.fmPrefix) === 0) keys.push(k);
      }
      keys.map(function (k) { var v = lsGet(k, null); return { k: k, ts: v && v.ts || 0 }; })
        .sort(function (a, b) { return a.ts - b.ts; })
        .slice(0, Math.max(1, Math.ceil(keys.length / 2)))
        .forEach(function (x) { localStorage.removeItem(x.k); });
    } catch (e) { /* ignore */ }
  }
  function finmind(ds, t, start, compact, ttl) {
    var key = fmCacheKey(ds, t, start);
    var now = Date.now(), TTL = isNum(ttl) && ttl > 0 ? ttl : FM_TTL;
    var m = S.mem[key];
    if (m && now - m.ts < TTL) return Promise.resolve(m.rows);
    var c = lsGet(key, null);
    if (c && c.rows && now - c.ts < TTL) { S.mem[key] = c; return Promise.resolve(c.rows); }
    var url = FINMIND + '?dataset=' + encodeURIComponent(ds) + '&data_id=' + encodeURIComponent(t) +
      '&start_date=' + encodeURIComponent(start);
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('FinMind HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      if (!j || j.status !== 200 || !Array.isArray(j.data)) throw new Error('FinMind ' + (j && j.msg));
      var rows = compact ? compact(j.data) : j.data;
      var entry = { ts: Date.now(), rows: rows };
      S.mem[key] = entry;
      if (!lsSet(key, entry)) { fmPurge(); lsSet(key, entry); }
      return rows;
    });
  }
  function compactPrice(data) {
    return data.filter(function (r) { return r.close > 0 && r.Trading_Volume > 0; }).map(function (r) {
      return [r.date, r.open, r.max, r.min, r.close, Math.round(r.Trading_Volume / 1000), r.Trading_money || null];
    });
  }
  function fmPrice(t, start) {
    return finmind('TaiwanStockPrice', t, start, compactPrice).then(function (rows) {
      return rows.map(function (r) {
        return { date: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume_lots: r[5],
          turnover_b: isNum(r[6]) ? r[6] / 1e8 : null };
      });
    });
  }
  function compactInst(data) {
    var byDate = {};
    data.forEach(function (r) {
      var d = byDate[r.date] || (byDate[r.date] = { date: r.date, f: 0, t: 0, d: 0 });
      var net = (r.buy || 0) - (r.sell || 0);
      if (/^Foreign/.test(r.name)) d.f += net;
      else if (r.name === 'Investment_Trust') d.t += net;
      else if (/^Dealer/.test(r.name)) d.d += net;
    });
    return Object.keys(byDate).sort().reverse().map(function (k) {
      var x = byDate[k];
      return [x.date, Math.round(x.f / 1000), Math.round(x.t / 1000), Math.round(x.d / 1000)];
    });
  }
  function fmInst(t, start) {
    return finmind('TaiwanStockInstitutionalInvestorsBuySell', t, start, compactInst).then(function (rows) {
      return rows.map(function (r) {
        return { date: r[0], foreign_lots: r[1], trust_lots: r[2], dealer_lots: r[3], total_lots: r[1] + r[2] + r[3] };
      });
    });
  }

  /* --- 個股序列：data.json 優先，不足或沒有就用 FinMind --- */
  function localStock(t) { return S.data && S.data.stocks ? S.data.stocks[t] || null : null; }
  function barsFromLocal(st) {
    return (st.kline || []).map(function (b) {
      return { date: b.date, open: b.open, high: b.high, low: b.low, close: b.close, volume_lots: b.volume_lots,
        turnover_b: isNum(b.turnover_b) ? b.turnover_b : null };
    });
  }
  function instDailyFromLocal(st) {
    var ins = st && st.institutional;
    if (!ins) return [];
    if (Array.isArray(ins.daily) && ins.daily.length) return ins.daily.slice();
    // 舊 schema：只有最新一天
    if (ins.date) return [{ date: ins.date, foreign_lots: ins.foreign_lots, trust_lots: ins.trust_lots,
      dealer_lots: ins.dealer_lots, total_lots: ins.total_lots }];
    return [];
  }
  function loadSeries(t, minBars) {
    var st = localStock(t);
    var local = st ? barsFromLocal(st) : [];
    var inst = st ? instDailyFromLocal(st) : [];
    var out = { ticker: t, local: st, bars: local, inst: inst, source: st ? 'local' : 'none' };
    var needPrice = local.length < minBars;
    var needInst = inst.length < 5;
    var jobs = [];
    if (needPrice) {
      var start = addDays(refDate(), -Math.ceil(minBars * 1.5 + 30));
      jobs.push(fmPrice(t, start).then(function (rows) {
        if (rows.length > local.length) { out.bars = rows; out.source = st ? 'local+finmind' : 'finmind'; }
      }).catch(function () { /* 保留本地資料 */ }));
    }
    if (needInst) {
      jobs.push(fmInst(t, addDays(refDate(), -20)).then(function (rows) {
        if (rows.length > inst.length) out.inst = rows;
      }).catch(function () { /* 法人資料缺 → — */ }));
    }
    return Promise.all(jobs).then(function () { return out; });
  }

  /* ================================================================
   * 5. 指標計算
   * ================================================================ */
  function sma(arr, n) {
    var out = new Array(arr.length), s = 0;
    for (var i = 0; i < arr.length; i++) {
      s += arr[i];
      if (i >= n) s -= arr[i - n];
      out[i] = i >= n - 1 ? s / n : null;
    }
    return out;
  }
  function rollMax(arr, n) {
    return arr.map(function (_, i) { return i < n - 1 ? null : Math.max.apply(null, arr.slice(i - n + 1, i + 1)); });
  }
  function rollMin(arr, n) {
    return arr.map(function (_, i) { return i < n - 1 ? null : Math.min.apply(null, arr.slice(i - n + 1, i + 1)); });
  }
  function vwap(bars, n) {
    var out = [];
    for (var i = 0; i < bars.length; i++) {
      if (i < n - 1) { out.push(null); continue; }
      var pv = 0, v = 0;
      for (var j = i - n + 1; j <= i; j++) {
        var b = bars[j], tp = (b.high + b.low + b.close) / 3;
        pv += tp * b.volume_lots; v += b.volume_lots;
      }
      out.push(v > 0 ? pv / v : null);
    }
    return out;
  }
  function rsi(closes, n) {
    var out = new Array(closes.length).fill(null), g = 0, l = 0;
    for (var i = 1; i < closes.length; i++) {
      var d = closes[i] - closes[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
      if (i <= n) {
        g += up; l += dn;
        if (i === n) { g /= n; l /= n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
      } else {
        g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n;
        out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
      }
    }
    return out;
  }
  function stdev(a) {
    if (a.length < 2) return null;
    var m = a.reduce(function (x, y) { return x + y; }, 0) / a.length;
    return Math.sqrt(a.reduce(function (s, x) { return s + (x - m) * (x - m); }, 0) / (a.length - 1));
  }
  function logRets(closes) {
    var r = [];
    for (var i = 1; i < closes.length; i++) if (closes[i - 1] > 0) r.push(Math.log(closes[i] / closes[i - 1]));
    return r;
  }
  function enrich(series) {
    var bars = series.bars;
    var closes = bars.map(function (b) { return b.close; });
    var vols = bars.map(function (b) { return b.volume_lots; });
    var ind = {
      dates: bars.map(function (b) { return b.date; }),
      closes: closes, vols: vols,
      ma5: sma(closes, 5), ma10: sma(closes, 10), ma20: sma(closes, 20), ma60: sma(closes, 60),
      vma20: sma(vols, 20), vwap20: vwap(bars, 20), rsi14: rsi(closes, 14),
      hi20: rollMax(bars.map(function (b) { return b.high; }), 20),
      lo20: rollMin(bars.map(function (b) { return b.low; }), 20)
    };
    series.ind = ind;
    var n = bars.length, last = bars[n - 1] || null, prev = bars[n - 2] || null;
    var st = series.local, all = S.allMap[series.ticker];
    var close = last ? last.close : (all ? all.c : null);
    var chg = last && prev ? close - prev.close : (all ? all.chg : null);
    var chgPct = last && prev ? (close / prev.close - 1) * 100 : (all ? all.pct : null);
    var turnover = st && isNum(st.turnover_b) ? st.turnover_b
      : last && isNum(last.turnover_b) ? last.turnover_b
      : all && isNum(all.val) && last && all.c === last.close ? all.val
      : last ? last.close * last.volume_lots * 1000 / 1e8 : null;
    var r60 = logRets(closes.slice(-61));
    var r20 = logRets(closes.slice(-21));
    series.k = {
      close: close, chg: chg, chgPct: chgPct, last: last, prev: prev,
      open: last ? last.open : null, high: last ? last.high : null, low: last ? last.low : null,
      volume: last ? last.volume_lots : (all ? all.vol : null), turnover: turnover,
      date: last ? last.date : refDate(),
      ma5: ind.ma5[n - 1], ma10: ind.ma10[n - 1], ma20: ind.ma20[n - 1], ma60: ind.ma60[n - 1],
      vwap20: ind.vwap20[n - 1], rsi: ind.rsi14[n - 1], vma20: ind.vma20[n - 1],
      support: ind.lo20[n - 1], resist: ind.hi20[n - 1],
      mu60: r60.length ? r60.reduce(function (a, b) { return a + b; }, 0) / r60.length : null,
      sd60: stdev(r60), sd20: stdev(r20),
      pe: st ? st.pe : all ? all.pe : null,
      pb: st && st.pb !== undefined ? st.pb : all ? all.pb : null,
      yld: st ? st.yield_pct : all ? all.yld : null,
      isEtf: st ? !!st.is_etf : isEtfCode(series.ticker),
      market: st ? st.market : all ? all.m : null
    };
    var k = series.k, inst = series.inst || [];
    var f5 = 0, t5 = 0, d5 = 0, cnt = Math.min(5, inst.length);
    for (var i = 0; i < cnt; i++) { f5 += inst[i].foreign_lots || 0; t5 += inst[i].trust_lots || 0; d5 += inst[i].dealer_lots || 0; }
    if (!cnt && st && st.institutional) {
      f5 = st.institutional.foreign_5d_lots; t5 = st.institutional.trust_5d_lots; d5 = st.institutional.dealer_5d_lots;
      cnt = st.institutional.days_counted || 0;
    }
    k.f5 = cnt ? f5 : null; k.t5 = cnt ? t5 : null; k.d5 = cnt ? d5 : null; k.instDays = cnt;
    k.fStreak = streak(inst.map(function (x) { return x.foreign_lots; }));
    if (!inst.length && st && st.institutional) k.fStreak = st.institutional.foreign_streak || 0;
    return series;
  }
  function streak(vals) {
    var n = 0, sign = 0;
    for (var i = 0; i < vals.length; i++) {
      var v = vals[i], s = v > 0 ? 1 : v < 0 ? -1 : 0;
      if (s === 0 || (sign && s !== sign)) break;
      sign = s; n++;
    }
    return n * sign;
  }

  /* --- 規則評分 --- */
  function scores(series) {
    var k = series.k, ind = series.ind, n = ind.closes.length;
    var has = function (v) { return isNum(v); };
    var trend = 50;
    if (has(k.ma20)) trend += k.close > k.ma20 ? 15 : -15;
    if (has(k.ma60)) trend += k.close > k.ma60 ? 15 : -15;
    if (has(k.ma20) && has(k.ma60)) trend += k.ma20 > k.ma60 ? 10 : -10;
    var ma20p = ind.ma20[n - 6];
    if (has(k.ma20) && has(ma20p)) trend += k.ma20 > ma20p ? 10 : -10;
    var mom = has(k.rsi) ? k.rsi : 50;
    var volr = has(k.vma20) && k.vma20 > 0 ? k.volume / k.vma20 : null;
    var volS = has(volr) ? clamp(volr * 50, 0, 100) : 50;
    var chip = 50;
    if (has(k.f5) && has(k.vma20) && k.vma20 > 0) chip = clamp(50 + ((k.f5 + (k.t5 || 0)) / (k.vma20 * 5)) * 250, 0, 100);
    var val = 50;
    if (k.isEtf) {
      if (has(k.yld)) val = k.yld > 6 ? 75 : k.yld > 4 ? 65 : k.yld > 2 ? 55 : 45;
    } else if (has(k.pe)) {
      val = k.pe < 10 ? 80 : k.pe < 15 ? 70 : k.pe < 20 ? 60 : k.pe < 30 ? 45 : 30;
      if (has(k.pb)) val = clamp(val + (k.pb < 1 ? 8 : k.pb > 5 ? -8 : 0), 0, 100);
    }
    var annVol = has(k.sd20) ? k.sd20 * Math.sqrt(252) * 100 : null;
    var stab = has(annVol) ? clamp(100 - annVol * 1.5, 0, 100) : 50;
    var axes = [
      { name: '趨勢', v: clamp(trend, 0, 100) }, { name: '動能', v: clamp(mom, 0, 100) },
      { name: '量能', v: volS }, { name: '籌碼', v: chip }, { name: '估值', v: val }, { name: '穩定度', v: stab }
    ];
    var total = axes.reduce(function (s, a) { return s + a.v; }, 0) / axes.length;
    // 風險（越高越需要留意）
    var ann60 = has(k.sd60) ? k.sd60 * Math.sqrt(252) * 100 : null;
    var hi60 = Math.max.apply(null, series.bars.slice(-60).map(function (b) { return b.high; }));
    var dd = hi60 > 0 ? (1 - k.close / hi60) * 100 : null;
    var bias = has(k.ma20) ? (k.close / k.ma20 - 1) * 100 : null;
    var chipRisk = 20;
    if (has(k.f5) && has(k.vma20) && k.vma20 > 0) chipRisk = k.f5 < 0 ? clamp(Math.abs(k.f5) / (k.vma20 * 5) * 400, 0, 100) : 10;
    var risk = [
      { name: '波動風險', v: has(ann60) ? clamp(ann60 * 2, 0, 100) : 50, raw: ann60 },
      { name: '回撤風險', v: has(dd) ? clamp(dd * 4, 0, 100) : 50, raw: dd },
      { name: '乖離風險', v: has(bias) ? clamp(Math.abs(bias) * 8, 0, 100) : 50, raw: bias },
      { name: '籌碼風險', v: chipRisk, raw: k.f5 }
    ];
    var riskIdx = risk.reduce(function (s, a) { return s + a.v; }, 0) / risk.length;
    return { axes: axes, total: total, risk: risk, riskIdx: riskIdx, annVol: annVol, ann60: ann60, dd: dd, bias: bias, volr: volr };
  }
  function scoreLabel(s) {
    return s >= 65 ? 'AI多方訊號🔥' : s >= 55 ? '強勢升溫' : s >= 45 ? 'AI中性・盤整觀察' : s >= 35 ? '轉弱降溫' : 'AI空方警示❄️';
  }
  function heatStars(s) {
    var n = isNum(s) ? clamp(Math.round(s / 20), 0, 5) : 0;
    return '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
  }
  function heatBadge(s) {
    var n = isNum(s) ? clamp(Math.round(s / 20), 0, 5) : 0;
    return '<span class="ai-heat heat-' + n + '" title="AI熱度：依規則分數換算的星等，僅供參考">AI熱度 ' + heatStars(s) + '</span>';
  }
  function riskLabel(s) { return s >= 60 ? '偏高' : s >= 35 ? '中等' : '偏低'; }

  /* ================================================================
   * 6. Header / 大盤條 / KPI
   * ================================================================ */
  function renderMarketStrip() {
    var el = $('market-strip');
    if (!el) return;
    var m = S.data && S.data.market;
    if (!m) { el.innerHTML = '<span class="ms-item">大盤資料暫不可用 —</span>'; return; }
    var idx = function (x, label) {
      if (!x) return '<span class="ms-item"><b>' + label + '</b> —</span>';
      return '<span class="ms-item"><b>' + esc(x.short_name || label) + '</b> <span class="ms-val">' + fmt(x.close, 2) +
        '</span> <span class="' + dirClass(x.change) + '">' + fmtSigned(x.change, 2) + '（' + fmtPct(x.change_pct) + '）</span></span>';
    };
    var sec = function (arr) {
      return (arr || []).map(function (s) {
        return '<span class="ms-chip ' + dirClass(s.change_pct) + '">' + esc(s.short_name) + ' ' + fmtPct(s.change_pct) + '</span>';
      }).join(' ') || DASH;
    };
    var alerts = (S.data.alerts && S.data.alerts.newly_below_ma60) || [];
    var al = alerts.length ? alerts.map(function (a) {
      return '<button type="button" class="ms-chip ms-link" data-ticker="' + esc(a.ticker) + '">' + esc(a.ticker) + ' ' + esc(a.name) + '</button>';
    }).join(' ') : '今日自選無新跌破季線';
    el.innerHTML = idx(m.taiex, '加權指數') + idx(m.tpex, '櫃買指數') +
      '<span class="ms-item"><b>強勢類股</b> ' + sec(m.sectors_top) + '</span>' +
      '<span class="ms-item"><b>弱勢類股</b> ' + sec(m.sectors_bottom) + '</span>' +
      '<span class="ms-item"><b>新跌破季線</b> ' + al + '</span>';
  }

  function renderKPIs(series) {
    var k = series.k;
    var d = priceDigits(k.close);
    var set = function (id, txt, dirV) {
      var el = setText(id, txt);
      if (el && dirV !== undefined) setDir(el, dirV);
    };
    set('kpi-close', fmt(k.close, d), k.chg);
    set('kpi-change', fmtSigned(k.chg, d), k.chg);
    set('kpi-change-pct', fmtPct(k.chgPct), k.chg);
    set('kpi-volume', isNum(k.volume) ? fmtInt(k.volume) + ' 張' : DASH);
    set('kpi-turnover', isNum(k.turnover) ? fmt(k.turnover, 2) + ' 億' : DASH);
    set('kpi-open', fmt(k.open, d));
    set('kpi-high', fmt(k.high, d));
    set('kpi-low', fmt(k.low, d));
    set('kpi-date', k.date || DASH);
    set('kpi-count', S.allItems.length ? fmtInt(S.allItems.length) + ' 檔' : DASH);
  }

  function renderHeader(series) {
    var t = series.ticker, name = stockName(t);
    var badge = $('current-stock-badge');
    if (badge) {
      var k = series.k;
      badge.innerHTML = '<span class="badge-code">' + esc(t) + '</span> <span class="badge-name">' + esc(name || '') +
        '</span>' + (isNum(k.close) ? ' <span class="badge-price ' + dirClass(k.chg) + '">' + fmt(k.close, priceDigits(k.close)) +
        ' ' + fmtPct(k.chgPct) + '</span>' : '');
    }
    var src = series.source === 'local' ? '資料來源：TWSE／TPEx 官方公開資料'
      : series.source === 'none' ? '資料來源：全市場快照（無日K）'
      : '資料來源：TWSE／TPEx＋FinMind 公開資料';
    setText('data-source-pill', src);
    var b = rangeBars(series);
    setText('date-range-label', b.length ? b[0].date + ' ～ ' + b[b.length - 1].date + '（' + b.length + ' 日）' : DASH);
    document.title = (t ? t + ' ' + name + '｜' : '') + '林會長的AI教室・台股儀表板';
  }

  function rangeBars(series) { return series.bars.slice(-S.range); }

  function oneliner(series) {
    var st = series.local, k = series.k;
    if (st && st.summary_line && series.source === 'local') return st.summary_line;
    var parts = [];
    if (k.fStreak && Math.abs(k.fStreak) >= 2) parts.push('外資連 ' + Math.abs(k.fStreak) + ' 日' + (k.fStreak > 0 ? '買超' : '賣超'));
    else if (isNum(k.f5)) parts.push('近 ' + k.instDays + ' 日外資淨' + (k.f5 >= 0 ? '買超' : '賣超') + ' ' + fmtInt(Math.abs(k.f5)) + ' 張');
    if (isNum(k.ma60)) parts.push(k.close >= k.ma60 ? '股價站穩季線上方' : '股價位於季線下方');
    if (isNum(k.chgPct)) parts.push(k.chgPct > 0 ? '今日收漲 ' + fmt(k.chgPct) + '%' : k.chgPct < 0 ? '今日收跌 ' + fmt(Math.abs(k.chgPct)) + '%' : '今日平盤');
    return parts.join('，') || '資料暫不可用';
  }

  /* ================================================================
   * 7. 總覽：載入與渲染
   * ================================================================ */
  function selectTicker(t, opts) {
    t = String(t || '').trim().toUpperCase();
    if (!t) return;
    if (!S.allMap[t] && !localStock(t)) {
      var m = searchStocks(t, 1)[0];
      if (!m) { toast('找不到「' + t + '」，請輸入代號或股名'); return; }
      t = m.t;
    }
    S.ticker = t;
    try {
      var u = new URL(location.href);
      u.searchParams.set('ticker', t);
      history.replaceState(null, '', u.toString());
    } catch (e) { /* file:// 等環境 */ }
    var inp = $('stock-search-input');
    if (inp && !(opts && opts.keepInput)) inp.value = '';
    closeDropdown();
    if (!opts || opts.switchView !== false) showView('overview');
    loadOverview();
    syncDividendSelect(t);
  }

  function loadOverview() {
    var t = S.ticker, token = ++S.loadToken;
    setText('overview-oneliner', '載入 ' + t + ' ' + stockName(t) + ' 資料中…');
    return loadSeries(t, 320).then(function (series) {
      if (token !== S.loadToken) return;
      enrich(series);
      S.series = series;
      renderHeader(series);
      renderKPIs(series);
      setText('overview-oneliner', oneliner(series));
      renderOverviewCharts();
      var cv = CUSTOM[S.view];
      if (cv && cv.render) { try { cv.render(); } catch (e) { /* 單一視圖失敗不影響其他 */ } }
    });
  }

  function renderOverviewCharts() {
    var series = S.series;
    if (!series) return;
    var tasks = [renderKline, renderDecision, renderRadar, renderHeat, renderRiskRadar, renderScenario,
      renderStructure, renderInst, renderShortRisk];
    tasks.forEach(function (fn) {
      try { fn(series); } catch (e) { /* 單卡失敗不影響其他卡 */ }
    });
  }

  /* --- 01 主 K 線圖 --- */
  function renderKline(series) {
    var id = 'chart-main-kline';
    if (!series.bars.length) { noData(id, '此檔暫無日 K 資料（—）'); return; }
    var c = chart(id, 260, 320);
    if (!c) return;
    var p = palette(), ind = series.ind, n = series.bars.length, from = Math.max(0, n - S.range);
    var bars = series.bars.slice(from);
    var sl = function (a) { return a.slice(from).map(function (v) { return isNum(v) ? +v.toFixed(2) : '-'; }); };
    var dates = bars.map(function (b) { return b.date; });
    var k = series.k;
    var marks = [];
    if (isNum(k.support)) marks.push({ yAxis: k.support, name: '支撐', lineStyle: { color: p.down, type: 'dashed' },
      label: { formatter: '支撐 ' + fmt(k.support, priceDigits(k.support)), color: p.down, position: 'insideEndTop' } });
    if (isNum(k.resist)) marks.push({ yAxis: k.resist, name: '壓力', lineStyle: { color: p.up, type: 'dashed' },
      label: { formatter: '壓力 ' + fmt(k.resist, priceDigits(k.resist)), color: p.up, position: 'insideEndTop' } });
    var line = function (name, data, color, dash) {
      return { name: name, type: 'line', data: data, smooth: true, showSymbol: false,
        lineStyle: { width: 1.3, color: color, type: dash ? 'dashed' : 'solid' }, itemStyle: { color: color } };
    };
    var ax = axisStyle(p);
    c.setOption(merge(baseOpt(p), {
      legend: { top: 0, textStyle: { color: p.sub, fontSize: 11 }, itemWidth: 14, itemHeight: 8,
        data: ['K線', 'MA5', 'MA10', 'MA20', 'MA60', '20日VWAP'] },
      tooltip: merge(baseOpt(p).tooltip, { trigger: 'axis', axisPointer: { type: 'cross' } }),
      axisPointer: { link: [{ xAxisIndex: 'all' }] },
      grid: [{ left: 52, right: 14, top: 30, height: '58%' }, { left: 52, right: 14, top: '76%', height: '16%' }],
      xAxis: [
        merge(ax, { type: 'category', data: dates, boundaryGap: true, axisLabel: { show: false }, splitLine: { show: false } }),
        merge(ax, { type: 'category', gridIndex: 1, data: dates, boundaryGap: true, splitLine: { show: false } })
      ],
      yAxis: [
        merge(ax, { scale: true, splitNumber: 4 }),
        merge(ax, { gridIndex: 1, scale: true, splitNumber: 2, axisLabel: { color: p.sub, fontSize: 10,
          formatter: function (v) { return v >= 1e4 ? (v / 1e4).toFixed(1) + '萬' : v; } } })
      ],
      dataZoom: [{ type: 'inside', xAxisIndex: [0, 1], start: 0, end: 100 }],
      series: [
        { name: 'K線', type: 'candlestick',
          data: bars.map(function (b) { return [b.open, b.close, b.low, b.high]; }),
          itemStyle: { color: p.up, color0: p.down, borderColor: p.up, borderColor0: p.down },
          markLine: { symbol: 'none', silent: true, data: marks } },
        line('MA5', sl(ind.ma5), p.ma.ma5), line('MA10', sl(ind.ma10), p.ma.ma10),
        line('MA20', sl(ind.ma20), p.ma.ma20), line('MA60', sl(ind.ma60), p.ma.ma60),
        line('20日VWAP', sl(ind.vwap20), p.accent2, true),
        { name: '成交量(張)', type: 'bar', xAxisIndex: 1, yAxisIndex: 1,
          data: bars.map(function (b, i) {
            var prevC = i > 0 ? bars[i - 1].close : (from > 0 ? series.bars[from - 1].close : b.open);
            return { value: b.volume_lots, itemStyle: { color: b.close >= prevC ? p.up : p.down, opacity: 0.75 } };
          }) }
      ]
    }), true);
  }

  /* --- 02 AI分析・決策參考（規則摘要） --- */
  function renderDecision(series) {
    var el = $('card-decision-core');
    if (!el) return;
    var k = series.k;
    if (!series.bars.length) { el.innerHTML = '<p class="muted">此檔暫無日 K 資料，無法計算規則摘要（—）。</p>'; return; }
    var sc = scores(series), d = priceDigits(k.close);
    var label = scoreLabel(sc.total);
    var pos = function (v) { return isNum(v) ? (k.close >= v ? '之上' : '之下') : DASH; };
    var rows = [
      ['AI評估', '<b class="dc-label">' + label + '</b>（綜合 ' + fmt(sc.total, 0) + ' 分）'],
      ['均線位置', '收盤在 MA20 ' + pos(k.ma20) + '、MA60 ' + pos(k.ma60)],
      ['20日VWAP', fmt(k.vwap20, d) + (isNum(k.vwap20) ? '（收盤' + (k.close >= k.vwap20 ? '高於' : '低於') + '近 20 日平均成本）' : '')],
      ['近20日支撐／壓力', fmt(k.support, d) + ' ／ ' + fmt(k.resist, d)],
      ['RSI(14)', fmt(k.rsi, 1) + (isNum(k.rsi) ? (k.rsi >= 70 ? '（偏熱區）' : k.rsi <= 30 ? '（偏冷區）' : '（中性區）') : '')],
      ['量能', isNum(sc.volr) ? '今日量為 20 日均量的 ' + fmt(sc.volr, 2) + ' 倍' : DASH],
      ['法人（近 ' + (k.instDays || 0) + ' 日）', isNum(k.f5) ? '外資 ' + fmtSigned(k.f5, 0) + ' 張、投信 ' + fmtSigned(k.t5, 0) + ' 張' : DASH],
      ['風險指數', fmt(sc.riskIdx, 0) + ' 分（' + riskLabel(sc.riskIdx) + '）']
    ];
    el.innerHTML = '<div class="dc-head ' + (sc.total >= 55 ? 'is-up' : sc.total < 45 ? 'is-down' : 'is-flat') + '">' +
      '<span class="dc-score">' + fmt(sc.total, 0) + '</span><span class="dc-title">' + label + '</span>' + heatBadge(sc.total) + '</div>' +
      '<table class="dc-table"><tbody>' + rows.map(function (r) {
        return '<tr><th scope="row">' + r[0] + '</th><td>' + r[1] + '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<p class="dc-note">AI分析・依規則計算，僅供參考，不構成任何投資建議。</p>';
  }

  /* --- 03 多維度判讀 --- */
  function renderRadar(series) {
    var id = 'chart-radar-multi';
    if (!series.bars.length) { noData(id); setText('score-total-badge', DASH); return; }
    var sc = scores(series), p = palette();
    var badge = setText('score-total-badge', fmt(sc.total, 0) + ' 分・' + scoreLabel(sc.total));
    if (badge) setDir(badge, sc.total >= 55 ? 1 : sc.total < 45 ? -1 : 0);
    var c = chart(id, 240, 260);
    if (!c) return;
    c.setOption(merge(baseOpt(p), {
      tooltip: merge(baseOpt(p).tooltip, { trigger: 'item' }),
      radar: {
        radius: '64%', center: ['50%', '54%'], splitNumber: 4,
        indicator: sc.axes.map(function (a) { return { name: a.name, max: 100 }; }),
        axisName: { color: p.text, fontSize: 12 },
        splitLine: { lineStyle: { color: p.grid } }, axisLine: { lineStyle: { color: p.grid } },
        splitArea: { areaStyle: { color: ['transparent'] } }
      },
      series: [{ type: 'radar', symbolSize: 5,
        data: [{ value: sc.axes.map(function (a) { return Math.round(a.v); }), name: '規則分數',
          lineStyle: { color: p.primary, width: 2 }, itemStyle: { color: p.primary },
          areaStyle: { color: p.primary, opacity: 0.25 } }] }]
    }), true);
  }

  /* --- 04 價量熱區圖 --- */
  function renderHeat(series) {
    var id = 'chart-chip-heatmap';
    var bars = rangeBars(series);
    if (!bars.length) { noData(id); return; }
    var lo = Math.min.apply(null, bars.map(function (b) { return b.low; }));
    var hi = Math.max.apply(null, bars.map(function (b) { return b.high; }));
    var N = 24, step = (hi - lo) / N || 1, bins = new Array(N).fill(0);
    bars.forEach(function (b) {
      var a = Math.floor((b.low - lo) / step), z = Math.min(N - 1, Math.floor((b.high - lo) / step));
      a = clamp(a, 0, N - 1);
      var share = b.volume_lots / (z - a + 1);
      for (var i = a; i <= z; i++) bins[i] += share;
    });
    var d = priceDigits(hi), close = series.k.close;
    var labels = bins.map(function (_, i) { return fmt(lo + step * (i + 0.5), d); });
    var maxV = Math.max.apply(null, bins) || 1;
    var poc = bins.indexOf(maxV);
    var cur = clamp(Math.floor((close - lo) / step), 0, N - 1);
    var p = palette();
    var c = chart(id, 260, 300);
    if (!c) return;
    c.setOption(merge(baseOpt(p), {
      tooltip: merge(baseOpt(p).tooltip, { trigger: 'axis', axisPointer: { type: 'shadow' },
        formatter: function (ps) {
          var x = ps[0];
          return '價格區 ≈ ' + x.name + '<br>累計成交 ' + fmtInt(x.value) + ' 張（占 ' +
            fmt(x.value / bins.reduce(function (s, v) { return s + v; }, 0) * 100, 1) + '%）';
        } }),
      grid: { left: 64, right: 24, top: 24, bottom: 28 },
      xAxis: merge(axisStyle(p), { type: 'value', axisLabel: { color: p.sub, fontSize: 10,
        formatter: function (v) { return v >= 1e4 ? (v / 1e4).toFixed(0) + '萬' : v; } } }),
      yAxis: merge(axisStyle(p), { type: 'category', data: labels, splitLine: { show: false } }),
      visualMap: { show: false, min: 0, max: maxV, dimension: 0,
        inRange: { color: [p.grid, p.primary2, p.primary, p.accent] } },
      series: [{ type: 'bar', barWidth: '80%', data: bins.map(function (v) { return Math.round(v); }),
        markLine: { symbol: 'none', silent: true, data: [
          { yAxis: labels[cur], lineStyle: { color: dirClass(series.k.chg) === 'is-down' ? p.down : p.up, width: 2 },
            label: { formatter: '收盤 ' + fmt(close, d), color: p.text, position: 'insideEndTop' } },
          { yAxis: labels[poc], lineStyle: { color: p.accent, type: 'dashed' },
            label: { formatter: '最大量價區', color: p.accent, position: 'insideStartTop' } }
        ] } }]
    }), true);
  }

  /* --- 05 風險雷達圖 --- */
  function renderRiskRadar(series) {
    var id = 'chart-risk-radar';
    if (!series.bars.length) { noData(id); setText('risk-index-summary', DASH); return; }
    var sc = scores(series), p = palette();
    var c = chart(id, 240, 260);
    if (c) {
      c.setOption(merge(baseOpt(p), {
        tooltip: merge(baseOpt(p).tooltip, { trigger: 'item' }),
        radar: { radius: '48%', center: ['50%', '52%'], splitNumber: 4,
          indicator: sc.risk.map(function (a) { return { name: a.name.replace('風險',''), max: 100 }; }),
          axisName: { color: p.text, fontSize: 12 },
          splitLine: { lineStyle: { color: p.grid } }, axisLine: { lineStyle: { color: p.grid } },
          splitArea: { areaStyle: { color: ['transparent'] } } },
        series: [{ type: 'radar', symbolSize: 5,
          data: [{ value: sc.risk.map(function (a) { return Math.round(a.v); }), name: '風險分數',
            lineStyle: { color: p.accent, width: 2 }, itemStyle: { color: p.accent },
            areaStyle: { color: p.accent, opacity: 0.22 } }] }]
      }), true);
    }
    setHTML('risk-index-summary',
      '<div class="risk-index"><span class="ri-num">' + fmt(sc.riskIdx, 0) + '</span><span class="ri-label">風險指數（' +
      riskLabel(sc.riskIdx) + '）</span></div><ul class="ri-list">' +
      '<li>年化波動（60日）：' + (isNum(sc.ann60) ? fmt(sc.ann60, 1) + '%' : DASH) + '</li>' +
      '<li>距 60 日高點：' + (isNum(sc.dd) ? '-' + fmt(sc.dd, 1) + '%' : DASH) + '</li>' +
      '<li>MA20 乖離：' + fmtPct(sc.bias, 1) + '</li>' +
      '<li>外資近 ' + (series.k.instDays || 0) + ' 日：' + (isNum(series.k.f5) ? fmtSigned(series.k.f5, 0) + ' 張' : DASH) + '</li></ul>' +
      '<p class="muted">依規則計算，僅供參考。</p>');
  }

  /* --- 06 歷史波動情境路徑 --- */
  function renderScenario(series) {
    var id = 'chart-scenario-path';
    var k = series.k;
    var LABEL = '依近60日歷史報酬常態假設之規則情境，非預測保證';
    if (!series.bars.length || !isNum(k.sd60) || !isNum(k.mu60)) {
      noData(id); setHTML('scenario-stats', '<p class="muted">' + LABEL + '（資料不足：—）</p>'); return;
    }
    var hist = series.bars.slice(-30), H = 10, z = { p5: -1.645, p25: -0.674, p50: 0, p75: 0.674, p95: 1.645 };
    var mu = k.mu60, sd = k.sd60, c0 = k.close;
    var path = function (zz) {
      var out = [];
      for (var t = 1; t <= H; t++) out.push(c0 * Math.exp(mu * t + zz * sd * Math.sqrt(t)));
      return out;
    };
    var P = { p5: path(z.p5), p25: path(z.p25), p50: path(z.p50), p75: path(z.p75), p95: path(z.p95) };
    var dates = hist.map(function (b) { return b.date; });
    for (var t = 1; t <= H; t++) dates.push('+' + t + '日');
    var nH = hist.length, pad = function (arr) {
      var a = new Array(nH - 1).fill('-'); a.push(c0); return a.concat(arr.map(function (v) { return +v.toFixed(2); }));
    };
    var lower = pad(P.p5), band1 = [], inner = pad(P.p25), band2 = [];
    var p95 = pad(P.p95), p75 = pad(P.p75);
    for (var i = 0; i < lower.length; i++) {
      band1.push(lower[i] === '-' ? '-' : +(p95[i] - lower[i]).toFixed(2));
      band2.push(inner[i] === '-' ? '-' : +(p75[i] - inner[i]).toFixed(2));
    }
    var p = palette(), d = priceDigits(c0);
    var c = chart(id, 260, 300);
    if (c) {
      c.setOption(merge(baseOpt(p), {
        title: { text: LABEL, left: 'center', bottom: 0, textStyle: { color: p.sub, fontSize: 11, fontWeight: 'normal' } },
        tooltip: merge(baseOpt(p).tooltip, { trigger: 'axis', formatter: function (ps) {
          var i = ps[0].dataIndex, out = ps[0].axisValue;
          if (i < nH) return out + '<br>收盤 ' + fmt(hist[i].close, d);
          var j = i - nH;
          return out + '（規則情境）<br>95% 上緣 ' + fmt(P.p95[j], d) + '<br>75% ' + fmt(P.p75[j], d) +
            '<br>中位 ' + fmt(P.p50[j], d) + '<br>25% ' + fmt(P.p25[j], d) + '<br>5% 下緣 ' + fmt(P.p5[j], d);
        } }),
        legend: { top: 0, textStyle: { color: p.sub, fontSize: 11 }, data: ['歷史收盤', '中位情境', '50% 區間', '90% 區間'] },
        grid: { left: 52, right: 16, top: 30, bottom: 44 },
        xAxis: merge(axisStyle(p), { type: 'category', data: dates, boundaryGap: false, splitLine: { show: false } }),
        yAxis: merge(axisStyle(p), { scale: true, splitNumber: 4 }),
        series: [
          { name: '90% 下緣', type: 'line', data: lower, stack: 'outer', symbol: 'none', lineStyle: { opacity: 0 }, silent: true },
          { name: '90% 區間', type: 'line', data: band1, stack: 'outer', symbol: 'none', lineStyle: { opacity: 0 },
            areaStyle: { color: p.primary, opacity: 0.14 }, itemStyle: { color: p.primary } },
          { name: '50% 下緣', type: 'line', data: inner, stack: 'inner', symbol: 'none', lineStyle: { opacity: 0 }, silent: true },
          { name: '50% 區間', type: 'line', data: band2, stack: 'inner', symbol: 'none', lineStyle: { opacity: 0 },
            areaStyle: { color: p.primary, opacity: 0.28 }, itemStyle: { color: p.primary } },
          { name: '歷史收盤', type: 'line', data: hist.map(function (b) { return b.close; }).concat(new Array(H).fill('-')),
            symbol: 'none', lineStyle: { color: p.text, width: 1.6 }, itemStyle: { color: p.text } },
          { name: '中位情境', type: 'line', data: pad(P.p50), symbol: 'none',
            lineStyle: { color: p.accent, width: 1.6, type: 'dashed' }, itemStyle: { color: p.accent } }
        ]
      }), true);
    }
    var ann = sd * Math.sqrt(252) * 100;
    setHTML('scenario-stats',
      '<ul class="sc-list"><li>近 60 日日均報酬：' + fmtPct(mu * 100, 3) + '</li>' +
      '<li>近 60 日日波動：' + fmt(sd * 100, 2) + '%（年化約 ' + fmt(ann, 1) + '%）</li>' +
      '<li>10 日後 50% 區間：' + fmt(P.p25[H - 1], d) + ' ～ ' + fmt(P.p75[H - 1], d) + '</li>' +
      '<li>10 日後 90% 區間：' + fmt(P.p5[H - 1], d) + ' ～ ' + fmt(P.p95[H - 1], d) + '</li></ul>' +
      '<p class="sc-note">' + LABEL + '。實際走勢可能超出區間。</p>');
  }

  /* --- 07 成交價格結構分布圖 --- */
  function renderStructure(series) {
    var id = 'chart-price-structure';
    var n = series.bars.length;
    if (!n) { noData(id); setText('price-structure-stats', DASH); return; }
    var from = Math.max(0, n - Math.min(S.range, 120));
    var bars = series.bars.slice(from), vw = series.ind.vwap20.slice(from);
    var p = palette(), d = priceDigits(series.k.close);
    var base = [], lowSh = [], body = [], upSh = [];
    bars.forEach(function (b) {
      var bl = Math.min(b.open, b.close), bh = Math.max(b.open, b.close);
      base.push(b.low); lowSh.push(+(bl - b.low).toFixed(2)); body.push(+(bh - bl).toFixed(2)); upSh.push(+(b.high - bh).toFixed(2));
    });
    var c = chart(id, 240, 280);
    if (c) {
      c.setOption(merge(baseOpt(p), {
        tooltip: merge(baseOpt(p).tooltip, { trigger: 'axis', formatter: function (ps) {
          var i = ps[0].dataIndex, b = bars[i];
          return b.date + '<br>高 ' + fmt(b.high, d) + '　低 ' + fmt(b.low, d) + '<br>開 ' + fmt(b.open, d) + '　收 ' +
            fmt(b.close, d) + '<br>20日VWAP ' + fmt(vw[i], d);
        } }),
        legend: { top: 0, textStyle: { color: p.sub, fontSize: 11 }, data: ['下影線區', '實體區', '上影線區', '20日VWAP'] },
        grid: { left: 52, right: 14, top: 30, bottom: 26 },
        xAxis: merge(axisStyle(p), { type: 'category', data: bars.map(function (b) { return b.date; }), boundaryGap: false, splitLine: { show: false } }),
        yAxis: merge(axisStyle(p), { scale: true, splitNumber: 4 }),
        series: [
          { name: '最低價', type: 'line', stack: 'px', data: base, symbol: 'none', lineStyle: { opacity: 0 }, silent: true },
          { name: '下影線區', type: 'line', stack: 'px', data: lowSh, symbol: 'none', lineStyle: { opacity: 0 },
            areaStyle: { color: p.down, opacity: 0.3 }, itemStyle: { color: p.down } },
          { name: '實體區', type: 'line', stack: 'px', data: body, symbol: 'none', lineStyle: { opacity: 0 },
            areaStyle: { color: p.primary, opacity: 0.45 }, itemStyle: { color: p.primary } },
          { name: '上影線區', type: 'line', stack: 'px', data: upSh, symbol: 'none', lineStyle: { opacity: 0 },
            areaStyle: { color: p.up, opacity: 0.3 }, itemStyle: { color: p.up } },
          { name: '20日VWAP', type: 'line', data: vw.map(function (v) { return isNum(v) ? +v.toFixed(2) : '-'; }),
            symbol: 'none', lineStyle: { color: p.accent, width: 1.8 }, itemStyle: { color: p.accent } }
        ]
      }), true);
    }
    var last20 = series.bars.slice(-20);
    var avgRange = last20.reduce(function (s, b) { return s + (b.high - b.low) / b.close; }, 0) / last20.length * 100;
    var upS = 0, loS = 0, bd = 0;
    last20.forEach(function (b) {
      var bl = Math.min(b.open, b.close), bh = Math.max(b.open, b.close);
      upS += b.high - bh; loS += bl - b.low; bd += bh - bl;
    });
    var tot = upS + loS + bd || 1, k = series.k;
    setHTML('price-structure-stats',
      '<ul class="ps-list"><li>20日VWAP：' + fmt(k.vwap20, d) + '</li>' +
      '<li>收盤相對VWAP：' + (isNum(k.vwap20) ? '<span class="' + dirClass(k.close - k.vwap20) + '">' +
        fmtPct((k.close / k.vwap20 - 1) * 100) + '</span>' : DASH) + '</li>' +
      '<li>近20日平均振幅：' + fmt(avgRange, 2) + '%</li>' +
      '<li>結構占比：上影 ' + fmt(upS / tot * 100, 0) + '%／實體 ' + fmt(bd / tot * 100, 0) + '%／下影 ' + fmt(loS / tot * 100, 0) + '%</li></ul>');
  }

  /* --- 08 法人行為計量 --- */
  function renderInst(series) {
    var id = 'chart-inst-flow';
    var inst = (series.inst || []).slice(0, 20);
    var tb = $('inst-daily-table');
    if (!inst.length) {
      noData(id, '法人資料暫不可用（—）');
      if (tb) tb.innerHTML = instTableHTML([]);
      setHTML('inst-summary', '<p class="muted">法人買賣超資料暫不可用（—）。</p>');
      return;
    }
    var asc = inst.slice().reverse(), p = palette();
    var cum = [], s = 0;
    asc.forEach(function (r) { s += r.total_lots || 0; cum.push(s); });
    var c = chart(id, 240, 280);
    if (c) {
      c.setOption(merge(baseOpt(p), {
        tooltip: merge(baseOpt(p).tooltip, { trigger: 'axis', axisPointer: { type: 'shadow' } }),
        legend: { top: 0, textStyle: { color: p.sub, fontSize: 11 }, data: ['外資', '投信', '自營商', '三大法人累計'] },
        grid: { left: 56, right: 56, top: 30, bottom: 26 },
        xAxis: merge(axisStyle(p), { type: 'category', data: asc.map(function (r) { return r.date.slice(5); }), splitLine: { show: false } }),
        yAxis: [merge(axisStyle(p), { name: '張', nameTextStyle: { color: p.sub } }),
          merge(axisStyle(p), { name: '累計', nameTextStyle: { color: p.sub }, splitLine: { show: false } })],
        series: [
          { name: '外資', type: 'bar', stack: 'inst', data: asc.map(function (r) { return r.foreign_lots; }), itemStyle: { color: p.primary } },
          { name: '投信', type: 'bar', stack: 'inst', data: asc.map(function (r) { return r.trust_lots; }), itemStyle: { color: p.accent } },
          { name: '自營商', type: 'bar', stack: 'inst', data: asc.map(function (r) { return r.dealer_lots; }), itemStyle: { color: p.accent2 } },
          { name: '三大法人累計', type: 'line', yAxisIndex: 1, data: cum, smooth: true, symbolSize: 5,
            lineStyle: { color: p.text, width: 1.6 }, itemStyle: { color: p.text } }
        ]
      }), true);
    }
    if (tb) tb.innerHTML = instTableHTML(inst.slice(0, 5));
    var k = series.k;
    var tag = function (v) { return isNum(v) ? '<span class="' + dirClass(v) + '">' + fmtSigned(v, 0) + ' 張</span>' : DASH; };
    setHTML('inst-summary',
      '<ul class="inst-list"><li>外資近 ' + k.instDays + ' 日：' + tag(k.f5) + '</li>' +
      '<li>投信近 ' + k.instDays + ' 日：' + tag(k.t5) + '</li>' +
      '<li>自營商近 ' + k.instDays + ' 日：' + tag(k.d5) + '</li>' +
      '<li>外資連續：' + (k.fStreak ? '連 ' + Math.abs(k.fStreak) + ' 日' + (k.fStreak > 0 ? '買超' : '賣超') : '無連續同向') + '</li></ul>');
  }
  function instTableHTML(rows) {
    var head = '<thead><tr><th>日期</th><th>外資</th><th>投信</th><th>自營商</th><th>合計</th></tr></thead>';
    if (!rows.length) return head + '<tbody><tr><td colspan="5">—</td></tr></tbody>';
    var cell = function (v) { return '<td class="num ' + dirClass(v) + '">' + fmtSigned(v, 0) + '</td>'; };
    return head + '<tbody>' + rows.map(function (r) {
      return '<tr><td>' + esc(r.date) + '</td>' + cell(r.foreign_lots) + cell(r.trust_lots) + cell(r.dealer_lots) + cell(r.total_lots) + '</tr>';
    }).join('') + '</tbody>';
  }

  /* --- 09 短線風險評分 --- */
  function renderShortRisk(series) {
    var el = $('short-risk-bars');
    if (!el) return;
    var k = series.k, bars = series.bars;
    if (bars.length < 6) { el.innerHTML = '<p class="muted">資料不足（—）</p>'; setText('short-risk-footer', ''); return; }
    var bias5 = isNum(k.ma5) ? (k.close / k.ma5 - 1) * 100 : null;
    var volr = isNum(k.vma20) && k.vma20 > 0 ? k.volume / k.vma20 : null;
    var amp = k.last ? (k.last.high - k.last.low) / (k.prev ? k.prev.close : k.last.close) * 100 : null;
    var downDays = 0;
    for (var i = bars.length - 1; i > 0 && bars[i].close < bars[i - 1].close; i--) downDays++;
    var below = ['ma5', 'ma10', 'ma20', 'ma60'].filter(function (m) { return isNum(k[m]) && k.close < k[m]; }).length;
    var meters = [
      { name: '短線乖離（MA5）', v: isNum(bias5) ? clamp(Math.abs(bias5) * 15, 0, 100) : null, txt: fmtPct(bias5, 1) },
      { name: '量能異常', v: isNum(volr) ? clamp((volr - 1) * 50 + 20, 0, 100) : null, txt: isNum(volr) ? fmt(volr, 2) + ' 倍均量' : DASH },
      { name: '日內振幅', v: isNum(amp) ? clamp(amp * 12, 0, 100) : null, txt: isNum(amp) ? fmt(amp, 2) + '%' : DASH },
      { name: '連續收跌', v: clamp(downDays * 20, 0, 100), txt: downDays + ' 日' },
      { name: '跌破均線數', v: below * 25, txt: below + ' / 4 條' }
    ];
    var valid = meters.filter(function (m) { return isNum(m.v); });
    var avg = valid.reduce(function (s, m) { return s + m.v; }, 0) / (valid.length || 1);
    var lv = function (v) { return v >= 60 ? 'is-high' : v >= 35 ? 'is-mid' : 'is-low'; };
    var p = palette();
    var col = function (v) { return v >= 60 ? p.up : v >= 35 ? p.accent : p.down; };
    el.innerHTML = meters.map(function (m) {
      var v = isNum(m.v) ? Math.round(m.v) : null;
      return '<div class="sr-row ' + (v == null ? '' : lv(v)) + '"><div class="sr-name">' + m.name + '</div>' +
        '<div class="sr-track" style="position:relative;height:10px;border-radius:6px;background:' + p.grid + ';overflow:hidden">' +
        '<div class="sr-fill" style="height:100%;width:' + (v == null ? 0 : v) + '%;border-radius:6px;background:' + (v == null ? 'transparent' : col(v)) + '"></div></div>' +
        '<div class="sr-val">' + (v == null ? DASH : v) + '<small>（' + m.txt + '）</small></div></div>';
    }).join('');
    setHTML('short-risk-footer', '短線風險綜合 <b>' + fmt(avg, 0) + '</b> 分（' + riskLabel(avg) + '）。' +
      '分數越高代表短線波動越大、越需留意；依規則計算，僅供參考，不構成任何投資建議。');
  }

  /* ================================================================
   * 8. 策略回測
   * ================================================================ */
  function btParams() {
    var g = function (id, def) { var el = $(id); var v = el ? parseFloat(el.value) : NaN; return isNum(v) ? v : def; };
    return {
      strategy: ($('bt-strategy') && $('bt-strategy').value) || 'ma5_20',
      period: ($('bt-period') && $('bt-period').value) || '1y',
      discount: clamp(g('bt-fee-discount', 0.6), 0, 1),
      stop: clamp(g('bt-stop-loss', 0), 0, 90)
    };
  }
  function loadBacktestBars(t, period) {
    var need = PERIOD_BARS[period] + 70;
    var st = localStock(t), local = st ? barsFromLocal(st) : [];
    if (local.length >= need) return Promise.resolve({ bars: local, src: 'local' });
    var start = addDays(refDate(), -Math.ceil(need * 1.5 + 20));
    return fmPrice(t, start).then(function (rows) {
      return rows.length > local.length ? { bars: rows, src: 'finmind' } : { bars: local, src: 'local' };
    }).catch(function () { return { bars: local, src: 'local' }; });
  }
  function signals(strategy, bars) {
    var closes = bars.map(function (b) { return b.close; });
    var hi = rollMax(bars.map(function (b) { return b.high; }), 20);
    var lo = rollMin(bars.map(function (b) { return b.low; }), 10);
    var ma = function (n) { return sma(closes, n); };
    var n = closes.length, entry = new Array(n).fill(false), exit = new Array(n).fill(false), warm = 0;
    var i;
    if (strategy === 'ma5_20' || strategy === 'ma10_60') {
      var a = strategy === 'ma5_20' ? ma(5) : ma(10), b = strategy === 'ma5_20' ? ma(20) : ma(60);
      warm = strategy === 'ma5_20' ? 20 : 60;
      for (i = 1; i < n; i++) {
        if (!isNum(a[i]) || !isNum(b[i]) || !isNum(a[i - 1]) || !isNum(b[i - 1])) continue;
        entry[i] = a[i] > b[i]; exit[i] = a[i] < b[i];
      }
    } else if (strategy === 'rsi_30_70') {
      var r = rsi(closes, 14); warm = 15;
      for (i = 1; i < n; i++) {
        if (!isNum(r[i]) || !isNum(r[i - 1])) continue;
        entry[i] = r[i - 1] < 30 && r[i] >= 30; exit[i] = r[i] > 70;
      }
    } else if (strategy === 'breakout_20') {
      warm = 21;
      for (i = 1; i < n; i++) {
        if (isNum(hi[i - 1]) && closes[i] > hi[i - 1]) entry[i] = true;
        if (isNum(lo[i - 1]) && closes[i] < lo[i - 1]) exit[i] = true;
      }
    } else { // ma60_trend
      var m60 = ma(60); warm = 60;
      for (i = 0; i < n; i++) {
        if (!isNum(m60[i])) continue;
        entry[i] = closes[i] > m60[i]; exit[i] = closes[i] < m60[i];
      }
    }
    return { entry: entry, exit: exit, warm: warm };
  }
  function runBacktest(bars, strategy, period, discount, stopPct, isEtf) {
    var len = PERIOD_BARS[period];
    var sig = signals(strategy, bars);
    var start = Math.max(sig.warm + 1, bars.length - len);
    if (bars.length - start < 20) return null;
    var feeR = 0.001425 * discount, taxR = isEtf ? 0.001 : 0.003;
    var cash = CAPITAL, sh = 0, entryPx = 0, entryDate = '', entryCost = 0, pending = null, costs = 0;
    var eq = [], trades = [], marks = [], hold = 0;
    var buy = function (i, px) {
      var q = Math.floor(cash / (px * (1 + feeR)));
      if (q <= 0) return;
      var fee = Math.max(px * q * feeR, q > 0 ? 1 : 0);
      cash -= px * q + fee; costs += fee; sh = q; entryPx = px; entryDate = bars[i].date; entryCost = px * q + fee;
      marks.push({ i: i, side: 'buy', px: px });
    };
    var sell = function (i, px, why) {
      var gross = px * sh, fee = gross * feeR, tax = gross * taxR, net = gross - fee - tax;
      cash += net; costs += fee + tax;
      trades.push({ entryDate: entryDate, entryPx: entryPx, exitDate: bars[i].date, exitPx: px, shares: sh,
        pnl: net - entryCost, ret: (net / entryCost - 1) * 100, why: why });
      marks.push({ i: i, side: 'sell', px: px });
      sh = 0;
    };
    for (var i = start; i < bars.length; i++) {
      var b = bars[i], px = isNum(b.open) && b.open > 0 ? b.open : b.close;
      if (pending === 'buy' && sh === 0) buy(i, px);
      else if (pending && pending !== 'buy' && sh > 0) sell(i, px, pending);
      pending = null;
      var v = cash + sh * b.close;
      eq.push(v);
      if (sh > 0) hold++;
      if (i === bars.length - 1) break;
      if (sh === 0 && sig.entry[i]) pending = 'buy';
      else if (sh > 0) {
        if (stopPct > 0 && b.close <= entryPx * (1 - stopPct / 100)) pending = '風險警戒線';
        else if (sig.exit[i]) pending = '規則出場';
      }
    }
    var openPos = sh > 0 ? { entryDate: entryDate, entryPx: entryPx, shares: sh, last: bars[bars.length - 1].close } : null;
    // 期末持股以收盤扣費估算淨值
    var lastC = bars[bars.length - 1].close;
    var finalNet = cash + (sh > 0 ? lastC * sh * (1 - feeR - taxR) : 0);
    // 長期持有
    var b0 = bars[start], bpx = isNum(b0.open) && b0.open > 0 ? b0.open : b0.close;
    var bq = Math.floor(CAPITAL / (bpx * (1 + feeR))), bcash = CAPITAL - bq * bpx * (1 + feeR);
    var bh = [];
    for (var j = start; j < bars.length; j++) bh.push(bcash + bq * bars[j].close);
    var bhFinal = bcash + bq * lastC * (1 - feeR - taxR);
    var dates = bars.slice(start).map(function (x) { return x.date; });
    return {
      strategy: strategy, period: period, dates: dates, eq: eq, bh: bh, trades: trades, openPos: openPos,
      marks: marks.map(function (m) { return { idx: m.i - start, side: m.side, px: m.px }; }),
      stats: statsOf(eq, finalNet, trades, hold, costs),
      bhStats: statsOf(bh, bhFinal, [], bh.length, bq * bpx * feeR + bq * lastC * (feeR + taxR)),
      start: dates[0], end: dates[dates.length - 1]
    };
  }
  function ddSeries(eq) {
    var peak = -Infinity;
    return eq.map(function (v) { peak = Math.max(peak, v); return (v / peak - 1) * 100; });
  }
  function statsOf(eq, finalNet, trades, holdDays, costs) {
    var n = eq.length, total = (finalNet / CAPITAL - 1) * 100;
    var years = n / 245;
    var cagr = years > 0 && finalNet > 0 ? (Math.pow(finalNet / CAPITAL, 1 / years) - 1) * 100 : null;
    var dd = Math.min.apply(null, ddSeries(eq));
    var rets = [];
    for (var i = 1; i < n; i++) rets.push(eq[i] / eq[i - 1] - 1);
    var sd = stdev(rets), m = rets.reduce(function (a, b) { return a + b; }, 0) / (rets.length || 1);
    var sharpe = sd ? m / sd * Math.sqrt(252) : null;
    var wins = trades.filter(function (t) { return t.pnl > 0; }), loss = trades.filter(function (t) { return t.pnl <= 0; });
    var gw = wins.reduce(function (s, t) { return s + t.pnl; }, 0), gl = -loss.reduce(function (s, t) { return s + t.pnl; }, 0);
    return {
      total: total, cagr: cagr, mdd: dd, sharpe: sharpe, trades: trades.length,
      win: trades.length ? wins.length / trades.length * 100 : null,
      avgWin: wins.length ? wins.reduce(function (s, t) { return s + t.ret; }, 0) / wins.length : null,
      avgLoss: loss.length ? loss.reduce(function (s, t) { return s + t.ret; }, 0) / loss.length : null,
      pf: gl > 0 ? gw / gl : (gw > 0 ? Infinity : null),
      exposure: n ? holdDays / n * 100 : null, costs: costs, final: finalNet
    };
  }
  function doBacktest() {
    var prm = btParams(), t = S.ticker;
    setText('bt-summary-note', '回測計算中…（' + t + ' ' + stockName(t) + '，' + prm.period + '）');
    return loadBacktestBars(t, prm.period).then(function (src) {
      var r = src.bars.length ? runBacktest(src.bars, prm.strategy, prm.period, prm.discount, prm.stop, isEtfCode(t)) : null;
      if (!r) {
        S.bt = null;
        noData('chart-backtest-equity', '資料不足，無法回測（—）');
        setHTML('bt-stats-body', '<tr><td colspan="3">—</td></tr>');
        setHTML('bt-trades-body', '<tr><td colspan="7">—</td></tr>');
        setText('bt-summary-note', '此檔歷史資料不足或暫時無法取得，回測結果以 — 表示。');
        return;
      }
      r.ticker = t; r.prm = prm; r.src = src.src;
      S.bt = r;
      renderBacktestChart(r);
      renderBacktestTables(r);
    });
  }
  function renderBacktestChart(r) {
    var c = chart('chart-backtest-equity', 320, 400);
    if (!c) return;
    var p = palette(), ax = axisStyle(p);
    var norm = function (arr) { return arr.map(function (v) { return +((v / CAPITAL - 1) * 100).toFixed(2); }); };
    var eqP = norm(r.eq), bhP = norm(r.bh);
    var buys = r.marks.filter(function (m) { return m.side === 'buy'; }).map(function (m) { return [m.idx, eqP[m.idx]]; });
    var sells = r.marks.filter(function (m) { return m.side === 'sell'; }).map(function (m) { return [m.idx, eqP[m.idx]]; });
    var dd = ddSeries(r.eq).map(function (v) { return +v.toFixed(2); });
    var ddb = ddSeries(r.bh).map(function (v) { return +v.toFixed(2); });
    c.setOption(merge(baseOpt(p), {
      legend: { top: 0, textStyle: { color: p.sub, fontSize: 11 },
        data: [STRATEGIES[r.strategy], '長期持有', '模擬進場', '模擬出場', '策略回撤', '持有回撤'] },
      tooltip: merge(baseOpt(p).tooltip, { trigger: 'axis', valueFormatter: function (v) { return isNum(v) ? v.toFixed(2) + '%' : DASH; } }),
      axisPointer: { link: [{ xAxisIndex: 'all' }] },
      grid: [{ left: 54, right: 16, top: 36, height: '52%' }, { left: 54, right: 16, top: '72%', height: '18%' }],
      xAxis: [merge(ax, { type: 'category', data: r.dates, axisLabel: { show: false }, splitLine: { show: false } }),
        merge(ax, { type: 'category', gridIndex: 1, data: r.dates, splitLine: { show: false } })],
      yAxis: [merge(ax, { scale: true, name: '累積報酬 %', nameTextStyle: { color: p.sub, fontSize: 11 },
        axisLabel: { color: p.sub, formatter: '{value}%' } }),
        merge(ax, { gridIndex: 1, max: 0, name: '回撤 %', nameTextStyle: { color: p.sub, fontSize: 11 },
          axisLabel: { color: p.sub, formatter: '{value}%' }, splitNumber: 2 })],
      dataZoom: [{ type: 'inside', xAxisIndex: [0, 1] }],
      series: [
        { name: STRATEGIES[r.strategy], type: 'line', data: eqP, symbol: 'none', lineStyle: { color: p.primary, width: 2 }, itemStyle: { color: p.primary } },
        { name: '長期持有', type: 'line', data: bhP, symbol: 'none', lineStyle: { color: p.sub, width: 1.4, type: 'dashed' }, itemStyle: { color: p.sub } },
        { name: '模擬進場', type: 'scatter', data: buys, symbol: 'triangle', symbolSize: 11, itemStyle: { color: p.up }, z: 5 },
        { name: '模擬出場', type: 'scatter', data: sells, symbol: 'triangle', symbolRotate: 180, symbolSize: 11, itemStyle: { color: p.down }, z: 5 },
        { name: '策略回撤', type: 'line', xAxisIndex: 1, yAxisIndex: 1, data: dd, symbol: 'none',
          lineStyle: { color: p.primary, width: 1 }, areaStyle: { color: p.primary, opacity: 0.25 }, itemStyle: { color: p.primary } },
        { name: '持有回撤', type: 'line', xAxisIndex: 1, yAxisIndex: 1, data: ddb, symbol: 'none',
          lineStyle: { color: p.sub, width: 1, type: 'dashed' }, itemStyle: { color: p.sub } }
      ]
    }), true);
  }
  function statRows(a, b) {
    var pct = function (v) { return '<span class="' + dirClass(v) + '">' + fmtPct(v) + '</span>'; };
    var plain = function (v, d, suf) { return isNum(v) ? fmt(v, d) + (suf || '') : (v === Infinity ? '∞' : DASH); };
    return [
      ['總報酬率', pct(a.total), pct(b.total)],
      ['年化報酬率', pct(a.cagr), pct(b.cagr)],
      ['最大回撤', plain(a.mdd, 2, '%'), plain(b.mdd, 2, '%')],
      ['夏普值（年化）', plain(a.sharpe, 2), plain(b.sharpe, 2)],
      ['交易次數', a.trades + ' 次', '1 次（期初建立部位）'],
      ['勝率', plain(a.win, 1, '%'), DASH],
      ['平均獲利／虧損', (isNum(a.avgWin) ? fmtPct(a.avgWin) : DASH) + ' ／ ' + (isNum(a.avgLoss) ? fmtPct(a.avgLoss) : DASH), DASH],
      ['獲利因子', plain(a.pf, 2), DASH],
      ['持股時間比例', plain(a.exposure, 1, '%'), '100%'],
      ['手續費＋證交稅', '約 ' + fmtInt(a.costs) + ' 元', '約 ' + fmtInt(b.costs) + ' 元'],
      ['期末淨值（本金 100 萬）', fmtInt(a.final) + ' 元', fmtInt(b.final) + ' 元']
    ];
  }
  function renderBacktestTables(r) {
    setHTML('bt-stats-body', statRows(r.stats, r.bhStats).map(function (x) {
      return '<tr><th scope="row">' + x[0] + '</th><td class="num">' + x[1] + '</td><td class="num">' + x[2] + '</td></tr>';
    }).join(''));
    var tr = r.trades.slice().reverse().map(function (t, i) {
      return '<tr><td>' + (r.trades.length - i) + '</td><td>' + t.entryDate + '</td><td class="num">' + fmt(t.entryPx, priceDigits(t.entryPx)) +
        '</td><td>' + t.exitDate + '</td><td class="num">' + fmt(t.exitPx, priceDigits(t.exitPx)) +
        '</td><td class="num ' + dirClass(t.ret) + '">' + fmtPct(t.ret) + '</td><td>' + t.why + '</td></tr>';
    });
    if (r.openPos) {
      var o = r.openPos, ur = (o.last / o.entryPx - 1) * 100;
      tr.unshift('<tr class="is-open"><td>持有中</td><td>' + o.entryDate + '</td><td class="num">' + fmt(o.entryPx, priceDigits(o.entryPx)) +
        '</td><td>—</td><td class="num">' + fmt(o.last, priceDigits(o.last)) + '</td><td class="num ' + dirClass(ur) + '">' + fmtPct(ur) +
        '</td><td>期末未出場</td></tr>');
    }
    setHTML('bt-trades-body', tr.join('') || '<tr><td colspan="7">此區間依規則沒有任何模擬交易</td></tr>');
    var prm = r.prm;
    var short = r.dates.length < PERIOD_BARS[r.period] * 0.9;
    setHTML('bt-summary-note',
      '<b>' + esc(r.ticker + ' ' + stockName(r.ticker)) + '</b>｜' + STRATEGIES[r.strategy] + '｜' + r.start + ' ～ ' + r.end +
      '（' + r.dates.length + ' 個交易日' + (short ? '，可取得資料少於所選區間' : '') + '）<br>' +
      '假設：本金 100 萬、收盤出訊號、隔日開盤成交；手續費 0.1425%×' + prm.discount + ' 折（買賣皆收）、' +
      '證交稅 ' + (isEtfCode(r.ticker) ? '0.1%（ETF）' : '0.3%') + '（出場時收取）' +
      (prm.stop > 0 ? '；風險警戒線 ' + prm.stop + '%' : '；未設風險警戒線') + '。<br>' +
      '歷史回測依規則計算，僅供學習參考，不代表未來績效，亦不構成任何投資建議。');
  }
  function doCompare() {
    var prm = btParams(), t = S.ticker, panel = $('bt-compare-panel');
    if (panel) panel.innerHTML = '<p class="muted">全部策略比較計算中…</p>';
    return loadBacktestBars(t, prm.period).then(function (src) {
      var rows = Object.keys(STRATEGIES).map(function (k) {
        return { k: k, r: src.bars.length ? runBacktest(src.bars, k, prm.period, prm.discount, prm.stop, isEtfCode(t)) : null };
      });
      var bh = (rows.filter(function (x) { return x.r; })[0] || {}).r;
      if (!panel) return;
      if (!bh) { panel.innerHTML = '<p class="muted">資料不足，無法比較（—）。</p>'; return; }
      var tr = function (name, s, cls) {
        return '<tr class="' + (cls || '') + '"><th scope="row">' + name + '</th><td class="num ' + dirClass(s.total) + '">' + fmtPct(s.total) +
          '</td><td class="num ' + dirClass(s.cagr) + '">' + fmtPct(s.cagr) + '</td><td class="num">' + fmt(s.mdd, 2) + '%</td><td class="num">' +
          fmt(s.sharpe, 2) + '</td><td class="num">' + (s.trades == null ? DASH : s.trades) + '</td><td class="num">' +
          (isNum(s.win) ? fmt(s.win, 1) + '%' : DASH) + '</td></tr>';
      };
      var best = rows.filter(function (x) { return x.r; }).sort(function (a, b) { return b.r.stats.total - a.r.stats.total; })[0];
      panel.innerHTML = '<div class="table-scroll"><table class="data-table bt-compare-table"><thead><tr><th>策略</th><th>總報酬</th><th>年化</th>' +
        '<th>最大回撤</th><th>夏普值</th><th>交易次數</th><th>勝率</th></tr></thead><tbody>' +
        rows.map(function (x) {
          return x.r ? tr(STRATEGIES[x.k], x.r.stats, best && best.k === x.k ? 'is-best' : '')
            : '<tr><th scope="row">' + STRATEGIES[x.k] + '</th><td colspan="6">—</td></tr>';
        }).join('') + tr('長期持有（對照）', merge(bh.bhStats, { trades: 1, win: null }), 'is-bh') +
        '</tbody></table></div><p class="muted">區間 ' + bh.start + ' ～ ' + bh.end +
        '；同一組手續費／風險警戒線設定。過去回測表現不代表未來，僅供學習比較。</p>';
    });
  }

  /* ================================================================
   * 9. 條件選股
   * ================================================================ */
  function scrValue(id) { var el = $(id); if (!el) return null; var v = parseFloat(el.value); return isNum(v) ? v : null; }
  function runScreener() {
    var mkt = ($('scr-market') && $('scr-market').value) || 'ALL';
    var ymin = scrValue('scr-yield-min'), pemax = scrValue('scr-pe-max'), pbmax = scrValue('scr-pb-max');
    var vmin = scrValue('scr-val-min'), pmin = scrValue('scr-pct-min');
    var kw = (($('scr-keyword') && $('scr-keyword').value) || '').trim().toLowerCase();
    var rows = S.allItems.filter(function (it) {
      if (mkt === 'TWSE' && it.m !== 'TWSE') return false;
      if (mkt === 'TPEx' && it.m !== 'TPEx') return false;
      if (mkt === 'ETF' && !it.e) return false;
      if (mkt === 'STOCK' && it.e) return false;
      if (ymin != null && !(isNum(it.yld) && it.yld >= ymin)) return false;
      if (pemax != null && !(isNum(it.pe) && it.pe <= pemax)) return false;
      if (pbmax != null && !(isNum(it.pb) && it.pb <= pbmax)) return false;
      if (vmin != null && !(isNum(it.val) && it.val >= vmin)) return false;
      if (pmin != null && !(isNum(it.pct) && it.pct >= pmin)) return false;
      if (kw && it.t.toLowerCase().indexOf(kw) < 0 && String(it.n).toLowerCase().indexOf(kw) < 0) return false;
      return true;
    });
    S.scrRows = rows;
    sortScreener();
  }
  function sortScreener() {
    var key = S.scrSort.key, dir = S.scrSort.dir;
    S.scrRows.sort(function (a, b) {
      var x = a[key], y = b[key];
      if (key === 't' || key === 'n' || key === 'm') return String(x).localeCompare(String(y), 'zh-Hant') * dir;
      var xn = isNum(x), yn = isNum(y);
      if (!xn && !yn) return 0;
      if (!xn) return 1;
      if (!yn) return -1;
      return (x - y) * dir;
    });
    qsa('#screener-table th[data-sort]').forEach(function (th) {
      var on = th.getAttribute('data-sort') === key;
      th.classList.toggle('is-sorted', on);
      th.setAttribute('aria-sort', on ? (dir > 0 ? 'ascending' : 'descending') : 'none');
    });
    renderScreener();
  }
  function renderScreener() {
    var tb = $('screener-tbody');
    if (!tb) return;
    var LIMIT = 400, rows = S.scrRows.slice(0, LIMIT), wl = getWatch();
    if (!S.allItems.length) { tb.innerHTML = '<tr><td colspan="10">全市場資料暫不可用（—）</td></tr>'; setText('screener-status', DASH); return; }
    tb.innerHTML = rows.map(function (it) {
      var inW = wl.indexOf(it.t) >= 0;
      return '<tr><td>' + esc(it.t) + '</td><td>' + esc(it.n) + '</td><td>' + (it.m === 'TPEx' ? '上櫃' : '上市') + (it.e ? '・ETF' : '') +
        '</td><td class="num">' + fmt(it.c, priceDigits(it.c)) + '</td><td class="num ' + dirClass(it.pct) + '">' + fmtPct(it.pct) +
        '</td><td class="num">' + fmt(it.val, 2) + '</td><td class="num">' + (isNum(it.yld) ? fmt(it.yld, 2) + '%' : DASH) +
        '</td><td class="num">' + fmt(it.pe, 2) + '</td><td class="num">' + fmt(it.pb, 2) + '</td><td class="row-actions">' +
        '<button type="button" class="btn-mini" data-act="analyze" data-ticker="' + esc(it.t) + '">分析</button> ' +
        '<button type="button" class="btn-mini" data-act="watch" data-ticker="' + esc(it.t) + '"' + (inW ? ' disabled' : '') + '>' +
        (inW ? '已自選' : '+自選') + '</button></td></tr>';
    }).join('') || '<tr><td colspan="10">沒有符合條件的股票，請放寬條件。</td></tr>';
    setText('screener-status', '全市場 ' + fmtInt(S.allItems.length) + ' 檔，符合 ' + fmtInt(S.scrRows.length) + ' 檔' +
      (S.scrRows.length > LIMIT ? '（顯示前 ' + LIMIT + ' 檔，CSV 可匯出全部）' : '') + '｜資料日 ' + ((S.all && S.all.data_date) || DASH) +
      '｜成交值單位：億元');
  }
  function resetScreener() {
    var set = function (id, v) { var el = $(id); if (el) el.value = v; };
    set('scr-market', 'ALL'); set('scr-yield-min', ''); set('scr-pe-max', ''); set('scr-pb-max', '');
    set('scr-val-min', '1'); set('scr-pct-min', ''); set('scr-keyword', '');
    S.scrSort = { key: 'val', dir: -1 };
    runScreener();
  }
  function exportScreenerCSV() {
    downloadCSV('條件選股_' + ((S.all && S.all.data_date) || '') + '.csv',
      ['代號', '名稱', '市場', 'ETF', '收盤', '漲跌幅%', '成交值(億)', '殖利率%', '本益比', '股價淨值比'],
      S.scrRows.map(function (it) {
        return [it.t, it.n, it.m === 'TPEx' ? '上櫃' : '上市', it.e ? '是' : '否', it.c, it.pct, it.val, it.yld, it.pe, it.pb];
      }));
  }

  /* ================================================================
   * 10. 存股配息
   * ================================================================ */
  function buildDividendSelect() {
    var sel = $('div-stock-select');
    if (!sel) return;
    var codes = [];
    var push = function (t) { if (t && codes.indexOf(t) < 0 && (S.allMap[t] || localStock(t))) codes.push(t); };
    ((S.data && S.data.dividends) || []).forEach(function (d) { push(d.ticker); });
    ((S.data && S.data.catalog_order) || []).forEach(push);
    getWatch().forEach(push);
    sel.innerHTML = codes.map(function (t) { return '<option value="' + esc(t) + '">' + esc(t + ' ' + stockName(t)) + '</option>'; }).join('');
  }
  function syncDividendSelect(t) {
    var sel = $('div-stock-select');
    if (!sel) return;
    if (!qsa('option', sel).some(function (o) { return o.value === t; })) {
      var o = document.createElement('option');
      o.value = t; o.textContent = t + ' ' + stockName(t);
      sel.appendChild(o);
    }
    sel.value = t;
    if (S.view === 'dividend') calcDividend();
  }
  function divInfo(t) {
    var a = S.allMap[t], st = localStock(t);
    var price = st ? st.close : a ? a.c : null;
    var div12 = st && isNum(st.trailing_12m_dividend) ? st.trailing_12m_dividend : a ? a.div12m : null;
    var cnt = st && isNum(st.trailing_12m_div_count) ? st.trailing_12m_div_count : a ? a.div_cnt : null;
    var yld = isNum(div12) && isNum(price) && price > 0 ? div12 / price * 100 : (st ? st.yield_pct : a ? a.yld : null);
    var freq = !cnt ? null : cnt >= 10 ? '月配' : cnt >= 3 ? '季配' : cnt === 2 ? '半年配' : '年配';
    return { t: t, name: stockName(t), price: price, div12: div12, cnt: cnt, yld: yld, freq: freq, isEtf: a ? a.e : isEtfCode(t) };
  }
  function calcDividend() {
    var out = $('div-calc-result');
    if (!out) return;
    var sel = $('div-stock-select');
    var t = (sel && sel.value) || S.ticker;
    var lots = parseFloat(($('div-lots-input') && $('div-lots-input').value) || '10');
    if (!isNum(lots) || lots <= 0) lots = 0;
    var d = divInfo(t);
    var shares = lots * 1000;
    var cost = isNum(d.price) ? d.price * shares : null;
    var fee = isNum(cost) ? cost * 0.001425 : null;
    var annual = isNum(d.div12) ? d.div12 * shares : null;
    var card = function (label, val, note) {
      return '<div class="div-kpi"><div class="div-kpi-label">' + label + '</div><div class="div-kpi-val">' + val + '</div>' +
        (note ? '<div class="div-kpi-note">' + note + '</div>' : '') + '</div>';
    };
    out.innerHTML = '<div class="div-head"><b>' + esc(t + ' ' + d.name) + '</b>　' + fmt(lots, 0) + ' 張（' + fmtInt(shares) + ' 股）</div>' +
      '<div class="div-kpis">' +
      card('預估年領現金股利', isNum(annual) ? fmtInt(annual) + ' 元' : DASH, '近 12 個月每股 ' + (isNum(d.div12) ? fmt(d.div12, 4) : DASH) + ' 元') +
      card('平均每月現金流', isNum(annual) ? fmtInt(annual / 12) + ' 元' : DASH, d.freq ? '配息頻率：' + d.freq : '配息頻率：—') +
      card('近 12 個月殖利率', isNum(d.yld) ? fmt(d.yld, 2) + '%' : DASH, '以收盤 ' + fmt(d.price, priceDigits(d.price)) + ' 元計') +
      card('預估持有成本', isNum(cost) ? fmtInt(cost + fee) + ' 元' : DASH, isNum(fee) ? '含手續費約 ' + fmtInt(fee) + ' 元（未折扣）' : '') +
      '</div><p class="div-note">依近 12 個月實際已發放現金股利試算，未來配息金額與頻率不保證相同；' +
      '未計入二代健保補充保費與所得稅。僅供參考，不構成任何投資建議。</p>';
  }
  function renderDivCalendar() {
    var tb = $('div-calendar-tbody');
    if (!tb) return;
    var rows = (S.data && S.data.dividends) || [];
    tb.innerHTML = rows.map(function (d) {
      var st = d.status === '即將除息' ? 'is-up' : d.status === '已除息' ? 'is-flat' : '';
      return '<tr><td><button type="button" class="link-btn" data-ticker="' + esc(d.ticker) + '">' + esc(d.ticker) + '</button></td><td>' + esc(d.name) +
        '</td><td>' + (d.ex_date || DASH) + '</td><td>' + (d.pay_date || DASH) + '</td><td class="num">' + fmt(d.cash_dividend, 4) +
        '</td><td class="num">' + (isNum(d.cash_dividend) ? fmtInt(d.cash_dividend * 1000) : DASH) + '</td><td>' + (d.frequency || DASH) +
        '</td><td><span class="status-tag ' + st + '">' + esc(d.status || DASH) + '</span></td></tr>';
    }).join('') || '<tr><td colspan="8">配息資料暫不可用（—）</td></tr>';
  }

  /* ================================================================
   * 11. 自選股
   * ================================================================ */
  function getWatch() {
    var w = lsGet(LS.watch, null);
    if (!Array.isArray(w)) w = ((S.data && S.data.default_watchlist) || ['2330', '0050', '00878']).slice();
    return w;
  }
  function setWatch(w) { lsSet(LS.watch, w); renderWatch(); }
  function addWatch(t) {
    t = String(t || '').trim().toUpperCase();
    if (!t) return;
    if (!S.allMap[t] && !localStock(t)) {
      var m = searchStocks(t, 1)[0];
      if (!m) { toast('找不到「' + t + '」'); return; }
      t = m.t;
    }
    var w = getWatch();
    if (w.indexOf(t) >= 0) { toast(t + ' 已在自選股'); return; }
    w.unshift(t);
    setWatch(w);
    toast('已加入自選：' + t + ' ' + stockName(t));
    if (S.view === 'screener') renderScreener();
  }
  function removeWatch(t) {
    setWatch(getWatch().filter(function (x) { return x !== t; }));
    if (S.view === 'screener') renderScreener();
  }
  function renderWatch() {
    var el = $('watchlist-items');
    if (!el) return;
    var w = getWatch();
    el.innerHTML = w.map(function (t) {
      var a = S.allMap[t], st = localStock(t);
      var c = st ? st.close : a ? a.c : null, pct = st ? st.change_pct : a ? a.pct : null;
      return '<div class="wl-item' + (t === S.ticker ? ' is-current' : '') + '" role="button" tabindex="0" data-ticker="' + esc(t) + '">' +
        '<span class="wl-code">' + esc(t) + '</span><span class="wl-name">' + esc(stockName(t) || DASH) + '</span>' +
        '<span class="wl-close">' + fmt(c, priceDigits(c)) + '</span><span class="wl-pct ' + dirClass(pct) + '">' + fmtPct(pct) + '</span>' +
        '<button type="button" class="wl-remove" data-remove="' + esc(t) + '" aria-label="移除 ' + esc(t) + '" title="移除">×</button></div>';
    }).join('') || '<p class="muted wl-empty">尚無自選股，輸入代號後按 + 加入。</p>';
  }
  function refreshWatch() {
    return fetchJSON('./all_stocks.json?t=' + Date.now()).then(function (a) {
      indexAll(a); renderWatch(); toast('自選股報價已更新（資料日 ' + (a.data_date || DASH) + '）');
    }).catch(function () { renderWatch(); toast('暫時無法更新，顯示既有資料'); });
  }

  /* ================================================================
   * 12. 搜尋自動完成
   * ================================================================ */
  function searchStocks(q, limit) {
    q = String(q || '').trim().toLowerCase();
    if (!q) return [];
    var exact = [], prefix = [], name = [];
    for (var i = 0; i < S.allItems.length; i++) {
      var it = S.allItems[i], t = it.t.toLowerCase(), n = String(it.n).toLowerCase();
      if (t === q || n === q) exact.push(it);
      else if (t.indexOf(q) === 0) prefix.push(it);
      else if (n.indexOf(q) >= 0) name.push(it);
    }
    prefix.sort(function (a, b) { return a.t.length - b.t.length || a.t.localeCompare(b.t); });
    var out = exact.concat(prefix, name);
    // data.json 有但全市場快照沒有（例如當日無成交）
    if (!out.length && S.data && S.data.stocks) {
      Object.keys(S.data.stocks).forEach(function (k) {
        var s = S.data.stocks[k];
        if (k.toLowerCase().indexOf(q) === 0 || s.name.toLowerCase().indexOf(q) >= 0)
          out.push({ t: k, n: s.name, m: s.market, e: s.is_etf, c: s.close, pct: s.change_pct });
      });
    }
    return out.slice(0, limit || 12);
  }
  var ddState = { items: [], idx: -1 };
  function openDropdown(items) {
    var dd = $('stock-search-dropdown');
    if (!dd) return;
    ddState.items = items; ddState.idx = -1;
    if (!items.length) {
      dd.innerHTML = '<div class="dd-empty">找不到符合的股票</div>';
    } else {
      dd.innerHTML = items.map(function (it, i) {
        return '<button type="button" class="dd-item" role="option" data-idx="' + i + '" data-ticker="' + esc(it.t) + '">' +
          '<span class="dd-code">' + esc(it.t) + '</span><span class="dd-name">' + esc(it.n) + '</span>' +
          '<span class="dd-mkt">' + (it.m === 'TPEx' ? '上櫃' : '上市') + (it.e ? '・ETF' : '') + '</span>' +
          '<span class="dd-px ' + dirClass(it.pct) + '">' + fmt(it.c, priceDigits(it.c)) + ' ' + fmtPct(it.pct) + '</span></button>';
      }).join('');
    }
    dd.hidden = false;
    dd.classList.add('is-open');
    var inp = $('stock-search-input');
    if (inp) inp.setAttribute('aria-expanded', 'true');
  }
  function closeDropdown() {
    var dd = $('stock-search-dropdown');
    if (dd) { dd.classList.remove('is-open'); dd.hidden = true; }
    var inp = $('stock-search-input');
    if (inp) inp.setAttribute('aria-expanded', 'false');
    ddState.idx = -1;
  }
  function moveDD(step) {
    var dd = $('stock-search-dropdown');
    if (!dd || !ddState.items.length) return;
    ddState.idx = (ddState.idx + step + ddState.items.length) % ddState.items.length;
    qsa('.dd-item', dd).forEach(function (b, i) {
      b.classList.toggle('is-active', i === ddState.idx);
      if (i === ddState.idx) b.scrollIntoView({ block: 'nearest' });
    });
  }
  function bindSearch() {
    var inp = $('stock-search-input'), dd = $('stock-search-dropdown');
    if (inp) {
      inp.setAttribute('autocomplete', 'off');
      inp.setAttribute('role', 'combobox');
      inp.setAttribute('aria-expanded', 'false');
      var timer;
      inp.addEventListener('input', function () {
        clearTimeout(timer);
        timer = setTimeout(function () {
          var q = inp.value.trim();
          if (!q) { closeDropdown(); return; }
          openDropdown(searchStocks(q, 12));
        }, 80);
      });
      inp.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') { e.preventDefault(); moveDD(1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); moveDD(-1); }
        else if (e.key === 'Escape') closeDropdown();
        else if (e.key === 'Enter') {
          e.preventDefault();
          var it = ddState.idx >= 0 ? ddState.items[ddState.idx] : searchStocks(inp.value, 1)[0];
          if (it) selectTicker(it.t); else if (inp.value.trim()) toast('找不到「' + inp.value.trim() + '」');
        }
      });
      inp.addEventListener('focus', function () { if (inp.value.trim()) openDropdown(searchStocks(inp.value, 12)); });
    }
    if (dd) {
      dd.addEventListener('mousedown', function (e) { e.preventDefault(); });
      dd.addEventListener('click', function (e) {
        var b = e.target.closest('.dd-item');
        if (b) selectTicker(b.getAttribute('data-ticker'));
      });
    }
    document.addEventListener('click', function (e) {
      if (!e.target.closest('#stock-search-input') && !e.target.closest('#stock-search-dropdown')) closeDropdown();
    });
    on('stock-analyze-btn', 'click', function () {
      var v = inp ? inp.value.trim() : '';
      if (!v) { showView('overview'); return; }
      var it = searchStocks(v, 1)[0];
      if (it) selectTicker(it.t); else toast('找不到「' + v + '」');
    });
  }

  /* ================================================================
   * 13. 視圖切換 / 側欄 / 手機
   * ================================================================ */
  function on(id, ev, fn) { var el = $(id); if (el) el.addEventListener(ev, fn); }
  function showView(view, phaseKey) {
    var panels = qsa('section.view-panel[data-view]');
    var target = view;
    if (CUSTOM[view] || CUSTOM[phaseKey]) { target = CUSTOM[view] ? view : phaseKey; view = target; phaseKey = null; }
    if (!panels.some(function (p) { return p.getAttribute('data-view') === target; })) target = 'coming-soon';
    if (phaseKey || target === 'coming-soon') {
      var info = COMING[phaseKey || view] || ['即將推出', '此功能將於後續批次上線，敬請期待。'];
      setText('coming-soon-title', info[0] + '（即將推出）');
      setText('coming-soon-desc', info[1]);
      target = 'coming-soon';
    }
    S.view = target;
    panels.forEach(function (p) {
      var act = p.getAttribute('data-view') === target;
      p.classList.toggle('is-active', act);
      p.hidden = !act;
    });
    var navKey = phaseKey || view;
    qsa('.nav-item[data-view]').forEach(function (b) {
      var act = b.getAttribute('data-view') === navKey;
      b.classList.toggle('is-active', act);
      if (act) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    qsa('.mobile-tab[data-view]').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-view') === view); });
    closeSidebar();
    requestAnimationFrame(function () {
      if (target === 'overview') { if (S.series) renderOverviewCharts(); }
      else if (target === 'backtest') { if (!S.bt || S.bt.ticker !== S.ticker) doBacktest(); else renderBacktestChart(S.bt); }
      else if (target === 'screener') { if (!S.scrRows.length) runScreener(); }
      else if (target === 'dividend') { calcDividend(); renderDivCalendar(); }
      else if (CUSTOM[target] && CUSTOM[target].render) { try { CUSTOM[target].render(); } catch (e) { /* 單一視圖失敗不影響其他 */ } }
      resizeCharts();
    });
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
  }
  function openSidebar() {
    var sb = $('sidebar');
    if (sb) sb.classList.add('is-open');
    var bd = $('sidebar-backdrop');
    if (bd) { bd.hidden = false; bd.classList.add('is-open'); }
    var tg = $('sidebar-toggle');
    if (tg) tg.setAttribute('aria-expanded', 'true');
  }
  function closeSidebar() {
    var sb = $('sidebar');
    if (sb) sb.classList.remove('is-open');
    var bd = $('sidebar-backdrop');
    if (bd) { bd.classList.remove('is-open'); bd.hidden = true; }
    var tg = $('sidebar-toggle');
    if (tg) tg.setAttribute('aria-expanded', 'false');
  }
  function bindNav() {
    qsa('button.nav-item[data-view]').forEach(function (b) {
      b.addEventListener('click', function () {
        var v = b.getAttribute('data-view');
        if (b.hasAttribute('data-phase') && !CUSTOM[v]) showView('coming-soon', v); else showView(v);
      });
    });
    qsa('button.mobile-tab[data-view]').forEach(function (b) {
      b.addEventListener('click', function () { showView(b.getAttribute('data-view')); });
    });
    on('mobile-watchlist-btn', 'click', function () {
      openSidebar();
      var w = $('watchlist-items') || $('watchlist-add-input');
      if (w && w.scrollIntoView) w.scrollIntoView({ block: 'start', behavior: 'smooth' });
      var inp = $('watchlist-add-input');
      if (inp) setTimeout(function () { inp.focus(); }, 250);
    });
    on('sidebar-toggle', 'click', function () {
      var sb = $('sidebar');
      if (sb && sb.classList.contains('is-open')) closeSidebar(); else openSidebar();
    });
    on('sidebar-close', 'click', closeSidebar);
    on('sidebar-backdrop', 'click', closeSidebar);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeSidebar(); });
    on('coming-soon-back-btn', 'click', function () { showView('overview'); });
  }
  function bindHelp() {
    qsa('.help-toggle').forEach(function (btn) {
      var body = btn.nextElementSibling && btn.nextElementSibling.classList.contains('help-body') ? btn.nextElementSibling
        : (btn.closest('.card, section, article') || document).querySelector('.help-body');
      if (!body) return;
      if (!body.classList.contains('is-open')) body.hidden = true;
      btn.setAttribute('aria-expanded', body.hidden ? 'false' : 'true');
      btn.addEventListener('click', function () {
        var open = body.hidden;
        body.hidden = !open;
        body.classList.toggle('is-open', open);
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    });
  }

  /* ================================================================
   * 14. 匯出 / 列印
   * ================================================================ */
  function exportPNG() {
    var ids = Object.keys(S.charts).filter(function (k) {
      var c = S.charts[k];
      if (!c || c.isDisposed()) return false;
      var dom = c.getDom();
      return dom && dom.offsetParent !== null && dom.clientWidth > 0;
    });
    if (!ids.length) { toast('目前畫面沒有可匯出的圖表'); return; }
    var p = palette(), cols = window.innerWidth < 768 ? 1 : 2, W = 760, pad = 24, titleH = 70;
    var imgs = ids.map(function (k) {
      var c = S.charts[k];
      return { url: c.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: p.card }), w: c.getWidth(), h: c.getHeight(),
        label: chartLabel(k) };
    });
    var loaded = 0, els = [];
    imgs.forEach(function (im, i) {
      var img = new Image();
      img.onload = function () { if (++loaded === imgs.length) draw(); };
      img.onerror = function () { if (++loaded === imgs.length) draw(); };
      img.src = im.url;
      els[i] = img;
    });
    function draw() {
      var cellH = imgs.map(function (im) { return Math.round(W * im.h / im.w) + 30; });
      var rows = Math.ceil(imgs.length / cols), rowH = [];
      for (var r = 0; r < rows; r++) rowH.push(Math.max.apply(null, cellH.slice(r * cols, r * cols + cols)));
      var cv = document.createElement('canvas');
      cv.width = pad + cols * (W + pad);
      cv.height = titleH + rowH.reduce(function (a, b) { return a + b + pad; }, 0) + 40;
      var g = cv.getContext('2d');
      g.fillStyle = p.bg; g.fillRect(0, 0, cv.width, cv.height);
      g.fillStyle = p.text; g.font = 'bold 26px "Noto Sans TC","Microsoft JhengHei",sans-serif';
      g.fillText('林會長的 AI 教室・台股儀表板　' + S.ticker + ' ' + stockName(S.ticker), pad, 40);
      g.font = '14px "Noto Sans TC","Microsoft JhengHei",sans-serif'; g.fillStyle = p.sub;
      g.fillText('資料日 ' + refDate() + '｜依規則計算，僅供參考，不構成任何投資建議', pad, 62);
      var y = titleH;
      for (var i = 0; i < imgs.length; i++) {
        var col = i % cols, row = Math.floor(i / cols);
        if (col === 0 && i > 0) y += rowH[row - 1] + pad;
        var x = pad + col * (W + pad), h = cellH[i] - 30;
        g.fillStyle = p.card; g.fillRect(x, y, W, cellH[i]);
        g.fillStyle = p.text; g.font = 'bold 15px "Noto Sans TC","Microsoft JhengHei",sans-serif';
        g.fillText(imgs[i].label, x + 12, y + 20);
        if (els[i] && els[i].complete && els[i].naturalWidth) g.drawImage(els[i], x, y + 30, W, h);
      }
      cv.toBlob(function (blob) {
        if (blob) download('台股儀表板_' + S.ticker + '_' + refDate() + '.png', blob);
      }, 'image/png');
    }
  }
  function chartLabel(id) {
    return {
      'chart-main-kline': '01 主K線圖', 'chart-radar-multi': '03 多維度判讀', 'chart-chip-heatmap': '04 價量熱區圖',
      'chart-risk-radar': '05 風險雷達圖', 'chart-scenario-path': '06 歷史波動情境路徑（規則情境，非預測）',
      'chart-price-structure': '07 成交價格結構分布圖', 'chart-inst-flow': '08 法人行為計量',
      'chart-backtest-equity': '策略回測：淨值與回撤'
    }[id] || CHART_LABELS[id] || id;
  }
  function exportCSV() {
    if (S.view === 'screener') { exportScreenerCSV(); return; }
    if (CUSTOM[S.view] && CUSTOM[S.view].csv) { try { if (CUSTOM[S.view].csv() !== false) return; } catch (e) { /* 改匯出日K */ } }
    if (S.view === 'backtest' && S.bt) {
      downloadCSV('策略回測_' + S.bt.ticker + '_' + S.bt.strategy + '.csv',
        ['序', '進場日', '進場價', '出場日', '出場價', '股數', '報酬率%', '損益(元)', '出場原因'],
        S.bt.trades.map(function (t, i) {
          return [i + 1, t.entryDate, t.entryPx, t.exitDate, t.exitPx, t.shares, t.ret.toFixed(2), Math.round(t.pnl), t.why];
        }));
      return;
    }
    if (S.view === 'dividend') {
      downloadCSV('ETF配息行事曆.csv', ['代號', '名稱', '除息日', '發放日', '每股現金股利', '頻率', '狀態'],
        ((S.data && S.data.dividends) || []).map(function (d) {
          return [d.ticker, d.name, d.ex_date, d.pay_date, d.cash_dividend, d.frequency, d.status];
        }));
      return;
    }
    var s = S.series;
    if (!s || !s.bars.length) { toast('目前沒有可匯出的資料'); return; }
    var ind = s.ind, r2 = function (v) { return isNum(v) ? +v.toFixed(2) : ''; };
    downloadCSV('日K_' + s.ticker + '_' + refDate() + '.csv',
      ['日期', '開盤', '最高', '最低', '收盤', '成交量(張)', 'MA5', 'MA10', 'MA20', 'MA60', '20日VWAP', 'RSI14'],
      s.bars.map(function (b, i) {
        return [b.date, b.open, b.high, b.low, b.close, b.volume_lots, r2(ind.ma5[i]), r2(ind.ma10[i]), r2(ind.ma20[i]),
          r2(ind.ma60[i]), r2(ind.vwap20[i]), r2(ind.rsi14[i])];
      }));
  }

  /* ================================================================
   * 15. 事件綁定與啟動
   * ================================================================ */
  function bindControls() {
    on('theme-select', 'change', function (e) { applyTheme(e.target.value, true); });
    on('theme-toggle-btn', 'click', function () { applyTheme(currentTheme() === 'paper' ? 'indigo' : 'paper', true); });
    on('btn-export-png', 'click', exportPNG);
    on('btn-export-csv', 'click', exportCSV);
    on('btn-print-pdf', 'click', function () { resizeCharts(); window.print(); });
    qsa('button.range-btn[data-range]').forEach(function (b) {
      var r = parseInt(b.getAttribute('data-range'), 10);
      b.classList.toggle('is-active', r === S.range);
      b.addEventListener('click', function () {
        S.range = r;
        qsa('button.range-btn[data-range]').forEach(function (x) { x.classList.toggle('is-active', x === b); });
        if (S.series) { renderHeader(S.series); renderKline(S.series); renderHeat(S.series); renderStructure(S.series); }
      });
    });
    // 大盤條：新跌破季線個股可點
    on('market-strip', 'click', function (e) {
      var b = e.target.closest('[data-ticker]');
      if (b) selectTicker(b.getAttribute('data-ticker'));
    });
    // 回測
    on('bt-run-btn', 'click', doBacktest);
    on('bt-compare-btn', 'click', doCompare);
    ['bt-strategy', 'bt-period'].forEach(function (id) { on(id, 'change', doBacktest); });
    // 選股
    on('scr-run-btn', 'click', runScreener);
    on('scr-reset-btn', 'click', resetScreener);
    on('scr-export-csv', 'click', exportScreenerCSV);
    ['scr-market'].forEach(function (id) { on(id, 'change', runScreener); });
    on('scr-keyword', 'keydown', function (e) { if (e.key === 'Enter') runScreener(); });
    qsa('#screener-table th[data-sort]').forEach(function (th) {
      th.style.cursor = 'pointer';
      th.setAttribute('tabindex', '0');
      var go = function () {
        var k = th.getAttribute('data-sort');
        S.scrSort = S.scrSort.key === k ? { key: k, dir: -S.scrSort.dir } : { key: k, dir: (k === 't' || k === 'n' || k === 'm') ? 1 : -1 };
        sortScreener();
      };
      th.addEventListener('click', go);
      th.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
    on('screener-tbody', 'click', function (e) {
      var b = e.target.closest('button[data-act]');
      if (!b) return;
      var t = b.getAttribute('data-ticker');
      if (b.getAttribute('data-act') === 'analyze') selectTicker(t); else addWatch(t);
    });
    // 存股
    on('div-stock-select', 'change', calcDividend);
    on('div-lots-input', 'input', calcDividend);
    on('div-stock-input', 'change', function (e) {
      var v = e.target.value.trim();
      if (!v) return;
      var it = searchStocks(v, 1)[0];
      if (!it) { toast('找不到「' + v + '」'); return; }
      syncDividendSelect(it.t);
      calcDividend();
      e.target.value = '';
    });
    on('div-stock-input', 'keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); e.target.dispatchEvent(new Event('change')); } });
    on('div-calendar-tbody', 'click', function (e) {
      var b = e.target.closest('[data-ticker]');
      if (b) { syncDividendSelect(b.getAttribute('data-ticker')); calcDividend(); }
    });
    // 自選股
    on('watchlist-add-btn', 'click', function () {
      var inp = $('watchlist-add-input');
      if (inp) { addWatch(inp.value); inp.value = ''; }
    });
    on('watchlist-add-input', 'keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); addWatch(e.target.value); e.target.value = ''; }
    });
    on('watchlist-refresh-btn', 'click', refreshWatch);
    var wl = $('watchlist-items');
    if (wl) {
      wl.addEventListener('click', function (e) {
        var rm = e.target.closest('[data-remove]');
        if (rm) { e.stopPropagation(); removeWatch(rm.getAttribute('data-remove')); return; }
        var it = e.target.closest('[data-ticker]');
        if (it) selectTicker(it.getAttribute('data-ticker'));
      });
      wl.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter') return;
        var it = e.target.closest('[data-ticker]');
        if (it) selectTicker(it.getAttribute('data-ticker'));
      });
    }
    var rt;
    window.addEventListener('resize', function () {
      clearTimeout(rt);
      rt = setTimeout(function () {
        resizeCharts();
        var cv = CUSTOM[S.view];
        if (cv && cv.onResize) { try { cv.onResize(); } catch (e) { /* ignore */ } }
      }, 120);
    });
    window.addEventListener('beforeprint', resizeCharts);
  }

  /* ================================================================
   * 16. 對外橋接（Batch 2 以後的模組透過 window.TWApp 使用）
   * ================================================================ */
  function registerView(name, def) {
    if (!name || !def) return;
    CUSTOM[name] = def;
    if (def.labels) Object.keys(def.labels).forEach(function (k) { CHART_LABELS[k] = def.labels[k]; });
    var b = document.querySelector('.nav-item[data-view="' + name + '"]');
    if (b) { b.classList.remove('is-upcoming'); b.removeAttribute('data-phase'); }
    if (S.view === name && def.render) { try { def.render(); } catch (e) { /* ignore */ } }
  }
  window.TWApp = {
    S: S, $: $, qsa: qsa, isNum: isNum, DASH: DASH, esc: esc, fmt: fmt, fmtPct: fmtPct, fmtInt: fmtInt,
    fmtSigned: fmtSigned, dirClass: dirClass, priceDigits: priceDigits, clamp: clamp, stockName: stockName,
    refDate: refDate, addDays: addDays, currentTheme: currentTheme, pal: palette, mkChart: chart,
    noData: noData, baseOpt: baseOpt, axisStyle: axisStyle, merge: merge, resizeCharts: resizeCharts,
    fmFetch: finmind, fmPrice: fmPrice, fmInst: fmInst, loadSeries: loadSeries, localStock: localStock,
    barsFromLocal: barsFromLocal, isEtfCode: isEtfCode, sma: sma, rsi: rsi, stdev: stdev,
    searchStocks: searchStocks, loadTicker: selectTicker, switchView: showView, toast: toast,
    lsGet: lsGet, lsSet: lsSet, downloadCSV: downloadCSV, registerView: registerView,
    download: download, scores: scores, scoreLabel: scoreLabel, heatStars: heatStars, heatBadge: heatBadge,
    getWatch: getWatch, chartLabel: chartLabel, enrich: enrich,
    setChartLabel: function (id, label) { CHART_LABELS[id] = label; }
  };

  function init() {
    applyTheme(lsGet(LS.theme, document.documentElement.getAttribute('data-theme') || 'indigo'), false);
    bindNav();
    bindHelp();
    bindSearch();
    bindControls();
    var qt = null;
    try { qt = new URL(location.href).searchParams.get('ticker'); } catch (e) { /* ignore */ }
    S.ticker = (qt || DEFAULT_TICKER).trim().toUpperCase();
    var pill = $('data-source-pill');
    if (pill) pill.textContent = '資料載入中…';
    var dataP = fetchJSON('./data.json').catch(function () { return null; });
    var allP = fetchJSON('./all_stocks.json').catch(function () { return null; });
    Promise.all([dataP, allP]).then(function (res) {
      S.data = res[0];
      indexAll(res[1]);
      if (!S.data && !S.all) {
        setText('overview-oneliner', '資料檔暫時無法載入（—），請稍後重新整理。');
        if (pill) pill.textContent = '資料暫不可用';
      }
      if (!S.allMap[S.ticker] && !localStock(S.ticker)) S.ticker = DEFAULT_TICKER;
      renderMarketStrip();
      renderWatch();
      buildDividendSelect();
      syncDividendSelect(S.ticker);
      renderDivCalendar();
      resetScreener();
      showView('overview');
      return loadOverview();
    }).catch(function () {
      setText('overview-oneliner', '初始化時發生問題，部分資料以 — 顯示。');
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

/* ===== 合規：首次造訪提示＋各視圖 AI 免責條（林會長指示） ===== */
(function () {
  'use strict';
  var KEY = 'tw3:noticeDismissed';
  var DISC = '本內容為AI分析與AI評估，僅供參考，不構成任何投資建議。投資有賺有賠，請審慎評估、謹慎小心。';
  function run() {
    var n = document.getElementById('first-visit-notice');
    var seen = false;
    try { seen = localStorage.getItem(KEY) === '1'; } catch (e) { /* 無痕模式 */ }
    if (n && !seen) {
      n.hidden = false;
      var b = document.getElementById('first-visit-dismiss');
      if (b) b.addEventListener('click', function () {
        n.hidden = true;
        try { localStorage.setItem(KEY, '1'); } catch (e) { /* 忽略 */ }
      });
    }
    Array.prototype.forEach.call(document.querySelectorAll('section.view-panel'), function (v) {
      if (v.querySelector('.view-disclaimer')) return;
      var d = document.createElement('div');
      d.className = 'view-disclaimer'; d.setAttribute('role', 'note'); d.textContent = DISC;
      v.appendChild(d);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();
