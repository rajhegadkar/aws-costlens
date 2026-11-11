# UI QA scripts

Run against a running CostLens server (demo mode is fine):

```bash
npm i -D playwright && npx playwright install chromium
QA_PASSWORD=<your admin password> BASE=http://127.0.0.1:4000 node scripts/qa/sweep.cjs   # every page: desktop, phone, dark
python3 scripts/qa/summarize.py sweep/report.json                                         # overflow / console / API errors
QA_PASSWORD=<your admin password> BASE=http://127.0.0.1:4000 node scripts/qa/monkey.cjs  # clicks every button, reports errors
```
Screenshots are written to `sweep/`.
