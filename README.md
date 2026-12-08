# Standard Electric Inventory

Phone-first inventory tracker prototype for Standard Electric, an electrical contractor in Bozeman, MT.

`index.html` is a single self-contained page: stock by shelf (drawn as a breaker panel), item detail with photo, data sheet link and QR label, barcode/QR scanning from a phone photo, tool check-out, an automatic reorder list, and a job material-list check against stock.

All sample data in the page is made up.

## Storage
- Default: saved in the browser (localStorage), one device only.
- When hosted as a Claude artifact, it can switch to the artifact's shared database (collections `items`, `people`, `log`, doc `meta/locs`).
- Recommended production path: Supabase (Postgres, per-user login, photo storage, realtime), served as a home-screen web app so live camera scanning works. Add a stock-per-location table so one item can live on a shelf and on trucks.

## Run locally
Open `index.html` in a browser. Claude-powered matching only works inside the Claude artifact; elsewhere the job check falls back to keyword matching.
