# Standard Electric inventory backups

Written every week by the "Weekly backup" GitHub Action. Last run: 2026-12-09T22:30:18.073Z.

- `data/*.json`: every row of each database table (items, people, log, meta, jobs, staff). Earlier weeks are in this branch's history.
- `prints/<job id>/`: every uploaded print, copied once.
- `prints/<job id>/exports/`: the job summary PDF and Excel saved with each material check (latest version; earlier versions are in this branch's history).

To restore a table, the office (or Claude) can upsert these rows back into Supabase with the secret key.
