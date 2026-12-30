/* 林會長的 AI 教室・台股儀表板 — Batch 2 視圖模組
 * 透過 window.TWApp 橋接使用 app.js 的狀態與工具，實作 9 個視圖：
 *   籌碼風險、基本面、財報估值、產業星鏈、產業比較、資金泡泡圖、雙股對比、K線工作台、主力動能。
 * 資料只用 data.json、all_stocks.json 與 FinMind 免費公開 API；取不到一律顯示 —，不自行補數字。
 * 全站紅漲綠跌；所有標籤皆依規則計算，僅供參考，不構成任何投資建議。
 */
(function () {
  'use strict';

  var A = window.TWApp;
  if (!A) return;

  var S = A.S, $ = A.$, qsa = A.qsa, isNum = A.isNum, DASH = A.DASH, esc = A.esc, fmt = A.fmt,
    fmtPct = A.fmtPct, fmtInt = A.fmtInt, fmtSigned = A.fmtSigned, dirClass = A.dirClass,
    pd = A.priceDigits, clamp = A.clamp, merge = A.merge;
  var RULE = '依規則計算，僅供參考，不構成任何投資建議';

  /* ================================================================
   * 0. 共用工具
   * ================================================================ */
  function pal() {
    var p = A.pal();
    var cs = getComputedStyle(document.documentElement);
    var v = function (n, d) { var x = cs.getPropertyValue(n); return x && x.trim() ? x.trim() : d; };
    p.warn = v('--warn', p.accent);
    p.flat = v('--flat', p.sub);
    p.purple = p.ma.ma10;
    p.neutral = A.currentTheme() === 'paper' ? '#e8edf5' : '#262c55';
    return p;
  }
  function tip(p, o) { return merge(A.baseOpt(p).tooltip, o || {}); }
  function ax(p, o) { return merge(A.axisStyle(p), o || {}); }
  function legend(p, data, o) {
    return merge({ top: 0, textStyle: { color: p.sub, fontSize: 11 }, itemWidth: 14, itemHeight: 8, data: data }, o || {});
  }
  function mk(id) { return $(id) ? A.mkChart(id) : null; }
  function empty(id, msg) { if ($(id)) A.noData(id, msg || '資料暫不可用（—）'); }
  function setH(id, html) { var el = $(id); if (el) el.innerHTML = html; return el; }
  function status(view, html) {
    var el = document.querySelector('#b2-' + view + '-status .oneliner-text');
    if (el) el.innerHTML = html;
  }
  function nm(t) { return A.stockName(t) || ''; }
  function ago(days) { return A.addDays(A.refDate(), -days); }
  function dcol(p, v) { return !isNum(v) || v === 0 ? p.flat : v > 0 ? p.up : p.down; }
  function spanDir(v, txt) { return '<span class="' + dirClass(v) + '">' + txt + '</span>'; }
  function r2(v, d) { return isNum(v) ? +v.toFixed(d == null ? 2 : d) : '-'; }
  function sum(a) { var s = 0; for (var i = 0; i < a.length; i++) if (isNum(a[i])) s += a[i]; return s; }
  function mean(a) { var b = a.filter(isNum); return b.length ? sum(b) / b.length : null; }
  function sortNum(a) { return a.filter(isNum).slice().sort(function (x, y) { return x - y; }); }
  function quantile(sorted, q) {
    if (!sorted.length) return null;
    var pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }
  function median(a) { return quantile(sortNum(a), 0.5); }
  function pctRank(arr, v) {
    var b = arr.filter(isNum);
    if (!b.length || !isNum(v)) return null;
    var c = 0;
    b.forEach(function (x) { if (x < v) c += 1; else if (x === v) c += 0.5; });
    return c / b.length * 100;
  }
  function pearson(a, b) {
    var n = Math.min(a.length, b.length);
    if (n < 10) return null;
    var ma = mean(a.slice(0, n)), mb = mean(b.slice(0, n)), sab = 0, saa = 0, sbb = 0;
    for (var i = 0; i < n; i++) {
      var x = a[i] - ma, y = b[i] - mb;
      sab += x * y; saa += x * x; sbb += y * y;
    }
    return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
  }
  function stdevP(a) {
    var m = mean(a);
    if (m == null) return null;
    return Math.sqrt(a.reduce(function (s, x) { return s + (x - m) * (x - m); }, 0) / a.length);
  }
  function ema(arr, n) {
    var out = new Array(arr.length), k = 2 / (n + 1), prev = null;
    for (var i = 0; i < arr.length; i++) {
      var v = arr[i];
      if (!isNum(v)) { out[i] = prev; continue; }
      prev = prev == null ? v : v * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }
  function maxDD(closes) {
    var peak = -Infinity, dd = 0;
    closes.forEach(function (c) { if (c > peak) peak = c; if (peak > 0) dd = Math.min(dd, (c / peak - 1) * 100); });
    return closes.length ? dd : null;
  }
  function dailyRets(closes) {
    var r = [];
    for (var i = 1; i < closes.length; i++) if (closes[i - 1] > 0) r.push((closes[i] / closes[i - 1] - 1) * 100);
    return r;
  }
  function closeMap(bars) { var m = {}; (bars || []).forEach(function (b) { m[b.date] = b.close; }); return m; }
  function corrLabel(c) {
    if (!isNum(c)) return DASH;
    return c >= 0.7 ? '高度同步' : c >= 0.4 ? '中度同步' : c >= 0.2 ? '低度同步' : c > -0.2 ? '關聯低' : '偏反向';
  }
  function posLabel(pr) {
    if (!isNum(pr)) return DASH;
    return pr < 10 ? '歷史低檔' : pr < 25 ? '偏低' : pr <= 75 ? '合理區間' : pr <= 90 ? '偏高' : '歷史高檔';
  }
  function posClass(pr) { return !isNum(pr) ? '' : pr < 25 ? 'is-down' : pr > 75 ? 'is-up' : 'is-accent'; }
  function streakOf(vals) {
    var n = 0, sign = 0;
    for (var i = 0; i < vals.length; i++) {
      var v = vals[i], s = !isNum(v) ? 0 : v > 0 ? 1 : v < 0 ? -1 : 0;
      if (s === 0 || (sign && s !== sign)) break;
      sign = s; n++;
    }
    return n * sign;
  }
  function seriesReady(view) {
    if (!S.series || S.series.ticker !== S.ticker) {
      status(view, '載入 <b>' + esc(S.ticker + ' ' + nm(S.ticker)) + '</b> 資料中…');
      return false;
    }
    return true;
  }
  var TOK = {};
  function tok(view) { TOK[view] = (TOK[view] || 0) + 1; return TOK[view]; }
  function alive(view, t, k) { return TOK[view] === k && S.ticker === t && S.view === view; }
  function isEtf(t) {
    var it = S.allMap[t];
    if (it && it.e) return true;
    var st = A.localStock(t);
    if (st && st.is_etf) return true;
    return A.isEtfCode(t);
  }
  function quote(t) {
    var st = A.localStock(t), it = S.allMap[t] || {};
    return {
      close: st ? st.close : it.c, pct: st ? st.change_pct : it.pct,
      pe: st && st.pe !== undefined ? st.pe : it.pe, pb: st && st.pb !== undefined ? st.pb : it.pb,
      yld: st && st.yield_pct !== undefined ? st.yield_pct : it.yld, val: st && isNum(st.turnover_b) ? st.turnover_b : it.val,
      ind: it.ind || null
    };
  }

  /* --- FinMind 資料集（精簡欄位後快取 12 小時） --- */
  function groupBy(data, fields) {
    var by = {};
    data.forEach(function (r) {
      var d = by[r.date] || (by[r.date] = {});
      if (fields.indexOf(r.type) >= 0) d[r.type] = r.value;
    });
    return Object.keys(by).sort().map(function (k) {
      return [k].concat(fields.map(function (f) { return isNum(by[k][f]) ? by[k][f] : null; }));
    });
  }
  var DS = {
    margin: { ds: 'TaiwanStockMarginPurchaseShortSale', days: 190, compact: function (d) {
      return d.map(function (r) { return [r.date, r.MarginPurchaseTodayBalance, r.MarginPurchaseLimit, r.ShortSaleTodayBalance]; });
    } },
    rev: { ds: 'TaiwanStockMonthRevenue', days: 1180, compact: function (d) {
      return d.map(function (r) { return [r.revenue_year, r.revenue_month, r.revenue]; });
    } },
    per: { ds: 'TaiwanStockPER', days: 1830, compact: function (d) {
      return d.map(function (r) { return [r.date, r.PER, r.PBR]; });
    } },
    div: { ds: 'TaiwanStockDividend', days: 3700, compact: function (d) {
      return d.map(function (r) {
        return [r.date, r.CashExDividendTradingDate || '', (r.CashEarningsDistribution || 0) + (r.CashStatutorySurplus || 0),
          (r.StockEarningsDistribution || 0) + (r.StockStatutorySurplus || 0)];
      });
    } },
    share: { ds: 'TaiwanStockShareholding', days: 370, compact: function (d) {
      return d.map(function (r) { return [r.date, r.ForeignInvestmentSharesRatio, r.ForeignInvestmentRemainRatio]; });
    } },
    fin: { ds: 'TaiwanStockFinancialStatements', days: 1500, compact: function (d) {
      return groupBy(d, ['Revenue', 'GrossProfit', 'OperatingIncome', 'IncomeAfterTaxes', 'EquityAttributableToOwnersOfParent', 'EPS']);
    } },
    bal: { ds: 'TaiwanStockBalanceSheet', days: 1500, compact: function (d) {
      return groupBy(d, ['EquityAttributableToOwnersOfParent', 'Equity']);
    } }
  };
  function fm(key, t) { var d = DS[key]; return A.fmFetch(d.ds, t, ago(d.days), d.compact); }
  function fmSafe(key, t) { return fm(key, t).catch(function () { return null; }); }
  // 與「策略回測 5 年」共用同一份快取
  function price5y(t) {
    return A.fmPrice(t, A.addDays(A.refDate(), -Math.ceil((1225 + 70) * 1.5 + 20))).catch(function () { return []; });
  }

  /* --- 量價分布（籌碼風險與 K 線工作台共用） --- */
  function volumeProfile(bars, N) {
    N = N || 24;
    if (!bars.length) return null;
    var lo = Math.min.apply(null, bars.map(function (b) { return b.low; }));
    var hi = Math.max.apply(null, bars.map(function (b) { return b.high; }));
    var step = (hi - lo) / N || 1, up = new Array(N).fill(0), dn = new Array(N).fill(0);
    bars.forEach(function (b) {
      var a = clamp(Math.floor((b.low - lo) / step), 0, N - 1), z = clamp(Math.floor((b.high - lo) / step), 0, N - 1);
      var sh = (b.volume_lots || 0) / (z - a + 1), tgt = b.close >= b.open ? up : dn;
      for (var i = a; i <= z; i++) tgt[i] += sh;
    });
    var tot = up.map(function (v, i) { return v + dn[i]; });
    var total = sum(tot), poc = tot.indexOf(Math.max.apply(null, tot));
    var L = poc, H = poc, acc = tot[poc];
    while (acc < total * 0.7 && (L > 0 || H < N - 1)) {
      var nl = L > 0 ? tot[L - 1] : -1, nh = H < N - 1 ? tot[H + 1] : -1;
      if (nh >= nl) { H++; acc += tot[H]; } else { L--; acc += tot[L]; }
    }
    return { lo: lo, hi: hi, step: step, up: up, dn: dn, tot: tot, poc: poc, pocPx: lo + step * (poc + 0.5),
      vaLo: lo + step * L, vaHi: lo + step * (H + 1), N: N };
  }

  /* ================================================================
   * VIEW: 籌碼風險
   * ================================================================ */
  function renderChip() {
    var V = 'chip-risk';
    if (!seriesReady(V)) return;
    var t = S.ticker, k = tok(V), sr = S.series;
    status(V, '<b>' + esc(t + ' ' + nm(t)) + '</b>｜量價分布、融資融券、報酬風險值與月份季節性｜' + RULE);
    try { chipVP(sr); } catch (e) { empty('chart-b2-vp'); }
    try { chipVar(sr); } catch (e) { empty('chart-b2-var'); }
    empty('chart-b2-margin', '載入融資融券資料中…');
    fm('margin', t).then(function (rows) {
      if (alive(V, t, k)) chipMargin(sr, rows);
    }).catch(function () {
      if (!alive(V, t, k)) return;
      empty('chart-b2-margin', '融資融券資料暫不可用（—）');
      setH('b2-margin-foot', '融資融券資料暫時無法取得（—），請稍後再試。');
    });
    empty('chart-b2-season', '載入近 5 年日 K 中…');
    price5y(t).then(function (rows) {
      if (!alive(V, t, k)) return;
      try { chipSeason(rows.length >= sr.bars.length ? rows : sr.bars); } catch (e) { empty('chart-b2-season'); }
    });
  }

  function chipVP(sr) {
    var id = 'chart-b2-vp', bars = sr.bars.slice(-260);
    if (bars.length < 5) { empty(id, '日 K 資料不足（—）'); setH('b2-vp-foot', DASH); return; }
    var vp = volumeProfile(bars, 24), p = pal(), close = sr.k.close, d = pd(vp.hi);
    var labels = vp.tot.map(function (_, i) { return fmt(vp.lo + vp.step * (i + 0.5), d); });
    var cur = clamp(Math.floor((close - vp.lo) / vp.step), 0, vp.N - 1);
    var c = mk(id);
    if (!c) return;
    c.setOption(merge(A.baseOpt(p), {
      legend: legend(p, ['上漲日量', '下跌日量']),
      tooltip: tip(p, { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: function (ps) {
        var i = ps[0].dataIndex;
        return '價格帶 ≈ ' + labels[i] + '<br>上漲日量 ' + fmtInt(vp.up[i]) + ' 張<br>下跌日量 ' + fmtInt(vp.dn[i]) +
          ' 張<br>占總量 ' + fmt(vp.tot[i] / (sum(vp.tot) || 1) * 100, 1) + '%';
      } }),
      grid: { left: 62, right: 70, top: 28, bottom: 26 },
      xAxis: ax(p, { type: 'value', axisLabel: { color: p.sub, fontSize: 10,
        formatter: function (v) { return v >= 1e4 ? (v / 1e4).toFixed(0) + '萬' : v; } } }),
      yAxis: ax(p, { type: 'category', data: labels, name: '價位', nameTextStyle: { color: p.sub }, splitLine: { show: false } }),
      series: [
        { name: '上漲日量', type: 'bar', stack: 'vp', barWidth: '72%', data: vp.up.map(Math.round), itemStyle: { color: p.up, opacity: 0.85 },
          markLine: { symbol: 'none', silent: true, data: [
            { yAxis: labels[vp.poc], lineStyle: { color: p.accent, type: 'dashed', width: 1.6 },
              label: { formatter: 'POC ' + fmt(vp.pocPx, d), color: p.accent, position: 'end', fontSize: 11 } },
            { yAxis: labels[cur], lineStyle: { color: p.accent, type: 'solid', width: 2 },
              label: { formatter: '現價 ' + fmt(close, pd(close)), color: p.accent, position: 'end', fontSize: 11 } }
          ] } },
        { name: '下跌日量', type: 'bar', stack: 'vp', data: vp.dn.map(Math.round), itemStyle: { color: p.down, opacity: 0.85 } }
      ]
    }), true);
    var gap = isNum(close) && vp.pocPx > 0 ? (close / vp.pocPx - 1) * 100 : null;
    setH('b2-vp-foot', 'POC 價位 <b>' + fmt(vp.pocPx, d) + '</b>｜近 ' + bars.length + ' 日密集區間（70% 成交量）<b>' +
      fmt(vp.vaLo, d) + ' ～ ' + fmt(vp.vaHi, d) + '</b>｜現價與 POC 差距 ' + spanDir(gap, fmtPct(gap)) +
      '<br><span class="b2-muted-text">紅＝收紅日量、綠＝收黑日量；' + RULE + '</span>');
  }

  function chipMargin(sr, rows) {
    var id = 'chart-b2-margin';
    rows = (rows || []).filter(function (r) { return r && r[0]; });
    if (!rows.length || !rows.some(function (r) { return r[1] > 0; })) {
      empty(id, '此檔無融資融券資料（例如 ETF 或非信用交易標的）—');
      setH('b2-margin-foot', '查無融資融券紀錄，可能是 ETF、權證或不能信用交易的股票（—）。');
      return;
    }
    var cm = closeMap(sr.bars), p = pal();
    var dates = rows.map(function (r) { return r[0]; });
    var use = rows.map(function (r) { return r[2] > 0 ? +(r[1] / r[2] * 100).toFixed(2) : '-'; });
    var ssr = rows.map(function (r) { return r[1] > 0 ? +(r[3] / r[1] * 100).toFixed(2) : '-'; });
    var px = dates.map(function (d) { return isNum(cm[d]) ? cm[d] : '-'; });
    var c = mk(id);
    if (!c) return;
    c.setOption(merge(A.baseOpt(p), {
      legend: legend(p, ['融資使用率%', '券資比%', '收盤價']),
      tooltip: tip(p, { trigger: 'axis' }),
      grid: { left: 48, right: 56, top: 30, bottom: 28 },
      xAxis: ax(p, { type: 'category', data: dates, boundaryGap: false, splitLine: { show: false } }),
      yAxis: [ax(p, { type: 'value', name: '%', nameTextStyle: { color: p.sub }, scale: true }),
        ax(p, { type: 'value', scale: true, splitLine: { show: false } })],
      series: [
        { name: '融資使用率%', type: 'line', data: use, symbol: 'none', lineStyle: { color: p.up, width: 1.8 }, itemStyle: { color: p.up } },
        { name: '券資比%', type: 'line', data: ssr, symbol: 'none', lineStyle: { color: p.down, width: 1.6 }, itemStyle: { color: p.down } },
        { name: '收盤價', type: 'line', yAxisIndex: 1, data: px, symbol: 'none', connectNulls: true,
          lineStyle: { color: p.accent, width: 1.2, type: 'dashed' }, itemStyle: { color: p.accent } }
      ]
    }), true);
    var L = rows[rows.length - 1], P20 = rows.length > 20 ? rows[rows.length - 21] : null;
    var chg20 = P20 && P20[1] > 0 ? (L[1] / P20[1] - 1) * 100 : null;
    setH('b2-margin-foot', '最新 ' + esc(L[0]) + '｜融資餘額 <b>' + fmtInt(L[1]) + '</b> 張（20 日 ' + spanDir(chg20, fmtPct(chg20, 1)) +
      '）｜融資使用率 <b>' + (L[2] > 0 ? fmt(L[1] / L[2] * 100, 2) + '%' : DASH) + '</b>｜融券餘額 ' + fmtInt(L[3]) +
      ' 張｜券資比 <b>' + (L[1] > 0 ? fmt(L[3] / L[1] * 100, 2) + '%' : DASH) + '</b>');
  }

  function chipVar(sr) {
    var id = 'chart-b2-var', closes = sr.bars.slice(-261).map(function (b) { return b.close; });
    var rets = dailyRets(closes);
    if (rets.length < 20) { empty(id, '日 K 資料不足（—）'); setH('b2-var-foot', DASH); return; }
    var sorted = sortNum(rets), var95 = quantile(sorted, 0.05);
    var tail = rets.filter(function (r) { return r <= var95; }), cvar = mean(tail);
    var mu = mean(rets), sd = A.stdev(rets);
    var mn = sorted[0], mx = sorted[sorted.length - 1];
    var w = Math.max(0.1, Math.round((mx - mn) / 32 * 20) / 20 || 0.25);
    var start = Math.floor(mn / w) * w, nb = Math.max(1, Math.ceil((mx - start) / w + 1e-9));
    var counts = new Array(nb).fill(0);
    rets.forEach(function (r) { counts[clamp(Math.floor((r - start) / w), 0, nb - 1)]++; });
    var centers = counts.map(function (_, i) { return start + w * (i + 0.5); });
    var labels = centers.map(function (x) { return x.toFixed(2); });
    var pdf = centers.map(function (x) {
      return sd > 0 ? +(rets.length * w * Math.exp(-0.5 * Math.pow((x - mu) / sd, 2)) / (sd * Math.sqrt(2 * Math.PI))).toFixed(2) : '-';
    });
    var near = function (v) { return labels[clamp(Math.floor((v - start) / w), 0, nb - 1)]; };
    var p = pal(), c = mk(id);
    if (!c) return;
    c.setOption(merge(A.baseOpt(p), {
      legend: legend(p, ['日報酬次數', '常態分布']),
      tooltip: tip(p, { trigger: 'axis', formatter: function (ps) {
        var i = ps[0].dataIndex;
        return '日報酬 ≈ ' + labels[i] + '%<br>出現 ' + counts[i] + ' 天';
      } }),
      grid: { left: 44, right: 18, top: 30, bottom: 40 },
      xAxis: ax(p, { type: 'category', data: labels, name: '日報酬 %', nameLocation: 'middle', nameGap: 26,
        nameTextStyle: { color: p.sub }, splitLine: { show: false },
        axisLabel: { color: p.sub, fontSize: 10, formatter: function (v) { return (+v).toFixed(1); } } }),
      yAxis: ax(p, { type: 'value', name: '天數', nameTextStyle: { color: p.sub } }),
      series: [
        { name: '日報酬次數', type: 'bar', data: counts, barCategoryGap: '8%', itemStyle: { color: p.primary, opacity: 0.85 },
          markLine: { symbol: 'none', silent: true, data: [
            { xAxis: near(var95), lineStyle: { color: p.up, type: 'dashed', width: 1.6 },
              label: { formatter: 'VaR95 ' + fmt(var95, 2) + '%', color: p.up, fontSize: 11 } },
            { xAxis: near(cvar), lineStyle: { color: p.accent, type: 'dashed', width: 1.6 },
              label: { formatter: 'CVaR95 ' + fmt(cvar, 2) + '%', color: p.accent, fontSize: 11, position: 'insideEndTop' } }
          ] } },
        { name: '常態分布', type: 'line', data: pdf, smooth: true, symbol: 'none', lineStyle: { color: p.accent, width: 2 }, itemStyle: { color: p.accent } }
      ]
    }), true);
    var mdd = maxDD(closes), annVol = sd * Math.sqrt(252);
    var win = rets.filter(function (r) { return r > 0; }).length / rets.length * 100;
    setH('b2-var-foot', 'VaR95 ' + spanDir(var95, fmt(var95, 2) + '%') + '｜CVaR95 ' + spanDir(cvar, fmt(cvar, 2) + '%') +
      '｜最大回撤 MDD ' + spanDir(mdd, fmt(mdd, 2) + '%') + '｜年化波動率 <b>' + fmt(annVol, 1) + '%</b>｜上漲日比率 <b>' + fmt(win, 1) +
      '%</b>（近 ' + rets.length + ' 日）<br><span class="b2-muted-text">歷史統計，不代表未來；' + RULE + '</span>');
  }

  function chipSeason(bars) {
    var id = 'chart-b2-season';
    if (!bars || bars.length < 40) { empty(id, '歷史資料不足（—）'); setH('b2-season-foot', DASH); return; }
    var last = {};
    bars.forEach(function (b) { last[b.date.slice(0, 7)] = b.close; });
    var months = Object.keys(last).sort(), rets = {};
    for (var i = 1; i < months.length; i++) {
      var a = last[months[i - 1]], b = last[months[i]];
      if (a > 0 && isNum(b)) rets[months[i]] = (b / a - 1) * 100;
    }
    var keys = Object.keys(rets).sort();
    if (!keys.length) { empty(id, '歷史資料不足（—）'); return; }
    var years = [];
    keys.forEach(function (k) { var y = k.slice(0, 4); if (years.indexOf(y) < 0) years.push(y); });
    var yCats = years.concat(['平均']), data = [], byM = [];
    for (var m = 0; m < 12; m++) byM.push([]);
    keys.forEach(function (k) {
      var y = years.indexOf(k.slice(0, 4)), mm = +k.slice(5, 7) - 1, v = rets[k];
      data.push([mm, y, +v.toFixed(2)]);
      byM[mm].push(v);
    });
    var avgs = byM.map(function (a) { return mean(a); });
    avgs.forEach(function (v, mm) { if (isNum(v)) data.push([mm, yCats.length - 1, +v.toFixed(2)]); });
    var absS = sortNum(data.map(function (d) { return Math.abs(d[2]); }));
    var M = Math.max(5, Math.ceil(quantile(absS, 0.9) || 5));
    var p = pal(), c = mk(id);
    if (!c) return;
    c.setOption(merge(A.baseOpt(p), {
      tooltip: tip(p, { trigger: 'item', formatter: function (x) {
        return yCats[x.value[1]] + (yCats[x.value[1]] === '平均' ? '（歷年平均）' : ' 年') + ' ' + (x.value[0] + 1) + ' 月<br>月報酬 ' + fmtPct(x.value[2]);
      } }),
      grid: { left: 48, right: 14, top: 22, bottom: 44 },
      xAxis: ax(p, { type: 'category', position: 'top', data: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
        splitArea: { show: false }, splitLine: { show: false } }),
      yAxis: ax(p, { type: 'category', data: yCats, splitLine: { show: false } }),
      visualMap: { min: -M, max: M, calculable: false, orient: 'horizontal', left: 'center', bottom: 4, itemHeight: 120, itemWidth: 10,
        text: ['+' + M + '%', '-' + M + '%'], textStyle: { color: p.sub, fontSize: 10 },
        inRange: { color: [p.down, p.neutral, p.up] } },
      series: [{ type: 'heatmap', data: data, label: { show: true, fontSize: 10, color: p.text,
        formatter: function (x) { return x.value[2].toFixed(1); } },
        itemStyle: { borderColor: p.card, borderWidth: 1 }, emphasis: { itemStyle: { borderColor: p.text, borderWidth: 1 } } }]
    }), true);
    var best = -1, worst = -1;
    avgs.forEach(function (v, mm) {
      if (!isNum(v)) return;
      if (best < 0 || v > avgs[best]) best = mm;
      if (worst < 0 || v < avgs[worst]) worst = mm;
    });
    var nowM = +A.refDate().slice(5, 7) - 1, arr = byM[nowM];
    var upP = arr.length ? arr.filter(function (v) { return v > 0; }).length / arr.length * 100 : null;
    setH('b2-season-foot', '統計 ' + esc(keys[0]) + ' ～ ' + esc(keys[keys.length - 1]) + '（' + keys.length + ' 個月）｜歷年平均最強 <b>' +
      (best >= 0 ? (best + 1) + ' 月' : DASH) + '</b> ' + (best >= 0 ? spanDir(avgs[best], fmtPct(avgs[best], 1)) : '') +
      '｜最弱 <b>' + (worst >= 0 ? (worst + 1) + ' 月' : DASH) + '</b> ' + (worst >= 0 ? spanDir(avgs[worst], fmtPct(avgs[worst], 1)) : '') +
      '｜' + (nowM + 1) + ' 月歷年上漲比率 <b>' + (isNum(upP) ? fmt(upP, 0) + '%' : DASH) + '</b>' +
      '<br><span class="b2-muted-text">當月為月初至今；季節性只是歷史統計，' + RULE + '</span>');
  }

  /* ================================================================
   * VIEW: 基本面
   * ================================================================ */
  function renderFund() {
    var V = 'fundamental';
    if (!seriesReady(V)) return;
    var t = S.ticker, k = tok(V), sr = S.series, etf = isEtf(t);
    status(V, '<b>' + esc(t + ' ' + nm(t)) + '</b>｜月營收、評價位階、股利與外資持股｜資料來源 FinMind 公開資料｜' + RULE);
    ['chart-b2-rev', 'chart-b2-per', 'chart-b2-div', 'chart-b2-foreign'].forEach(function (id) { empty(id, '載入中…'); });
    if (etf) {
      empty('chart-b2-rev', 'ETF 無月營收資料（—）');
      setH('b2-rev-foot', 'ETF 沒有公司月營收，請改看「存股配息」或下方股利資料。');
    } else {
      fm('rev', t).then(function (rows) { if (alive(V, t, k)) fundRev(rows); }).catch(function () {
        if (alive(V, t, k)) { empty('chart-b2-rev'); setH('b2-rev-foot', '月營收資料暫時無法取得（—）。'); }
      });
    }
    fm('per', t).then(function (rows) { if (alive(V, t, k)) fundPer(rows, etf); }).catch(function () {
      if (alive(V, t, k)) { empty('chart-b2-per'); setH('b2-per-foot', '本益比／淨值比資料暫時無法取得（—）。'); }
    });
    Promise.all([fmSafe('div', t), price5y(t)]).then(function (res) {
      if (alive(V, t, k)) fundDiv(res[0], res[1].length ? res[1] : sr.bars, sr);
    });
    fm('share', t).then(function (rows) { if (alive(V, t, k)) fundForeign(rows, sr); }).catch(function () {
      if (alive(V, t, k)) { empty('chart-b2-foreign'); setH('b2-foreign-foot', '外資持股資料暫時無法取得（—）。'); }
    });
  }

  function fundRev(rows) {
    var id = 'chart-b2-rev', map = {};
    (rows || []).forEach(function (r) { if (isNum(r[0]) && isNum(r[1]) && isNum(r[2])) map[r[0] * 12 + r[1] - 1] = r[2]; });
    var keys = Object.keys(map).map(Number).sort(function (a, b) { return a - b; });
    if (!keys.length) { empty(id, '查無月營收資料（—）'); setH('b2-rev-foot', '查無月營收資料（—）。'); return; }
    var show = keys.slice(-24), p = pal();
    var lab = function (k) { var y = Math.floor(k / 12), m = k % 12 + 1; return y + '/' + (m < 10 ? '0' : '') + m; };
    var yoy = show.map(function (k) { return isNum(map[k - 12]) && map[k - 12] > 0 ? (map[k] / map[k - 12] - 1) * 100 : null; });
    var mom = show.map(function (k) { return isNum(map[k - 1]) && map[k - 1] > 0 ? (map[k] / map[k - 1] - 1) * 100 : null; });
    var c = mk(id);
    if (c) {
      c.setOption(merge(A.baseOpt(p), {
        legend: legend(p, ['營收(億)', '年增率%', '月增率%']),
        tooltip: tip(p, { trigger: 'axis', valueFormatter: function (v) { return isNum(v) ? fmt(v, 2) : DASH; } }),
        grid: { left: 50, right: 50, top: 30, bottom: 44 },
        xAxis: ax(p, { type: 'category', data: show.map(lab), splitLine: { show: false },
          axisLabel: { color: p.sub, fontSize: 10, rotate: 45 } }),
        yAxis: [ax(p, { type: 'value', name: '億元', nameTextStyle: { color: p.sub } }),
          ax(p, { type: 'value', name: '%', nameTextStyle: { color: p.sub }, splitLine: { show: false } })],
        series: [
          { name: '營收(億)', type: 'bar', data: show.map(function (k, i) {
            return { value: +(map[k] / 1e8).toFixed(2), itemStyle: { color: dcol(p, yoy[i]), opacity: 0.85 } };
          }), itemStyle: { color: p.up } },
          { name: '年增率%', type: 'line', yAxisIndex: 1, data: yoy.map(function (v) { return r2(v); }), symbolSize: 4,
            lineStyle: { color: p.accent, width: 2 }, itemStyle: { color: p.accent } },
          { name: '月增率%', type: 'line', yAxisIndex: 1, data: mom.map(function (v) { return r2(v); }), symbol: 'none',
            lineStyle: { color: p.accent2, width: 1.3, type: 'dashed' }, itemStyle: { color: p.accent2 } }
        ]
      }), true);
    }
    var L = show[show.length - 1], Ly = Math.floor(L / 12), Lm = L % 12 + 1, cur = 0, prev = 0, ok = true;
    for (var m = 1; m <= Lm; m++) {
      var a = map[Ly * 12 + m - 1], b = map[(Ly - 1) * 12 + m - 1];
      if (!isNum(a) || !isNum(b)) { ok = false; break; }
      cur += a; prev += b;
    }
    var ytd = ok && prev > 0 ? (cur / prev - 1) * 100 : null;
    setH('b2-rev-foot', '最新 <b>' + lab(L) + '</b>：<b>' + fmt(map[L] / 1e8, 2) + '</b> 億｜年增 ' + spanDir(yoy[yoy.length - 1], fmtPct(yoy[yoy.length - 1], 1)) +
      '｜月增 ' + spanDir(mom[mom.length - 1], fmtPct(mom[mom.length - 1], 1)) + '｜今年累計年增 ' + spanDir(ytd, fmtPct(ytd, 1)) +
      '<br><span class="b2-muted-text">柱色紅＝年增、綠＝年減</span>');
  }

  function fundPer(rows, etf) {
    var id = 'chart-b2-per';
    rows = (rows || []).filter(function (r) { return r && r[0]; });
    var per = rows.map(function (r) { return r[1] > 0 ? r[1] : null; }), pbr = rows.map(function (r) { return r[2] > 0 ? r[2] : null; });
    if (!per.some(isNum) && !pbr.some(isNum)) {
      empty(id, etf ? 'ETF 無本益比／淨值比資料（—）' : '查無本益比／淨值比資料（—）');
      setH('b2-per-foot', etf ? 'ETF 沒有本益比與淨值比，可改看殖利率與配息紀錄。' : '查無評價資料（—）。');
      return;
    }
    var dates = rows.map(function (r) { return r[0]; }), p = pal();
    var bands = function (vals) {
      var s = sortNum(vals);
      return s.length ? [0.1, 0.25, 0.5, 0.75, 0.9].map(function (q) { return quantile(s, q); }) : null;
    };
    var qPE = bands(per), qPB = bands(pbr);
    var mkSeries = function (name, data, q, idx, color) {
      var s = { name: name, type: 'line', xAxisIndex: idx, yAxisIndex: idx, data: data.map(function (v) { return r2(v); }),
        symbol: 'none', lineStyle: { color: color, width: 1.6 }, itemStyle: { color: color } };
      if (q) {
        var cols = [[p.down, 0.16], [p.down, 0.07], [p.up, 0.07], [p.up, 0.16]];
        s.markArea = { silent: true, data: [0, 1, 2, 3].map(function (i) {
          return [{ yAxis: q[i], itemStyle: { color: cols[i][0], opacity: cols[i][1] } }, { yAxis: q[i + 1] }];
        }) };
        s.markLine = { symbol: 'none', silent: true, lineStyle: { color: p.sub, type: 'dashed', width: 0.8, opacity: 0.7 },
          label: { show: true, position: 'insideStartTop', color: p.sub, fontSize: 9, formatter: function (x) { return x.name; } },
          data: ['P10', 'P25', 'P50', 'P75', 'P90'].map(function (nmm, i) { return { name: nmm, yAxis: +q[i].toFixed(2) }; }) };
      }
      return s;
    };
    var c = mk(id);
    if (c) {
      c.setOption(merge(A.baseOpt(p), {
        tooltip: tip(p, { trigger: 'axis' }),
        axisPointer: { link: [{ xAxisIndex: 'all' }] },
        grid: [{ left: 50, right: 16, top: 16, height: '36%' }, { left: 50, right: 16, top: '56%', height: '34%' }],
        xAxis: [ax(p, { type: 'category', data: dates, boundaryGap: false, axisLabel: { show: false }, splitLine: { show: false } }),
          ax(p, { type: 'category', gridIndex: 1, data: dates, boundaryGap: false, splitLine: { show: false },
            axisLabel: { color: p.sub, fontSize: 10, formatter: function (v) { return v.slice(0, 7); } } })],
        yAxis: [ax(p, { type: 'value', scale: true, name: '本益比', nameTextStyle: { color: p.sub }, splitNumber: 3 }),
          ax(p, { type: 'value', scale: true, gridIndex: 1, name: '淨值比', nameTextStyle: { color: p.sub }, splitNumber: 3 })],
        dataZoom: [{ type: 'inside', xAxisIndex: [0, 1] }],
        series: [mkSeries('本益比', per, qPE, 0, p.accent), mkSeries('淨值比', pbr, qPB, 1, p.primary2)]
      }), true);
    }
    var lastOf = function (a) { for (var i = a.length - 1; i >= 0; i--) if (isNum(a[i])) return a[i]; return null; };
    var pe = lastOf(per), pb = lastOf(pbr), prPE = pctRank(per, pe), prPB = pctRank(pbr, pb);
    var tag = function (pr) { return isNum(pr) ? '<span class="b2-tag ' + posClass(pr) + '">' + posLabel(pr) + '</span>' : DASH; };
    setH('b2-per-foot', '近 5 年｜本益比 <b>' + (isNum(pe) ? fmt(pe, 1) + ' 倍' : DASH) + '</b>（歷史百分位 ' + (isNum(prPE) ? fmt(prPE, 0) + '%' : DASH) +
      '，' + tag(prPE) + '）｜淨值比 <b>' + (isNum(pb) ? fmt(pb, 2) + ' 倍' : DASH) + '</b>（百分位 ' + (isNum(prPB) ? fmt(prPB, 0) + '%' : DASH) +
      '，' + tag(prPB) + '）<br><span class="b2-muted-text">色帶由下而上為 10／25／50／75／90 百分位；位階' + RULE + '</span>');
  }

  function fundDiv(rows, priceBars, sr) {
    var id = 'chart-b2-div';
    rows = rows || [];
    var agg = {};
    rows.forEach(function (r) {
      var y = (r[1] || r[0] || '').slice(0, 4);
      if (!/^\d{4}$/.test(y)) return;
      var a = agg[y] || (agg[y] = { cash: 0, stock: 0 });
      a.cash += isNum(r[2]) ? r[2] : 0; a.stock += isNum(r[3]) ? r[3] : 0;
    });
    var years = Object.keys(agg).sort().filter(function (y) { return agg[y].cash > 0 || agg[y].stock > 0; }).slice(-10);
    if (!years.length) { empty(id, '查無股利資料（—）'); setH('b2-div-foot', '近 10 年查無配發紀錄（—）。'); return; }
    var yAvg = {}, cnt = {};
    (priceBars || []).forEach(function (b) {
      var y = b.date.slice(0, 4);
      yAvg[y] = (yAvg[y] || 0) + b.close; cnt[y] = (cnt[y] || 0) + 1;
    });
    Object.keys(yAvg).forEach(function (y) { yAvg[y] = yAvg[y] / cnt[y]; });
    var close = sr.k.close, nowY = A.refDate().slice(0, 4);
    var yld = years.map(function (y) {
      var base = isNum(yAvg[y]) && cnt[y] >= 20 ? yAvg[y] : (y === nowY ? close : null);
      return isNum(base) && base > 0 ? agg[y].cash / base * 100 : null;
    });
    var p = pal(), c = mk(id);
    if (c) {
      c.setOption(merge(A.baseOpt(p), {
        legend: legend(p, ['現金股利', '股票股利', '平均殖利率%']),
        tooltip: tip(p, { trigger: 'axis', valueFormatter: function (v) { return isNum(v) ? fmt(v, 2) : DASH; } }),
        grid: { left: 46, right: 46, top: 30, bottom: 26 },
        xAxis: ax(p, { type: 'category', data: years, splitLine: { show: false } }),
        yAxis: [ax(p, { type: 'value', name: '元', nameTextStyle: { color: p.sub } }),
          ax(p, { type: 'value', name: '%', nameTextStyle: { color: p.sub }, splitLine: { show: false } })],
        series: [
          { name: '現金股利', type: 'bar', stack: 'div', data: years.map(function (y) { return +agg[y].cash.toFixed(4); }),
            itemStyle: { color: p.accent }, barMaxWidth: 34 },
          { name: '股票股利', type: 'bar', stack: 'div', data: years.map(function (y) { return +agg[y].stock.toFixed(4); }),
            itemStyle: { color: p.purple }, barMaxWidth: 34 },
          { name: '平均殖利率%', type: 'line', yAxisIndex: 1, data: yld.map(function (v) { return r2(v); }), symbolSize: 6,
            lineStyle: { color: p.up, width: 2 }, itemStyle: { color: p.up } }
        ]
      }), true);
    }
    var ly = years[years.length - 1], ref = A.refDate(), from = A.addDays(ref, -365), t12 = 0;
    rows.forEach(function (r) { var d = r[1] || r[0]; if (d && d > from && d <= ref && isNum(r[2])) t12 += r[2]; });
    var curY = isNum(close) && close > 0 && t12 > 0 ? t12 / close * 100 : null;
    var streak = 0;
    for (var y = +ly; agg[String(y)] && agg[String(y)].cash > 0; y--) streak++;
    setH('b2-div-foot', '最近 <b>' + ly + '</b> 年度：現金 <b>' + fmt(agg[ly].cash, 2) + '</b> 元、股票 <b>' + fmt(agg[ly].stock, 2) +
      '</b> 元｜目前殖利率 <b>' + (isNum(curY) ? fmt(curY, 2) + '%' : DASH) + '</b>（近 12 個月現金股利 ÷ 收盤）｜連續配發現金 <b>' + streak +
      '</b> 年' + (streak >= years.length ? '（資料涵蓋範圍內皆有配發）' : '') +
      '<br><span class="b2-muted-text">年度依除息日所在年份彙總；殖利率為該年平均收盤價計算，缺價格的年度顯示 —</span>');
  }

  function fundForeign(rows, sr) {
    var id = 'chart-b2-foreign';
    rows = (rows || []).filter(function (r) { return r && r[0] && isNum(r[1]); });
    if (!rows.length) { empty(id, '查無外資持股資料（—）'); setH('b2-foreign-foot', '查無外資持股資料（—）。'); return; }
    var cm = closeMap(sr.bars), p = pal(), dates = rows.map(function (r) { return r[0]; });
    var c = mk(id);
    if (c) {
      c.setOption(merge(A.baseOpt(p), {
        legend: legend(p, ['外資持股比率%', '收盤價']),
        tooltip: tip(p, { trigger: 'axis' }),
        grid: { left: 48, right: 56, top: 30, bottom: 26 },
        xAxis: ax(p, { type: 'category', data: dates, boundaryGap: false, splitLine: { show: false } }),
        yAxis: [ax(p, { type: 'value', scale: true, name: '%', nameTextStyle: { color: p.sub } }),
          ax(p, { type: 'value', scale: true, splitLine: { show: false } })],
        series: [
          { name: '外資持股比率%', type: 'line', data: rows.map(function (r) { return r[1]; }), symbol: 'none',
            lineStyle: { color: p.primary2, width: 1.8 }, itemStyle: { color: p.primary2 }, areaStyle: { color: p.primary2, opacity: 0.1 } },
          { name: '收盤價', type: 'line', yAxisIndex: 1, data: dates.map(function (d) { return isNum(cm[d]) ? cm[d] : '-'; }), connectNulls: true,
            symbol: 'none', lineStyle: { color: p.accent, width: 1.4 }, itemStyle: { color: p.accent } }
        ]
      }), true);
    }
    var L = rows[rows.length - 1], P20 = rows.length > 20 ? rows[rows.length - 21] : null, F = rows[0];
    var d20 = P20 ? L[1] - P20[1] : null, d1y = rows.length > 1 ? L[1] - F[1] : null;
    setH('b2-foreign-foot', '目前外資持股 <b>' + fmt(L[1], 2) + '%</b>｜近 20 日 ' + spanDir(d20, fmtSigned(d20, 2)) + ' 個百分點｜近一年 ' +
      spanDir(d1y, fmtSigned(d1y, 2)) + ' 個百分點｜尚可投資比率 <b>' + (isNum(L[2]) ? fmt(L[2], 2) + '%' : DASH) + '</b>' +
      '<br><span class="b2-muted-text">資料日 ' + esc(L[0]) + '；' + RULE + '</span>');
  }

  /* ================================================================
   * VIEW: 財報估值
   * ================================================================ */
  var VAL = { rows: null };
  function qLabel(d) { var m = +d.slice(5, 7); return d.slice(0, 4) + 'Q' + Math.ceil(m / 3); }
  function renderVal() {
    var V = 'valuation';
    if (!seriesReady(V)) return;
    var t = S.ticker, k = tok(V), etf = isEtf(t);
    status(V, '<b>' + esc(t + ' ' + nm(t)) + '</b>｜季度財報、三率、EPS 與 ROE｜資料來源 FinMind 公開財報｜' + RULE);
    VAL.rows = null;
    if (etf) { valEmpty('ETF 無季度財報，請改看基本面或存股配息'); return; }
    setH('b2-val-kpis', '<div class="b2-empty" style="grid-column:1/-1">載入季度財報中…</div>');
    empty('chart-b2-fin-eps', '載入中…'); empty('chart-b2-fin-margin', '載入中…');
    Promise.all([fmSafe('fin', t), fmSafe('bal', t), fmSafe('per', t)]).then(function (res) {
      if (!alive(V, t, k)) return;
      var fin = res[0] || [];
      if (!fin.length) { valEmpty(res[0] ? '查無季度財報資料（—）' : '季度財報暫時無法取得（—），請稍後再試'); return; }
      valDraw(fin, res[1] || [], res[2] || []);
    });
  }
  function valEmpty(msg) {
    setH('b2-val-kpis', '<div class="b2-empty" style="grid-column:1/-1">' + esc(msg) + '</div>');
    empty('chart-b2-fin-eps', msg); empty('chart-b2-fin-margin', msg);
    setH('b2-fin-eps-foot', DASH); setH('b2-fin-margin-foot', DASH);
    setH('b2-val-tbody', '<tr><td colspan="7" class="empty-cell">' + esc(msg) + '</td></tr>');
  }
  function valDraw(fin, bal, per) {
    var eqMap = {};
    bal.forEach(function (r) { eqMap[r[0]] = isNum(r[1]) ? r[1] : r[2]; });
    var rows = fin.map(function (r) {
      var rev = r[1], niP = isNum(r[5]) ? r[5] : r[4], eq = eqMap[r[0]];
      var ratio = function (x) { return isNum(x) && isNum(rev) && rev !== 0 ? x / rev * 100 : null; };
      return { d: r[0], q: qLabel(r[0]), rev: rev, gm: ratio(r[2]), om: ratio(r[3]), nm: ratio(r[4]), eps: r[6], niP: niP, eq: eq,
        roe: isNum(niP) && isNum(eq) && eq > 0 ? niP * 4 / eq * 100 : null };
    }).slice(-16);
    VAL.rows = rows;
    var L = rows[rows.length - 1], last4 = rows.slice(-4);
    var eps4 = last4.length === 4 && last4.every(function (r) { return isNum(r.eps); }) ? sum(last4.map(function (r) { return r.eps; })) : null;
    var ni4 = last4.length === 4 && last4.every(function (r) { return isNum(r.niP); }) ? sum(last4.map(function (r) { return r.niP; })) : null;
    var eqBase = rows.length >= 5 && isNum(rows[rows.length - 5].eq) && isNum(L.eq) ? (L.eq + rows[rows.length - 5].eq) / 2 : L.eq;
    var roe4 = isNum(ni4) && isNum(eqBase) && eqBase > 0 ? ni4 / eqBase * 100 : null;
    var peArr = per.map(function (r) { return r[1] > 0 ? r[1] : null; });
    var peNow = null;
    for (var i = peArr.length - 1; i >= 0; i--) if (isNum(peArr[i])) { peNow = peArr[i]; break; }
    var prPE = pctRank(peArr, peNow);
    var kpi = function (label, val, note, cls) {
      return '<div class="b2-kpi"><div class="b2-kpi-label">' + label + '</div><div class="b2-kpi-val ' + (cls || '') + '">' + val +
        '</div><div class="b2-kpi-note">' + (note || '&nbsp;') + '</div></div>';
    };
    setH('b2-val-kpis',
      kpi('近四季合計 EPS', isNum(eps4) ? fmt(eps4, 2) + ' 元' : DASH, last4.length ? last4[0].q + '～' + L.q : '', dirClass(eps4)) +
      kpi('最新季毛利率', isNum(L.gm) ? fmt(L.gm, 2) + '%' : DASH, L.q) +
      kpi('最新季營益率', isNum(L.om) ? fmt(L.om, 2) + '%' : DASH, L.q, dirClass(L.om)) +
      kpi('最新季淨利率', isNum(L.nm) ? fmt(L.nm, 2) + '%' : DASH, L.q, dirClass(L.nm)) +
      kpi('近四季 ROE', isNum(roe4) ? fmt(roe4, 2) + '%' : DASH, '稅後淨利 ÷ 股東權益', dirClass(roe4)) +
      kpi('本益比歷史百分位', isNum(prPE) ? fmt(prPE, 0) + '%' : DASH, isNum(peNow) ? '目前 ' + fmt(peNow, 1) + ' 倍・' + posLabel(prPE) : '近 5 年'));
    var p = pal(), cats = rows.map(function (r) { return r.q; });
    var c1 = mk('chart-b2-fin-eps');
    if (c1) {
      c1.setOption(merge(A.baseOpt(p), {
        legend: legend(p, ['單季營收(億)', '單季EPS(元)']),
        tooltip: tip(p, { trigger: 'axis', valueFormatter: function (v) { return isNum(v) ? fmt(v, 2) : DASH; } }),
        grid: { left: 54, right: 46, top: 30, bottom: 30 },
        xAxis: ax(p, { type: 'category', data: cats, splitLine: { show: false }, axisLabel: { color: p.sub, fontSize: 10 } }),
        yAxis: [ax(p, { type: 'value', name: '億元', nameTextStyle: { color: p.sub } }),
          ax(p, { type: 'value', name: '元', nameTextStyle: { color: p.sub }, splitLine: { show: false } })],
        series: [
          { name: '單季營收(億)', type: 'bar', data: rows.map(function (r) { return isNum(r.rev) ? +(r.rev / 1e8).toFixed(2) : '-'; }),
            itemStyle: { color: p.primary, opacity: 0.85 }, barMaxWidth: 28 },
          { name: '單季EPS(元)', type: 'line', yAxisIndex: 1, data: rows.map(function (r) { return r2(r.eps); }), symbolSize: 6,
            lineStyle: { color: p.accent, width: 2 }, itemStyle: { color: p.accent } }
        ]
      }), true);
    }
    var c2 = mk('chart-b2-fin-margin');
    if (c2) {
      var ln = function (name, key, color, dash) {
        return { name: name, type: 'line', data: rows.map(function (r) { return r2(r[key]); }), symbolSize: 4,
          lineStyle: { color: color, width: 1.8, type: dash ? 'dashed' : 'solid' }, itemStyle: { color: color } };
      };
      c2.setOption(merge(A.baseOpt(p), {
        legend: legend(p, ['毛利率%', '營益率%', '淨利率%', '年化ROE%']),
        tooltip: tip(p, { trigger: 'axis', valueFormatter: function (v) { return isNum(v) ? fmt(v, 2) + '%' : DASH; } }),
        grid: { left: 46, right: 16, top: 30, bottom: 30 },
        xAxis: ax(p, { type: 'category', data: cats, splitLine: { show: false }, axisLabel: { color: p.sub, fontSize: 10 } }),
        yAxis: ax(p, { type: 'value', scale: true, axisLabel: { color: p.sub, formatter: '{value}%' } }),
        series: [ln('毛利率%', 'gm', p.accent), ln('營益率%', 'om', p.accent2), ln('淨利率%', 'nm', p.primary2), ln('年化ROE%', 'roe', p.up, true)]
      }), true);
    }
    setH('b2-fin-eps-foot', '最新 <b>' + L.q + '</b>：營收 <b>' + (isNum(L.rev) ? fmt(L.rev / 1e8, 2) + ' 億' : DASH) + '</b>｜EPS ' +
      spanDir(L.eps, isNum(L.eps) ? fmt(L.eps, 2) + ' 元' : DASH) + '｜近四季 EPS ' + spanDir(eps4, isNum(eps4) ? fmt(eps4, 2) + ' 元' : DASH));
    setH('b2-fin-margin-foot', L.q + '｜毛利率 <b>' + (isNum(L.gm) ? fmt(L.gm, 2) + '%' : DASH) + '</b>｜營益率 <b>' +
      (isNum(L.om) ? fmt(L.om, 2) + '%' : DASH) + '</b>｜淨利率 <b>' + (isNum(L.nm) ? fmt(L.nm, 2) + '%' : DASH) + '</b>｜年化 ROE <b>' +
      (isNum(L.roe) ? fmt(L.roe, 2) + '%' : DASH) + '</b>');
    var pc = function (v) { return '<td class="num ' + dirClass(v) + '">' + (isNum(v) ? fmt(v, 2) : DASH) + '</td>'; };
    setH('b2-val-tbody', rows.slice().reverse().map(function (r) {
      return '<tr><td>' + r.q + '</td><td class="num">' + (isNum(r.rev) ? fmt(r.rev / 1e8, 2) : DASH) + '</td><td class="num">' +
        (isNum(r.gm) ? fmt(r.gm, 2) : DASH) + '</td>' + pc(r.om) + pc(r.nm) + pc(r.eps) + pc(r.roe) + '</tr>';
    }).join(''));
  }

  /* ================================================================
   * VIEW: 產業星鏈
   * ================================================================ */
  var STAR = { period: 'd20', key: null, data: null, busy: false };
  var PERIOD_LABEL = { d1: '今日', d20: '20日', d60: '60日' };
  function starPeers(t) {
    var it = S.allMap[t];
    if (!it || !it.ind) return null;
    var all = S.allItems.filter(function (x) { return x.ind === it.ind; });
    var peers = all.filter(function (x) { return isNum(x.val); }).sort(function (a, b) { return b.val - a.val; });
    var top = peers.slice(0, 16);
    if (!top.some(function (x) { return x.t === t; })) top = top.slice(0, 15).concat([it]);
    return { ind: it.ind, total: all.length, list: top };
  }
  function loadBarsFor(t) {
    if (t === S.ticker && S.series && S.series.ticker === t && S.series.bars.length) return Promise.resolve(S.series.bars);
    var st = A.localStock(t);
    if (st && st.kline && st.kline.length >= 61) return Promise.resolve(A.barsFromLocal(st));
    return A.fmPrice(t, ago(100)).catch(function () { return []; });
  }
  function renderStar() {
    var V = 'starlink';
    if (!seriesReady(V)) return;
    var t = S.ticker, info = starPeers(t);
    if (!info) {
      status(V, '<b>' + esc(t + ' ' + nm(t)) + '</b>｜查無產業分類（—）');
      empty('chart-b2-starlink', '查無此檔的產業分類（—）');
      setH('b2-star-side', '<p class="b2-muted-text">全市場快照沒有此檔的產業分類，無法建立同業星鏈。</p>');
      setH('b2-star-title', DASH);
      return;
    }
    var key = info.ind + '|' + t + '|' + info.list.map(function (x) { return x.t; }).join(',');
    if (STAR.data && STAR.key === key) { starDraw(); return; }
    var k = tok(V);
    status(V, '<b>' + esc(t + ' ' + nm(t)) + '</b>｜' + esc(info.ind) + '｜載入 ' + info.list.length + ' 檔同業日 K 中（每批 5 檔）…');
    empty('chart-b2-starlink', '載入同業日 K 中…');
    setH('b2-star-side', '<div class="placeholder-muted">計算相關係數中…</div>');
    var codes = info.list.map(function (x) { return x.t; }), out = {};
    var batches = [];
    for (var i = 0; i < codes.length; i += 5) batches.push(codes.slice(i, i + 5));
    batches.reduce(function (prom, batch) {
      return prom.then(function () {
        return Promise.all(batch.map(function (c) { return loadBarsFor(c).then(function (b) { out[c] = b || []; }); }));
      });
    }, Promise.resolve()).then(function () {
      if (TOK[V] !== k || S.ticker !== t) return;
      STAR.key = key;
      STAR.data = starCompute(t, info, out);
      if (S.view === V) starDraw();
    });
  }
  function starCompute(t, info, barsBy) {
    var retMap = function (bars) {
      var m = {};
      for (var i = 1; i < bars.length; i++) if (bars[i - 1].close > 0) m[bars[i].date] = bars[i].close / bars[i - 1].close - 1;
      return m;
    };
    var cb = (barsBy[t] || []).slice(-61), cDates = cb.slice(1).map(function (b) { return b.date; }), cRet = retMap(cb);
    var rows = info.list.map(function (it) {
      var bars = barsBy[it.t] || [], cl = bars.map(function (b) { return b.close; }), n = cl.length, last = cl[n - 1];
      var d1 = isNum(it.pct) ? it.pct : (n > 1 ? (last / cl[n - 2] - 1) * 100 : null);
      var d20 = n > 20 && cl[n - 21] > 0 ? (last / cl[n - 21] - 1) * 100 : null;
      var d60 = n > 60 && cl[n - 61] > 0 ? (last / cl[n - 61] - 1) * 100 : null;
      var corr = null;
      if (it.t === t) corr = 1;
      else if (n > 20) {
        var rm = retMap(bars.slice(-80)), xa = [], xb = [];
        cDates.forEach(function (d) { if (isNum(cRet[d]) && isNum(rm[d])) { xa.push(cRet[d]); xb.push(rm[d]); } });
        corr = xa.length >= 20 ? pearson(xa, xb) : null;
      }
      return { t: it.t, n: it.n, val: it.val, d1: d1, d20: d20, d60: d60, corr: corr, bars: n };
    });
    return { ind: info.ind, total: info.total, rows: rows, center: t };
  }
  function starDraw() {
    var D = STAR.data, V = 'starlink';
    if (!D || D.center !== S.ticker) return;
    var p = pal(), key = STAR.period, pl = PERIOD_LABEL[key];
    var center = D.rows.filter(function (r) { return r.t === D.center; })[0];
    var peers = D.rows.filter(function (r) { return r.t !== D.center; });
    var maxVal = Math.max.apply(null, D.rows.map(function (r) { return isNum(r.val) ? r.val : 0; })) || 1;
    var R = 100, nodes = [], links = [];
    var cName = center.t + ' ' + center.n;
    nodes.push({ name: cName, t: center.t, x: 0, y: 0, symbolSize: 58, value: center[key],
      itemStyle: { color: dcol(p, center[key]), borderColor: p.accent, borderWidth: 5, shadowBlur: 30, shadowColor: p.accent },
      label: { show: true, position: 'bottom', distance: 8, color: p.accent, fontWeight: 'bold', fontSize: 13,
        formatter: cName + '\n' + fmtPct(center[key], 1) } });
    peers.forEach(function (r, i) {
      var ang = -Math.PI / 2 + i * 2 * Math.PI / Math.max(1, peers.length);
      var cc = isNum(r.corr) ? r.corr : 0;
      var dist = R * (1 - 0.55 * clamp(cc, -0.3, 0.95));
      var nmL = r.n;
      nodes.push({ name: r.t + ' ' + r.n, t: r.t, x: Math.cos(ang) * dist, y: Math.sin(ang) * dist, value: r[key],
        symbolSize: 12 + 30 * Math.sqrt((isNum(r.val) ? r.val : 0) / maxVal),
        itemStyle: { color: dcol(p, r[key]), shadowBlur: 10, shadowColor: dcol(p, r[key]) },
        label: { show: true, position: 'bottom', color: p.text, fontSize: 11,
          formatter: nmL + '\n{v|' + fmtPct(r[key], 1) + '}',
          rich: { v: { color: dcol(p, r[key]), fontSize: 11, fontWeight: 'bold' } } } });
      links.push({ source: cName, target: r.t + ' ' + r.n,
        lineStyle: { width: isNum(r.corr) && r.corr > 0 ? 0.8 + r.corr * 5 : 1, type: isNum(r.corr) && r.corr < 0 ? 'dashed' : 'solid',
          color: isNum(r.corr) && r.corr < 0 ? p.warn : p.primary2, opacity: 0.65, curveness: 0 } });
    });
    [[R * 0.9, 0], [-R * 0.9, 0], [0, R * 0.9], [0, -R * 0.9]].forEach(function (xy, i) {
      nodes.push({ name: '__a' + i, x: xy[0], y: xy[1], symbolSize: 0, label: { show: false }, itemStyle: { opacity: 0 }, silent: true });
    });
    var c = mk('chart-b2-starlink');
    if (c) {
      c.setOption(merge(A.baseOpt(p), {
        tooltip: tip(p, { trigger: 'item', formatter: function (x) {
          if (x.dataType !== 'node' || !x.data.t) return '';
          var r = D.rows.filter(function (z) { return z.t === x.data.t; })[0];
          if (!r) return '';
          return '<b>' + esc(r.t + ' ' + r.n) + '</b><br>今日 ' + fmtPct(r.d1) + '　20日 ' + fmtPct(r.d20) + '　60日 ' + fmtPct(r.d60) +
            '<br>成交值 ' + fmt(r.val, 2) + ' 億<br>與中心相關 ' + (r.t === D.center ? '（中心）' : fmt(r.corr, 2)) +
            (r.t === D.center ? '' : '<br><span style="opacity:.7">點擊可切換分析此股</span>');
        } }),
        series: [{ type: 'graph', layout: 'none', roam: false, data: nodes, links: links, cursor: 'pointer',
          emphasis: { focus: 'adjacency', lineStyle: { width: 4 } }, labelLayout: { hideOverlap: true },
          left: 30, right: 30, top: 24, bottom: 40 }]
      }), true);
      c.off('click');
      c.on('click', function (x) {
        if (x.dataType === 'node' && x.data && x.data.t && x.data.t !== S.ticker) A.loadTicker(x.data.t, { switchView: false });
      });
    }
    setH('b2-star-title', '<b>✦ ' + esc(D.ind) + '</b>　同業共 ' + D.total + ' 檔，依成交值取 ' + D.rows.length + ' 檔｜顏色：' + pl + '漲跌');
    // 右側面板
    var vals = D.rows.map(function (r) { return r[key]; }).filter(isNum);
    var sorted = D.rows.filter(function (r) { return isNum(r[key]); }).sort(function (a, b) { return b[key] - a[key]; });
    var rank = sorted.map(function (r) { return r.t; }).indexOf(center.t);
    var med = median(vals), diff = isNum(center[key]) && isNum(med) ? center[key] - med : null;
    var pcs = peers.map(function (r) { return r.corr; }).filter(isNum), avgC = mean(pcs);
    var top3 = peers.filter(function (r) { return isNum(r.corr); }).sort(function (a, b) { return b.corr - a.corr; }).slice(0, 3);
    var row = function (a, b) { return '<div class="b2-side-row"><span>' + a + '</span><span>' + b + '</span></div>'; };
    var cell = function (v, d) { return '<td class="num ' + dirClass(v) + '">' + fmtPct(v, d == null ? 1 : d) + '</td>'; };
    setH('b2-star-side',
      '<div><span class="b2-tag is-warn">' + esc(D.ind) + '</span></div>' +
      row(pl + '漲跌', spanDir(center[key], fmtPct(center[key])) + (rank >= 0 ? '（排名 ' + (rank + 1) + '/' + sorted.length + '）' : '')) +
      row('產業中位數', spanDir(med, fmtPct(med))) +
      row('相對強弱', isNum(diff) ? '<span class="b2-tag ' + (diff >= 0 ? 'is-up' : 'is-down') + '">' + (diff >= 0 ? '領漲產業' : '落後產業') +
        '</span> ' + fmt(Math.abs(diff), 2) + ' 個百分點' : DASH) +
      row('與同業平均相關', isNum(avgC) ? fmt(avgC, 2) + '（' + corrLabel(avgC) + '）' : DASH) +
      row('最同步個股', top3.length ? top3.map(function (r) { return esc(r.n) + '(' + fmt(r.corr, 2) + ')'; }).join('、') : DASH) +
      '<div class="table-wrap"><table class="data-table data-table-compact"><thead><tr><th>個股</th><th class="num">今日</th>' +
      '<th class="num">20日</th><th class="num">60日</th><th class="num">相關</th></tr></thead><tbody id="b2-star-tbody">' +
      sorted.concat(D.rows.filter(function (r) { return !isNum(r[key]); })).map(function (r) {
        return '<tr data-ticker="' + esc(r.t) + '"' + (r.t === D.center ? ' class="is-selected"' : '') + '><td>' + esc(r.t + ' ' + r.n) + '</td>' +
          cell(r.d1) + cell(r.d20) + cell(r.d60) + '<td class="num">' + (r.t === D.center ? '中心' : fmt(r.corr, 2)) + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="b2-muted-text">相關係數＝近 60 日每日報酬的皮爾森相關；' + RULE + '</p>');
    status(V, '<b>' + esc(center.t + ' ' + center.n) + '</b>｜' + esc(D.ind) + '｜' + pl + '漲跌 ' + spanDir(center[key], fmtPct(center[key])) +
      '，產業中位數 ' + fmtPct(med) + '｜點任一節點可切換分析｜' + RULE);
  }

  /* ================================================================
   * VIEW: 產業比較
   * ================================================================ */
  var SEC = { sort: 'avg_pct', tKey: 'avg_pct', tDir: -1, sel: null };
  var SEC_LABEL = { avg_pct: '今日平均漲跌(%)', total_val_b: '總成交值(億)', up_ratio: '上漲家數比(%)', median_pe: '中位本益比', median_yield: '中位殖利率(%)' };
  function secRows() {
    var sm = S.data && S.data.sectors && S.data.sectors.summary;
    return (sm || []).map(function (r) {
      var o = merge(r, {});
      o.up_ratio = r.count > 0 && isNum(r.up_count) ? r.up_count / r.count * 100 : null;
      return o;
    });
  }
  function renderSec() {
    var V = 'sector-cmp', rows = secRows();
    var date = (S.data && S.data.sectors && S.data.sectors.date) || A.refDate();
    setH('b2-sec-date', '資料日 ' + esc(date) + '｜共 ' + rows.length + ' 個產業');
    if (!rows.length) {
      status(V, '產業彙總資料暫不可用（—）');
      empty('chart-b2-sector-bar', '產業彙總資料暫不可用（—）');
      setH('b2-sec-tbody', '<tr><td colspan="9" class="empty-cell">—</td></tr>');
      return;
    }
    var key = SEC.sort, p = pal();
    var valid = rows.filter(function (r) { return isNum(r[key]); }).sort(function (a, b) { return b[key] - a[key]; });
    var pick = valid.length > 20 ? valid.slice(0, 10).concat(valid.slice(-10)) : valid;
    var c = mk('chart-b2-sector-bar');
    if (c) {
      var d = key === 'total_val_b' ? 1 : 2;
      c.setOption(merge(A.baseOpt(p), {
        tooltip: tip(p, { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: function (ps) {
          var r = pick[ps[0].dataIndex];
          return '<b>' + esc(r.industry) + '</b>（' + r.count + ' 檔）<br>平均漲跌 ' + fmtPct(r.avg_pct) + '<br>上漲 ' + r.up_count + '／下跌 ' +
            r.down_count + '／平盤 ' + r.flat_count + '<br>成交值 ' + fmt(r.total_val_b, 1) + ' 億<br>中位本益比 ' + fmt(r.median_pe, 2) +
            '｜中位殖利率 ' + (isNum(r.median_yield) ? fmt(r.median_yield, 2) + '%' : DASH);
        } }),
        grid: { left: 96, right: 60, top: 20, bottom: 24 },
        xAxis: ax(p, { type: 'value', name: SEC_LABEL[key], nameLocation: 'middle', nameGap: 20, nameTextStyle: { color: p.sub, fontSize: 11 } }),
        yAxis: ax(p, { type: 'category', inverse: true, data: pick.map(function (r) { return r.industry; }), splitLine: { show: false },
          axisLabel: { color: p.text, fontSize: 11 } }),
        series: [{ type: 'bar', barWidth: '62%', data: pick.map(function (r, i) {
          var col = key === 'avg_pct' ? dcol(p, r[key]) : (valid.length > 20 ? (i < 10 ? p.up : p.down) : (i < pick.length / 2 ? p.up : p.down));
          return { value: +r[key].toFixed(d), itemStyle: { color: col, borderRadius: 3 } };
        }), label: { show: true, position: 'right', color: p.sub, fontSize: 10,
          formatter: function (x) { return key === 'avg_pct' ? fmtPct(x.value) : fmt(x.value, d); } } }]
      }), true);
      c.off('click');
      c.on('click', function (x) { var r = pick[x.dataIndex]; if (r) { SEC.sel = r.industry; secTable(); secChips(); } });
    }
    secTable();
    secChips();
    var best = valid[0], worst = valid[valid.length - 1];
    status(V, '依「' + SEC_LABEL[key] + '」排序｜最強 <b>' + esc(best ? best.industry : DASH) + '</b>、最弱 <b>' + esc(worst ? worst.industry : DASH) +
      '</b>｜資料日 ' + esc(date) + '｜' + RULE);
  }
  function secTable() {
    var rows = secRows(), k = SEC.tKey, dir = SEC.tDir;
    rows.sort(function (a, b) {
      if (k === 'industry') return String(a.industry).localeCompare(String(b.industry), 'zh-Hant') * dir;
      var x = a[k], y = b[k];
      if (!isNum(x) && !isNum(y)) return 0;
      if (!isNum(x)) return 1;
      if (!isNum(y)) return -1;
      return (x - y) * dir;
    });
    qsa('#b2-sec-table th[data-sec-sort]').forEach(function (th) {
      var on = th.getAttribute('data-sec-sort') === k;
      th.classList.toggle('is-sorted', on);
      th.setAttribute('aria-sort', on ? (dir > 0 ? 'ascending' : 'descending') : 'none');
    });
    setH('b2-sec-tbody', rows.map(function (r) {
      return '<tr data-ind="' + esc(r.industry) + '"' + (r.industry === SEC.sel ? ' class="is-selected"' : '') + '><td>' + esc(r.industry) +
        '</td><td class="num">' + fmtInt(r.count) + '</td><td class="num ' + dirClass(r.avg_pct) + '">' + fmtPct(r.avg_pct) +
        '</td><td class="num ' + dirClass(r.median_pct) + '">' + fmtPct(r.median_pct) + '</td><td class="num"><span class="is-up">' +
        fmtInt(r.up_count) + '</span>／<span class="is-down">' + fmtInt(r.down_count) + '</span>／' + fmtInt(r.flat_count) +
        '</td><td class="num">' + (isNum(r.up_ratio) ? fmt(r.up_ratio, 0) + '%' : DASH) + '</td><td class="num">' + fmt(r.total_val_b, 1) +
        '</td><td class="num">' + fmt(r.median_pe, 2) + '</td><td class="num">' + (isNum(r.median_yield) ? fmt(r.median_yield, 2) + '%' : DASH) + '</td></tr>';
    }).join('') || '<tr><td colspan="9" class="empty-cell">—</td></tr>');
  }
  function secChips() {
    var r = secRows().filter(function (x) { return x.industry === SEC.sel; })[0];
    if (!r) { setH('b2-sec-chips', '<span class="b2-muted-text">點下方任一產業，查看代表個股</span>'); return; }
    setH('b2-sec-chips', '<b>' + esc(r.industry) + '</b><span class="b2-muted-text">成交值前 6 名：</span>' +
      (r.top_stocks || []).map(function (s) {
        return '<button type="button" class="b2-chip" data-ticker="' + esc(s.t) + '">' + esc(s.t + ' ' + s.n) + ' <span class="' + dirClass(s.pct) + '">' +
          fmtPct(s.pct) + '</span></button>';
      }).join('') || DASH);
  }
  function secCSV() {
    var rows = secRows();
    if (!rows.length) return false;
    A.downloadCSV('產業比較_' + A.refDate() + '.csv', ['產業', '家數', '平均漲跌%', '中位漲跌%', '上漲', '下跌', '平盤', '上漲比%', '成交值(億)', '中位本益比', '中位殖利率%'],
      rows.map(function (r) {
        return [r.industry, r.count, r.avg_pct, r.median_pct, r.up_count, r.down_count, r.flat_count,
          isNum(r.up_ratio) ? r.up_ratio.toFixed(1) : '', r.total_val_b, r.median_pe, r.median_yield];
      }));
  }

  /* ================================================================
   * VIEW: 資金泡泡圖
   * ================================================================ */
  var BUB = { key: 'total', idx: null, sel: null, q: '', timer: null, speed: 1, tab: 'detail', fresh: true };
  var QUAD = {
    up: { name: '漲潮', desc: '加速流入', cls: 'q-up' }, rot: { name: '輪動', desc: '流入但放緩', cls: 'q-rot' },
    wait: { name: 'AI中性・盤整觀察', desc: '流出但放緩', cls: 'q-wait' }, down: { name: '退潮', desc: '加速流出', cls: 'q-down' }
  };
  function bubData() {
    var sc = S.data && S.data.sectors;
    if (!sc || !Array.isArray(sc.flow) || !Array.isArray(sc.flow_dates) || !sc.flow_dates.length) return null;
    return { dates: sc.flow_dates, flow: sc.flow };
  }
  function tr(v) { return v >= 0 ? Math.sqrt(v) : -Math.sqrt(-v); }
  function untr(v) { return v >= 0 ? v * v : -v * v; }
  function bubPoint(f, idx, dates) {
    var byD = f._byD;
    if (!byD) { byD = {}; (f.daily || []).forEach(function (r) { byD[r.d] = r; }); f._byD = byD; }
    var val = function (i) { var r = byD[dates[i]]; var x = r ? r[BUB.key] : null; return isNum(x) ? x : 0; };
    var a5 = Math.max(0, idx - 4), a20 = Math.max(0, idx - 19), s5 = 0, s20 = 0, abs20 = 0;
    for (var i = a20; i <= idx; i++) { var v = val(i); s20 += v; abs20 += Math.abs(v); if (i >= a5) s5 += v; }
    var y = s5 / (idx - a5 + 1) - s20 / (idx - a20 + 1);
    var r = byD[dates[idx]];
    return { x: s5, y: y, size: Math.sqrt(abs20), abs20: abs20, day: r && isNum(r[BUB.key]) ? r[BUB.key] : null };
  }
  function quadOf(pt) { return pt.x > 0 ? (pt.y > 0 ? 'up' : 'rot') : (pt.y > 0 ? 'wait' : 'down'); }
  function bubMatch(f, q) {
    if (!q) return true;
    var ql = q.toLowerCase();
    if (String(f.industry).toLowerCase().indexOf(ql) >= 0) return true;
    if ((f.rep_stocks || []).some(function (s) { return s.t.toLowerCase() === ql || String(s.n).toLowerCase().indexOf(ql) >= 0; })) return true;
    var it = S.allMap[q.toUpperCase()] || A.searchStocks(q, 1)[0];
    return !!(it && it.ind === f.industry);
  }
  function renderBub() {
    var V = 'bubble', D = bubData();
    if (!D) {
      status(V, '產業資金流資料暫不可用（—）');
      empty('chart-b2-bubble', '產業資金流資料暫不可用（—）');
      return;
    }
    var N = D.dates.length;
    if (BUB.idx == null || BUB.idx > N - 1) BUB.idx = N - 1;
    if (!BUB.sel) {
      var it = S.allMap[S.ticker], hit = it && D.flow.filter(function (f) { return f.industry === it.ind; })[0];
      if (hit) BUB.sel = hit.industry;
    }
    var sl = $('b2-bub-slider');
    if (sl) { sl.max = String(N - 1); sl.value = String(BUB.idx); }
    bubDraw(true);
  }
  function bubDraw(full) {
    var D = bubData();
    if (!D) return;
    var p = pal(), idx = BUB.idx, dates = D.dates, N = dates.length;
    var maxX = 0, maxY = 0, maxS = 0;
    D.flow.forEach(function (f) {
      for (var i = 0; i < N; i++) {
        var pt = bubPoint(f, i, dates);
        maxX = Math.max(maxX, Math.abs(tr(pt.x))); maxY = Math.max(maxY, Math.abs(tr(pt.y))); maxS = Math.max(maxS, pt.size);
      }
    });
    maxX = maxX * 1.12 || 1; maxY = maxY * 1.15 || 1; maxS = maxS || 1;
    var counts = { up: 0, rot: 0, wait: 0, down: 0 }, pts = [];
    var qColor = { up: p.up, rot: p.warn, wait: p.primary2, down: p.down };
    D.flow.forEach(function (f) {
      var pt = bubPoint(f, idx, dates), q = quadOf(pt);
      counts[q]++;
      pts.push({ f: f, pt: pt, q: q });
    });
    var mobile = window.innerWidth < 768;
    var data = pts.map(function (o) {
      var hit = bubMatch(o.f, BUB.q), sel = BUB.sel === o.f.industry;
      return { name: o.f.industry, value: [tr(o.pt.x), tr(o.pt.y), o.pt.x, o.pt.y, o.pt.abs20, o.pt.day],
        symbolSize: (mobile ? 8 : 10) + (mobile ? 30 : 46) * o.pt.size / maxS,
        itemStyle: { color: qColor[o.q], opacity: hit ? (sel ? 0.95 : 0.72) : 0.16, borderColor: sel ? p.text : qColor[o.q], borderWidth: sel ? 2.5 : 1 },
        label: { show: hit, formatter: o.f.industry + '\n' + fmtSigned(o.pt.x, 1) + '億', color: p.text, fontSize: mobile ? 9 : 10 } };
    });
    var trail = [];
    if (BUB.sel) {
      var f = D.flow.filter(function (x) { return x.industry === BUB.sel; })[0];
      if (f) for (var i = Math.max(0, idx - 9); i <= idx; i++) { var tp = bubPoint(f, i, dates); trail.push([tr(tp.x), tr(tp.y)]); }
    }
    var axLab = function (v) { var r = untr(v); return Math.abs(r) < 0.05 ? '0' : (r > 0 ? '+' : '') + (Math.abs(r) >= 10 ? r.toFixed(0) : r.toFixed(1)); };
    var c = mk('chart-b2-bubble');
    if (c) {
      var gtxt = function (o) { return merge({ type: 'text', silent: true, style: { fill: p.sub, fontSize: 12, fontWeight: 'bold' } }, o); };
      var opt = merge(A.baseOpt(p), {
        animationDurationUpdate: 600,
        tooltip: tip(p, { trigger: 'item', formatter: function (x) {
          if (x.seriesId !== 'bub') return '';
          var v = x.value, q = quadOf({ x: v[2], y: v[3] });
          return '<b>' + esc(x.name) + '</b> <span style="color:' + qColor[q] + '">● ' + QUAD[q].name + '</span><br>當日 ' + (isNum(v[5]) ? fmtSigned(v[5], 1) + ' 億' : DASH) +
            '<br>近 5 日 ' + fmtSigned(v[2], 1) + ' 億<br>比平常 ' + fmtSigned(v[3], 2) + ' 億／天<br>近 20 日進出 ' + fmt(v[4], 0) + ' 億';
        } }),
        grid: { left: 52, right: 22, top: 26, bottom: 46 },
        xAxis: ax(p, { type: 'value', min: -maxX, max: maxX, name: '近 5 日資金流向（億）  ← 流出 ｜ 流入 →', nameLocation: 'middle', nameGap: 28,
          nameTextStyle: { color: p.sub, fontSize: 11 }, axisLabel: { color: p.sub, fontSize: 10, formatter: axLab } }),
        yAxis: ax(p, { type: 'value', min: -maxY, max: maxY, name: '比平常更偏買（億／天）', nameTextStyle: { color: p.sub, fontSize: 11 },
          axisLabel: { color: p.sub, fontSize: 10, formatter: axLab } }),
        graphic: [
          gtxt({ id: 'q1', right: 30, top: 34, style: { text: '漲潮・加速流入', fill: p.up, fontSize: 12, fontWeight: 'bold' } }),
          gtxt({ id: 'q2', left: 62, top: 34, style: { text: 'AI中性・盤整觀察', fill: p.primary2, fontSize: 12, fontWeight: 'bold' } }),
          gtxt({ id: 'q3', left: 62, bottom: 56, style: { text: '退潮・加速流出', fill: p.down, fontSize: 12, fontWeight: 'bold' } }),
          gtxt({ id: 'q4', right: 30, bottom: 56, style: { text: '輪動・流入但放緩', fill: p.warn, fontSize: 12, fontWeight: 'bold' } })
        ],
        series: [
          { id: 'bub', type: 'scatter', data: data, labelLayout: { hideOverlap: true }, emphasis: { focus: 'self', scale: 1.1 },
            markLine: { symbol: 'none', silent: true, lineStyle: { color: p.sub, type: 'dashed', opacity: 0.55 }, label: { show: false },
              data: [{ xAxis: 0 }, { yAxis: 0 }] } },
          { id: 'trail', type: 'line', data: trail, symbol: 'circle', symbolSize: 5, silent: true, z: 1,
            lineStyle: { color: p.text, width: 1.4, opacity: 0.6 }, itemStyle: { color: p.text, opacity: 0.6 } }
        ]
      });
      c.setOption(opt, !!full);
      if (full) {
        c.off('click');
        c.on('click', function (x) {
          if (x.seriesId === 'bub' && x.name) { BUB.sel = x.name; BUB.tab = 'detail'; bubTabs(); bubDraw(false); }
        });
      }
    }
    setH('b2-bub-pills', ['up', 'rot', 'wait', 'down'].map(function (q) {
      return '<span class="b2-quad ' + QUAD[q].cls + '">' + QUAD[q].name + ' <b>' + counts[q] + '</b></span>';
    }).join(''));
    var byX = pts.slice().sort(function (a, b) { return b.pt.x - a.pt.x; });
    var top = byX[0], bot = byX[byX.length - 1];
    var dd = dates[idx], wd = '日一二三四五六'.charAt(new Date(dd + 'T00:00:00').getDay());
    setH('b2-bub-date', esc(dd.slice(5).replace('-', '/')) + '（週' + wd + '）');
    var keyName = { total: '三大法人', foreign: '外資', trust: '投信', dealer: '自營' }[BUB.key];
    setH('b2-bub-callout', keyName + '｜近 5 日買最多 <b>' + esc(top ? top.f.industry : DASH) + '</b> ' + (top ? spanDir(top.pt.x, fmtSigned(top.pt.x, 1) + '億') : '') +
      ' ｜ 近 5 日賣最多 <b>' + esc(bot ? bot.f.industry : DASH) + '</b> ' + (bot ? spanDir(bot.pt.x, fmtSigned(bot.pt.x, 1) + '億') : ''));
    var sl = $('b2-bub-slider');
    if (sl && +sl.value !== idx) sl.value = String(idx);
    status('bubble', '資料區間 ' + esc(dates[0]) + ' ～ ' + esc(dates[N - 1]) + '（' + N + ' 個交易日）｜' + D.flow.length +
      ' 個產業｜金額＝買賣超股數 × 收盤價估算｜' + RULE);
    bubSide(pts, p);
  }
  function bubSide(pts, p) {
    var D = bubData();
    var o = pts.filter(function (x) { return x.f.industry === BUB.sel; })[0];
    var keyName = { total: '三大法人', foreign: '外資', trust: '投信', dealer: '自營' }[BUB.key];
    if (!o) {
      setH('b2-bub-detail', '<p class="b2-muted-text">點一顆泡泡，查看 5 檔代表股、近 20 日每日買賣超與 10 日移動軌跡。</p>');
      empty('chart-b2-bubble-mini', '尚未選擇產業');
    } else {
      var q = QUAD[o.q], row = function (a, b) { return '<div class="b2-side-row"><span>' + a + '</span><span>' + b + '</span></div>'; };
      setH('b2-bub-detail', '<div><b>' + esc(o.f.industry) + '</b> <span class="b2-tag ' + (o.q === 'up' ? 'is-up' : o.q === 'down' ? 'is-down' : o.q === 'rot' ? 'is-warn' : 'is-accent') +
        '">' + q.name + '・' + q.desc + '</span></div>' +
        row('當日（' + keyName + '）', isNum(o.pt.day) ? spanDir(o.pt.day, fmtSigned(o.pt.day, 1) + ' 億') : DASH) +
        row('近 5 日', spanDir(o.pt.x, fmtSigned(o.pt.x, 1) + ' 億')) +
        row('比平常', spanDir(o.pt.y, fmtSigned(o.pt.y, 2) + ' 億／天')) +
        row('近 20 日進出', fmt(o.pt.abs20, 0) + ' 億') +
        '<div class="b2-muted-text">代表股（點擊切換分析）</div>' +
        (o.f.rep_stocks || []).map(function (s) {
          return '<button type="button" class="b2-chip" data-ticker="' + esc(s.t) + '"><span>' + esc(s.t + ' ' + s.n) + '</span><span class="' +
            dirClass(s.pct) + '">' + fmt(s.c, pd(s.c)) + ' ' + fmtPct(s.pct) + '</span></button>';
        }).join(''));
      var f = o.f, dates = D.dates;
      var vals = dates.map(function (d) { var r = f._byD && f._byD[d]; return r && isNum(r[BUB.key]) ? r[BUB.key] : null; });
      var c = BUB.tab === 'detail' ? mk('chart-b2-bubble-mini') : null;
      if (c) {
        c.setOption(merge(A.baseOpt(p), {
          title: { text: '近 ' + dates.length + ' 日每日買賣超（億）', left: 0, top: 0, textStyle: { color: p.sub, fontSize: 11, fontWeight: 'normal' } },
          tooltip: tip(p, { trigger: 'axis', valueFormatter: function (v) { return isNum(v) ? fmtSigned(v, 2) + ' 億' : DASH; } }),
          grid: { left: 40, right: 8, top: 24, bottom: 20 },
          xAxis: ax(p, { type: 'category', data: dates.map(function (d) { return d.slice(5); }), splitLine: { show: false },
            axisLabel: { color: p.sub, fontSize: 9 } }),
          yAxis: ax(p, { type: 'value', axisLabel: { color: p.sub, fontSize: 9 } }),
          series: [{ type: 'bar', data: vals.map(function (v, i) {
            return { value: isNum(v) ? +v.toFixed(2) : '-', itemStyle: { color: dcol(p, v), opacity: i === BUB.idx ? 1 : 0.7 } };
          }) }]
        }), true);
      }
    }
    var rank = pts.slice().sort(function (a, b) { return b.pt.x - a.pt.x; });
    setH('b2-bub-rank', '<div class="table-wrap"><table class="data-table data-table-compact"><thead><tr><th>產業</th><th class="num">近5日(億)</th>' +
      '<th class="num">比平常</th><th>狀態</th></tr></thead><tbody>' + rank.map(function (x) {
        return '<tr data-ind="' + esc(x.f.industry) + '"' + (x.f.industry === BUB.sel ? ' class="is-selected"' : '') + '><td>' + esc(x.f.industry) +
          '</td><td class="num ' + dirClass(x.pt.x) + '">' + fmtSigned(x.pt.x, 1) + '</td><td class="num ' + dirClass(x.pt.y) + '">' +
          fmtSigned(x.pt.y, 2) + '</td><td>' + QUAD[x.q].name + '</td></tr>';
      }).join('') + '</tbody></table></div>');
  }
  function bubTabs() {
    qsa('[data-bub-tab]').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-bub-tab') === BUB.tab); });
    var det = $('b2-bub-detail'), mini = $('chart-b2-bubble-mini'), rk = $('b2-bub-rank');
    if (det) det.hidden = BUB.tab !== 'detail';
    if (mini) mini.style.display = BUB.tab === 'detail' ? '' : 'none';
    if (rk) rk.hidden = BUB.tab !== 'rank';
    A.resizeCharts();
  }
  function bubStop() {
    if (BUB.timer) { clearInterval(BUB.timer); BUB.timer = null; }
    var b = $('b2-bub-play');
    if (b) b.textContent = '▶ 回放';
  }
  function bubStep(d) {
    var D = bubData();
    if (!D) return;
    BUB.idx = clamp(BUB.idx + d, 0, D.dates.length - 1);
    bubDraw(false);
  }
  function bubPlay() {
    var D = bubData();
    if (!D) return;
    if (BUB.timer) { bubStop(); return; }
    if (BUB.idx >= D.dates.length - 1) BUB.idx = 0;
    bubDraw(false);
    var b = $('b2-bub-play');
    if (b) b.textContent = '⏸ 暫停';
    BUB.timer = setInterval(function () {
      if (S.view !== 'bubble') { bubStop(); return; }
      if (BUB.idx >= D.dates.length - 1) { bubStop(); return; }
      bubStep(1);
    }, 1000 / BUB.speed);
  }
  function bubCSV() {
    var D = bubData();
    if (!D) return false;
    var rows = D.flow.map(function (f) {
      var pt = bubPoint(f, BUB.idx, D.dates);
      return [f.industry, D.dates[BUB.idx], BUB.key, pt.day, pt.x.toFixed(2), pt.y.toFixed(3), pt.abs20.toFixed(1), QUAD[quadOf(pt)].name];
    });
    A.downloadCSV('資金泡泡圖_' + D.dates[BUB.idx] + '.csv', ['產業', '日期', '法人類別', '當日(億)', '近5日(億)', '比平常(億/天)', '近20日進出(億)', '狀態'], rows);
  }

  /* ================================================================
   * VIEW: 雙股對比
   * ================================================================ */
  var CMP = { b: null, userB: false, range: 120, cache: {} };
  function cmpDefaultB() { return S.ticker === '2330' ? '2317' : '2330'; }
  function cmpLoad(t) {
    if (!CMP.cache[t]) {
      CMP.cache[t] = A.loadSeries(t, 300).then(function (s) { return s; }, function () { delete CMP.cache[t]; return null; });
    }
    return CMP.cache[t];
  }
  function renderCmp() {
    var V = 'compare';
    if (!seriesReady(V)) return;
    if (!CMP.b || CMP.b === S.ticker) { CMP.b = cmpDefaultB(); CMP.userB = false; }
    var t = S.ticker, b = CMP.b, k = tok(V);
    var inp = $('b2-cmp-input');
    if (inp && document.activeElement !== inp) inp.value = '';
    if (inp) inp.placeholder = '目前 B：' + b + ' ' + nm(b) + '（輸入可更換）';
    status(V, '載入 <b>' + esc(b + ' ' + nm(b)) + '</b> 資料中…');
    cmpLoad(b).then(function (sb) {
      if (!alive(V, t, k) || CMP.b !== b) return;
      if (!sb || !sb.bars || !sb.bars.length) {
        empty('chart-b2-cmp-line', b + ' 日 K 暫不可用（—）'); empty('chart-b2-cmp-radar');
        setH('b2-cmp-table', '<tr><td colspan="3" class="empty-cell">' + esc(b) + ' 資料暫不可用（—）</td></tr>');
        status(V, esc(b) + ' 資料暫不可用（—）');
        return;
      }
      cmpDraw(S.series, sb);
    });
  }
  function cmpMetrics(t, bars, inst, win) {
    var cl = win.map(function (d) { return bars[d]; });
    var rets = dailyRets(cl), q = quote(t);
    var allBars = bars._arr;
    var n = allBars.length, last = allBars[n - 1] ? allBars[n - 1].close : null;
    var r20 = n > 20 ? (last / allBars[n - 21].close - 1) * 100 : null;
    var vols = allBars.slice(-20).map(function (b) { return b.volume_lots; }), vma20 = mean(vols);
    var cnt = Math.min(5, (inst || []).length), f5 = null, t5 = null;
    if (cnt) { f5 = 0; t5 = 0; for (var i = 0; i < cnt; i++) { f5 += inst[i].foreign_lots || 0; t5 += inst[i].trust_lots || 0; } }
    var sd = A.stdev(rets);
    return {
      close: last, ret: cl.length > 1 && cl[0] > 0 ? (cl[cl.length - 1] / cl[0] - 1) * 100 : null, r20: r20,
      vol: isNum(sd) ? sd * Math.sqrt(252) : null, mdd: maxDD(cl), pe: q.pe, pb: q.pb, yld: q.yld, val: q.val,
      f5: f5, t5: t5, instDays: cnt, vma20: vma20, ind: q.ind
    };
  }
  function cmpScores(m) {
    var s = {};
    s.mom = isNum(m.ret) ? clamp(50 + m.ret * 1.5, 0, 100) : null;
    s.stab = isNum(m.vol) ? clamp(100 - m.vol * 1.5, 0, 100) : null;
    s.val = isNum(m.pe) && m.pe > 0 ? (m.pe < 10 ? 80 : m.pe < 15 ? 70 : m.pe < 20 ? 60 : m.pe < 30 ? 45 : 30) : null;
    s.yld = isNum(m.yld) ? clamp(m.yld * 12.5, 0, 100) : null;
    s.inst = isNum(m.f5) && isNum(m.vma20) && m.vma20 > 0 ? clamp(50 + (m.f5 + (m.t5 || 0)) / (m.vma20 * 5) * 250, 0, 100) : null;
    return s;
  }
  function cmpDraw(sa, sb) {
    var V = 'compare', p = pal(), ta = sa.ticker, tb = sb.ticker || CMP.b;
    var mA = {}, mB = {};
    sa.bars.forEach(function (b) { mA[b.date] = b.close; });
    sb.bars.forEach(function (b) { mB[b.date] = b.close; });
    mA._arr = sa.bars; mB._arr = sb.bars;
    var common = sa.bars.map(function (b) { return b.date; }).filter(function (d) { return isNum(mB[d]); });
    var win = common.slice(-CMP.range);
    if (win.length < 5) {
      empty('chart-b2-cmp-line', '兩檔共同交易日不足（—）');
      return;
    }
    var nA = win.map(function (d) { return +((mA[d] / mA[win[0]] - 1) * 100).toFixed(2); });
    var nB = win.map(function (d) { return +((mB[d] / mB[win[0]] - 1) * 100).toFixed(2); });
    var corr = pearson(dailyRets(win.map(function (d) { return mA[d]; })), dailyRets(win.map(function (d) { return mB[d]; })));
    var la = ta + ' ' + nm(ta), lb = tb + ' ' + nm(tb);
    var c = mk('chart-b2-cmp-line');
    if (c) {
      c.setOption(merge(A.baseOpt(p), {
        legend: legend(p, [la, lb]),
        tooltip: tip(p, { trigger: 'axis', valueFormatter: function (v) { return fmtPct(v); } }),
        grid: { left: 52, right: 20, top: 30, bottom: 28 },
        xAxis: ax(p, { type: 'category', data: win, boundaryGap: false, splitLine: { show: false } }),
        yAxis: ax(p, { type: 'value', scale: true, axisLabel: { color: p.sub, formatter: '{value}%' } }),
        dataZoom: [{ type: 'inside' }],
        series: [
          { name: la, type: 'line', data: nA, symbol: 'none', lineStyle: { color: p.accent, width: 2 }, itemStyle: { color: p.accent },
            markLine: { symbol: 'none', silent: true, data: [{ yAxis: 0 }], lineStyle: { color: p.sub, type: 'dashed', opacity: 0.6 }, label: { show: false } } },
          { name: lb, type: 'line', data: nB, symbol: 'none', lineStyle: { color: p.primary2, width: 2 }, itemStyle: { color: p.primary2 } }
        ]
      }), true);
    }
    setH('b2-cmp-corr', '相關係數 ' + (isNum(corr) ? fmt(corr, 2) + '（' + corrLabel(corr) + '）' : DASH));
    var MA = cmpMetrics(ta, mA, sa.inst, win), MB = cmpMetrics(tb, mB, sb.inst, win);
    var SA = cmpScores(MA), SB = cmpScores(MB);
    setH('b2-cmp-thead', '<tr><th>指標</th><th class="num">' + esc(la) + '</th><th class="num">' + esc(lb) + '</th></tr>');
    var pct = function (v) { return '<span class="' + dirClass(v) + '">' + fmtPct(v) + '</span>'; };
    var num = function (v, d, suf) { return isNum(v) ? fmt(v, d) + (suf || '') : DASH; };
    var lots = function (v) { return isNum(v) ? '<span class="' + dirClass(v) + '">' + fmtSigned(v, 0) + ' 張</span>' : DASH; };
    var rows = [
      ['產業', esc(MA.ind || DASH), esc(MB.ind || DASH)],
      ['收盤價', num(MA.close, pd(MA.close)), num(MB.close, pd(MB.close))],
      ['區間報酬（' + win.length + ' 日）', pct(MA.ret), pct(MB.ret)],
      ['近 20 日報酬', pct(MA.r20), pct(MB.r20)],
      ['年化波動率', num(MA.vol, 1, '%'), num(MB.vol, 1, '%')],
      ['區間最大回撤', num(MA.mdd, 2, '%'), num(MB.mdd, 2, '%')],
      ['本益比', num(MA.pe, 2), num(MB.pe, 2)],
      ['淨值比', num(MA.pb, 2), num(MB.pb, 2)],
      ['殖利率', num(MA.yld, 2, '%'), num(MB.yld, 2, '%')],
      ['成交值(億)', num(MA.val, 2), num(MB.val, 2)],
      ['外資近 ' + Math.max(MA.instDays, MB.instDays) + ' 日', lots(MA.f5), lots(MB.f5)],
      ['投信近 ' + Math.max(MA.instDays, MB.instDays) + ' 日', lots(MA.t5), lots(MB.t5)]
    ];
    setH('b2-cmp-table', rows.map(function (r) { return '<tr><th scope="row">' + r[0] + '</th><td class="num">' + r[1] + '</td><td class="num">' + r[2] + '</td></tr>'; }).join(''));
    var dims = [['mom', '報酬動能'], ['stab', '波動穩定'], ['val', '估值優勢'], ['yld', '殖利率'], ['inst', '法人動向']];
    var val = function (s) { return dims.map(function (d) { return isNum(s[d[0]]) ? Math.round(s[d[0]]) : 50; }); };
    var rc = mk('chart-b2-cmp-radar');
    if (rc) {
      rc.setOption(merge(A.baseOpt(p), {
        legend: legend(p, [la, lb]),
        tooltip: tip(p, { trigger: 'item' }),
        radar: { radius: '62%', center: ['50%', '56%'], splitNumber: 4,
          indicator: dims.map(function (d) { return { name: d[1], max: 100 }; }),
          axisName: { color: p.text, fontSize: 12 }, splitLine: { lineStyle: { color: p.grid } }, axisLine: { lineStyle: { color: p.grid } },
          splitArea: { areaStyle: { color: ['transparent'] } } },
        series: [{ type: 'radar', symbolSize: 5, data: [
          { name: la, value: val(SA), lineStyle: { color: p.accent, width: 2 }, itemStyle: { color: p.accent }, areaStyle: { color: p.accent, opacity: 0.2 } },
          { name: lb, value: val(SB), lineStyle: { color: p.primary2, width: 2 }, itemStyle: { color: p.primary2 }, areaStyle: { color: p.primary2, opacity: 0.2 } }
        ] }]
      }), true);
    }
    var miss = function (s) { return dims.filter(function (d) { return !isNum(s[d[0]]); }).map(function (d) { return d[1]; }); };
    var mA2 = miss(SA), mB2 = miss(SB);
    setH('b2-cmp-radar-foot', dims.map(function (d) {
      return d[1] + ' ' + (isNum(SA[d[0]]) ? fmt(SA[d[0]], 0) : DASH) + '／' + (isNum(SB[d[0]]) ? fmt(SB[d[0]], 0) : DASH);
    }).join('｜') + (mA2.length || mB2.length ? '<br><span class="b2-muted-text">缺值面向以 50 分畫圖：' +
      (mA2.length ? esc(ta) + '（' + mA2.join('、') + '）' : '') + (mB2.length ? ' ' + esc(tb) + '（' + mB2.join('、') + '）' : '') + '</span>' : '') +
      '<br><span class="b2-muted-text">分數依固定規則換算（A／B），' + RULE + '</span>');
    status(V, '<b>' + esc(la) + '</b> vs <b>' + esc(lb) + '</b>｜近 ' + win.length + ' 個共同交易日報酬 ' + pct(MA.ret) + ' vs ' + pct(MB.ret) +
      '｜相關係數 ' + (isNum(corr) ? fmt(corr, 2) : DASH) + '｜' + RULE);
  }
  function cmpDD(items) {
    var dd = $('b2-cmp-dd');
    if (!dd) return;
    if (!items) { dd.hidden = true; dd.innerHTML = ''; return; }
    dd.innerHTML = items.length ? items.map(function (it) {
      return '<button type="button" class="b2-dd-item" data-ticker="' + esc(it.t) + '"><span class="dd-code">' + esc(it.t) + '</span><span>' + esc(it.n) +
        '</span><span class="dd-px ' + dirClass(it.pct) + '">' + fmt(it.c, pd(it.c)) + ' ' + fmtPct(it.pct) + '</span></button>';
    }).join('') : '<div class="b2-dd-item">找不到符合的股票</div>';
    dd.hidden = false;
  }
  function cmpPick(t) {
    cmpDD(null);
    if (!t) return;
    if (t === S.ticker) { A.toast('B 不能和目前分析的股票相同'); return; }
    CMP.b = t; CMP.userB = true;
    var inp = $('b2-cmp-input');
    if (inp) { inp.value = ''; inp.blur(); }
    renderCmp();
  }

  /* ================================================================
   * VIEW: K線工作台
   * ================================================================ */
  var KL = { ov: { ma: true, boll: false, sr: true }, sub: 'vol' };
  function klKey(t) { return 'tw3:klines:' + t; }
  function klLines(t) { var a = A.lsGet(klKey(t), []); return Array.isArray(a) ? a.filter(function (x) { return x && isNum(x.p); }) : []; }
  function klCalc(bars) {
    var cl = bars.map(function (b) { return b.close; }), hi = bars.map(function (b) { return b.high; }), lo = bars.map(function (b) { return b.low; });
    var n = cl.length, ma20 = A.sma(cl, 20), up = [], dn = [];
    for (var i = 0; i < n; i++) {
      if (i < 19) { up.push(null); dn.push(null); continue; }
      var sd = stdevP(cl.slice(i - 19, i + 1));
      up.push(ma20[i] + 2 * sd); dn.push(ma20[i] - 2 * sd);
    }
    var K = [], Dd = [], k = 50, d = 50;
    for (i = 0; i < n; i++) {
      if (i < 8) { K.push(null); Dd.push(null); continue; }
      var h9 = Math.max.apply(null, hi.slice(i - 8, i + 1)), l9 = Math.min.apply(null, lo.slice(i - 8, i + 1));
      var rsv = h9 > l9 ? (cl[i] - l9) / (h9 - l9) * 100 : 50;
      k = k * 2 / 3 + rsv / 3; d = d * 2 / 3 + k / 3;
      K.push(k); Dd.push(d);
    }
    var e12 = ema(cl, 12), e26 = ema(cl, 26), dif = cl.map(function (_, j) { return e12[j] - e26[j]; });
    var dea = ema(dif, 9), osc = dif.map(function (v, j) { return v - dea[j]; });
    return { ma5: A.sma(cl, 5), ma10: A.sma(cl, 10), ma20: ma20, ma60: A.sma(cl, 60), up: up, dn: dn, K: K, D: Dd,
      rsi6: A.rsi(cl, 6), rsi12: A.rsi(cl, 12), rsi14: A.rsi(cl, 14), dif: dif, dea: dea, osc: osc };
  }
  function renderKlab() {
    var V = 'kline-lab';
    if (!seriesReady(V)) return;
    var sr = S.series, bars = sr.bars, t = S.ticker, id = 'chart-b2-klab';
    if (bars.length < 10) { empty(id, '此檔日 K 資料不足（—）'); setH('b2-klab-foot', DASH); return; }
    var c = mk(id);
    if (!c) return;
    var zs = null, ze = null;
    try {
      var o = c.getOption();
      if (o && o.dataZoom && o.dataZoom[0] && KL._t === t) { zs = o.dataZoom[0].start; ze = o.dataZoom[0].end; }
    } catch (e) { /* 首次 */ }
    KL._t = t;
    var n = bars.length, I = klCalc(bars), p = pal(), dates = bars.map(function (b) { return b.date; });
    var ser = function (a, d) { return a.map(function (v) { return r2(v, d == null ? 2 : d); }); };
    var line = function (name, data, color, o2) {
      return merge({ name: name, type: 'line', data: data, symbol: 'none', smooth: true, lineStyle: { width: 1.2, color: color }, itemStyle: { color: color } }, o2 || {});
    };
    var k = sr.k, d = pd(k.close), marks = [];
    var vp = volumeProfile(bars.slice(-260), 24);
    var h60 = Math.max.apply(null, bars.slice(-60).map(function (b) { return b.high; }));
    var l60 = Math.min.apply(null, bars.slice(-60).map(function (b) { return b.low; }));
    if (KL.ov.sr) {
      var ml = function (y, nmL, color, dash) {
        return { yAxis: +y.toFixed(2), lineStyle: { color: color, type: dash, width: 1.2 },
          label: { formatter: nmL + ' ' + fmt(y, d), color: color, position: 'insideEndTop', fontSize: 10 } };
      };
      if (isNum(k.resist)) marks.push(ml(k.resist, '20日壓力', p.up, 'dashed'));
      if (isNum(k.support)) marks.push(ml(k.support, '20日支撐', p.down, 'dashed'));
      if (isNum(h60)) marks.push(ml(h60, '60日壓力', p.up, 'dotted'));
      if (isNum(l60)) marks.push(ml(l60, '60日支撐', p.down, 'dotted'));
      if (vp) marks.push(ml(vp.pocPx, 'POC', p.accent, 'dashed'));
    }
    var custom = klLines(t);
    custom.forEach(function (x) {
      var col = x.type === 'resist' ? p.up : p.down;
      marks.push({ yAxis: x.p, lineStyle: { color: col, type: 'solid', width: 1.6 },
        label: { formatter: '自訂' + (x.type === 'resist' ? '壓力' : '支撐') + ' ' + fmt(x.p, d), color: col, position: 'insideStartTop', fontSize: 10 } });
    });
    var series = [{ name: 'K線', type: 'candlestick', data: bars.map(function (b) { return [b.open, b.close, b.low, b.high]; }),
      itemStyle: { color: p.up, color0: p.down, borderColor: p.up, borderColor0: p.down },
      markLine: { symbol: 'none', silent: true, data: marks } }];
    var leg = ['K線'];
    if (KL.ov.ma) {
      series.push(line('MA5', ser(I.ma5), p.ma.ma5), line('MA10', ser(I.ma10), p.ma.ma10), line('MA20', ser(I.ma20), p.ma.ma20), line('MA60', ser(I.ma60), p.ma.ma60));
      leg = leg.concat(['MA5', 'MA10', 'MA20', 'MA60']);
    }
    if (KL.ov.boll) {
      series.push(line('BOLL上軌', ser(I.up), p.accent2, { lineStyle: { width: 1, color: p.accent2, type: 'dashed' } }),
        line('BOLL中軌', ser(I.ma20), p.accent2, { lineStyle: { width: 1, color: p.accent2, opacity: 0.6 } }),
        line('BOLL下軌', ser(I.dn), p.accent2, { lineStyle: { width: 1, color: p.accent2, type: 'dashed' } }));
      leg = leg.concat(['BOLL上軌', 'BOLL中軌', 'BOLL下軌']);
    }
    var sub = KL.sub, s2 = { xAxisIndex: 1, yAxisIndex: 1 }, subName = '';
    if (sub === 'vol') {
      subName = '成交量(張)';
      series.push(merge(s2, { name: '成交量', type: 'bar', data: bars.map(function (b, i) {
        var pc = i > 0 ? bars[i - 1].close : b.open;
        return { value: b.volume_lots, itemStyle: { color: b.close >= pc ? p.up : p.down, opacity: 0.75 } };
      }) }));
    } else if (sub === 'kd') {
      subName = 'KD(9,3,3)';
      series.push(merge(s2, line('K', ser(I.K), p.accent)), merge(s2, line('D', ser(I.D), p.primary2,
        { markLine: { symbol: 'none', silent: true, lineStyle: { color: p.sub, type: 'dashed', opacity: 0.5 }, label: { show: false }, data: [{ yAxis: 80 }, { yAxis: 20 }] } })));
    } else if (sub === 'rsi') {
      subName = 'RSI(6/12/14)';
      series.push(merge(s2, line('RSI6', ser(I.rsi6), p.accent)), merge(s2, line('RSI12', ser(I.rsi12), p.primary2)),
        merge(s2, line('RSI14', ser(I.rsi14), p.accent2, { markLine: { symbol: 'none', silent: true, lineStyle: { color: p.sub, type: 'dashed', opacity: 0.5 },
          label: { show: false }, data: [{ yAxis: 70 }, { yAxis: 30 }] } })));
    } else {
      subName = 'MACD(12,26,9)';
      series.push(merge(s2, { name: 'OSC', type: 'bar', data: I.osc.map(function (v) { return { value: r2(v, 3), itemStyle: { color: dcol(p, v) } }; }) }),
        merge(s2, line('DIF', ser(I.dif, 3), p.accent)), merge(s2, line('MACD', ser(I.dea, 3), p.primary2)));
    }
    var mobile = window.innerWidth < 768;
    var start = zs != null ? zs : Math.max(0, 100 - 120 / n * 100), end = ze != null ? ze : 100;
    var axs = A.axisStyle(p);
    c.setOption(merge(A.baseOpt(p), {
      legend: legend(p, leg, { type: 'scroll' }),
      tooltip: tip(p, { trigger: 'axis', axisPointer: { type: 'cross' } }),
      axisPointer: { link: [{ xAxisIndex: 'all' }] },
      grid: [{ left: mobile ? 44 : 58, right: mobile ? 10 : 18, top: 34, height: mobile ? '52%' : '57%' },
        { left: mobile ? 44 : 58, right: mobile ? 10 : 18, top: mobile ? '70%' : '73%', height: mobile ? '14%' : '15%' }],
      xAxis: [merge(axs, { type: 'category', data: dates, boundaryGap: true, axisLabel: { show: false }, splitLine: { show: false } }),
        merge(axs, { type: 'category', gridIndex: 1, data: dates, boundaryGap: true, splitLine: { show: false } })],
      yAxis: [merge(axs, { scale: true, splitNumber: 4 }),
        merge(axs, { gridIndex: 1, scale: true, splitNumber: 2, name: subName, nameTextStyle: { color: p.sub, fontSize: 10, align: 'left' },
          axisLabel: { color: p.sub, fontSize: 10, formatter: function (v) { return Math.abs(v) >= 1e4 ? (v / 1e4).toFixed(1) + '萬' : v; } } })],
      dataZoom: [{ type: 'inside', xAxisIndex: [0, 1], start: start, end: end },
        { type: 'slider', xAxisIndex: [0, 1], start: start, end: end, height: 16, bottom: 6, borderColor: p.grid,
          textStyle: { color: p.sub, fontSize: 10 }, fillerColor: 'rgba(128,137,255,0.15)', handleStyle: { color: p.primary } }],
      series: series
    }), true);
    var L = n - 1;
    setH('b2-klab-lines', custom.length ? '自訂線：' + custom.map(function (x) { return (x.type === 'resist' ? '壓力 ' : '支撐 ') + fmt(x.p, d); }).join('、') : '尚無自訂線');
    setH('b2-klab-foot', '收盤 <b>' + fmt(k.close, d) + '</b>｜MA20 ' + fmt(I.ma20[L], d) + '｜BOLL 上／下軌 ' + fmt(I.up[L], d) + '／' + fmt(I.dn[L], d) +
      '｜K/D ' + fmt(I.K[L], 1) + '／' + fmt(I.D[L], 1) + '｜RSI14 ' + fmt(I.rsi14[L], 1) + '｜DIF/MACD ' + fmt(I.dif[L], 2) + '／' + fmt(I.dea[L], 2) +
      '<br>自動支撐壓力：20日 ' + fmt(k.support, d) + '～' + fmt(k.resist, d) + '｜60日 ' + fmt(l60, d) + '～' + fmt(h60, d) + '｜POC ' + (vp ? fmt(vp.pocPx, d) : DASH) +
      '<br><span class="b2-muted-text">指標依公式計算，' + RULE + '</span>');
    status(V, '<b>' + esc(t + ' ' + nm(t)) + '</b>｜' + esc(dates[0]) + ' ～ ' + esc(dates[L]) + '（' + n + ' 日）｜可縮放、切換副圖與自訂畫線｜' + RULE);
  }

  /* ================================================================
   * VIEW: 主力動能
   * ================================================================ */
  function renderMom() {
    var V = 'momentum';
    if (!seriesReady(V)) return;
    var t = S.ticker, k = tok(V), sr = S.series;
    momDraw(sr, sr.inst || [], true);
    A.fmInst(t, ago(95)).then(function (rows) {
      if (!alive(V, t, k)) return;
      if (rows && rows.length > (sr.inst || []).length) momDraw(sr, rows, false);
    }).catch(function () { /* 保留既有法人資料 */ });
  }
  function momDraw(sr, inst, prelim) {
    var bars = sr.bars, k = sr.k, ind = sr.ind, n = bars.length;
    if (n < 25) {
      setH('b2-mom-summary', '<div class="b2-empty">日 K 資料不足，無法計算動能分數（—）</div>');
      empty('chart-b2-mom-inst'); empty('chart-b2-mom-vol');
      setH('b2-mom-rules', '<tr><td colspan="5" class="empty-cell">—</td></tr>');
      return;
    }
    var cl = ind.closes, vols = ind.vols, p = pal();
    var vma5 = A.sma(vols, 5), vma20 = ind.vma20;
    var r20 = cl[n - 21] > 0 ? (cl[n - 1] / cl[n - 21] - 1) * 100 : null;
    var volR = isNum(vma5[n - 1]) && vma20[n - 1] > 0 ? vma5[n - 1] / vma20[n - 1] : null;
    var upV = [], dnV = [];
    for (var i = n - 20; i < n; i++) { if (i < 1) continue; (cl[i] >= cl[i - 1] ? upV : dnV).push(vols[i]); }
    var upAvg = mean(upV), dnAvg = mean(dnV);
    var today = bars[n - 1], prev = bars[n - 2];
    var inst5 = inst.slice(0, 5), inst20 = inst.slice(0, 20);
    var has5 = inst5.length > 0, has20 = inst20.length > 0;
    var f5 = has5 ? sum(inst5.map(function (r) { return r.foreign_lots; })) : null;
    var t5 = has5 ? sum(inst5.map(function (r) { return r.trust_lots; })) : null;
    var a20 = has20 ? sum(inst20.map(function (r) { return r.total_lots; })) : null;
    var ma20p = ind.ma20[n - 6];
    var rules = [
      { g: '價格強度', name: '收盤 vs MA20', v: isNum(k.ma20) ? fmt(k.close, pd(k.close)) + '／' + fmt(k.ma20, pd(k.close)) : DASH, cond: '收盤 > MA20 得 8 分',
        pts: isNum(k.ma20) && k.close > k.ma20 ? 8 : 0, max: 8 },
      { g: '價格強度', name: '收盤 vs MA60', v: isNum(k.ma60) ? fmt(k.close, pd(k.close)) + '／' + fmt(k.ma60, pd(k.close)) : DASH, cond: '收盤 > MA60 得 8 分',
        pts: isNum(k.ma60) && k.close > k.ma60 ? 8 : 0, max: 8 },
      { g: '價格強度', name: '20 日漲跌幅', v: fmtPct(r20), cond: '> 5% 得 9 分；0～5% 得 5 分',
        pts: isNum(r20) ? (r20 > 5 ? 9 : r20 > 0 ? 5 : 0) : 0, max: 9 },
      { g: '量能配合', name: '量比（5日/20日均量）', v: isNum(volR) ? fmt(volR, 2) + ' 倍' : DASH, cond: '≥ 1.2 得 10 分；1.0～1.2 得 6 分',
        pts: isNum(volR) ? (volR >= 1.2 ? 10 : volR >= 1 ? 6 : 0) : 0, max: 10 },
      { g: '量能配合', name: '近 20 日漲日均量 vs 跌日均量', v: isNum(upAvg) || isNum(dnAvg) ? fmtInt(upAvg) + '／' + fmtInt(dnAvg) + ' 張' : DASH,
        cond: '上漲日均量 > 下跌日均量 得 10 分', pts: isNum(upAvg) && (!isNum(dnAvg) || upAvg > dnAvg) ? 10 : 0, max: 10 },
      { g: '量能配合', name: '今日量 vs 20 日均量', v: isNum(vma20[n - 1]) ? fmtInt(today.volume_lots) + '／' + fmtInt(vma20[n - 1]) + ' 張' : DASH,
        cond: '今日量 > 20 日均量 且收盤 ≥ 前日 得 5 分', pts: isNum(vma20[n - 1]) && today.volume_lots > vma20[n - 1] && prev && today.close >= prev.close ? 5 : 0, max: 5 },
      { g: '法人動能', name: '外資近 ' + inst5.length + ' 日', v: has5 ? fmtSigned(f5, 0) + ' 張' : DASH, cond: '淨買超 > 0 得 8 分（缺資料 0 分）',
        pts: has5 && f5 > 0 ? 8 : 0, max: 8, dir: f5 },
      { g: '法人動能', name: '投信近 ' + inst5.length + ' 日', v: has5 ? fmtSigned(t5, 0) + ' 張' : DASH, cond: '淨買超 > 0 得 8 分（缺資料 0 分）',
        pts: has5 && t5 > 0 ? 8 : 0, max: 8, dir: t5 },
      { g: '法人動能', name: '三大法人近 ' + inst20.length + ' 日累計', v: has20 ? fmtSigned(a20, 0) + ' 張' : DASH, cond: '累計 > 0 得 9 分（缺資料 0 分）',
        pts: has20 && a20 > 0 ? 9 : 0, max: 9, dir: a20 },
      { g: '技術趨勢', name: 'MA5 vs MA20', v: isNum(k.ma5) && isNum(k.ma20) ? fmt(k.ma5, pd(k.close)) + '／' + fmt(k.ma20, pd(k.close)) : DASH,
        cond: 'MA5 > MA20 得 7 分', pts: isNum(k.ma5) && isNum(k.ma20) && k.ma5 > k.ma20 ? 7 : 0, max: 7 },
      { g: '技術趨勢', name: 'MA20 vs MA60', v: isNum(k.ma20) && isNum(k.ma60) ? fmt(k.ma20, pd(k.close)) + '／' + fmt(k.ma60, pd(k.close)) : DASH,
        cond: 'MA20 > MA60 得 7 分', pts: isNum(k.ma20) && isNum(k.ma60) && k.ma20 > k.ma60 ? 7 : 0, max: 7 },
      { g: '技術趨勢', name: 'MA20 方向（vs 5 日前）', v: isNum(k.ma20) && isNum(ma20p) ? fmtPct((k.ma20 / ma20p - 1) * 100) : DASH,
        cond: 'MA20 較 5 日前上升 得 5 分', pts: isNum(k.ma20) && isNum(ma20p) && k.ma20 > ma20p ? 5 : 0, max: 5 },
      { g: '技術趨勢', name: 'RSI(14)', v: fmt(k.rsi, 1), cond: '介於 50～80（偏強未過熱）得 6 分', pts: isNum(k.rsi) && k.rsi >= 50 && k.rsi <= 80 ? 6 : 0, max: 6 }
    ];
    var groups = ['價格強度', '量能配合', '法人動能', '技術趨勢'];
    var gs = groups.map(function (g) { return sum(rules.filter(function (r) { return r.g === g; }).map(function (r) { return r.pts; })); });
    var total = sum(gs);
    var lbl = total >= 70 ? 'AI多方訊號🔥' : total >= 50 ? '動能增溫' : total >= 30 ? '動能降溫' : 'AI空方警示❄️';
    var heatN = Math.max(0, Math.min(5, Math.round(total / 20)));
    var heat = '<span class="ai-heat heat-' + heatN + '" title="AI熱度：依動能分數換算的星等，僅供參考">AI熱度 ' + '★★★★★'.slice(0, heatN) + '☆☆☆☆☆'.slice(0, 5 - heatN) + '</span>';
    var streakBadge = function (name, key) {
      var s = streakOf(inst.map(function (r) { return r[key]; }));
      return '<div class="b2-side-row"><span>' + name + '</span><span>' + (!inst.length ? DASH : s === 0 ? '<span class="b2-tag">無連續同向</span>' :
        '<span class="b2-tag ' + (s > 0 ? 'is-up' : 'is-down') + '">連 ' + Math.abs(s) + ' 日' + (s > 0 ? '買超' : '賣超') + '</span>') + '</span></div>';
    };
    var bar = function (v) { var pc = v / 25 * 100; return '<div class="b2-bar"><i class="' + (pc >= 66 ? 'is-hi' : pc >= 40 ? 'is-mid' : 'is-lo') + '" style="width:' + pc + '%"></i></div>'; };
    setH('b2-mom-summary',
      '<div class="b2-mom-score"><span class="lbl">AI評估・綜合動能分數</span><span class="num-big ' + (total >= 50 ? 'is-up' : 'is-down') + '">' + total + '</span>' +
      '<span class="lbl">/ 100・' + lbl + '</span>' + heat + '</div>' +
      '<div class="b2-pillars">' + groups.map(function (g, i) {
        return '<div><div class="b2-pillar-head"><span>' + g + '</span><b>' + gs[i] + ' / 25</b></div>' + bar(gs[i]) + '</div>';
      }).join('') + '</div>' +
      '<div class="b2-streaks"><div class="b2-muted-text">法人連續買賣超（近 ' + inst.length + ' 個交易日資料）</div>' +
      streakBadge('外資', 'foreign_lots') + streakBadge('投信', 'trust_lots') + streakBadge('自營商', 'dealer_lots') +
      '<div class="b2-muted-text">' + RULE + (prelim && inst.length < 20 ? '；更多法人資料載入中…' : '') + '</div></div>');
    setH('b2-mom-rules', rules.map(function (r) {
      return '<tr><td>' + r.g + '</td><td>' + esc(r.name) + '</td><td class="num' + (r.dir !== undefined ? ' ' + dirClass(r.dir) : '') + '">' + r.v + '</td><td>' +
        esc(r.cond) + '</td><td class="num"><b>' + r.pts + '</b> / ' + r.max + '</td></tr>';
    }).join('') + '<tr><th colspan="4" scope="row">合計</th><td class="num"><b>' + total + '</b> / 100</td></tr>');
    // 法人累積圖
    var asc = inst.slice(0, 60).reverse(), cm = closeMap(bars);
    var ci = mk('chart-b2-mom-inst');
    if (!asc.length) {
      empty('chart-b2-mom-inst', '法人買賣超資料暫不可用（—）');
      setH('b2-mom-inst-foot', '法人資料暫不可用（—）。');
    } else if (ci) {
      var cum = function (key) { var s = 0; return asc.map(function (r) { s += r[key] || 0; return s; }); };
      var cf = cum('foreign_lots'), ct = cum('trust_lots'), cd = cum('dealer_lots'), ca = cum('total_lots');
      ci.setOption(merge(A.baseOpt(p), {
        legend: legend(p, ['外資累積', '投信累積', '自營累積', '三大法人累積', '收盤價']),
        tooltip: tip(p, { trigger: 'axis' }),
        grid: { left: 58, right: 56, top: 32, bottom: 26 },
        xAxis: ax(p, { type: 'category', data: asc.map(function (r) { return r.date.slice(5); }), boundaryGap: false, splitLine: { show: false } }),
        yAxis: [ax(p, { type: 'value', name: '張', nameTextStyle: { color: p.sub },
          axisLabel: { color: p.sub, fontSize: 10, formatter: function (v) { return Math.abs(v) >= 1e4 ? (v / 1e4).toFixed(1) + '萬' : v; } } }),
          ax(p, { type: 'value', scale: true, splitLine: { show: false } })],
        series: [
          { name: '外資累積', type: 'line', data: cf, symbol: 'none', lineStyle: { color: p.primary2, width: 1.5 }, itemStyle: { color: p.primary2 } },
          { name: '投信累積', type: 'line', data: ct, symbol: 'none', lineStyle: { color: p.accent2, width: 1.5 }, itemStyle: { color: p.accent2 } },
          { name: '自營累積', type: 'line', data: cd, symbol: 'none', lineStyle: { color: p.purple, width: 1.2 }, itemStyle: { color: p.purple } },
          { name: '三大法人累積', type: 'line', data: ca, symbol: 'none', lineStyle: { color: dcol(p, ca[ca.length - 1]), width: 2.4 },
            itemStyle: { color: dcol(p, ca[ca.length - 1]) }, areaStyle: { color: dcol(p, ca[ca.length - 1]), opacity: 0.08 } },
          { name: '收盤價', type: 'line', yAxisIndex: 1, data: asc.map(function (r) { return isNum(cm[r.date]) ? cm[r.date] : '-'; }), connectNulls: true,
            symbol: 'none', lineStyle: { color: p.accent, width: 1.3, type: 'dashed' }, itemStyle: { color: p.accent } }
        ]
      }), true);
      setH('b2-mom-inst-foot', asc[0].date + ' ～ ' + asc[asc.length - 1].date + '（' + asc.length + ' 日）｜外資 ' + spanDir(cf[cf.length - 1], fmtSigned(cf[cf.length - 1], 0)) +
        ' 張｜投信 ' + spanDir(ct[ct.length - 1], fmtSigned(ct[ct.length - 1], 0)) + ' 張｜自營 ' + spanDir(cd[cd.length - 1], fmtSigned(cd[cd.length - 1], 0)) +
        ' 張｜三大法人 ' + spanDir(ca[ca.length - 1], fmtSigned(ca[ca.length - 1], 0)) + ' 張');
    }
    // 量比與動能
    var from = Math.max(0, n - 120), cv = mk('chart-b2-mom-vol');
    var vr = [], roc = [];
    for (i = from; i < n; i++) {
      vr.push(isNum(vma5[i]) && vma20[i] > 0 ? +(vma5[i] / vma20[i]).toFixed(2) : '-');
      roc.push(i >= 20 && cl[i - 20] > 0 ? +((cl[i] / cl[i - 20] - 1) * 100).toFixed(2) : '-');
    }
    if (cv) {
      cv.setOption(merge(A.baseOpt(p), {
        legend: legend(p, ['量比', '20日動能%']),
        tooltip: tip(p, { trigger: 'axis' }),
        grid: { left: 44, right: 50, top: 32, bottom: 26 },
        xAxis: ax(p, { type: 'category', data: ind.dates.slice(from), splitLine: { show: false } }),
        yAxis: [ax(p, { type: 'value', name: '倍', nameTextStyle: { color: p.sub } }),
          ax(p, { type: 'value', name: '%', nameTextStyle: { color: p.sub }, splitLine: { show: false } })],
        series: [
          { name: '量比', type: 'bar', data: vr.map(function (v) { return { value: v, itemStyle: { color: isNum(v) && v >= 1 ? p.up : p.down, opacity: 0.7 } }; }),
            itemStyle: { color: p.up }, markLine: { symbol: 'none', silent: true, data: [{ yAxis: 1 }], lineStyle: { color: p.sub, type: 'dashed' }, label: { show: false } } },
          { name: '20日動能%', type: 'line', yAxisIndex: 1, data: roc, symbol: 'none', lineStyle: { color: p.accent, width: 1.8 }, itemStyle: { color: p.accent } }
        ]
      }), true);
    }
    setH('b2-mom-vol-foot', '量比 <b>' + (isNum(volR) ? fmt(volR, 2) + ' 倍' : DASH) + '</b>（' + (isNum(volR) ? (volR >= 1 ? '近 5 日量能高於 20 日平均' : '近 5 日量能低於 20 日平均') : DASH) +
      '）｜20 日動能 ' + spanDir(r20, fmtPct(r20)));
    status('momentum', '<b>' + esc(sr.ticker + ' ' + nm(sr.ticker)) + '</b>｜綜合動能 <b>' + total + '</b> 分（' + lbl + '）｜依規則計算，僅供參考，不構成任何投資建議');
  }

  /* ================================================================
   * 註冊視圖與事件綁定
   * ================================================================ */
  function on(id, ev, fn) { var el = $(id); if (el) el.addEventListener(ev, fn); }
  function bindAll() {
    // 產業星鏈
    qsa('[data-star-period]').forEach(function (b) {
      b.addEventListener('click', function () {
        STAR.period = b.getAttribute('data-star-period');
        qsa('[data-star-period]').forEach(function (x) { x.classList.toggle('is-active', x === b); });
        starDraw();
      });
    });
    on('b2-star-reload', 'click', function () { STAR.key = null; STAR.data = null; renderStar(); });
    on('b2-star-side', 'click', function (e) {
      var tr0 = e.target.closest('tr[data-ticker]');
      if (tr0 && tr0.getAttribute('data-ticker') !== S.ticker) A.loadTicker(tr0.getAttribute('data-ticker'), { switchView: false });
    });
    // 產業比較
    on('b2-sec-sort', 'change', function (e) { SEC.sort = e.target.value; SEC.tKey = e.target.value; SEC.tDir = -1; renderSec(); });
    qsa('#b2-sec-table th[data-sec-sort]').forEach(function (th) {
      th.style.cursor = 'pointer';
      th.setAttribute('tabindex', '0');
      var go = function () {
        var k = th.getAttribute('data-sec-sort');
        if (SEC.tKey === k) SEC.tDir = -SEC.tDir; else { SEC.tKey = k; SEC.tDir = k === 'industry' ? 1 : -1; }
        secTable();
      };
      th.addEventListener('click', go);
      th.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
    on('b2-sec-tbody', 'click', function (e) {
      var r = e.target.closest('tr[data-ind]');
      if (r) { SEC.sel = r.getAttribute('data-ind'); secTable(); secChips(); }
    });
    on('b2-sec-chips', 'click', function (e) {
      var b = e.target.closest('[data-ticker]');
      if (b) A.loadTicker(b.getAttribute('data-ticker'));
    });
    // 資金泡泡圖
    qsa('[data-bub-key]').forEach(function (b) {
      b.addEventListener('click', function () {
        BUB.key = b.getAttribute('data-bub-key');
        qsa('[data-bub-key]').forEach(function (x) { x.classList.toggle('is-active', x === b); });
        bubDraw(true);
      });
    });
    qsa('[data-bub-tab]').forEach(function (b) {
      b.addEventListener('click', function () { BUB.tab = b.getAttribute('data-bub-tab'); bubTabs(); bubDraw(false); });
    });
    on('b2-bub-search', 'input', function (e) {
      BUB.q = e.target.value.trim();
      var D = bubData();
      if (D && BUB.q) {
        var hits = D.flow.filter(function (f) { return bubMatch(f, BUB.q); });
        if (hits.length === 1) BUB.sel = hits[0].industry;
      }
      bubDraw(false);
    });
    on('b2-bub-slider', 'input', function (e) { bubStop(); BUB.idx = +e.target.value; bubDraw(false); });
    on('b2-bub-play', 'click', bubPlay);
    on('b2-bub-prev', 'click', function () { bubStop(); bubStep(-1); });
    on('b2-bub-next', 'click', function () { bubStop(); bubStep(1); });
    on('b2-bub-speed', 'click', function (e) {
      BUB.speed = BUB.speed === 1 ? 2 : 1;
      e.target.textContent = BUB.speed + 'x';
      if (BUB.timer) { bubStop(); bubPlay(); }
    });
    on('b2-bub-detail', 'click', function (e) {
      var b = e.target.closest('[data-ticker]');
      if (b) { bubStop(); A.loadTicker(b.getAttribute('data-ticker')); }
    });
    on('b2-bub-rank', 'click', function (e) {
      var r = e.target.closest('tr[data-ind]');
      if (r) { BUB.sel = r.getAttribute('data-ind'); BUB.tab = 'detail'; bubTabs(); bubDraw(false); }
    });
    // 雙股對比
    qsa('[data-cmp-range]').forEach(function (b) {
      b.addEventListener('click', function () {
        CMP.range = +b.getAttribute('data-cmp-range');
        qsa('[data-cmp-range]').forEach(function (x) { x.classList.toggle('is-active', x === b); });
        renderCmp();
      });
    });
    var ci = $('b2-cmp-input'), cmpTimer;
    if (ci) {
      ci.addEventListener('input', function () {
        clearTimeout(cmpTimer);
        cmpTimer = setTimeout(function () { var q = ci.value.trim(); cmpDD(q ? A.searchStocks(q, 8) : null); }, 80);
      });
      ci.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); var it = A.searchStocks(ci.value, 1)[0]; if (it) cmpPick(it.t); else if (ci.value.trim()) A.toast('找不到「' + ci.value.trim() + '」'); }
        else if (e.key === 'Escape') cmpDD(null);
      });
    }
    var dd = $('b2-cmp-dd');
    if (dd) {
      dd.addEventListener('mousedown', function (e) { e.preventDefault(); });
      dd.addEventListener('click', function (e) { var b = e.target.closest('[data-ticker]'); if (b) cmpPick(b.getAttribute('data-ticker')); });
    }
    document.addEventListener('click', function (e) { if (!e.target.closest('.b2-search-wrap')) cmpDD(null); });
    // K 線工作台
    qsa('[data-klab-ov]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-klab-ov');
        KL.ov[k] = !KL.ov[k];
        b.classList.toggle('is-active', KL.ov[k]);
        b.setAttribute('aria-pressed', KL.ov[k] ? 'true' : 'false');
        renderKlab();
      });
    });
    qsa('[data-klab-sub]').forEach(function (b) {
      b.addEventListener('click', function () {
        KL.sub = b.getAttribute('data-klab-sub');
        qsa('[data-klab-sub]').forEach(function (x) { x.classList.toggle('is-active', x === b); });
        renderKlab();
      });
    });
    var addLine = function () {
      var inp = $('b2-klab-price'), v = inp ? parseFloat(inp.value) : NaN;
      if (!isNum(v) || v <= 0) { A.toast('請輸入大於 0 的價格'); return; }
      var t = S.ticker, arr = klLines(t);
      if (arr.length >= 12) { A.toast('自訂線最多 12 條，請先清除'); return; }
      arr.push({ p: +v.toFixed(4), type: ($('b2-klab-type') && $('b2-klab-type').value) === 'resist' ? 'resist' : 'support' });
      A.lsSet(klKey(t), arr);
      if (inp) inp.value = '';
      renderKlab();
    };
    on('b2-klab-add', 'click', addLine);
    on('b2-klab-price', 'keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addLine(); } });
    on('b2-klab-clear', 'click', function () {
      try { localStorage.removeItem(klKey(S.ticker)); } catch (e) { /* ignore */ }
      renderKlab();
      A.toast('已清除 ' + S.ticker + ' 的自訂線');
    });
  }

  function safe(fn) { return function () { try { fn(); } catch (e) { if (window.console && console.warn) console.warn('[Batch2]', e); } }; }

  bindAll();
  A.registerView('chip-risk', { render: safe(renderChip), labels: {
    'chart-b2-vp': '28 量價分布・支撐壓力', 'chart-b2-margin': '29 融資使用率／券資比', 'chart-b2-var': '30 報酬分布與風險值', 'chart-b2-season': '31 月份季節性熱力圖' } });
  A.registerView('fundamental', { render: safe(renderFund), labels: {
    'chart-b2-rev': '24 月營收・年增率・月增率', 'chart-b2-per': '25 本益比／淨值比河流圖', 'chart-b2-div': '26 股利與殖利率', 'chart-b2-foreign': '27 外資持股比率' } });
  A.registerView('valuation', { render: safe(renderVal), labels: {
    'chart-b2-fin-eps': '32 季度營收與 EPS 趨勢', 'chart-b2-fin-margin': '33 三率與 ROE 趨勢' },
    csv: function () {
      if (!VAL.rows || !VAL.rows.length) return false;
      A.downloadCSV('財報估值_' + S.ticker + '.csv', ['季度', '營收(億)', '毛利率%', '營益率%', '淨利率%', 'EPS', 'ROE%(年化)'], VAL.rows.map(function (r) {
        var f = function (v, d) { return isNum(v) ? v.toFixed(d) : ''; };
        return [r.q, isNum(r.rev) ? (r.rev / 1e8).toFixed(2) : '', f(r.gm, 2), f(r.om, 2), f(r.nm, 2), f(r.eps, 2), f(r.roe, 2)];
      }));
    } });
  A.registerView('starlink', { render: safe(renderStar), labels: { 'chart-b2-starlink': '19 產業星鏈圖' },
    csv: function () {
      var D = STAR.data;
      if (!D) return false;
      A.downloadCSV('產業星鏈_' + D.center + '.csv', ['代號', '名稱', '成交值(億)', '今日%', '20日%', '60日%', '相關係數'], D.rows.map(function (r) {
        var f = function (v) { return isNum(v) ? v.toFixed(2) : ''; };
        return [r.t, r.n, r.val, f(r.d1), f(r.d20), f(r.d60), r.t === D.center ? '中心' : f(r.corr)];
      }));
    } });
  A.registerView('sector-cmp', { render: safe(renderSec), labels: { 'chart-b2-sector-bar': '20 產業強弱排行' }, csv: secCSV });
  A.registerView('bubble', { render: safe(renderBub), onTheme: safe(function () { bubDraw(true); }),
    labels: { 'chart-b2-bubble': '22 法人資金泡泡圖', 'chart-b2-bubble-mini': '22 產業每日買賣超' }, csv: bubCSV });
  A.registerView('compare', { render: safe(renderCmp), labels: { 'chart-b2-cmp-line': '14 雙股累積報酬對比', 'chart-b2-cmp-radar': '16 五維雷達' } });
  A.registerView('kline-lab', { render: safe(renderKlab), labels: { 'chart-b2-klab': '13 K線工作台' } });
  A.registerView('momentum', { render: safe(renderMom), labels: { 'chart-b2-mom-inst': '11 累積法人買賣超 vs 股價', 'chart-b2-mom-vol': '12 量比與 20 日動能' } });
})();
