# pip install yfinance ; python check_tickers.py path/to/advanceDecline.ts
import re, sys
import yfinance as yf

src = open(sys.argv[1], encoding="utf-8").read()
for label, symbol in re.findall(r"label: '([^']+)', symbol: '([^']+)'", src):
    try:
        h = yf.Ticker(symbol).history(period="max", interval="1d")
        info = "NO DATA" if h.empty else f"{len(h):>5} bars  {h.index[0].date()} -> {h.index[-1].date()}"
    except Exception as e:
        info = f"ERROR {e}"
    print(f"{label:<26}{symbol:<22}{info}")
