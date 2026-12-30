/* 林會長的 AI 教室・台股儀表板 — Batch 3 視圖模組（最終批）
 * 透過 window.TWApp 橋接使用 app.js 的狀態與工具，實作：
 *   AI研判、新聞情緒、持倉警示、任務報告、條件選股進階深度篩選，
 *   以及標頭「下載全部圖表 PNG」「下載離線報告 HTML」兩項匯出。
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
  var DISC = '本內容為AI分析與AI評估，僅供參考，不構成任何投資建議。投資有賺有賠，請審慎評估、謹慎小心。';
  var BRAND = '林會長的AI教室・台股儀表板';
  var LS_HOLD = 'tw3:holdings';
  var NEWS_TTL = 6 * 3600 * 1000;

  /* ================================================================
   * 0. 共用工具
   * ================================================================ */
  function pal() {
    var p = A.pal();
    var cs = getComputedStyle(document.documentElement);
    var v = function (n, d) { var x = cs.getPropertyValue(n); return x && x.trim() ? x.trim() : d; };
    p.warn = v('--warn', p.accent);
    p.flat = v('--flat', p.sub);
    return p;
  }
  function on(id, ev, fn) { var el = $(id); if (el) el.addEventListener(ev, fn); }
  function setH(id, html) { var el = $(id); if (el) el.innerHTML = html; return el; }
  function status(id, html) {
    var el = document.querySelector('#' + id + ' .oneliner-text');
    if (el) el.innerHTML = html;
  }
  function nm(t) { return A.stockName(t) || ''; }
  function ago(days) { return A.addDays(A.refDate(), -days); }
  function spanDir(v, txt) { return '<span class="' + dirClass(v) + '">' + txt + '</span>'; }
  function sum(a) { var s = 0; for (var i = 0; i < a.length; i++) if (isNum(a[i])) s += a[i]; return s; }
  function mean(a) { var b = a.filter(isNum); return b.length ? sum(b) / b.length : null; }
  function quantile(arr, q) {
    var s = arr.filter(isNum).slice().sort(function (x, y) { return x - y; });
    if (!s.length) return null;
    var pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return s[lo] + (s[hi] - s[lo]) * (pos - lo);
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
  function kdCalc(bars, n) {
    n = n || 9;
    var K = 50, D = 50, out = [];
    for (var i = 0; i < bars.length; i++) {
      if (i < n - 1) { out.push({ k: null, d: null }); continue; }
      var hh = -Infinity, ll = Infinity;
      for (var j = i - n + 1; j <= i; j++) { hh = Math.max(hh, bars[j].high); ll = Math.min(ll, bars[j].low); }
      var rsv = hh > ll ? (bars[i].close - ll) / (hh - ll) * 100 : 50;
      K = K * 2 / 3 + rsv / 3;
      D = D * 2 / 3 + K / 3;
      out.push({ k: K, d: D });
    }
    return out;
  }
  function macdCalc(closes) {
    var e12 = ema(closes, 12), e26 = ema(closes, 26);
    var dif = closes.map(function (_, i) { return isNum(e12[i]) && isNum(e26[i]) ? e12[i] - e26[i] : null; });
    var dea = ema(dif, 9);
    return dif.map(function (v, i) { return { dif: v, dea: dea[i], osc: isNum(v) && isNum(dea[i]) ? v - dea[i] : null }; });
  }
  function atr(bars, n) {
    if (bars.length < n + 1) return null;
    var trs = [];
    for (var i = bars.length - n; i < bars.length; i++) {
      var b = bars[i], pc = bars[i - 1].close;
      trs.push(Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc)));
    }
    return mean(trs);
  }
  function maxDD(closes) {
    if (!closes.length) return null;
    var peak = -Infinity, dd = 0;
    closes.forEach(function (c) { if (c > peak) peak = c; if (peak > 0) dd = Math.min(dd, (c / peak - 1) * 100); });
    return dd;
  }
  function dailyRets(closes) {
    var r = [];
    for (var i = 1; i < closes.length; i++) if (closes[i - 1] > 0) r.push((closes[i] / closes[i - 1] - 1) * 100);
    return r;
  }
  function streakOf(vals) {
    var n = 0, sign = 0;
    for (var i = 0; i < vals.length; i++) {
      var v = vals[i], s = !isNum(v) ? 0 : v > 0 ? 1 : v < 0 ? -1 : 0;
      if (s === 0 || (sign && s !== sign)) break;
      sign = s; n++;
    }
    return n * sign;
  }
  function streakTxt(s) { return !s ? '無連續' : '連 ' + Math.abs(s) + ' 日' + (s > 0 ? '買超' : '賣超'); }
  function quote(t) {
    var st = A.localStock(t), it = S.allMap[t] || {};
    return {
      close: st ? st.close : it.c, pct: st ? st.change_pct : it.pct, vol: st ? st.volume_lots : it.vol,
      pe: st && st.pe !== undefined ? st.pe : it.pe, pb: st && st.pb !== undefined ? st.pb : it.pb,
      yld: st && st.yield_pct !== undefined ? st.yield_pct : it.yld, val: st && isNum(st.turnover_b) ? st.turnover_b : it.val,
      ma60: st && isNum(st.ma60) ? st.ma60 : (S.series && S.series.ticker === t && S.series.k ? S.series.k.ma60 : null),
      isEtf: st ? !!st.is_etf : !!it.e || A.isEtfCode(t)
    };
  }
  function sigLevel(label) {
    return { 'AI多方訊號🔥': 5, '強勢升溫': 4, 'AI中性・盤整觀察': 3, '轉弱降溫': 2, 'AI空方警示❄️': 1 }[label] || 3;
  }
  function sigBadge(label) { return '<span class="b3-signal sig-' + sigLevel(label) + '">' + esc(label) + '</span>'; }
  function heatLevel(s) { return isNum(s) ? clamp(Math.round(s / 20), 0, 5) : 0; }
  function copyText(txt) {
    var done = function () { A.toast('已複製到剪貼簿'); };
    var fallback = function () {
      var ta = document.createElement('textarea');
      ta.value = txt; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta); ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      A.toast(ok ? '已複製到剪貼簿' : '此瀏覽器不支援自動複製，請手動選取文字');
    };
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      navigator.clipboard.writeText(txt).then(done, fallback);
    } else fallback();
  }
  function seriesReady() { return !!(S.series && S.series.ticker === S.ticker && S.series.k); }
  var TOK = {};
  function tok(v) { TOK[v] = (TOK[v] || 0) + 1; return TOK[v]; }
  function alive(v, k) { return TOK[v] === k && S.view === v; }
  function safe(fn) { return function () { try { return fn.apply(null, arguments); } catch (e) { if (window.console && console.warn) console.warn('[Batch3]', e); } }; }
  function safeLink(u) { return /^https?:\/\//i.test(String(u || '')) ? String(u) : ''; }

  /* ================================================================
   * 1. AI研判：規則報告計算（同時供離線報告 HTML 使用）
   * ================================================================ */
  var EPS = {};
  function quarterOf(date) {
    var y = date.slice(0, 4), m = parseInt(date.slice(5, 7), 10);
    return y + ' Q' + Math.ceil(m / 3);
  }
  function loadEps(t) {
    var st = A.localStock(t);
    if (st && Array.isArray(st.eps_quarters) && st.eps_quarters.length) return Promise.resolve(st.eps_quarters.slice(0, 4));
    if (quote(t).isEtf) return Promise.resolve([]);
    if (EPS[t]) return Promise.resolve(EPS[t]);
    return A.fmFetch('TaiwanStockFinancialStatements', t, ago(560), function (d) {
      return d.filter(function (r) { return r.type === 'EPS'; }).map(function (r) { return [r.date, r.value]; });
    }).then(function (rows) {
      var out = rows.slice().sort(function (a, b) { return a[0] < b[0] ? 1 : -1; }).slice(0, 4)
        .map(function (r) { return { quarter: quarterOf(r[0]), eps: isNum(r[1]) ? r[1] : null }; });
      EPS[t] = out;
      return out;
    }).catch(function () { return []; });
  }
  var INSTX = {};
  function loadInst(t) {
    var inst = (S.series && S.series.ticker === t && S.series.inst) || [];
    if (inst.length >= 10) return Promise.resolve(inst);
    if (INSTX[t]) return Promise.resolve(INSTX[t]);
    return A.fmInst(t, ago(45)).then(function (rows) {
      INSTX[t] = rows.length > inst.length ? rows : inst;
      return INSTX[t];
    }).catch(function () { return inst; });
  }

  function computeReport(series, inst, eps) {
    var k = series.k, ind = series.ind, bars = series.bars, n = bars.length;
    var sc = A.scores(series);
    var label = A.scoreLabel(sc.total);
    var closes = ind.closes;
    var R = { t: series.ticker, name: nm(series.ticker), k: k, sc: sc, label: label, total: sc.total, date: k.date };
    // 技術
    var hi60 = n ? Math.max.apply(null, bars.slice(-60).map(function (b) { return b.high; })) : null;
    var lo60 = n ? Math.min.apply(null, bars.slice(-60).map(function (b) { return b.low; })) : null;
    var kd = kdCalc(bars, 9), mc = macdCalc(closes);
    var kdL = kd[n - 1] || {}, kdP = kd[n - 2] || {}, mcL = mc[n - 1] || {}, mcP = mc[n - 2] || {};
    var mas = [k.ma5, k.ma10, k.ma20, k.ma60];
    var align = !mas.every(isNum) ? 'na'
      : (k.ma5 > k.ma10 && k.ma10 > k.ma20 && k.ma20 > k.ma60) ? 'bull'
      : (k.ma5 < k.ma10 && k.ma10 < k.ma20 && k.ma20 < k.ma60) ? 'bear' : 'mixed';
    R.tech = {
      close: k.close, ma5: k.ma5, ma10: k.ma10, ma20: k.ma20, ma60: k.ma60, align: align,
      resist20: k.resist, resist60: isFinite(hi60) ? hi60 : null, support20: k.support, support60: isFinite(lo60) ? lo60 : null,
      rsi: k.rsi, k: kdL.k, d: kdL.d, kCross: isNum(kdL.k) && isNum(kdP.k) && isNum(kdP.d) ? (kdP.k <= kdP.d && kdL.k > kdL.d ? 'gold' : kdP.k >= kdP.d && kdL.k < kdL.d ? 'dead' : '') : '',
      dif: mcL.dif, dea: mcL.dea, osc: mcL.osc, oscPrev: mcP.osc
    };
    // 量能與法人
    var vols = ind.vols;
    var v5 = vols.length >= 5 ? mean(vols.slice(-5)) : null, v20 = vols.length >= 20 ? mean(vols.slice(-20)) : null;
    inst = inst || [];
    var take = function (key, m) { return inst.slice(0, m).map(function (x) { return x[key]; }); };
    var cnt5 = Math.min(5, inst.length);
    R.flow = {
      v5: v5, v20: v20, ratio: isNum(v5) && isNum(v20) && v20 > 0 ? v5 / v20 : null, days: cnt5,
      lastDate: inst[0] ? inst[0].date : null,
      f1: inst[0] ? inst[0].foreign_lots : null, t1: inst[0] ? inst[0].trust_lots : null, d1: inst[0] ? inst[0].dealer_lots : null,
      f5: cnt5 ? sum(take('foreign_lots', 5)) : null, t5: cnt5 ? sum(take('trust_lots', 5)) : null, d5: cnt5 ? sum(take('dealer_lots', 5)) : null,
      fS: streakOf(take('foreign_lots', 60)), tS: streakOf(take('trust_lots', 60)), dS: streakOf(take('dealer_lots', 60))
    };
    R.flow.tot5 = cnt5 ? (R.flow.f5 || 0) + (R.flow.t5 || 0) + (R.flow.d5 || 0) : null;
    // 估值
    R.val = { pe: k.pe, pb: k.pb, yld: k.yld, isEtf: k.isEtf, eps: eps || [] };
    R.val.eps4 = R.val.eps.length >= 4 && R.val.eps.every(function (e) { return isNum(e.eps); }) ? sum(R.val.eps.map(function (e) { return e.eps; })) : null;
    // 風險
    var c260 = closes.slice(-250), rets = dailyRets(c260);
    var a14 = atr(bars, 14);
    R.risk = {
      annVol: sc.ann60, mdd: maxDD(c260), var95: rets.length >= 60 ? quantile(rets, 0.05) : null,
      atr: a14, warnLine: isNum(a14) && isNum(k.close) ? k.close - 2 * a14 : null, bias: sc.bias, riskIdx: sc.riskIdx,
      retDays: rets.length
    };
    // 條列重點
    var good = [], neu = [], bad = [];
    var T = R.tech, F = R.flow, V = R.val, K = R.risk, d = pd(k.close);
    if (T.align === 'bull') good.push('均線呈多頭排列（MA5 > MA10 > MA20 > MA60），趨勢結構偏強');
    else if (T.align === 'bear') bad.push('均線呈空頭排列（MA5 < MA10 < MA20 < MA60），趨勢結構偏弱');
    else if (T.align === 'mixed') neu.push('均線排列交錯，趨勢方向尚未一致');
    if (isNum(T.ma60) && isNum(k.close)) (k.close >= T.ma60 ? good : bad).push('收盤 ' + fmt(k.close, d) + (k.close >= T.ma60 ? ' 位於季線（MA60 ' + fmt(T.ma60, d) + '）之上' : ' 位於季線（MA60 ' + fmt(T.ma60, d) + '）之下'));
    if (isNum(T.rsi)) {
      if (T.rsi >= 70) bad.push('RSI14 = ' + fmt(T.rsi, 1) + '，進入相對高檔區，短線震盪機率提高');
      else if (T.rsi <= 30) bad.push('RSI14 = ' + fmt(T.rsi, 1) + '，處於相對低檔區，走勢偏弱');
      else neu.push('RSI14 = ' + fmt(T.rsi, 1) + '，位於 30～70 中性區間');
    }
    if (T.kCross === 'gold') good.push('KD 出現黃金交叉（K ' + fmt(T.k, 1) + ' 上穿 D ' + fmt(T.d, 1) + '）');
    else if (T.kCross === 'dead') bad.push('KD 出現死亡交叉（K ' + fmt(T.k, 1) + ' 下穿 D ' + fmt(T.d, 1) + '）');
    if (isNum(T.osc)) (T.osc > 0 ? good : bad).push('MACD 柱狀體 ' + (T.osc > 0 ? '為正' : '為負') + '（DIF − DEA = ' + fmtSigned(T.osc, 2) + '）' +
      (isNum(T.oscPrev) ? (Math.abs(T.osc) > Math.abs(T.oscPrev) ? '，幅度擴大' : '，幅度收斂') : ''));
    if (isNum(F.ratio)) {
      if (F.ratio >= 1.5) neu.push('量比 ' + fmt(F.ratio, 2) + '，近 5 日成交量明顯大於 20 日均量');
      else if (F.ratio <= 0.7) neu.push('量比 ' + fmt(F.ratio, 2) + '，近期量能明顯縮小');
      else neu.push('量比 ' + fmt(F.ratio, 2) + '，量能接近 20 日平均');
    }
    if (isNum(F.tot5)) (F.tot5 >= 0 ? good : bad).push('近 ' + F.days + ' 日三大法人合計淨' + (F.tot5 >= 0 ? '買超 ' : '賣超 ') + fmtInt(Math.abs(F.tot5)) + ' 張');
    if (Math.abs(F.fS) >= 3) (F.fS > 0 ? good : bad).push('外資' + streakTxt(F.fS));
    if (Math.abs(F.tS) >= 3) (F.tS > 0 ? good : bad).push('投信' + streakTxt(F.tS));
    if (!V.isEtf && isNum(V.pe)) neu.push('本益比 ' + fmt(V.pe, 2) + ' 倍' + (isNum(V.pb) ? '、股價淨值比 ' + fmt(V.pb, 2) + ' 倍' : ''));
    if (isNum(V.yld) && V.yld > 0) (V.yld >= 5 ? good : neu).push('殖利率 ' + fmt(V.yld, 2) + '%' + (V.yld >= 5 ? '，屬於相對高殖利率' : ''));
    if (V.eps.length >= 2 && isNum(V.eps[0].eps) && isNum(V.eps[1].eps)) {
      var e0 = V.eps[0], e1 = V.eps[1];
      if (e0.eps < 0) bad.push('最近一季（' + e0.quarter + '）EPS 為負（' + fmt(e0.eps, 2) + ' 元）');
      else (e0.eps >= e1.eps ? good : neu).push('最近一季（' + e0.quarter + '）EPS ' + fmt(e0.eps, 2) + ' 元，' + (e0.eps >= e1.eps ? '高於' : '低於') + '前一季 ' + fmt(e1.eps, 2) + ' 元');
    }
    if (isNum(K.annVol)) (K.annVol >= 45 ? bad : neu).push('近 60 日年化波動 ' + fmt(K.annVol, 1) + '%' + (K.annVol >= 45 ? '，波動偏大' : ''));
    if (isNum(K.mdd) && K.mdd <= -25) bad.push('近一年最大回撤 ' + fmt(K.mdd, 1) + '%，曾有較深的拉回');
    if (isNum(K.bias) && Math.abs(K.bias) >= 8) bad.push('與月線（MA20）乖離 ' + fmtPct(K.bias, 1) + '，乖離偏大');
    if (isNum(K.warnLine)) neu.push('風險警戒線參考位約 ' + fmt(K.warnLine, d) + '（收盤 − 2 × ATR14）');
    R.points = { good: good, neu: neu, bad: bad };
    R.oneliner = A.scoreLabel(sc.total) + '｜AI綜合評分 ' + Math.round(sc.total) + ' / 100｜' +
      (T.align === 'bull' ? '均線多頭排列' : T.align === 'bear' ? '均線空頭排列' : '均線排列交錯') +
      (isNum(F.tot5) ? '，近 ' + F.days + ' 日法人淨' + (F.tot5 >= 0 ? '買超' : '賣超') + ' ' + fmtInt(Math.abs(F.tot5)) + ' 張' : '') +
      (isNum(K.annVol) ? '，年化波動 ' + fmt(K.annVol, 1) + '%' : '');
    return R;
  }

  var AI = { R: null, t: null };
  function rng(a, b, d) {
    if (isNum(a) && isNum(b) && Math.abs(a - b) < 1e-9) return fmt(a, d);
    return fmt(a, d) + '～' + fmt(b, d);
  }
  function kv(label, val, cls) {
    return '<div class="b3-kv"><span class="b3-kv-k">' + label + '</span><span class="b3-kv-v tabular ' + (cls || '') + '">' + val + '</span></div>';
  }
  function narr(head, kvs, text) {
    return (head ? '<div class="b3-narr-head">' + head + '</div>' : '') + '<div class="b3-kv-grid">' + kvs.join('') + '</div>' +
      (text ? '<p class="b3-narr-text"><span class="b3-ai-view">AI觀點</span>' + text + '</p>' : '');
  }
  function renderAI() {
    var V = 'ai-report';
    if (!seriesReady()) { status('b3-ai-status', '載入 <b>' + esc(S.ticker + ' ' + nm(S.ticker)) + '</b> 資料中…'); return; }
    var series = S.series, t = series.ticker, k0 = tok(V);
    if (!series.bars.length) { status('b3-ai-status', '<b>' + esc(t) + '</b> 目前沒有日K資料（—），無法產生 AI研判。'); return; }
    status('b3-ai-status', '整理 <b>' + esc(t + ' ' + nm(t)) + '</b> 的 AI研判中（法人、EPS 補充資料載入中）…');
    drawAI(computeReport(series, series.inst, (A.localStock(t) || {}).eps_quarters || []));
    Promise.all([loadInst(t), loadEps(t)]).then(function (res) {
      if (!alive(V, k0) || S.series !== series) return;
      drawAI(computeReport(series, res[0], res[1]));
      status('b3-ai-status', '<b>' + esc(t + ' ' + nm(t)) + '</b>｜資料日 ' + esc(series.k.date || DASH) + '｜' + RULE);
    });
  }
  function drawAI(R) {
    AI.R = R; AI.t = R.t;
    var k = R.k, d = pd(k.close), T = R.tech, F = R.flow, Vv = R.val, K = R.risk;
    setH('b3-ai-stock', '<b>' + esc(R.t) + '</b> ' + esc(R.name) + (isNum(k.close) ? ' <span class="' + dirClass(k.chg) + '">' + fmt(k.close, d) + ' ' + fmtPct(k.chgPct) + '</span>' : ''));
    var heat = $('b3-ai-heat');
    if (heat) { heat.className = 'ai-heat heat-' + heatLevel(R.total); heat.textContent = 'AI熱度 ' + A.heatStars(R.total); }
    var sg = $('b3-ai-signal');
    if (sg) { sg.className = 'b3-signal sig-' + sigLevel(R.label); sg.textContent = R.label; }
    var scEl = $('b3-ai-score');
    if (scEl) scEl.textContent = isNum(R.total) ? String(Math.round(R.total)) : DASH;
    setH('b3-ai-oneliner', esc(R.oneliner));
    // 雷達
    var c = A.mkChart('chart-b3-ai-radar', 260, 280), p = pal();
    if (c) {
      c.setOption(merge(A.baseOpt(p), {
        tooltip: A.baseOpt(p).tooltip,
        radar: { radius: '64%', center: ['50%', '54%'], splitNumber: 4,
          indicator: R.sc.axes.map(function (a) { return { name: a.name, max: 100 }; }),
          axisName: { color: p.sub, fontSize: 11 }, splitLine: { lineStyle: { color: p.grid } },
          splitArea: { show: false }, axisLine: { lineStyle: { color: p.grid } } },
        series: [{ type: 'radar', name: 'AI評估分數', symbolSize: 4,
          data: [{ value: R.sc.axes.map(function (a) { return Math.round(a.v); }), name: 'AI評估分數',
            areaStyle: { color: p.primary, opacity: 0.25 }, lineStyle: { color: p.primary, width: 2 }, itemStyle: { color: p.primary } }] }]
      }), true);
    }
    // 1 技術
    var alignTxt = { bull: '多頭排列', bear: '空頭排列', mixed: '排列交錯', na: DASH }[T.align];
    var pos = function (ma) { return isNum(ma) && isNum(k.close) ? (k.close >= ma ? '之上' : '之下') : DASH; };
    setH('b3-ai-c1', narr('', [
      kv('收盤價', fmt(k.close, d), dirClass(k.chg)), kv('均線排列', alignTxt, T.align === 'bull' ? 'is-up' : T.align === 'bear' ? 'is-down' : ''),
      kv('MA5／MA10', fmt(T.ma5, d) + '／' + fmt(T.ma10, d)), kv('MA20／MA60', fmt(T.ma20, d) + '／' + fmt(T.ma60, d)),
      kv('AI評估壓力區／上檔參考位', rng(T.resist20, T.resist60, d), 'is-up'),
      kv('AI評估支撐區／下檔參考位', rng(T.support20, T.support60, d), 'is-down'),
      kv('RSI14', fmt(T.rsi, 1)), kv('KD(9,3,3)', 'K ' + fmt(T.k, 1) + '／D ' + fmt(T.d, 1)),
      kv('MACD DIF／DEA', fmt(T.dif, 2) + '／' + fmt(T.dea, 2)), kv('MACD 柱狀(DIF−DEA)', fmtSigned(T.osc, 2), dirClass(T.osc))
    ], '收盤位於月線（MA20）' + pos(T.ma20) + '、季線（MA60）' + pos(T.ma60) + '，均線' + alignTxt + '。' +
      (isNum(T.rsi) ? 'RSI14 ' + fmt(T.rsi, 1) + (T.rsi >= 70 ? '（相對高檔）' : T.rsi <= 30 ? '（相對低檔）' : '（中性區間）') + '；' : '') +
      (T.kCross === 'gold' ? 'KD 剛出現黃金交叉；' : T.kCross === 'dead' ? 'KD 剛出現死亡交叉；' : '') +
      (isNum(T.osc) ? 'MACD 柱狀體' + (T.osc > 0 ? '為正，動能偏多方' : '為負，動能偏空方') + '。' : '') +
      '上檔參考近 20／60 日高點，下檔參考近 20／60 日低點。'));
    // 2 量能籌碼
    var lots = function (v) { return isNum(v) ? spanDir(v, fmtSigned(v, 0) + ' 張') : DASH; };
    setH('b3-ai-c2', narr('', [
      kv('近 5 日均量', isNum(F.v5) ? fmtInt(F.v5) + ' 張' : DASH), kv('近 20 日均量', isNum(F.v20) ? fmtInt(F.v20) + ' 張' : DASH),
      kv('量比（5日／20日）', isNum(F.ratio) ? fmt(F.ratio, 2) : DASH, isNum(F.ratio) && F.ratio >= 1 ? 'is-up' : ''),
      kv('法人資料日', esc(F.lastDate || DASH)),
      kv('外資 最新／近' + (F.days || 5) + '日', lots(F.f1) + '／' + lots(F.f5)), kv('外資連續', streakTxt(F.fS), F.fS > 0 ? 'is-up' : F.fS < 0 ? 'is-down' : ''),
      kv('投信 最新／近' + (F.days || 5) + '日', lots(F.t1) + '／' + lots(F.t5)), kv('投信連續', streakTxt(F.tS), F.tS > 0 ? 'is-up' : F.tS < 0 ? 'is-down' : ''),
      kv('自營 最新／近' + (F.days || 5) + '日', lots(F.d1) + '／' + lots(F.d5)), kv('自營連續', streakTxt(F.dS), F.dS > 0 ? 'is-up' : F.dS < 0 ? 'is-down' : '')
    ], (isNum(F.ratio) ? '近 5 日均量為 20 日均量的 ' + fmt(F.ratio, 2) + ' 倍' + (F.ratio >= 1.5 ? '，量能明顯放大' : F.ratio <= 0.7 ? '，量能偏冷' : '，量能持平') + '。' : '量能資料不足（—）。') +
      (isNum(F.tot5) ? '近 ' + F.days + ' 日三大法人合計淨' + (F.tot5 >= 0 ? '買超' : '賣超') + ' ' + fmtInt(Math.abs(F.tot5)) + ' 張；外資' + streakTxt(F.fS) + '、投信' + streakTxt(F.tS) + '。' : '法人資料暫不可用（—）。')));
    // 3 估值
    var epsRows = Vv.eps.length ? Vv.eps.map(function (e) { return kv(esc(e.quarter) + ' EPS', isNum(e.eps) ? fmt(e.eps, 2) + ' 元' : DASH, dirClass(e.eps)); }) : [kv('近四季 EPS', Vv.isEtf ? 'ETF 無 EPS（—）' : DASH)];
    setH('b3-ai-c3', narr('', [
      kv('本益比', isNum(Vv.pe) ? fmt(Vv.pe, 2) + ' 倍' : DASH), kv('股價淨值比', isNum(Vv.pb) ? fmt(Vv.pb, 2) + ' 倍' : DASH),
      kv('殖利率', isNum(Vv.yld) ? fmt(Vv.yld, 2) + '%' : DASH), kv('近四季 EPS 合計', isNum(Vv.eps4) ? fmt(Vv.eps4, 2) + ' 元' : DASH)
    ].concat(epsRows), Vv.isEtf ? '此為 ETF，主要觀察殖利率與追蹤指數表現；ETF 沒有本益比與 EPS 資料。'
      : (isNum(Vv.pe) ? '目前本益比 ' + fmt(Vv.pe, 2) + ' 倍' + (Vv.pe < 12 ? '，位於相對低本益比區' : Vv.pe > 30 ? '，位於相對高本益比區' : '，位於一般區間') + '。' : '本益比資料不可用（虧損或無資料，—）。') +
        (isNum(Vv.eps4) ? '近四季 EPS 合計 ' + fmt(Vv.eps4, 2) + ' 元。' : '')));
    // 4 風險
    setH('b3-ai-c4', narr('', [
      kv('年化波動（60日）', isNum(K.annVol) ? fmt(K.annVol, 1) + '%' : DASH), kv('近一年最大回撤 MDD', isNum(K.mdd) ? fmt(K.mdd, 1) + '%' : DASH, 'is-down'),
      kv('VaR95（單日）', isNum(K.var95) ? fmt(K.var95, 2) + '%' : DASH, 'is-down'), kv('ATR14', fmt(K.atr, d)),
      kv('風險警戒線參考位', fmt(K.warnLine, d), 'is-warn'), kv('月線乖離', isNum(K.bias) ? fmtPct(K.bias, 1) : DASH, dirClass(K.bias)),
      kv('AI風險指數', isNum(K.riskIdx) ? Math.round(K.riskIdx) + ' / 100' : DASH)
    ], (isNum(K.var95) ? '依近 ' + K.retDays + ' 個交易日統計，最差 5% 的交易日單日跌幅約在 ' + fmt(Math.abs(K.var95), 2) + '% 以上。' : '') +
      (isNum(K.warnLine) ? '以收盤 − 2 × ATR14 推算，風險警戒線參考位約 ' + fmt(K.warnLine, d) + '。' : '') + '以上皆為歷史統計，不代表未來。'));
    // 5 重點
    var li = function (arr, cls) {
      return arr.length ? arr.map(function (x) { return '<li class="' + cls + '">' + esc(x) + '</li>'; }).join('') : '<li class="b3-pt-none">目前無符合規則的項目</li>';
    };
    setH('b3-ai-c5', '<div class="b3-pt-col"><div class="b3-pt-head is-up">優勢觀察 <span class="ai-pill">AI評估重點</span></div><ul>' + li(R.points.good, 'b3-pt-good') + '</ul></div>' +
      '<div class="b3-pt-col"><div class="b3-pt-head">中性事實 <span class="ai-pill">AI評估重點</span></div><ul>' + li(R.points.neu, 'b3-pt-neu') + '</ul></div>' +
      '<div class="b3-pt-col"><div class="b3-pt-head is-down">風險留意 <span class="ai-pill is-eval">AI評估重點</span></div><ul>' + li(R.points.bad, 'b3-pt-bad') + '</ul></div>');
  }
  function reportText(R) {
    var k = R.k, d = pd(k.close), T = R.tech, F = R.flow, V = R.val, K = R.risk;
    var L = [];
    L.push('【' + BRAND + '｜AI研判】' + R.t + ' ' + R.name + '（資料日 ' + (R.date || DASH) + '）');
    L.push('AI評估狀態：' + R.label + '｜AI熱度 ' + A.heatStars(R.total) + '｜AI綜合評分 ' + Math.round(R.total) + ' / 100');
    L.push('收盤 ' + fmt(k.close, d) + '（' + fmtPct(k.chgPct) + '）');
    L.push('');
    L.push('■ 技術趨勢與均線結構（AI分析）');
    L.push('MA5/10/20/60：' + [T.ma5, T.ma10, T.ma20, T.ma60].map(function (v) { return fmt(v, d); }).join(' / '));
    L.push('AI評估壓力區／上檔參考位：' + rng(T.resist20, T.resist60, d));
    L.push('AI評估支撐區／下檔參考位：' + rng(T.support20, T.support60, d));
    L.push('RSI14 ' + fmt(T.rsi, 1) + '｜KD K ' + fmt(T.k, 1) + ' / D ' + fmt(T.d, 1) + '｜MACD 柱狀 ' + fmtSigned(T.osc, 2));
    L.push('■ 量能與法人籌碼（AI評估）');
    L.push('量比（5日/20日）' + (isNum(F.ratio) ? fmt(F.ratio, 2) : DASH) + '｜近' + (F.days || 5) + '日 外資 ' + fmtSigned(F.f5, 0) + ' 張、投信 ' + fmtSigned(F.t5, 0) + ' 張、自營 ' + fmtSigned(F.d5, 0) + ' 張');
    L.push('■ 估值與基本面（AI分析）');
    L.push('本益比 ' + fmt(V.pe, 2) + '｜淨值比 ' + fmt(V.pb, 2) + '｜殖利率 ' + (isNum(V.yld) ? fmt(V.yld, 2) + '%' : DASH) +
      (V.eps.length ? '｜EPS ' + V.eps.map(function (e) { return e.quarter + ' ' + fmt(e.eps, 2); }).join('、') : ''));
    L.push('■ 波動與風險（AI評估）');
    L.push('年化波動 ' + (isNum(K.annVol) ? fmt(K.annVol, 1) + '%' : DASH) + '｜MDD ' + (isNum(K.mdd) ? fmt(K.mdd, 1) + '%' : DASH) +
      '｜VaR95 ' + (isNum(K.var95) ? fmt(K.var95, 2) + '%' : DASH) + '｜風險警戒線參考位 ' + fmt(K.warnLine, d));
    L.push('■ AI評估重點');
    R.points.good.forEach(function (x) { L.push('＋ ' + x); });
    R.points.neu.forEach(function (x) { L.push('・ ' + x); });
    R.points.bad.forEach(function (x) { L.push('－ ' + x); });
    L.push('');
    L.push(DISC);
    return L.join('\n');
  }
  function currentReport() {
    if (!seriesReady() || !S.series.bars.length) return null;
    if (AI.R && AI.t === S.ticker && AI.R.k === S.series.k) return AI.R;
    return computeReport(S.series, S.series.inst, (A.localStock(S.ticker) || {}).eps_quarters || []);
  }

  /* ================================================================
   * 2. 新聞情緒
   * ================================================================ */
  var POS_KW = ['成長', '創高', '新高', '獲利', '大增', '擴產', '訂單', '強勁', '亮眼', '配息', '填息', '突破', '漲停', '上修', 'AI', '受惠'];
  var NEG_KW = ['下滑', '虧損', '衰退', '下修', '裁員', '訴訟', '重挫', '跌停', '減產', '衝擊', '警報', '風險', '走弱', '違約', '調查'];
  var NCAT = { pos: '偏多題材🔥', neu: '中性資訊', neg: '風險留意❄️' };
  var NEWS = { t: null, rows: [], f: 'all', err: false };
  function cleanTitle(title, source) {
    var s = String(title || '').trim();
    if (source) {
      var suf = ' - ' + source;
      if (s.slice(-suf.length) === suf) s = s.slice(0, -suf.length);
    }
    return s;
  }
  function classify(title) {
    var p = POS_KW.filter(function (w) { return title.indexOf(w) >= 0; });
    var n = NEG_KW.filter(function (w) { return title.indexOf(w) >= 0; });
    var c = p.length > n.length ? 'pos' : n.length > p.length ? 'neg' : 'neu';
    return { c: c, hits: p.concat(n) };
  }
  function compactNews(data) {
    var seen = {}, out = [];
    data.forEach(function (r) {
      var title = cleanTitle(r.title, r.source);
      if (!title || seen[title]) return;
      seen[title] = 1;
      out.push([String(r.date || ''), String(r.source || ''), title, String(r.link || '')]);
    });
    out.sort(function (a, b) { return a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0; });
    return out.slice(0, 300);
  }
  function newsDays() {
    var d = new Date(), out = [];
    var z = function (n) { return (n < 10 ? '0' : '') + n; };
    for (var i = 0; i < 30; i++) {
      out.push(d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()));
      d.setDate(d.getDate() - 1);
    }
    return out;
  }
  function renderNews() {
    var V = 'news', t = S.ticker, k0 = tok(V);
    if (NEWS.t === t && !NEWS.err && NEWS.rows.length) drawNews();
    else { setH('b3-news-list', '<li class="placeholder-muted">載入中…</li>'); setH('b3-news-kpis', ''); }
    status('b3-news-status', '載入 <b>' + esc(t + ' ' + nm(t)) + '</b> 近 30 日新聞中…');
    // FinMind 免費版新聞每次只回傳單日資料：逐日抓取（每批 6 天），每天各自快取 6 小時
    var days = newsDays(), got = [], ok = 0, i = 0;
    var step = function () {
      if (!alive(V, k0) || S.ticker !== t) return;
      if (i >= days.length) {
        NEWS.t = t; NEWS.err = ok === 0;
        var seen = {};
        NEWS.rows = got.filter(function (r) { if (seen[r[2]]) return false; seen[r[2]] = 1; return true; })
          .sort(function (a, b) { return a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0; })
          .map(function (r) { var c = classify(r[2]); return { date: r[0], src: r[1], title: r[2], link: r[3], c: c.c, hits: c.hits }; });
        drawNews();
        return;
      }
      var batch = days.slice(i, i + 6); i += 6;
      Promise.all(batch.map(function (dd) {
        return A.fmFetch('TaiwanStockNews', t, dd, compactNews, NEWS_TTL).then(function (rows) { ok++; got = got.concat(rows); }).catch(function () { /* 單日失敗略過 */ });
      })).then(function () {
        if (!alive(V, k0) || S.ticker !== t) return;
        status('b3-news-status', '載入 <b>' + esc(t + ' ' + nm(t)) + '</b> 近 30 日新聞中…（' + Math.min(i, days.length) + ' / ' + days.length + ' 天）');
        step();
      });
    };
    step();
  }
  function drawNews() {
    var t = NEWS.t, rows = NEWS.rows, p = pal();
    var cnt = { pos: 0, neu: 0, neg: 0 };
    rows.forEach(function (r) { cnt[r.c]++; });
    var kpi = function (l, v, cls, note) {
      return '<div class="b2-kpi"><div class="b2-kpi-label">' + l + '</div><div class="b2-kpi-val ' + (cls || '') + '">' + v + '</div><div class="b2-kpi-note">' + note + '</div></div>';
    };
    var tot = rows.length;
    var share = function (n) { return tot ? '占 ' + fmt(n / tot * 100, 1) + '%' : DASH; };
    setH('b3-news-kpis', kpi('近30日新聞總數', NEWS.err ? DASH : fmtInt(tot), '', '<span class="ai-pill">AI分析</span>') +
      kpi('偏多題材篇數🔥', NEWS.err ? DASH : fmtInt(cnt.pos), 'is-up', share(cnt.pos)) +
      kpi('中性資訊篇數', NEWS.err ? DASH : fmtInt(cnt.neu), '', share(cnt.neu)) +
      kpi('風險留意篇數❄️', NEWS.err ? DASH : fmtInt(cnt.neg), 'is-down', share(cnt.neg)));
    var c = A.mkChart('chart-b3-news', 440, 300);
    if (NEWS.err) {
      A.noData('chart-b3-news', '新聞資料暫時無法取得（—）');
      status('b3-news-status', '<b>' + esc(t + ' ' + nm(t)) + '</b>｜FinMind 新聞資料暫時無法取得（—），請稍後再試。');
    } else if (!tot) {
      A.noData('chart-b3-news', '近 30 日沒有相關新聞（—）');
      status('b3-news-status', '<b>' + esc(t + ' ' + nm(t)) + '</b>｜近 30 日沒有找到相關新聞。');
    } else if (c) {
      var byDay = {};
      rows.forEach(function (r) { var dd = r.date.slice(0, 10); var o = byDay[dd] || (byDay[dd] = { pos: 0, neu: 0, neg: 0 }); o[r.c]++; });
      var days = Object.keys(byDay).sort();
      var narrow = (c.getDom().clientWidth || window.innerWidth) < 640;
      var bar = function (key, name, color) {
        return { type: 'bar', name: name, stack: 'n', xAxisIndex: 0, yAxisIndex: 0, barMaxWidth: 16, itemStyle: { color: color },
          data: days.map(function (dd) { return byDay[dd][key]; }) };
      };
      c.setOption(merge(A.baseOpt(p), {
        tooltip: merge(A.baseOpt(p).tooltip, { trigger: 'item' }),
        legend: { top: 0, textStyle: { color: p.sub, fontSize: 11 }, itemWidth: 12, itemHeight: 8, data: [NCAT.pos, NCAT.neu, NCAT.neg] },
        grid: narrow ? { left: 34, right: 12, top: 250, bottom: 28 } : { left: '44%', right: 16, top: 34, bottom: 28 },
        xAxis: merge(A.axisStyle(p), { type: 'category', data: days.map(function (dd) { return dd.slice(5); }), splitLine: { show: false } }),
        yAxis: merge(A.axisStyle(p), { type: 'value', minInterval: 1, name: '篇', nameTextStyle: { color: p.sub, fontSize: 10 } }),
        series: [
          { type: 'pie', name: '新聞情緒分布', radius: narrow ? ['26%', '40%'] : ['38%', '62%'], center: narrow ? ['50%', '28%'] : ['21%', '55%'],
            label: { color: p.text, fontSize: 11, formatter: '{b}\n{c} 篇' }, itemStyle: { borderColor: p.card, borderWidth: 2 },
            data: [{ name: NCAT.pos, value: cnt.pos, itemStyle: { color: p.up } }, { name: NCAT.neu, value: cnt.neu, itemStyle: { color: p.flat } },
              { name: NCAT.neg, value: cnt.neg, itemStyle: { color: p.down } }] },
          bar('pos', NCAT.pos, p.up), bar('neu', NCAT.neu, p.flat), bar('neg', NCAT.neg, p.down)
        ]
      }), true);
      status('b3-news-status', '<b>' + esc(t + ' ' + nm(t)) + '</b>｜近 30 日 ' + fmtInt(tot) + ' 篇｜偏多題材 ' + cnt.pos + '・中性 ' + cnt.neu + '・風險留意 ' + cnt.neg +
        '｜依標題關鍵字規則分類，AI分析僅供參考');
    }
    drawNewsList();
  }
  function drawNewsList() {
    var list = $('b3-news-list');
    if (!list) return;
    qsa('#b3-news-filters [data-news-f]').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-news-f') === NEWS.f); });
    if (NEWS.err) { list.innerHTML = '<li class="b2-empty">新聞資料暫時無法取得（—）</li>'; return; }
    var rows = NEWS.rows.filter(function (r) { return NEWS.f === 'all' || r.c === NEWS.f; });
    if (!rows.length) { list.innerHTML = '<li class="b2-empty">' + (NEWS.rows.length ? '此類別沒有新聞' : '近 30 日沒有相關新聞（—）') + '</li>'; return; }
    list.innerHTML = rows.slice(0, 200).map(function (r) {
      var link = safeLink(r.link), cls = r.c === 'pos' ? 'is-up' : r.c === 'neg' ? 'is-down' : '';
      var title = link ? '<a class="b3-news-title" href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">' + esc(r.title) + '</a>'
        : '<span class="b3-news-title">' + esc(r.title) + '</span>';
      return '<li class="b3-news-item"><div class="b3-news-meta"><span class="b3-news-date tabular">' + esc(r.date.slice(0, 16)) + '</span>' +
        '<span class="b3-src">' + esc(r.src || DASH) + '</span><span class="b2-tag ' + cls + '"' +
        (r.hits.length ? ' title="命中關鍵字：' + esc(r.hits.join('、')) + '"' : '') + '>' + NCAT[r.c] + '</span></div>' + title + '</li>';
    }).join('') + (rows.length > 200 ? '<li class="b2-muted-text">僅顯示最新 200 篇</li>' : '');
  }

  /* ================================================================
   * 3. 持倉警示
   * ================================================================ */
  var HOLD = { pick: null };
  function getHold() { var h = A.lsGet(LS_HOLD, []); return Array.isArray(h) ? h.filter(function (x) { return x && x.ticker; }) : []; }
  function setHold(h) { A.lsSet(LS_HOLD, h); }
  function holdCalc(h) {
    var q = quote(h.ticker), cost = +h.cost, lots = +h.lots;
    var inv = isNum(cost) && isNum(lots) ? cost * lots * 1000 : null;
    var mv = isNum(q.close) && isNum(lots) ? q.close * lots * 1000 : null;
    var pl = isNum(inv) && isNum(mv) ? mv - inv : null;
    return { q: q, inv: inv, mv: mv, pl: pl, plPct: isNum(pl) && inv > 0 ? pl / inv * 100 : null };
  }
  function checkRules(t, warnPrice) {
    var q = quote(t), out = [];
    if (isNum(warnPrice) && warnPrice > 0 && isNum(q.close) && q.close <= warnPrice)
      out.push({ type: 'warn', txt: '觸及風險警戒線', detail: '收盤 ' + fmt(q.close, pd(q.close)) + ' ≤ 警戒線 ' + fmt(warnPrice, pd(warnPrice)) });
    if (isNum(q.ma60) && isNum(q.close) && q.close < q.ma60)
      out.push({ type: 'ma60', txt: '跌破季線', detail: '收盤 ' + fmt(q.close, pd(q.close)) + ' < MA60 ' + fmt(q.ma60, pd(q.ma60)) });
    if (isNum(q.pct) && Math.abs(q.pct) >= 5)
      out.push({ type: 'swing', txt: '單日大幅波動', detail: '漲跌幅 ' + fmtPct(q.pct), dir: q.pct });
    return out;
  }
  function alertTag(a) {
    var cls = a.type === 'warn' ? 'is-warn' : a.type === 'ma60' ? 'is-down' : (a.dir > 0 ? 'is-up' : 'is-down');
    return '<span class="b2-tag ' + cls + '" title="' + esc(a.detail) + '">' + esc(a.txt) + '</span>';
  }
  function allAlerts() {
    var hold = getHold(), seen = {}, list = [];
    hold.forEach(function (h) {
      var a = checkRules(h.ticker, +h.warnPrice);
      if (a.length) list.push({ t: h.ticker, src: '持倉', alerts: a });
      seen[h.ticker] = 1;
    });
    A.getWatch().forEach(function (t) {
      if (seen[t]) return;
      seen[t] = 1;
      var a = checkRules(t, null);
      if (a.length) list.push({ t: t, src: '自選', alerts: a });
    });
    return list;
  }
  function renderAlerts() {
    var hold = getHold();
    var inv = 0, mv = 0, plBase = 0, missing = 0;
    hold.forEach(function (h) {
      var c = holdCalc(h);
      if (isNum(c.inv)) inv += c.inv;
      if (isNum(c.mv) && isNum(c.inv)) { mv += c.mv; plBase += c.inv; } else missing++;
    });
    var pl = plBase ? mv - plBase : null, plPct = plBase ? pl / plBase * 100 : null;
    var alerts = allAlerts(), nAlert = alerts.reduce(function (s, x) { return s + x.alerts.length; }, 0);
    var kpi = function (l, v, cls, note) {
      return '<div class="b2-kpi"><div class="b2-kpi-label">' + l + '</div><div class="b2-kpi-val tabular ' + (cls || '') + '">' + v + '</div><div class="b2-kpi-note">' + (note || '') + '</div></div>';
    };
    setH('b3-hold-kpis', kpi('持倉檔數', fmtInt(hold.length), '', '<span class="ai-pill">AI分析</span>') +
      kpi('總投入成本(元)', hold.length ? fmtInt(inv) : DASH, '', '成本價 × 張數 × 1,000') +
      kpi('目前估算市值(元)', hold.length && plBase ? fmtInt(mv) : DASH, '', missing ? missing + ' 檔無現價（—）' : '最新公開收盤') +
      kpi('估算未實現損益(元)', isNum(pl) ? fmtSigned(pl, 0) : DASH, dirClass(pl), isNum(plPct) ? spanDir(plPct, fmtPct(plPct)) : DASH) +
      kpi('觸發警示數', fmtInt(nAlert), nAlert ? 'is-warn' : '', '<span class="ai-pill is-eval">AI評估</span>'));
    setH('b3-alert-list', alerts.length ? alerts.map(function (x) {
      var q = quote(x.t);
      return '<div class="b3-alert-row"><button type="button" class="b3-link" data-analyze="' + esc(x.t) + '"><b>' + esc(x.t) + '</b> ' + esc(nm(x.t)) + '</button>' +
        '<span class="b3-src">' + x.src + '</span><span class="tabular ' + dirClass(q.pct) + '">' + fmt(q.close, pd(q.close)) + ' ' + fmtPct(q.pct) + '</span>' +
        '<span class="b3-alert-tags">' + x.alerts.map(alertTag).join('') + '</span>' +
        '<span class="b3-alert-detail">' + x.alerts.map(function (a) { return esc(a.detail); }).join('；') + '</span></div>';
    }).join('') : '<div class="b2-empty">目前持倉與自選股皆未觸發規則警示 ✅</div>');
    var tb = $('b3-hold-tbody');
    if (tb) tb.innerHTML = hold.length ? hold.map(function (h) {
      var c = holdCalc(h), a = checkRules(h.ticker, +h.warnPrice), cd = pd(+h.cost);
      return '<tr><td><button type="button" class="b3-link" data-analyze="' + esc(h.ticker) + '"><b>' + esc(h.ticker) + '</b> ' + esc(h.name || nm(h.ticker)) + '</button></td>' +
        '<td class="num">' + fmt(+h.cost, cd) + '</td><td class="num">' + fmt(+h.lots, (+h.lots % 1) ? 3 : 0) + '</td>' +
        '<td class="num ' + dirClass(c.q.pct) + '">' + fmt(c.q.close, pd(c.q.close)) + '</td>' +
        '<td class="num ' + dirClass(c.pl) + '">' + (isNum(c.pl) ? fmtSigned(c.pl, 0) : DASH) + '</td>' +
        '<td class="num ' + dirClass(c.plPct) + '">' + fmtPct(c.plPct) + '</td>' +
        '<td class="num">' + (isNum(+h.warnPrice) && +h.warnPrice > 0 ? fmt(+h.warnPrice, pd(+h.warnPrice)) : DASH) + '</td>' +
        '<td>' + (a.length ? a.map(alertTag).join('') : '<span class="b2-tag">正常</span>') + '</td>' +
        '<td class="b3-note-cell">' + esc(h.note || '') + '</td>' +
        '<td><button type="button" class="b3-del" data-del="' + esc(h.id) + '" aria-label="刪除 ' + esc(h.ticker) + '">刪除</button></td></tr>';
    }).join('') : '<tr><td colspan="10" class="empty-cell">尚無持倉，請在上方新增。</td></tr>';
    status('b3-alerts-status', '持倉 ' + hold.length + ' 檔、自選股 ' + A.getWatch().length + ' 檔｜觸發警示 ' + nAlert + ' 項｜資料日 ' + esc(A.refDate()) +
      '｜資料只存在本機瀏覽器｜' + RULE);
  }
  function holdDD(items) {
    var dd = $('b3-hold-dd');
    if (!dd) return;
    if (!items) { dd.hidden = true; dd.innerHTML = ''; return; }
    dd.innerHTML = items.length ? items.map(function (it) {
      return '<button type="button" class="b2-dd-item" data-ticker="' + esc(it.t) + '"><span class="dd-code">' + esc(it.t) + '</span><span>' + esc(it.n) +
        '</span><span class="dd-px ' + dirClass(it.pct) + '">' + fmt(it.c, pd(it.c)) + ' ' + fmtPct(it.pct) + '</span></button>';
    }).join('') : '<div class="b2-dd-item">找不到符合的股票</div>';
    dd.hidden = false;
  }
  function holdPick(t) {
    holdDD(null);
    if (!t) return;
    HOLD.pick = t;
    var inp = $('b3-hold-stock');
    if (inp) inp.value = t + ' ' + nm(t);
    var q = quote(t);
    setH('b3-hold-picked', '已選擇：<b>' + esc(t + ' ' + nm(t)) + '</b>　最新收盤 <span class="' + dirClass(q.pct) + '">' + fmt(q.close, pd(q.close)) + ' ' + fmtPct(q.pct) + '</span>');
    var cost = $('b3-hold-cost');
    if (cost && !cost.value && isNum(q.close)) cost.placeholder = '例如 ' + q.close;
  }
  function holdAdd() {
    var inp = $('b3-hold-stock'), q = inp ? inp.value.trim() : '';
    var t = HOLD.pick;
    if (!t || (q && q.indexOf(t) !== 0)) { var it = q ? A.searchStocks(q.split(' ')[0], 1)[0] : null; t = it ? it.t : null; }
    if (!t) { A.toast('請先輸入並選擇股票'); return; }
    var cost = parseFloat(($('b3-hold-cost') || {}).value), lots = parseFloat(($('b3-hold-lots') || {}).value);
    var warn = parseFloat(($('b3-hold-warn') || {}).value), note = String((($('b3-hold-note') || {}).value) || '').trim().slice(0, 40);
    if (!isNum(cost) || cost <= 0) { A.toast('請輸入正確的成本價'); return; }
    if (!isNum(lots) || lots <= 0) { A.toast('請輸入正確的張數'); return; }
    var h = getHold();
    h.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ticker: t, name: nm(t), cost: cost, lots: lots,
      warnPrice: isNum(warn) && warn > 0 ? warn : null, note: note });
    setHold(h);
    ['b3-hold-stock', 'b3-hold-cost', 'b3-hold-warn', 'b3-hold-note'].forEach(function (id) { var el = $(id); if (el) el.value = ''; });
    HOLD.pick = null;
    setH('b3-hold-picked', '已加入 <b>' + esc(t + ' ' + nm(t)) + '</b>');
    A.toast('已加入持倉：' + t + ' ' + nm(t));
    renderAlerts();
  }
  function holdCSV() {
    var h = getHold();
    if (!h.length) return false;
    A.downloadCSV('持倉警示_' + A.refDate() + '.csv', ['代號', '名稱', '成本價', '張數', '現價', '未實現損益(元)', '損益%', '風險警戒線', '警示', '備註'],
      h.map(function (x) {
        var c = holdCalc(x);
        return [x.ticker, x.name || nm(x.ticker), x.cost, x.lots, isNum(c.q.close) ? c.q.close : '', isNum(c.pl) ? Math.round(c.pl) : '',
          isNum(c.plPct) ? c.plPct.toFixed(2) : '', x.warnPrice || '', checkRules(x.ticker, +x.warnPrice).map(function (a) { return a.txt; }).join('、'), x.note || ''];
      }));
  }

  /* ================================================================
   * 4. 任務報告
   * ================================================================ */
  var MS = { rows: {}, tok: 0 };
  function wlScore(t) {
    return A.loadSeries(t, 80).then(function (s) {
      if (!s.bars || s.bars.length < 20) return null;
      A.enrich(s);
      return A.scores(s).total;
    }).catch(function () { return null; });
  }
  function renderMission() {
    var V = 'mission', k0 = tok(V);
    setH('b3-ms-date', '資料日 ' + esc(A.refDate()));
    var m = S.data && S.data.market;
    var idx = function (x, label) {
      return '<div class="b3-ms-idx"><span class="b3-ms-k">' + label + '</span>' + (x ? '<b class="tabular">' + fmt(x.close, 2) + '</b><span class="tabular ' + dirClass(x.change) + '">' +
        fmtSigned(x.change, 2) + '（' + fmtPct(x.change_pct) + '）</span>' : '<b>—</b>') + '</div>';
    };
    var secs = function (arr) {
      return (arr || []).map(function (s) { return '<span class="b2-tag ' + (s.change_pct > 0 ? 'is-up' : s.change_pct < 0 ? 'is-down' : '') + '">' + esc(s.short_name) + ' ' + fmtPct(s.change_pct) + '</span>'; }).join('') || DASH;
    };
    setH('b3-ms-market', idx(m && m.taiex, '加權指數') + idx(m && m.tpex, '櫃買指數') +
      '<div class="b3-ms-idx b3-ms-sec"><span class="b3-ms-k">強勢類股</span><span class="b3-ms-tags">' + secs(m && m.sectors_top) + '</span></div>' +
      '<div class="b3-ms-idx b3-ms-sec"><span class="b3-ms-k">弱勢類股</span><span class="b3-ms-tags">' + secs(m && m.sectors_bottom) + '</span></div>');
    var wl = A.getWatch();
    drawMissionTable(wl);
    // 依序計算 AI熱度（每次 4 檔）
    var queue = wl.filter(function (t) { return !(t in MS.rows); }), i = 0;
    var step = function () {
      if (!alive(V, k0) || i >= queue.length) return;
      var batch = queue.slice(i, i + 4); i += 4;
      Promise.all(batch.map(function (t) { return wlScore(t).then(function (s) { MS.rows[t] = s; }); })).then(function () {
        if (!alive(V, k0)) return;
        drawMissionTable(wl);
        step();
      });
    };
    step();
    drawMissionHold();
  }
  function drawMissionTable(wl) {
    var tb = $('b3-ms-tbody');
    if (!tb) return;
    var pending = 0, nAlert = 0;
    tb.innerHTML = wl.length ? wl.map(function (t) {
      var q = quote(t), sc = MS.rows[t], al = checkRules(t, null);
      nAlert += al.length;
      var heat;
      if (!(t in MS.rows)) { pending++; heat = '<span class="b2-muted-text">計算中…</span>'; }
      else if (!isNum(sc)) heat = DASH;
      else heat = '<span class="ai-heat heat-' + heatLevel(sc) + ' b3-heat-sm">AI熱度 ' + A.heatStars(sc) + '</span> ' + sigBadge(A.scoreLabel(sc));
      return '<tr><td><button type="button" class="b3-link" data-analyze="' + esc(t) + '"><b>' + esc(t) + '</b></button></td><td>' + esc(nm(t) || DASH) + '</td>' +
        '<td class="num ' + dirClass(q.pct) + '">' + fmt(q.close, pd(q.close)) + '</td><td class="num ' + dirClass(q.pct) + '">' + fmtPct(q.pct) + '</td>' +
        '<td class="num">' + fmtInt(q.vol) + '</td><td class="num">' + fmt(q.pe, 2) + '</td><td class="num">' + (isNum(q.yld) ? fmt(q.yld, 2) + '%' : DASH) + '</td>' +
        '<td class="b3-heat-cell">' + heat + '</td><td>' + (al.length ? al.map(alertTag).join('') : '<span class="b2-tag">無</span>') + '</td></tr>';
    }).join('') : '<tr><td colspan="9" class="empty-cell">尚無自選股，請在側欄加入。</td></tr>';
    setH('b3-ms-foot', '自選股 ' + wl.length + ' 檔｜警示標記 ' + nAlert + ' 項' + (pending ? '｜AI熱度計算中（' + (wl.length - pending) + '/' + wl.length + '）' : '') +
      '｜AI熱度與狀態依與總覽相同的規則計算，' + RULE);
  }
  function drawMissionHold() {
    var hold = getHold(), wrap = $('b3-ms-hold-wrap');
    if (wrap) wrap.hidden = !hold.length;
    if (!hold.length) return;
    var inv = 0, mv = 0, base = 0;
    var rows = hold.map(function (h) {
      var c = holdCalc(h), a = checkRules(h.ticker, +h.warnPrice);
      if (isNum(c.inv)) inv += c.inv;
      if (isNum(c.mv) && isNum(c.inv)) { mv += c.mv; base += c.inv; }
      return '<tr><td><b>' + esc(h.ticker) + '</b> ' + esc(h.name || nm(h.ticker)) + '</td><td class="num">' + fmt(+h.cost, pd(+h.cost)) + '</td><td class="num">' + fmt(+h.lots, (+h.lots % 1) ? 3 : 0) + '</td>' +
        '<td class="num">' + fmt(c.q.close, pd(c.q.close)) + '</td><td class="num ' + dirClass(c.pl) + '">' + (isNum(c.pl) ? fmtSigned(c.pl, 0) : DASH) + '</td>' +
        '<td class="num ' + dirClass(c.plPct) + '">' + fmtPct(c.plPct) + '</td><td>' + (a.length ? a.map(alertTag).join('') : '<span class="b2-tag">正常</span>') + '</td></tr>';
    }).join('');
    var pl = base ? mv - base : null;
    setH('b3-ms-hold', '<div class="b3-ms-hold-sum">持倉 <b>' + hold.length + '</b> 檔｜總投入成本 <b class="tabular">' + fmtInt(inv) + '</b> 元｜估算市值 <b class="tabular">' + (base ? fmtInt(mv) : DASH) +
      '</b> 元｜估算未實現損益 ' + (isNum(pl) ? spanDir(pl, '<b>' + fmtSigned(pl, 0) + '</b> 元（' + fmtPct(pl / base * 100) + '）') : DASH) + '</div>' +
      '<div class="table-wrap"><table class="data-table data-table-compact"><thead><tr><th>代號名稱</th><th class="num">成本價</th><th class="num">張數</th><th class="num">現價</th><th class="num">未實現損益(元)</th><th class="num">損益%</th><th>警示</th></tr></thead><tbody>' +
      rows + '</tbody></table></div>');
  }
  function missionText() {
    var L = [], m = S.data && S.data.market, wl = A.getWatch();
    L.push('【' + BRAND + '｜每日自選股任務報告】資料日 ' + A.refDate());
    if (m) {
      L.push('加權指數 ' + fmt(m.taiex && m.taiex.close, 2) + '（' + fmtPct(m.taiex && m.taiex.change_pct) + '）｜櫃買指數 ' + fmt(m.tpex && m.tpex.close, 2) + '（' + fmtPct(m.tpex && m.tpex.change_pct) + '）');
      L.push('強勢類股：' + ((m.sectors_top || []).map(function (s) { return s.short_name + ' ' + fmtPct(s.change_pct); }).join('、') || DASH));
      L.push('弱勢類股：' + ((m.sectors_bottom || []).map(function (s) { return s.short_name + ' ' + fmtPct(s.change_pct); }).join('、') || DASH));
    }
    L.push('');
    L.push('■ 自選股（' + wl.length + ' 檔）');
    wl.forEach(function (t) {
      var q = quote(t), sc = MS.rows[t], al = checkRules(t, null);
      L.push(t + ' ' + nm(t) + '｜收盤 ' + fmt(q.close, pd(q.close)) + '（' + fmtPct(q.pct) + '）｜成交量 ' + fmtInt(q.vol) + ' 張｜本益比 ' + fmt(q.pe, 2) +
        '｜殖利率 ' + (isNum(q.yld) ? fmt(q.yld, 2) + '%' : DASH) + '｜' + (isNum(sc) ? 'AI熱度 ' + A.heatStars(sc) + ' ' + A.scoreLabel(sc) : 'AI評估 —') +
        (al.length ? '｜警示：' + al.map(function (a) { return a.txt; }).join('、') : ''));
    });
    var hold = getHold();
    if (hold.length) {
      L.push('');
      L.push('■ 持倉（' + hold.length + ' 檔）');
      hold.forEach(function (h) {
        var c = holdCalc(h), a = checkRules(h.ticker, +h.warnPrice);
        L.push(h.ticker + ' ' + (h.name || nm(h.ticker)) + '｜成本 ' + h.cost + '｜' + h.lots + ' 張｜現價 ' + fmt(c.q.close, pd(c.q.close)) + '｜估算損益 ' +
          (isNum(c.pl) ? fmtSigned(c.pl, 0) + ' 元（' + fmtPct(c.plPct) + '）' : DASH) + (a.length ? '｜警示：' + a.map(function (x) { return x.txt; }).join('、') : ''));
      });
    }
    L.push('');
    L.push(DISC);
    return L.join('\n');
  }

  /* ================================================================
   * 5. 匯出：全部圖表 PNG ／ 離線報告 HTML
   * ================================================================ */
  function activePanel() { return document.querySelector('section.view-panel.is-active') || document.querySelector('section.view-panel:not([hidden])'); }
  function chartsIn(panel) {
    return Object.keys(S.charts).filter(function (k) {
      var c = S.charts[k];
      if (!c || c.isDisposed()) return false;
      var dom = c.getDom();
      return dom && (!panel || panel.contains(dom)) && dom.offsetParent !== null && dom.clientWidth > 0 && dom.clientHeight > 0;
    });
  }
  function chartImages(ids, bg) {
    return ids.map(function (k) {
      var c = S.charts[k];
      var url = null;
      try { url = c.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: bg }); } catch (e) { url = null; }
      return { id: k, url: url, w: c.getWidth(), h: c.getHeight(), label: A.chartLabel(k) };
    }).filter(function (x) { return x.url && x.w > 0 && x.h > 0; });
  }
  function viewTitle() {
    var b = document.querySelector('.nav-item.is-active .nav-label');
    return b ? b.textContent.trim() : '總覽';
  }
  function wrapLines(g, text, maxW) {
    var lines = [], cur = '';
    for (var i = 0; i < text.length; i++) {
      var t = cur + text[i];
      if (g.measureText(t).width > maxW && cur) { lines.push(cur); cur = text[i]; } else cur = t;
    }
    if (cur) lines.push(cur);
    return lines;
  }
  function exportAllPNG() {
    var panel = activePanel(), ids = chartsIn(panel);
    if (!ids.length) { A.toast('目前畫面沒有可匯出的圖表'); return; }
    var p = pal(), imgs = chartImages(ids, p.card);
    if (!imgs.length) { A.toast('目前畫面沒有可匯出的圖表'); return; }
    var cols = imgs.length === 1 || window.innerWidth < 768 ? 1 : 2, W = 820, pad = 28, headH = 112;
    var loaded = 0, els = [];
    imgs.forEach(function (im, i) {
      var img = new Image();
      img.onload = img.onerror = function () { if (++loaded === imgs.length) draw(); };
      img.src = im.url;
      els[i] = img;
    });
    function draw() {
      var FONT = '"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif';
      var cellH = imgs.map(function (im) { return Math.round(W * im.h / im.w) + 40; });
      var rows = Math.ceil(imgs.length / cols), rowH = [];
      for (var r = 0; r < rows; r++) rowH.push(Math.max.apply(null, cellH.slice(r * cols, r * cols + cols)));
      var cv = document.createElement('canvas'), totalW = pad + cols * (W + pad);
      var g = cv.getContext('2d');
      g.font = '15px ' + FONT;
      var discLines = wrapLines(g, DISC, totalW - pad * 2 - 20);
      var footH = 30 + discLines.length * 22 + 24;
      cv.width = totalW;
      cv.height = headH + rowH.reduce(function (a, b) { return a + b + pad; }, 0) + footH;
      g = cv.getContext('2d');
      g.fillStyle = p.bg; g.fillRect(0, 0, cv.width, cv.height);
      var grd = g.createLinearGradient(0, 0, cv.width, 0);
      grd.addColorStop(0, p.primary); grd.addColorStop(1, p.primary2 || p.primary);
      g.fillStyle = grd; g.fillRect(0, 0, cv.width, 6);
      g.fillStyle = p.text; g.font = 'bold 30px ' + FONT;
      g.fillText(BRAND, pad, 50);
      g.font = 'bold 20px ' + FONT; g.fillStyle = p.primary;
      g.fillText(viewTitle() + '｜' + S.ticker + ' ' + nm(S.ticker), pad, 82);
      g.font = '15px ' + FONT; g.fillStyle = p.sub;
      g.fillText('資料日 ' + A.refDate() + '｜共 ' + imgs.length + ' 張圖表｜AI分析・AI評估', pad, 104);
      var y = headH;
      for (var i = 0; i < imgs.length; i++) {
        var col = i % cols, row = Math.floor(i / cols);
        if (col === 0 && i > 0) y += rowH[row - 1] + pad;
        var x = pad + col * (W + pad), h = cellH[i] - 40;
        g.fillStyle = p.card; g.fillRect(x, y, W, cellH[i]);
        g.fillStyle = p.text; g.font = 'bold 16px ' + FONT;
        g.fillText(imgs[i].label, x + 14, y + 26);
        if (els[i] && els[i].complete && els[i].naturalWidth) g.drawImage(els[i], x, y + 40, W, h);
      }
      y += rowH[rows - 1] + pad;
      g.strokeStyle = p.sub; g.setLineDash([6, 4]); g.strokeRect(pad, y, cv.width - pad * 2, discLines.length * 22 + 20); g.setLineDash([]);
      g.fillStyle = p.text; g.font = '15px ' + FONT;
      discLines.forEach(function (ln, j) { g.fillText(ln, pad + 10, y + 26 + j * 22); });
      cv.toBlob(function (blob) {
        if (blob) { A.download('台股AI全部圖表_' + S.ticker + '_' + viewTitle() + '_' + A.refDate() + '.png', blob); A.toast('已下載 ' + imgs.length + ' 張圖表合成 PNG'); }
        else A.toast('圖片產生失敗，請再試一次');
      }, 'image/png');
    }
  }
  function htmlTable(head, rows) {
    return '<table><thead><tr>' + head.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
  }
  function exportHTML() {
    var t = S.ticker, R = currentReport(), k = R ? R.k : (S.series && S.series.k) || null, d = k ? pd(k.close) : 2;
    var cls = function (v) { return !isNum(v) || v === 0 ? '' : v > 0 ? 'up' : 'down'; };
    var panel = activePanel(), ids = chartsIn(panel);
    if (!ids.length) {
      var ov = document.querySelector('section.view-panel[data-view="overview"]');
      ids = Object.keys(S.charts).filter(function (k2) {
        var c2 = S.charts[k2];
        return c2 && !c2.isDisposed() && ov && ov.contains(c2.getDom()) && c2.getWidth() > 0 && c2.getHeight() > 0;
      });
    }
    var imgs = chartImages(ids, '#ffffff');
    var sec = [];
    if (k) {
      var kp = [['收盤價', fmt(k.close, d), cls(k.chg)], ['漲跌', fmtSigned(k.chg, d), cls(k.chg)], ['漲跌幅', fmtPct(k.chgPct), cls(k.chg)],
        ['成交量(張)', fmtInt(k.volume), ''], ['成交值(億)', fmt(k.turnover, 2), ''], ['開盤／最高／最低', fmt(k.open, d) + '／' + fmt(k.high, d) + '／' + fmt(k.low, d), ''],
        ['MA20／MA60', fmt(k.ma20, d) + '／' + fmt(k.ma60, d), ''], ['RSI14', fmt(k.rsi, 1), ''], ['本益比', fmt(k.pe, 2), ''], ['股價淨值比', fmt(k.pb, 2), ''],
        ['殖利率', isNum(k.yld) ? fmt(k.yld, 2) + '%' : DASH, ''], ['最新交易日', esc(k.date || DASH), '']];
      sec.push('<h2>個股關鍵指標 <span class="pill">AI分析</span></h2><div class="kpis">' + kp.map(function (x) {
        return '<div class="kpi"><div class="kl">' + x[0] + '</div><div class="kv ' + x[2] + '">' + x[1] + '</div></div>';
      }).join('') + '</div>');
    }
    if (R) {
      var T = R.tech, F = R.flow, K = R.risk;
      sec.push('<h2>AI分析重點 <span class="pill">AI分析</span><span class="pill eval">AI評估</span></h2>' +
        '<p class="sig">AI評估狀態：<b>' + esc(R.label) + '</b>　AI熱度 ' + A.heatStars(R.total) + '　AI綜合評分 <b>' + Math.round(R.total) + '</b> / 100</p>' +
        htmlTable(['項目', '數值'], [
          ['AI評估壓力區／上檔參考位', rng(T.resist20, T.resist60, d)], ['AI評估支撐區／下檔參考位', rng(T.support20, T.support60, d)],
          ['KD(9,3,3)', 'K ' + fmt(T.k, 1) + '／D ' + fmt(T.d, 1)], ['MACD 柱狀(DIF−DEA)', fmtSigned(T.osc, 2)],
          ['量比（5日／20日）', isNum(F.ratio) ? fmt(F.ratio, 2) : DASH], ['近' + (F.days || 5) + '日三大法人合計', isNum(F.tot5) ? fmtSigned(F.tot5, 0) + ' 張' : DASH],
          ['年化波動（60日）', isNum(K.annVol) ? fmt(K.annVol, 1) + '%' : DASH], ['近一年最大回撤', isNum(K.mdd) ? fmt(K.mdd, 1) + '%' : DASH],
          ['VaR95（單日）', isNum(K.var95) ? fmt(K.var95, 2) + '%' : DASH], ['風險警戒線參考位', fmt(K.warnLine, d)]
        ]) +
        '<div class="pts"><div><h3 class="up">優勢觀察</h3><ul>' + (R.points.good.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') || '<li>—</li>') + '</ul></div>' +
        '<div><h3>中性事實</h3><ul>' + (R.points.neu.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') || '<li>—</li>') + '</ul></div>' +
        '<div><h3 class="down">風險留意</h3><ul>' + (R.points.bad.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') || '<li>—</li>') + '</ul></div></div>');
    }
    if (S.view === 'mission') {
      var wl = A.getWatch();
      sec.push('<h2>自選股完整摘要 <span class="pill eval">AI評估</span></h2>' + htmlTable(['代號', '名稱', '收盤', '漲跌幅', '成交量(張)', '本益比', '殖利率', 'AI評估狀態', '警示'],
        wl.map(function (w) {
          var q = quote(w), sc = MS.rows[w], al = checkRules(w, null);
          return [esc(w), esc(nm(w)), fmt(q.close, pd(q.close)), '<span class="' + cls(q.pct) + '">' + fmtPct(q.pct) + '</span>', fmtInt(q.vol), fmt(q.pe, 2),
            isNum(q.yld) ? fmt(q.yld, 2) + '%' : DASH, isNum(sc) ? 'AI熱度 ' + A.heatStars(sc) + ' ' + esc(A.scoreLabel(sc)) : DASH,
            al.length ? esc(al.map(function (a) { return a.txt; }).join('、')) : '無'];
        })));
    }
    if (imgs.length) {
      sec.push('<h2>圖表（' + imgs.length + ' 張） <span class="pill">AI分析</span></h2>' + imgs.map(function (im) {
        return '<figure><figcaption>' + esc(im.label) + '</figcaption><img alt="' + esc(im.label) + '" src="' + im.url + '"></figure>';
      }).join(''));
    }
    if (!sec.length) { A.toast('目前沒有可匯出的資料'); return; }
    var title = '台股AI離線報告｜' + t + ' ' + nm(t) + '｜' + A.refDate();
    var css = 'body{margin:0;background:#f3f6fb;color:#1f2937;font-family:"PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif;line-height:1.6}' +
      '.wrap{max-width:1080px;margin:0 auto;padding:24px 18px 40px}header{border-bottom:4px solid #5c66e6;padding-bottom:12px;margin-bottom:18px}' +
      'h1{font-size:24px;margin:0}.sub{color:#64748b;font-size:14px}h2{font-size:18px;margin:26px 0 10px;display:flex;flex-wrap:wrap;align-items:center;gap:8px}' +
      '.pill{display:inline-block;padding:1px 9px;border-radius:999px;font-size:12px;font-weight:700;background:#c7d2fe;color:#1e1b4b}.pill.eval{background:#fde68a;color:#422006}' +
      '.kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}.kpi{background:#fff;border:1px solid #dbe2ee;border-radius:12px;padding:10px 12px}' +
      '.kl{font-size:12px;color:#64748b}.kv{font-size:19px;font-weight:800}.up{color:#dc2626}.down{color:#059669}' +
      'table{width:100%;border-collapse:collapse;background:#fff;font-size:14px}th,td{border:1px solid #dbe2ee;padding:6px 8px;text-align:left}th{background:#eef2ff}' +
      '.sig{font-size:16px}.pts{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin-top:12px}.pts>div{background:#fff;border:1px solid #dbe2ee;border-radius:12px;padding:8px 14px}' +
      'h3{margin:6px 0;font-size:15px}figure{margin:14px 0;background:#fff;border:1px solid #dbe2ee;border-radius:12px;padding:10px}figcaption{font-weight:700;margin-bottom:6px}' +
      'img{max-width:100%;height:auto;display:block}.disc{margin-top:28px;padding:12px 14px;border:1px dashed #94a3b8;border-radius:10px;background:#fff;text-align:center;font-size:14px}' +
      '.tbl{overflow-x:auto}@media print{body{background:#fff}}';
    var html = '<!DOCTYPE html><html lang="zh-Hant-TW"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + esc(title) + '</title><style>' + css + '</style></head><body><div class="wrap">' +
      '<header><h1>' + esc(BRAND) + '｜台股AI離線報告</h1><div class="sub">' + esc(t + ' ' + nm(t)) + '｜資料日 ' + esc(A.refDate()) + '｜頁面：' + esc(viewTitle()) + '｜產生時間 ' + esc(new Date().toLocaleString('zh-TW', { hour12: false })) + '</div></header>' +
      sec.join('').replace(/<table>/g, '<div class="tbl"><table>').replace(/<\/table>/g, '</table></div>') +
      '<p class="sub">資料來源：TWSE／TPEx／FinMind 公開資料；缺值以「—」表示；' + RULE + '。</p>' +
      '<div class="disc">' + DISC + '</div></div></body></html>';
    A.download('台股AI離線報告_' + t + '_' + A.refDate() + '.html', new Blob([html], { type: 'text/html;charset=utf-8' }));
    A.toast('已下載離線報告 HTML');
  }

  /* ================================================================
   * 6. 條件選股：進階深度篩選（前 30 檔成交值）
   * ================================================================ */
  var DEEP = { tok: 0, rows: [] };
  function injectDeep() {
    var panel = document.querySelector('section.view-panel[data-view="screener"] .card-body');
    if (!panel || $('b3-deep')) return;
    var box = document.createElement('div');
    box.id = 'b3-deep';
    box.className = 'b3-deep';
    box.innerHTML = '<div class="b3-deep-head"><b>進階深度篩選（依目前篩選結果前 30 檔成交值即時分析）</b> <span class="ai-pill">AI分析</span></div>' +
      '<div class="b3-deep-bar">' +
      '<label class="b3-check"><input type="checkbox" id="b3-deep-rev" checked> 近月營收年增 &gt; 0%</label>' +
      '<label class="b3-check"><input type="checkbox" id="b3-deep-inst"> 近 5 日三大法人淨買超</label>' +
      '<label class="b3-check"><input type="checkbox" id="b3-deep-kd"> KD(9,3,3) K &gt; D 強勢升溫</label>' +
      '<button id="b3-deep-run" class="btn btn-primary" type="button">執行前 30 檔深度篩選</button>' +
      '<span id="b3-deep-prog" class="b2-muted-text" role="status">尚未執行</span></div>' +
      '<div id="b3-deep-result" class="b3-deep-result"></div>';
    var statusBar = panel.querySelector('.panel-status-bar');
    if (statusBar && statusBar.nextSibling) panel.insertBefore(box, statusBar.nextSibling); else panel.appendChild(box);
    on('b3-deep-run', 'click', runDeep);
    ['b3-deep-rev', 'b3-deep-inst', 'b3-deep-kd'].forEach(function (id) { on(id, 'change', function () { if (DEEP.rows.length) drawDeep(); }); });
    on('b3-deep-result', 'click', function (e) {
      var b = e.target.closest('[data-analyze]');
      if (b) A.loadTicker(b.getAttribute('data-analyze'));
    });
  }
  function deepOne(it) {
    var t = it.t, out = { t: t, n: it.n, c: it.c, pct: it.pct, val: it.val, e: !!it.e, revYoY: null, revMonth: null, inst5: null, instDays: 0, k: null, d: null };
    var rev = it.e ? Promise.resolve(null) : A.fmFetch('TaiwanStockMonthRevenue', t, ago(460), function (d) {
      return d.map(function (r) { return [r.revenue_year, r.revenue_month, r.revenue]; });
    }).then(function (rows) {
      if (!rows.length) return;
      var map = {};
      rows.forEach(function (r) { map[r[0] + '-' + r[1]] = r[2]; });
      var last = rows.slice().sort(function (a, b) { return (a[0] * 100 + a[1]) - (b[0] * 100 + b[1]); }).pop();
      var prev = map[(last[0] - 1) + '-' + last[1]];
      out.revMonth = last[0] + '/' + (last[1] < 10 ? '0' : '') + last[1];
      if (isNum(prev) && prev > 0 && isNum(last[2])) out.revYoY = (last[2] / prev - 1) * 100;
    }).catch(function () { /* — */ });
    var inst = A.fmInst(t, ago(30)).then(function (rows) {
      var r5 = rows.slice(0, 5);
      out.instDays = r5.length;
      if (r5.length) out.inst5 = sum(r5.map(function (x) { return x.total_lots; }));
    }).catch(function () { /* — */ });
    var px = A.fmPrice(t, ago(30)).then(function (bars) {
      if (bars.length < 9) return;
      var kd = kdCalc(bars, 9), L = kd[kd.length - 1];
      out.k = L.k; out.d = L.d;
    }).catch(function () { /* — */ });
    return Promise.all([rev, inst, px]).then(function () { return out; });
  }
  function runDeep() {
    var k0 = ++DEEP.tok;
    var top = (S.scrRows || []).slice().sort(function (a, b) { return (isNum(b.val) ? b.val : -1) - (isNum(a.val) ? a.val : -1); }).slice(0, 30);
    if (!top.length) { setH('b3-deep-prog', '目前篩選結果為 0 檔，請先放寬條件。'); return; }
    var btn = $('b3-deep-run');
    if (btn) btn.disabled = true;
    DEEP.rows = [];
    var done = 0, i = 0;
    setH('b3-deep-prog', '分析中 0 / ' + top.length + '…');
    var step = function () {
      if (k0 !== DEEP.tok) return;
      if (i >= top.length) {
        if (btn) btn.disabled = false;
        setH('b3-deep-prog', '完成：已分析 ' + top.length + ' 檔（資料快取 12 小時）');
        drawDeep();
        return;
      }
      var batch = top.slice(i, i + 5); i += 5;
      Promise.all(batch.map(deepOne)).then(function (res) {
        if (k0 !== DEEP.tok) return;
        DEEP.rows = DEEP.rows.concat(res);
        done += res.length;
        setH('b3-deep-prog', '分析中 ' + done + ' / ' + top.length + '…');
        drawDeep();
        step();
      });
    };
    step();
  }
  function drawDeep() {
    var fRev = ($('b3-deep-rev') || {}).checked, fInst = ($('b3-deep-inst') || {}).checked, fKd = ($('b3-deep-kd') || {}).checked;
    var pass = function (r) {
      if (fRev && !(isNum(r.revYoY) && r.revYoY > 0)) return false;
      if (fInst && !(isNum(r.inst5) && r.inst5 > 0)) return false;
      if (fKd && !(isNum(r.k) && isNum(r.d) && r.k > r.d)) return false;
      return true;
    };
    var rows = DEEP.rows.filter(pass);
    var cond = [fRev ? '近月營收年增 > 0%' : '', fInst ? '近 5 日三大法人淨買超' : '', fKd ? 'K > D 強勢升溫' : ''].filter(Boolean).join('＋') || '未勾選條件（顯示全部）';
    setH('b3-deep-result', '<div class="b3-deep-sum">條件：' + esc(cond) + '｜已分析 ' + DEEP.rows.length + ' 檔，符合 <b>' + rows.length + '</b> 檔｜缺值以「—」表示且視為不符合</div>' +
      '<div class="table-wrap b3-deep-table"><table class="data-table data-table-compact"><thead><tr><th>代號</th><th>名稱</th><th class="num">收盤</th><th class="num">漲跌%</th><th class="num">成交值(億)</th>' +
      '<th class="num">近月營收年增%</th><th>營收月份</th><th class="num">近5日法人(張)</th><th class="num">K</th><th class="num">D</th><th>AI評估</th><th class="col-actions">操作</th></tr></thead><tbody>' +
      (rows.length ? rows.map(function (r) {
        var strong = isNum(r.k) && isNum(r.d) && r.k > r.d;
        return '<tr><td>' + esc(r.t) + '</td><td>' + esc(r.n) + '</td><td class="num">' + fmt(r.c, pd(r.c)) + '</td><td class="num ' + dirClass(r.pct) + '">' + fmtPct(r.pct) + '</td>' +
          '<td class="num">' + fmt(r.val, 2) + '</td><td class="num ' + dirClass(r.revYoY) + '">' + (r.e ? 'ETF —' : fmtPct(r.revYoY)) + '</td><td>' + esc(r.revMonth || DASH) + '</td>' +
          '<td class="num ' + dirClass(r.inst5) + '">' + (isNum(r.inst5) ? fmtSigned(r.inst5, 0) : DASH) + '</td><td class="num">' + fmt(r.k, 1) + '</td><td class="num">' + fmt(r.d, 1) + '</td>' +
          '<td>' + (isNum(r.k) ? (strong ? '<span class="b2-tag is-up">強勢升溫</span>' : '<span class="b2-tag is-down">轉弱降溫</span>') : DASH) + '</td>' +
          '<td><button type="button" class="b3-mini" data-analyze="' + esc(r.t) + '">分析</button></td></tr>';
      }).join('') : '<tr><td colspan="12" class="empty-cell">' + (DEEP.rows.length ? '沒有同時符合所選條件的股票' : '分析中…') + '</td></tr>') +
      '</tbody></table></div><p class="b2-muted-text">資料：FinMind 月營收、三大法人買賣超、日K（近 30 日）；' + RULE + '</p>');
  }

  /* ================================================================
   * 7. 事件綁定與註冊
   * ================================================================ */
  function bindAll() {
    on('btn-export-all-png', 'click', safe(exportAllPNG));
    on('btn-export-html', 'click', safe(exportHTML));
    on('b3-ai-copy', 'click', function () { var R = currentReport(); if (!R) { A.toast('資料尚未載入完成'); return; } copyText(reportText(R)); });
    on('b3-ai-html', 'click', safe(exportHTML));
    on('b3-ai-print', 'click', function () { A.resizeCharts(); window.print(); });
    on('b3-ms-print', 'click', function () { A.resizeCharts(); window.print(); });
    on('b3-ms-html', 'click', safe(exportHTML));
    on('b3-ms-copy', 'click', function () { copyText(missionText()); });
    on('b3-news-filters', 'click', function (e) {
      var b = e.target.closest('[data-news-f]');
      if (!b) return;
      NEWS.f = b.getAttribute('data-news-f');
      drawNewsList();
    });
    // 持倉表單
    var hi = $('b3-hold-stock'), ht;
    if (hi) {
      hi.addEventListener('input', function () {
        HOLD.pick = null;
        clearTimeout(ht);
        ht = setTimeout(function () { var q = hi.value.trim(); holdDD(q ? A.searchStocks(q, 8) : null); }, 80);
      });
      hi.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); var it = A.searchStocks(hi.value.split(' ')[0], 1)[0]; if (it) holdPick(it.t); else if (hi.value.trim()) A.toast('找不到「' + hi.value.trim() + '」'); }
        if (e.key === 'Escape') holdDD(null);
      });
    }
    var dd = $('b3-hold-dd');
    if (dd) {
      dd.addEventListener('mousedown', function (e) { e.preventDefault(); });
      dd.addEventListener('click', function (e) { var b = e.target.closest('[data-ticker]'); if (b) holdPick(b.getAttribute('data-ticker')); });
    }
    document.addEventListener('click', function (e) { if (!e.target.closest('.b3-hold-search')) holdDD(null); });
    on('b3-hold-add', 'click', holdAdd);
    ['b3-hold-cost', 'b3-hold-lots', 'b3-hold-warn', 'b3-hold-note'].forEach(function (id) {
      on(id, 'keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); holdAdd(); } });
    });
    on('b3-hold-tbody', 'click', function (e) {
      var del = e.target.closest('[data-del]');
      if (del) {
        var id = del.getAttribute('data-del'), h = getHold(), item = h.filter(function (x) { return x.id === id; })[0];
        if (!item) return;
        if (!window.confirm('確定要刪除持倉「' + item.ticker + ' ' + (item.name || '') + '」嗎？')) return;
        setHold(h.filter(function (x) { return x.id !== id; }));
        renderAlerts();
        A.toast('已刪除 ' + item.ticker);
      }
    });
    // 點代號切換分析
    ['b3-hold-tbody', 'b3-alert-list', 'b3-ms-tbody'].forEach(function (id) {
      on(id, 'click', function (e) { var b = e.target.closest('[data-analyze]'); if (b) A.loadTicker(b.getAttribute('data-analyze')); });
    });
    // 自選股變動時，任務報告／警示即時更新
    var wl = $('watchlist-items');
    if (wl && window.MutationObserver) {
      new MutationObserver(function () {
        if (S.view === 'mission') renderMission();
        else if (S.view === 'alerts') renderAlerts();
      }).observe(wl, { childList: true });
    }
    window.addEventListener('beforeprint', function () { if (['ai-report', 'news', 'alerts', 'mission'].indexOf(S.view) >= 0) document.body.classList.add('b3-printing'); });
    window.addEventListener('afterprint', function () { document.body.classList.remove('b3-printing'); });
    injectDeep();
  }

  bindAll();
  A.registerView('ai-report', { render: safe(renderAI), labels: { 'chart-b3-ai-radar': 'AI研判・多維度AI評估雷達' } });
  A.registerView('news', { render: safe(renderNews), onTheme: safe(drawNews), onResize: safe(function () { if (NEWS.t === S.ticker && NEWS.rows.length) drawNews(); }),
    labels: { 'chart-b3-news': '新聞情緒分布（依標題關鍵字規則分類）' },
    csv: function () {
      if (!NEWS.rows.length) return false;
      A.downloadCSV('新聞情緒_' + NEWS.t + '_' + A.refDate() + '.csv', ['日期', '來源', '分類', '標題', '連結'],
        NEWS.rows.map(function (r) { return [r.date, r.src, NCAT[r.c], r.title, r.link]; }));
    } });
  A.registerView('alerts', { render: safe(renderAlerts), csv: holdCSV });
  A.registerView('mission', { render: safe(renderMission),
    csv: function () {
      var wl = A.getWatch();
      if (!wl.length) return false;
      A.downloadCSV('任務報告_自選股_' + A.refDate() + '.csv', ['代號', '名稱', '收盤', '漲跌幅%', '成交量(張)', '本益比', '殖利率%', 'AI熱度', 'AI評估狀態', '警示'],
        wl.map(function (t) {
          var q = quote(t), sc = MS.rows[t];
          return [t, nm(t), q.close, q.pct, q.vol, q.pe, q.yld, isNum(sc) ? A.heatStars(sc) : '', isNum(sc) ? A.scoreLabel(sc) : '',
            checkRules(t, null).map(function (a) { return a.txt; }).join('、')];
        }));
    } });
})();
