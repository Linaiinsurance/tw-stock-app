#!/usr/bin/env python3
"""台股分析 App 資料管線：抓 100% 真實公開資料，寫出 data.json。

來源：
- 日 K（OHLCV）：TWSE RWD STOCK_DAY（官方，逐月）；失敗才退回 Yahoo Finance chart API
- 本益比／殖利率：TWSE RWD BWIBBU_d（個股）；ETF 殖利率 = 近 12 個月現金配息（TWSE TWT49U）/ 收盤價
- 三大法人：TWSE RWD T86（股 → 張 /1000）
- 近四季 EPS：FinMind TaiwanStockFinancialStatements
- ETF 配息：TWSE OpenAPI TWT48U_ALL（預告）＋ TWSE RWD TWT49U（已除息）＋ FinMind TaiwanStockDividend（發放日）
- 全市場快照（all_stocks.json）：TWSE RWD MI_INDEX ALLBUT0999 + BWIBBU_d + TWT49U；TPEx RWD 上櫃行情 + 本益比
- 大盤／類股：TWSE RWD MI_INDEX；櫃買指數：TPEx RWD inx
抓不到的欄位一律 null，絕不補假數字。用法：python3 fetch_data.py   （自我測試：--test）
"""
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

# Windows Python 3.13+ 預設啟用 VERIFY_X509_STRICT；TWSE 憑證缺少 Subject Key Identifier。
# 僅關閉額外的嚴格欄位檢查，仍完整驗證憑證鏈與主機名稱。
if sys.platform == "win32":
    import ssl
    _ctx = ssl.create_default_context()
    if hasattr(ssl, "VERIFY_X509_STRICT"):
        _ctx.verify_flags &= ~ssl.VERIFY_X509_STRICT
    urllib.request.install_opener(urllib.request.build_opener(urllib.request.HTTPSHandler(context=_ctx)))

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, ".cache")
OUT = os.path.join(HERE, "data.json")
ALL_OUT = os.path.join(HERE, "all_stocks.json")
TZ = dt.timezone(dt.timedelta(hours=8))
UA = {"User-Agent": "Mozilla/5.0 (tw-stock-app data pipeline)"}

DEFAULT = [("2330", "台積電"), ("2317", "鴻海"), ("2454", "聯發科"), ("2881", "富邦金"),
           ("0050", "元大台灣50"), ("00878", "國泰永續高股息"), ("00919", "群益台灣精選高息"),
           ("00936", "台新永續高息中小")]
EXTRA = [("2308", "台達電"), ("2382", "廣達"), ("2891", "中信金"), ("0056", "元大高股息"),
         ("00929", "復華台灣科技優息"), ("00940", "元大台灣價值高息")]
CATALOG = DEFAULT + EXTRA
NAMES = dict(CATALOG)
is_etf = lambda t: t.startswith("00")

MONTHS = 17          # 抓 17 個月日 K，確保 260 日 K 線 + 60MA 暖身足夠
BT_DAYS = 240        # 回測交易日數
KLINE_DAYS = 260     # data.json 留近 260 日（約一年，前端 60/120/260 區間切換）
sources = set()


def get_json(url, params=None, tries=3):
    if params:
        url += "?" + urllib.parse.urlencode(params)
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:
            if i == tries - 1:
                raise
            print(f"  retry {i + 1} {url[:90]}: {e}", file=sys.stderr)
            time.sleep(3 * (i + 1))


def num(s):
    """TWSE 字串數字 → float；'--'、'-'、空白、N/A → None。"""
    if s is None:
        return None
    s = str(s).replace(",", "").strip()
    try:
        return float(s)
    except ValueError:
        return None


def roc(s):
    """'115/12/29' 或 '115年12月29日' → date。"""
    s = s.replace("年", "/").replace("月", "/").replace("日", "")
    y, m, d = (int(x) for x in s.split("/"))
    return dt.date(y + 1911, m, d)


def twse(path, **params):
    """TWSE RWD 呼叫，間隔 0.8 秒避免被擋 IP。"""
    time.sleep(0.8)
    return get_json("https://www.twse.com.tw/rwd/zh/" + path, {"response": "json", **params})


# ---------- 日 K ----------
def twse_history(ticker, today):
    bars = {}
    y, m = today.year, today.month
    for _ in range(MONTHS):
        ym = f"{y}{m:02d}"
        cache = os.path.join(CACHE, f"{ticker}_{ym}.json")
        done_month = (y, m) < (today.year, today.month)  # 過去月份不會再變，可快取
        if done_month and os.path.exists(cache):
            with open(cache) as f:
                d = json.load(f)
        else:
            d = twse("afterTrading/STOCK_DAY", date=ym + "01", stockNo=ticker)
            if d.get("stat") != "OK" and "沒有符合" not in str(d.get("stat")):
                raise RuntimeError(f"STOCK_DAY {ticker} {ym}: {d.get('stat')}")
            if done_month:
                os.makedirs(CACHE, exist_ok=True)
                with open(cache, "w") as f:
                    json.dump(d, f, ensure_ascii=False)
        for r in d.get("data", []):
            o, h, l, c, v = num(r[3]), num(r[4]), num(r[5]), num(r[6]), num(r[1])
            if None in (o, h, l, c, v):
                continue  # 當日無成交
            bars[roc(r[0])] = {"open": o, "high": h, "low": l, "close": c, "volume_lots": round(v / 1000),
                               "_turnover": num(r[2])}  # 成交金額（元），僅內部使用，不寫入 kline
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    sources.add("TWSE RWD STOCK_DAY")
    return [dict(date=k.isoformat(), **bars[k]) for k in sorted(bars)]


def yahoo_history(ticker):
    # shortcut: Yahoo 成交量約比 TWSE 少 8%（不含部分盤後交易），只在 TWSE 失敗時使用
    d = get_json(f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}.TW",
                 {"range": "16mo", "interval": "1d"})["chart"]["result"][0]
    q = d["indicators"]["quote"][0]
    out = []
    for i, ts in enumerate(d["timestamp"]):
        vals = [q[k][i] for k in ("open", "high", "low", "close", "volume")]
        if None in vals:
            continue
        o, h, l, c, v = vals
        out.append({"date": dt.datetime.fromtimestamp(ts, TZ).date().isoformat(),
                    "open": round(o, 2), "high": round(h, 2), "low": round(l, 2),
                    "close": round(c, 2), "volume_lots": round(v / 1000)})
    sources.add("Yahoo Finance chart API（備援）")
    return out


def sma(closes, n):
    out, s = [], 0.0
    for i, c in enumerate(closes):
        s += c
        if i >= n:
            s -= closes[i - n]
        out.append(round(s / n, 2) if i >= n - 1 else None)
    return out


def max_dd(equity):
    peak, dd = equity[0], 0.0
    for e in equity:
        peak = max(peak, e)
        dd = min(dd, e / peak - 1)
    return round(dd * 100, 2)


def backtest(dates, closes, ma5, ma20, days=BT_DAYS):
    """第 t 日報酬只看 t-1 收盤訊號（無前視偏差）。用 days+1 個收盤價算 days 個日報酬。"""
    start = len(closes) - days  # 第一個報酬日的 index
    if start < 2 or ma20[start - 1] is None:
        return None
    eq_a, eq_b, trades, holding = [1.0], [1.0], 0, False
    for t in range(start, len(closes)):
        r = closes[t] / closes[t - 1] - 1
        sig = ma5[t - 1] > ma20[t - 1]
        if sig and not holding:
            trades += 1
        holding = sig
        eq_a.append(eq_a[-1] * (1 + r if sig else 1))
        eq_b.append(eq_b[-1] * (1 + r))
    return {
        "period_start": dates[start - 1], "period_end": dates[-1], "trading_days": days,
        "ma_strategy": {"name": "5MA > 20MA 持有", "total_return_pct": round((eq_a[-1] - 1) * 100, 2),
                        "max_drawdown_pct": max_dd(eq_a), "trades": trades},
        "buy_and_hold": {"name": "一直抱著", "total_return_pct": round((eq_b[-1] - 1) * 100, 2),
                         "max_drawdown_pct": max_dd(eq_b)},
    }


# ---------- 其他資料 ----------
def finmind(dataset, ticker, start):
    d = get_json("https://api.finmindtrade.com/api/v4/data",
                 {"dataset": dataset, "data_id": ticker, "start_date": start})
    if d.get("status") != 200:
        raise RuntimeError(f"FinMind {dataset} {ticker}: {d.get('msg')}")
    sources.add("FinMind API")
    return d["data"]


def eps_quarters(ticker):
    rows = [r for r in finmind("TaiwanStockFinancialStatements", ticker,
                               (dt.date.today() - dt.timedelta(days=600)).isoformat()) if r["type"] == "EPS"]
    rows.sort(key=lambda r: r["date"], reverse=True)
    out = []
    for r in rows[:4]:
        d = dt.date.fromisoformat(r["date"])
        out.append({"quarter": f"{d.year} Q{(d.month - 1) // 3 + 1}", "eps": r["value"]})
    return out


def load_t86(d):
    """T86 三大法人（全部上市證券）；成功的報表存 .cache/t86_YYYYMMDD.json，之後直接讀檔。"""
    ymd = d.replace("-", "")
    cache = os.path.join(CACHE, f"t86_{ymd}.json")
    if os.path.exists(cache):
        with open(cache, encoding="utf-8") as f:
            return json.load(f)
    j = twse("fund/T86", date=ymd, selectType="ALLBUT0999")
    if j.get("stat") == "OK" and j.get("data"):
        os.makedirs(CACHE, exist_ok=True)
        with open(cache, "w", encoding="utf-8") as f:
            json.dump(j, f, ensure_ascii=False)
    return j


def institutional(dates):
    """dates：最近 5 個交易日（新→舊）。回傳 {ticker: {...}}。"""
    per_day = []
    for d in dates:
        try:
            j = load_t86(d)
        except Exception as e:
            print(f"  T86 {d} 失敗：{e}", file=sys.stderr)
            continue
        if j.get("stat") != "OK":
            continue
        f = j["fields"]
        ix = lambda name: f.index(name)
        fi, ffi, ti, di, toti = (ix("外陸資買賣超股數(不含外資自營商)"), ix("外資自營商買賣超股數"),
                                 ix("投信買賣超股數"), ix("自營商買賣超股數"), ix("三大法人買賣超股數"))
        rows = {}
        for r in j["data"]:
            t = r[0].strip()
            if t in NAMES:
                # 外資 = 外陸資（不含外資自營商）+ 外資自營商，與 TWSE 三大法人彙總一致；單位股
                rows[t] = (num(r[fi]) + num(r[ffi]), num(r[ti]), num(r[di]), num(r[toti]))
        per_day.append((d, rows))
    sources.add("TWSE RWD T86")
    out = {}
    if not per_day:
        return out
    lots = lambda x: round(x / 1000)
    for t in NAMES:
        # 成功取得的 T86 報表中沒有該股 = 當日法人無買賣，真實為 0
        days = [rows.get(t, (0, 0, 0, 0)) for _, rows in per_day]
        out[t] = {"date": per_day[0][0], "foreign_lots": lots(days[0][0]), "trust_lots": lots(days[0][1]),
                  "dealer_lots": lots(days[0][2]), "total_lots": lots(days[0][3]),
                  "foreign_5d_lots": lots(sum(x[0] for x in days)),
                  "trust_5d_lots": lots(sum(x[1] for x in days)),
                  "dealer_5d_lots": lots(sum(x[2] for x in days)),
                  "days_counted": len(days), "foreign_streak": streak([x[0] for x in days]),
                  "daily": [{"date": d, "foreign_lots": lots(x[0]), "trust_lots": lots(x[1]),
                             "dealer_lots": lots(x[2]), "total_lots": lots(x[3])}
                            for (d, _), x in zip(per_day, days)]}  # 新→舊
    return out


def streak(vals):
    """新→舊的外資買賣超；回傳連續同向天數（買超正、賣超負，0 張中斷）。"""
    n, sign = 0, 0
    for v in vals:
        s = (v > 0) - (v < 0)
        if s == 0 or (sign and s != sign):
            break
        sign, n = s, n + 1
    return n * sign


def valuation(date):
    j = twse("afterTrading/BWIBBU_d", date=date.replace("-", ""), selectType="ALL")
    if j.get("stat") != "OK":
        return {}
    f = j["fields"]
    pi, yi = f.index("本益比"), f.index("殖利率(%)")
    bi = f.index("股價淨值比") if "股價淨值比" in f else None
    sources.add("TWSE RWD BWIBBU_d")
    # 回傳 (本益比, 殖利率, 股價淨值比)；本益比／淨值比 0 = 無意義 → null
    return {r[0]: (num(r[pi]) or None, num(r[yi]), (num(r[bi]) or None) if bi is not None else None)
            for r in j["data"]}


def ex_dividends(end):
    """TWT49U 近 13 個月已除息現金股利：{ticker: [(ex_date, cash), ...]}（舊→新）。"""
    start = end - dt.timedelta(days=400)
    j = twse("exRight/TWT49U", startDate=start.strftime("%Y%m%d"), endDate=end.strftime("%Y%m%d"))
    out = {}
    for r in j.get("data", []):
        if r[6] == "息":
            out.setdefault(r[1], []).append((roc(r[0]).isoformat(), num(r[5])))
        elif r[6] == "權息":  # 「權值+息值」混合股票股利，無法拆出現金部分 → 記 None，加總時整檔改 null
            out.setdefault(r[1], []).append((roc(r[0]).isoformat(), None))
    sources.add("TWSE RWD TWT49U")
    return {k: sorted(v) for k, v in out.items()}


def trailing_div(events, data_date):
    """近 12 個月現金股利合計與次數；有無法拆出的權息事件 → 合計為 None（不猜）。"""
    year_ago = (dt.date.fromisoformat(data_date) - dt.timedelta(days=365)).isoformat()
    cash = [c for d, c in events if year_ago < d <= data_date]
    total = None if (not cash or None in cash) else round(sum(cash), 4)
    return total, len(cash)


def frequency(n):
    return "月配" if n >= 10 else "季配" if n >= 3 else "半年配" if n == 2 else "年配" if n == 1 else None


def dividend_calendar(data_date, exdiv):
    upcoming = {}
    try:
        for r in get_json("https://openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL"):
            if r.get("Code") in NAMES and is_etf(r["Code"]) and "息" in r.get("Exdividend", ""):
                d = roc(f"{r['Date'][:-4]}/{r['Date'][-4:-2]}/{r['Date'][-2:]}").isoformat()
                if d >= data_date:
                    upcoming.setdefault(r["Code"], (d, num(r.get("CashDividend"))))
        sources.add("TWSE OpenAPI TWT48U_ALL")
    except Exception as e:
        print(f"  TWT48U_ALL 失敗：{e}", file=sys.stderr)

    year_ago = (dt.date.fromisoformat(data_date) - dt.timedelta(days=365)).isoformat()
    out = []
    for t, name in CATALOG:
        if not is_etf(t):
            continue
        past = [x for x in exdiv.get(t, []) if x[1] is not None]
        e = {"ticker": t, "name": name, "ex_date": None, "pay_date": None, "cash_dividend": None,
             "frequency": frequency(sum(1 for d, _ in past if d > year_ago)), "status": "待公告"}
        if t in upcoming:
            e["ex_date"], e["cash_dividend"] = upcoming[t]
            e["status"] = "即將除息"
        elif past:
            e["ex_date"], e["cash_dividend"] = past[-1]
            e["status"] = "已除息"
        if e["ex_date"]:
            try:  # FinMind 補發放日（與金額，若 TWSE 尚未公布金額）
                for r in finmind("TaiwanStockDividend", t, year_ago):
                    if r.get("CashExDividendTradingDate") == e["ex_date"]:
                        e["pay_date"] = r.get("CashDividendPaymentDate") or None
                        if e["cash_dividend"] is None:
                            cash = (r.get("CashEarningsDistribution") or 0) + (r.get("CashStatutorySurplus") or 0)
                            e["cash_dividend"] = round(cash, 4) if cash else None
            except Exception as ex:
                print(f"  FinMind 配息 {t} 失敗：{ex}", file=sys.stderr)
        out.append(e)
    return out


# ---------- 全市場快照 / 大盤類股 ----------
VALID = re.compile(r"^(?:[1-9]\d{3}|00\d{2,4}[A-Z]?)$")  # 一般股（含 KY）、00 開頭 ETF；排除權證、特別股、ETN
# 綜合型、槓桿反向指數不算產業類股
NOT_SECTOR = ("電子工業類指數", "化學生技醫療類指數", "水泥窯製類指數", "塑膠化工類指數", "機電類指數")


def idx_item(name, close, chg):
    prev = close - chg if close is not None and chg is not None else None
    return {"name": name, "short_name": name.replace("類指數", "").replace("發行量加權股價指數", "加權指數"),
            "close": close, "change": chg, "change_pct": round(chg / prev * 100, 2) if prev else None}


def twse_market(date):
    """MI_INDEX ALLBUT0999：回傳 (market 物件, 上市個股/ETF 行情 list)。"""
    j = twse("afterTrading/MI_INDEX", date=date.replace("-", ""), type="ALLBUT0999")
    if j.get("stat") != "OK" or j.get("date") != date.replace("-", ""):
        raise RuntimeError(f"MI_INDEX {date}: {j.get('stat')} {j.get('date')}")
    sources.add("TWSE RWD MI_INDEX")
    signed = lambda sign, v: None if v is None or ("+" not in sign and "-" not in sign and v != 0) else (-v if "-" in sign else v)
    taiex, sectors, quotes = None, [], []
    for tb in j["tables"]:
        f = tb.get("fields") or []
        if f[:1] == ["指數"] and "臺灣證券交易所" in (tb.get("title") or ""):
            for r in tb["data"]:
                close, chg = num(r[1]), signed(r[2], num(r[3]))
                if r[0] == "發行量加權股價指數":
                    taiex = idx_item(r[0], close, chg)
                elif r[0].endswith("類指數") and r[0] not in NOT_SECTOR and close is not None and chg is not None:
                    sectors.append(idx_item(r[0], close, chg))
        elif f[:2] == ["證券代號", "證券名稱"] and "收盤價" in f:
            ci, si, di, vi = f.index("收盤價"), f.index("漲跌(+/-)"), f.index("漲跌價差"), f.index("成交股數")
            ti = f.index("成交金額") if "成交金額" in f else None
            for r in tb["data"]:
                if VALID.match(r[0]):
                    c = num(r[ci])
                    sign = r[si]
                    chg = None if "X" in sign else signed(sign, num(r[di]))
                    quotes.append((r[0], r[1].strip(), c, chg, num(r[vi]), num(r[ti]) if ti is not None else None))
    sectors.sort(key=lambda x: x["change_pct"])
    market = {"date": date, "taiex": taiex, "tpex": None,
              "sectors_top": sectors[::-1][:3], "sectors_bottom": sectors[:3]}
    return market, quotes


def tpex_rwd(path, date, **params):
    time.sleep(0.5)
    return get_json("https://www.tpex.org.tw/www/zh-tw/" + path,
                    {"date": date.replace("-", "/"), "response": "json", **params})


def tpex_index(date):
    j = tpex_rwd("indexInfo/inx", date)
    for r in (j.get("tables") or [{}])[0].get("data", []):
        if r[0] == date.replace("-", "/"):
            sources.add("TPEx RWD 櫃買指數")
            return dict(idx_item("櫃買指數", num(r[4]), num(r[5])), short_name="櫃買指數")
    return None


def tpex_quotes(date):
    """上櫃行情 + 本益比/每股股利/殖利率；日期須等於 data_date。"""
    q = tpex_rwd("afterTrading/otc", date, type="EW")
    pe = tpex_rwd("afterTrading/peQryDate", date)
    if q.get("date") != date.replace("-", "") or not q.get("tables"):
        raise RuntimeError(f"TPEx 行情日期 {q.get('date')} ≠ {date}")
    pemap = {}
    if pe.get("date") == date.replace("-", "") and pe.get("tables"):
        pf = [str(x).strip() for x in (pe["tables"][0].get("fields") or [])]
        col = lambda name, default: next((i for i, x in enumerate(pf) if name in x), default)  # 找不到表頭才用預設欄位
        pei, dpi, yi, bi = col("本益比", 2), col("每股股利", 3), col("殖利率", 5), col("淨值比", 6)
        cell = lambda r, i: num(r[i]) if i is not None and i < len(r) else None
        for r in pe["tables"][0]["data"]:
            pemap[r[0].strip()] = (cell(r, pei) or None, cell(r, dpi), cell(r, yi), cell(r, bi) or None)
    sources.update({"TPEx RWD 上櫃收盤行情", "TPEx RWD 上櫃本益比"})
    qf = [str(x).strip() for x in (q["tables"][0].get("fields") or [])]
    qcol = lambda name, default: next((i for i, x in enumerate(qf) if x.startswith(name)), default)
    ci, gi, vi, ti = qcol("收盤", 2), qcol("漲跌", 3), qcol("成交股數", 7), qcol("成交金額", 8)
    out = []
    for r in q["tables"][0]["data"]:
        t = r[0].strip()
        if VALID.match(t):
            p, dps, y, pb = pemap.get(t, (None, None, None, None))
            out.append((t, r[1].strip(), num(r[ci]), num(r[gi]), num(r[vi]), p, y, dps, pb,
                        num(r[ti]) if ti < len(r) else None))
    return out


def turnover_b(turnover_ntd, close, vol_shares):
    """成交值（億元，2 位小數）：優先用官方成交金額，缺值才以 收盤×成交股數 估算。"""
    if turnover_ntd is not None:
        return round(turnover_ntd / 1e8, 2)
    if close is not None and vol_shares is not None:
        return round(close * vol_shares / 1e8, 2)
    return None


def all_item(t, n, m, c, chg, vol_shares, pe, yld, div12, cnt, pb=None, turnover_ntd=None):
    pct = round(chg / (c - chg) * 100, 2) if c is not None and chg is not None and c != chg else None
    return {"t": t, "n": n, "m": m, "e": is_etf(t), "c": c, "chg": chg, "pct": pct,
            "vol": round(vol_shares / 1000) if vol_shares is not None else None,
            "pe": pe, "yld": yld, "div12m": div12, "div_cnt": cnt,
            "pb": pb, "val": turnover_b(turnover_ntd, c, vol_shares)}


def build_all(data_date, twse_q, val, exdiv, tpex_q):
    items = []
    for t, n, c, chg, vol, tov in twse_q:
        if c is None:
            continue  # 當日無成交、無收盤價
        div12, cnt = trailing_div(exdiv.get(t, []), data_date)
        pe, yld, pb = val.get(t, (None, None, None))
        if is_etf(t):
            pe, yld = None, (round(div12 / c * 100, 2) if div12 else None)
        items.append(all_item(t, n, "TWSE", c, chg, vol, pe, yld, div12, cnt, pb, tov))
    for t, n, c, chg, vol, pe, yld, dps, pb, tov in tpex_q:
        if c is None:
            continue
        has = dps is not None and dps > 0
        items.append(all_item(t, n, "TPEx", c, chg, vol, pe, yld, round(dps, 4) if has else None, 1 if has else 0,
                              pb, tov))
    return {"generated_at": dt.datetime.now(TZ).isoformat(timespec="seconds"), "data_date": data_date,
            "count": len(items), "items": items}


def write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)  # 原子寫入，失敗不會留下半個檔案


# ---------- 產業分類 / 類股資金流向 ----------
# FinMind 產業名稱上市、上櫃寫法不一致，統一成同一個名稱才能合併
IND_ALIAS = {"其他電子類": "其他電子業", "數位雲端類": "數位雲端", "綠能環保類": "綠能環保",
             "居家生活類": "居家生活", "電子通路類": "電子通路業", "運動休閒類": "運動休閒",
             "農業科技業": "農業科技", "金融業": "金融保險", "觀光事業": "觀光餐旅",
             "上櫃ETF": "ETF", "上櫃指數股票型基金(ETF)": "ETF", "指數投資證券(ETN)": "指數投資證券",
             "ETN": "指數投資證券", "創新版股票": "創新板股票"}
# 大分類或非產業標籤：同一檔另有細分產業時優先用細分產業
IND_GENERIC = {"電子工業", "化學生技醫療", "所有證券", "創新板股票", "Index", "大盤"}
IND_SKIP = {None, "", "ETF", "存託憑證", "指數投資證券", "受益證券"}


def stock_info_map(today):
    """FinMind TaiwanStockInfo（1 次請求，每日快取）→ {stock_id: 產業}。"""
    cache = os.path.join(CACHE, f"finmind_stock_info_{today.strftime('%Y%m%d')}.json")
    if os.path.exists(cache):
        with open(cache, encoding="utf-8") as f:
            rows = json.load(f)
    else:
        d = get_json("https://api.finmindtrade.com/api/v4/data", {"dataset": "TaiwanStockInfo"})
        if d.get("status") != 200 or not d.get("data"):
            raise RuntimeError(f"FinMind TaiwanStockInfo: {d.get('msg')}")
        rows = d["data"]
        os.makedirs(CACHE, exist_ok=True)
        with open(cache, "w", encoding="utf-8") as f:
            json.dump(rows, f, ensure_ascii=False)
    sources.add("FinMind TaiwanStockInfo")
    best = {}
    for r in rows:
        sid, ind = str(r.get("stock_id") or "").strip(), str(r.get("industry_category") or "").strip()
        if not sid or not ind:
            continue
        ind = IND_ALIAS.get(ind, ind)
        key = (str(r.get("date") or ""), ind not in IND_GENERIC)  # 最新日期優先，同日細分產業優先
        if sid not in best or key > best[sid][0]:
            best[sid] = (key, ind)
    return {k: v[1] for k, v in best.items()}


def _median(xs):
    xs = sorted(xs)
    n = len(xs)
    if not n:
        return None
    return xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2


def _r2(x):
    return round(x, 2) if x is not None else None


def _by_turnover(items):
    return sorted(items, key=lambda x: (x.get("val") if x.get("val") is not None else -1,
                                        x.get("vol") if x.get("vol") is not None else -1), reverse=True)


def industry_groups(items):
    groups = {}
    for x in items:
        if x.get("e") or x.get("ind") in IND_SKIP:
            continue
        groups.setdefault(x["ind"], []).append(x)
    return groups


def sector_summary(items):
    out = []
    for ind, xs in industry_groups(items).items():
        if len(xs) < 2:
            continue
        pcts = [x["pct"] for x in xs if x.get("pct") is not None]
        pes = [x["pe"] for x in xs if x.get("pe") is not None and x["pe"] > 0]
        ylds = [x["yld"] for x in xs if x.get("yld") is not None and x["yld"] > 0]
        out.append({
            "industry": ind, "count": len(xs),
            "up_count": sum(1 for p in pcts if p > 0), "down_count": sum(1 for p in pcts if p < 0),
            "flat_count": sum(1 for x in xs if not x.get("pct")),
            "avg_pct": _r2(sum(pcts) / len(pcts)) if pcts else None,
            "median_pct": _r2(_median(pcts)),
            "total_val_b": round(sum(x["val"] for x in xs if x.get("val") is not None), 2),
            "median_pe": _r2(_median(pes)), "median_yield": _r2(_median(ylds)),
            "top_stocks": [{"t": x["t"], "n": x["n"], "c": x["c"], "pct": x["pct"], "val_b": x.get("val")}
                           for x in _by_turnover(xs)[:6]],
        })
    out.sort(key=lambda r: r["avg_pct"] if r["avg_pct"] is not None else -999, reverse=True)
    return out


def sector_flow(items, dates):
    """近 20 個交易日三大法人類股淨買賣超（億元 = 股數 × 資料日收盤 / 1e8）。"""
    groups = industry_groups(items)
    meta = {x["t"]: (x["ind"], x["c"]) for xs in groups.values() for x in xs if x.get("c")}
    acc = {}  # ind -> date -> [total, foreign, trust, dealer]
    used = {}  # ind -> set(tickers)
    ok_dates = []
    for d in dates:
        try:
            j = load_t86(d)
            if j.get("stat") != "OK":
                raise RuntimeError(j.get("stat"))
            f = j["fields"]
            toti, ti, di = f.index("三大法人買賣超股數"), f.index("投信買賣超股數"), f.index("自營商買賣超股數")
            if "外陸資買賣超股數(不含外資自營商)" in f:
                fis = [f.index("外陸資買賣超股數(不含外資自營商)")]
                if "外資自營商買賣超股數" in f:
                    fis.append(f.index("外資自營商買賣超股數"))
            else:
                fis = [f.index("外陸資買賣超股數")]
        except Exception as e:
            print(f"  T86 {d} 失敗：{e}", file=sys.stderr)
            continue
        ok_dates.append(d)
        for r in j["data"]:
            t = r[0].strip()
            if t not in meta:
                continue
            ind, c = meta[t]
            vals = [num(r[toti]), sum(num(r[i]) or 0 for i in fis), num(r[ti]), num(r[di])]
            a = acc.setdefault(ind, {}).setdefault(d, [0.0, 0.0, 0.0, 0.0])
            for k, v in enumerate(vals):
                a[k] += (v or 0) * c / 1e8
            used.setdefault(ind, set()).add(t)
    sources.add("TWSE RWD T86")
    flow = []
    for ind, per in acc.items():
        if len(groups.get(ind, [])) < 3:
            continue
        absum = sum(abs(per.get(d, [0])[0]) for d in ok_dates)
        if absum == 0:
            continue
        flow.append((absum, {
            "industry": ind, "count": len(groups[ind]),
            "rep_stocks": [{"t": x["t"], "n": x["n"], "c": x["c"], "pct": x["pct"]}
                           for x in _by_turnover(groups[ind])[:5]],
            "daily": [dict(zip(("d", "total", "foreign", "trust", "dealer"),
                               [d] + [round(v, 2) for v in per.get(d, [0.0] * 4)])) for d in ok_dates],
        }))
    flow.sort(key=lambda x: x[0], reverse=True)
    return ok_dates, [x[1] for x in flow[:28]]


# ---------- 主程式 ----------
def build_stock(t, bars, val, inst, exdiv, data_date):
    dates = [b["date"] for b in bars]
    closes = [b["close"] for b in bars]
    ma5, ma10, ma20, ma60 = sma(closes, 5), sma(closes, 10), sma(closes, 20), sma(closes, 60)
    last, prev = bars[-1], bars[-2]
    close = last["close"]
    pe, yld, pb = val.get(t, (None, None, None))
    if is_etf(t):
        pe = None
        year_ago = (dt.date.fromisoformat(data_date) - dt.timedelta(days=365)).isoformat()
        cash = [c for d, c in exdiv.get(t, []) if d > year_ago and c is not None]
        yld = round(sum(cash) / close * 100, 2) if cash else None
    eps = []
    if not is_etf(t):
        try:
            eps = eps_quarters(t)
        except Exception as e:
            print(f"  EPS {t} 失敗：{e}", file=sys.stderr)
            eps = None
    pub = lambda b: {k: v for k, v in b.items() if not k.startswith("_")}
    kline = [dict(pub(b), ma5=ma5[i], ma10=ma10[i], ma20=ma20[i], ma60=ma60[i])
             for i, b in enumerate(bars)][-KLINE_DAYS:]
    ins = inst.get(t)
    div12, div_n = trailing_div(exdiv.get(t, []), data_date)
    newly = (ma60[-1] is not None and ma60[-2] is not None
             and close < ma60[-1] and prev["close"] >= ma60[-2])
    chg_pct = round((close / prev["close"] - 1) * 100, 2)
    return {
        "ticker": t, "name": NAMES[t], "is_etf": is_etf(t), "market": "TWSE",
        "close": close, "prev_close": prev["close"],
        "change": round(close - prev["close"], 2),
        "change_pct": chg_pct,
        "volume_lots": last["volume_lots"], "pe": pe, "yield_pct": yld, "pb": pb,
        "turnover_b": turnover_b(last.get("_turnover"), close, last["volume_lots"] * 1000),
        "foreign_5d_lots": ins["foreign_5d_lots"] if ins else None,
        "ma10": ma10[-1], "ma20": ma20[-1], "ma60": ma60[-1],
        "below_ma60": (close < ma60[-1]) if ma60[-1] is not None else None,
        "institutional": ins, "eps_quarters": eps, "kline": kline,
        "backtest": backtest(dates, closes, ma5, ma20),
        "trailing_12m_dividend": div12, "trailing_12m_div_count": div_n,
        "newly_below_ma60": newly,
        "summary_line": summary_line(ins, close, ma60[-1], newly, chg_pct),
    }


def summary_line(ins, close, ma60, newly, pct):
    """純描述的一句話：外資動向＋季線位置＋今日漲跌。不含任何建議或預測。"""
    parts = []
    streak = (ins or {}).get("foreign_streak")
    if streak and abs(streak) >= 2:
        parts.append(f"外資連 {abs(streak)} 日{'買超' if streak > 0 else '賣超'}")
    elif ins and ins.get("foreign_5d_lots") is not None:
        f5 = ins["foreign_5d_lots"]
        parts.append(f"近 {ins['days_counted']} 日外資淨{'買超' if f5 >= 0 else '賣超'} {abs(f5):,} 張")
    if ma60 is not None:
        parts.append("今日新跌破季線" if newly else "股價站穩季線上方" if close >= ma60 else "股價位於季線下方")
    parts.append(f"今日收漲 {pct}%" if pct > 0 else f"今日收跌 {abs(pct)}%" if pct < 0 else "今日平盤")
    return "，".join(parts)


def main():
    today = dt.datetime.now(TZ).date()
    hist = {}
    for t, name in CATALOG:
        print(f"日K {t} {name}")
        try:
            hist[t] = twse_history(t, today)
        except Exception as e:
            print(f"  TWSE 失敗（{e}），改用 Yahoo", file=sys.stderr)
            hist[t] = yahoo_history(t)
    data_date = max(h[-1]["date"] for h in hist.values())
    for t, h in hist.items():
        if h[-1]["date"] != data_date:
            print(f"  警告：{t} 最新日 {h[-1]['date']} ≠ {data_date}", file=sys.stderr)

    print("估值 / 三大法人 / 配息")
    val = valuation(data_date)
    last5 = [b["date"] for b in hist["2330"][-5:]][::-1]
    inst = institutional(last5)
    exdiv = ex_dividends(dt.date.fromisoformat(data_date))
    print("大盤 / 類股 / 全市場")
    market, twse_q = twse_market(data_date)
    try:
        market["tpex"] = tpex_index(data_date)
    except Exception as e:
        print(f"  櫃買指數失敗：{e}", file=sys.stderr)
    try:
        tpex_q = tpex_quotes(data_date)
    except Exception as e:
        print(f"  上櫃行情失敗：{e}", file=sys.stderr)
        tpex_q = []

    stocks = {}
    for t, _ in CATALOG:
        stocks[t] = build_stock(t, hist[t], val, inst, exdiv, data_date)
    out = {
        "generated_at": dt.datetime.now(TZ).isoformat(timespec="seconds"),
        "data_date": data_date,
        "sources": None,
        "default_watchlist": [t for t, _ in DEFAULT],
        "catalog_order": [t for t, _ in CATALOG],
        "stocks": stocks,
        "dividends": dividend_calendar(data_date, exdiv),
        "market": market,
        "alerts": alerts(data_date, stocks),
    }
    all_stocks = build_all(data_date, twse_q, val, exdiv, tpex_q)
    print("產業分類 / 類股資金流向")
    try:
        info = stock_info_map(today)
    except Exception as e:
        print(f"  產業分類失敗：{e}", file=sys.stderr)
        info = {}
    for x in all_stocks["items"]:
        x["ind"] = info.get(x["t"]) or ("ETF" if x["e"] else None)
    try:
        flow_dates, flow = sector_flow(all_stocks["items"], [b["date"] for b in hist["2330"][-20:]])
    except Exception as e:
        print(f"  類股資金流向失敗：{e}", file=sys.stderr)
        flow_dates, flow = [], []
    out["sectors"] = {"date": data_date, "summary": sector_summary(all_stocks["items"]),
                      "flow_dates": flow_dates, "flow": flow}
    out["sources"] = sorted(sources)
    write_json(ALL_OUT, all_stocks)
    write_json(OUT, out)
    print(f"完成：{OUT}（資料日 {data_date}）；{ALL_OUT} 共 {all_stocks['count']} 檔")


def alerts(data_date, stocks):
    wl = [stocks[t] for t, _ in DEFAULT]
    return {"date": data_date,
            "newly_below_ma60": [{"ticker": s["ticker"], "name": s["name"], "close": s["close"], "ma60": s["ma60"],
                                  "change_pct": s["change_pct"]} for s in wl if s["newly_below_ma60"]],
            "below_ma60_watchlist": [{"ticker": s["ticker"], "name": s["name"], "close": s["close"],
                                      "ma60": s["ma60"]} for s in wl if s["below_ma60"]]}


def selftest():
    assert sma([1, 2, 3, 4, 5, 6], 5) == [None, None, None, None, 3.0, 4.0]
    assert max_dd([1.0, 1.2, 0.9, 1.3]) == -25.0
    # 價格 10→11→12→6→… ；訊號用 ma5/ma20 假序列驗證「t-1 訊號」與交易次數
    closes = [10, 10, 11, 12, 6]
    ma5 = [None, 2, 2, 0, 2]
    ma20 = [None, 1, 1, 1, 1]
    bt = backtest(list("abcde"), closes, ma5, ma20, days=3)
    # t=2: sig(ma5[1]>ma20[1])=T r=+10% ; t=3: sig[2]=T r=+9.09% ; t=4: sig[3]=F 空手
    assert bt["ma_strategy"]["total_return_pct"] == 20.0 and bt["ma_strategy"]["trades"] == 1
    assert bt["buy_and_hold"]["total_return_pct"] == -40.0 and bt["buy_and_hold"]["max_drawdown_pct"] == -50.0
    assert streak([5, 3, -1, 2]) == 2 and streak([-1, -2, -3]) == -3 and streak([0, 5]) == 0
    assert trailing_div([("2026-01-05", 1.0), ("2026-06-01", 2.5)], "2026-12-29") == (3.5, 2)
    assert trailing_div([("2026-06-01", None), ("2026-07-01", 1.0)], "2026-12-29") == (None, 2)
    assert trailing_div([("2025-12-01", 1.0)], "2026-12-29") == (None, 0)
    assert VALID.match("2330") and VALID.match("00878") and VALID.match("00631L") and VALID.match("00400A")
    assert not VALID.match("030001") and not VALID.match("2881A") and not VALID.match("020011")
    assert summary_line({"foreign_streak": 3, "foreign_5d_lots": 10, "days_counted": 5}, 90, 100, True, -1.5) \
        == "外資連 3 日買超，今日新跌破季線，今日收跌 1.5%"
    assert frequency(12) == "月配" and frequency(4) == "季配" and frequency(2) == "半年配"
    assert turnover_b(157985186, 10.71, 14876138) == 1.58 and turnover_b(None, 10.0, 1e8) == 10.0
    assert turnover_b(None, None, 5) is None
    assert _median([3, 1, 2]) == 2 and _median([1, 2, 3, 4]) == 2.5 and _median([]) is None
    print("selftest OK")


if __name__ == "__main__":
    selftest() if "--test" in sys.argv else main()
