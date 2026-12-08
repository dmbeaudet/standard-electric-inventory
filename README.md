# Standard Electric Inventory

Phone-first inventory tracker prototype for Standard Electric, an electrical contractor in Bozeman, MT.

`index.html` is a single self-contained page: stock by shelf (drawn as a breaker panel), item detail with photo, data sheet link and QR label, barcode/QR scanning from a phone photo, tool check-out, an automatic reorder list, and a job material-list check against stock.

All sample data in the page is made up.

## Storage
- Default: saved in the browser (localStorage), one device only.
- When hosted as a Claude artifact, it can switch to the artifact's shared database (collections `items`, `people`, `log`, doc `meta/locs`).
- Standalone: Supabase tables `items`, `people`, `log`, `meta` (JSON documents per row), staff-only via row-level security.
- Later: a stock-per-location table so one item can live on a shelf and on trucks.

## Standalone app
`api/claude.js` (Vercel function) calls the Claude API with the key kept on the server; `api/config.js` gives the page the Supabase settings; `supabase/schema.sql` creates the tables and staff-only access rules. When the page runs on its own address it signs people in by email link (or Face ID through Supabase passkeys, once turned on), keeps stock in Supabase with live updates, uses the phone's live camera for barcode scanning, and can be added to the iPhone home screen. Setup steps: [SETUP.md](SETUP.md).

## Features added Dec 2026
- Stock per truck (`item.trucks`), moves between warehouse and trucks, use/receive from a chosen truck.
- UPC matching (12/13-digit normalised) and `api/upc.js`: UPCitemdb free trial lookup plus Claude web search to pre-fill new items.
- Job exports: PDF summary with a risk assessment, Excel quote workbook (Summary with markup, Materials, To order, Risks, Takeoff, Code check, Current inventory).
- Blueprint code check: first-pass review against the 2023 NEC as adopted in Montana (advisory only).
- Optional Face ID / Touch ID sign-in with Supabase passkeys (`experimental.passkey`); set up per phone after a first email sign-in. See SETUP.md step 5.

## Run locally
Open `index.html` in a browser. Claude-powered matching only works inside the Claude artifact; elsewhere the job check falls back to keyword matching.
