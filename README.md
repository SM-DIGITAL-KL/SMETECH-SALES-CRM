# SME Tech CRM on Cloudflare Pages

This folder contains the SME Tech CRM app files.

## Features

- Add and manage leads
- Pipeline stages: `New`, `Contacted`, `Proposal`, `Closed Won`
- Lead temperature (`Hot`, `Warm`, `Cold`)
- Owner + temperature filters and search
- KPI cards: total leads, pipeline value, won value, overdue follow-ups
- CSV export of all leads
- Browser persistence using `localStorage`

## Deploy on Cloudflare Pages

1. Push this repo to GitHub.
2. Open Cloudflare dashboard: `Workers & Pages` -> `Create` -> `Pages` -> `Connect to Git`.
3. Select your repository.
4. Use these settings:
   - Framework preset: `None`
   - Build command: *(leave empty)*
   - Build output directory: `smetech-sales-crm`
5. Click `Deploy`.

## Local preview

From repo root, run:

```bash
npx wrangler pages dev smetech-sales-crm
```

Then open the local URL shown in terminal.
