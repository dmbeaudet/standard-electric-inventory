# Putting the app online for the whole crew

The app becomes its own web address that anyone on the staff list can open on their iPhone, with no Claude account. It uses three services:

| Service | What it does | Cost |
|---|---|---|
| **Supabase** | Shared database and email sign-in | Free tier is enough for ~10 people (a free project pauses after a week with no use) |
| **Anthropic API** | Claude for job matching, label photos and blueprint takeoffs | Pay per use: roughly a few cents per job check, around 10 to 20 cents per blueprint sheet |
| **Vercel** | Hosts the page and the small server piece that holds the Claude key | Free Hobby plan to try it; Vercel asks businesses to use Pro ($20/month) for real use |

Plan on about 30 minutes. Do the steps in order.

## 1. Supabase (database and sign-in)

1. Go to https://supabase.com, sign up, and click **New project**. Name it `standard-electric-inventory`, pick a strong database password (save it somewhere), and choose a US West region.
2. When it's ready, open **SQL Editor > New query**. Paste everything from `supabase/schema.sql` in this repo and click **Run**.
3. Still in the SQL Editor, add each employee who should have access (one line each), then **Run**:
   ```sql
   insert into public.staff (email, name) values
     ('jack@example.com', 'Jack'),
     ('mike@example.com', 'Mike');
   ```
   The name should match a name in the app's People list so the app knows who is signed in.
4. (Optional, skip for now) Supabase only lets you edit its email templates after you connect your own email sender (custom SMTP, for example a free Resend account). Once that's set up, add `Your sign-in code: {{ .Token }}` to **Authentication > Emails > Magic link or OTP** so people can type a code instead of tapping the link. Until then, sign-in works by tapping the link in the email.
5. Open **Project Settings > API** (or **Data API**). Keep this tab open: you need the **Project URL** and the **anon public** key in step 3.

## 2. Anthropic API key (Claude)

1. Go to https://console.anthropic.com and sign up. This is separate from a claude.ai account.
2. Under **Billing**, add a small credit, such as $20.
3. Under **API Keys**, click **Create Key**, name it `inventory`, and copy it. You only see it once.

## 3. Vercel (the web address)

1. Go to https://vercel.com and sign up with your GitHub account.
2. Click **Add New > Project** and import `dmbeaudet/standard-electric-inventory`.
3. Before deploying, open **Environment Variables** and add three:
   - `SUPABASE_URL`: the Project URL from Supabase
   - `SUPABASE_ANON_KEY`: the anon public key from Supabase
   - `ANTHROPIC_API_KEY`: the key from step 2
4. Click **Deploy**. When it finishes, copy the address it gives you (something like `standard-electric-inventory.vercel.app`).
5. Back in Supabase, open **Authentication > URL Configuration** and set **Site URL** to that address.

## 4. First run

1. Open the address in Safari on an iPhone, then tap **Share > Add to Home Screen**.
2. Sign in with an email from the staff list, then tap **Sign in** in the email (or type the code, if you set that up in step 1.4).
3. The first person sees **Start shared inventory**. Tap it to load the sample data, then edit it to match the shop (or ask Claude to import a real spreadsheet).
4. Tool NFC tag links now use the new address. Copy them from **Setup > Copy all tool tag links**.

## 5. Face ID sign-in (optional)

Face ID (or Touch ID) is an extra way to sign in. The email link keeps working for everyone.

1. In Supabase, open **Authentication → Passkeys** (it may be under Sign In / Providers) and switch passkeys on.
2. Fill in:
   - **Display name:** `Standard Electric Inventory`
   - **Relying Party ID:** the site's bare host name, with no `https://` and no path, for example `standard-electric-inventory.vercel.app`.
   - **Origins:** the full web address, for example `https://standard-electric-inventory.vercel.app`.
3. Save.
4. Each person signs in once with the email link, then taps **Turn on Face ID** (on the banner, or in Setup). After that they tap **Sign in with Face ID**.

Passkeys are saved in iCloud Keychain, so they follow a person to their other Apple devices.

If you later move the app to its own domain (for example `inventory.standardelectric.com`), the Relying Party ID changes and everyone has to turn Face ID on again. Pick the final address before rolling it out to the crew if you can.

Supabase marks passkeys as experimental, so the details may change.

## 6. Passwords (no email needed)

To let someone sign in without waiting for an email:

1. Make sure their email is in the **staff** table.
2. In Supabase, open **Authentication → Users → Add user → Create new user**.
3. Enter their email and a starting password, and tick **Auto Confirm User**.
4. Give them the password. They sign in with **Sign in with password**, and can change it under **Setup → My password**.

## 7. Saved jobs and prints (one-time)

The Jobs tab saves jobs, their status, uploaded prints and material checks in the shared database. It needs one table and a private file bucket:

1. In Supabase, open **SQL Editor > New query**.
2. Paste everything from `supabase/jobs.sql` in this repo and click **Run**. It is safe to run again.
3. Reload the app. If the Jobs tab shows a yellow note about a database step, this hasn't run yet.

Prints are kept in the private **prints** bucket (Storage in Supabase), up to 50 MB per file. Only people on the staff list can open them. The free Supabase plan includes 1 GB of file storage.

**Drawing markups (one more step).** Markups, comments and circuit reads in the drawing viewer are shared through their own table. In **SQL Editor > New query**, paste everything from `supabase/markups.sql` and click **Run** (safe to run again). Until then the viewer still opens, pans, zooms and searches, but markups can't be saved.

## 8. Keeping the free database awake (automatic)

Supabase pauses a free project after about a week with no activity. The app has a small daily job (`api/keepalive.js`, scheduled in `vercel.json`) that Vercel runs every day around 8 AM Mountain time. It makes one tiny database request, so the project never sits idle. Nothing to set up: Vercel picks it up on deploy. You can see it under the project's **Settings > Cron Jobs** in Vercel, and run it by hand there.

## 9. Weekly backups to GitHub

Every Sunday night a GitHub Action copies every database table (as JSON), every uploaded print, and the job summary PDF and Excel files saved with each check to a branch called **backups** in this repo. Each week is a new commit, so older weeks stay in the branch history. Vercel ignores that branch.

It needs two secrets, added once:

1. In Supabase, open **Project Settings > API Keys**. Under **Secret keys**, copy a secret key (it starts with `sb_secret_`; create one if none is listed). On the older screen it's the **service_role** key. Keep it private: it can read everything.
2. In GitHub, open this repo's **Settings > Secrets and variables > Actions > New repository secret** and add:
   - `SUPABASE_URL`: the Project URL (the same value as in Vercel)
   - `SUPABASE_SERVICE_ROLE_KEY`: the key from step 1
3. To test it, open the **Actions** tab, pick **Weekly backup**, and click **Run workflow**. When it turns green, switch to the `backups` branch to see the files.

GitHub's free plan for private repos includes 2,000 Action minutes a month; a backup takes about a minute.

## Notes

- The Claude key stays on Vercel. Phones only ever talk to `/api/claude`, which checks that the person is signed in and on the staff list.
- To remove someone, delete their row from the `staff` table in Supabase.
- Every push to the `main` branch on GitHub redeploys the app automatically.

## Time keeping (business suite preview)

Run `supabase/time.sql` once in Supabase (SQL Editor > New query > paste > Run). It creates `time_entries`, `pto_grants` and `time_managers`, and makes anyone on the staff list named Dave the first manager. Add other managers in the app under Team > ⚙.

## Job performance dashboard (business suite preview)

After `time.sql`, run `supabase/jobcost.sql` once the same way. It creates `job_costs` (contract, budgets, rentals and other direct costs, labor $/hour by level; Time keeping managers only) and `job_hours()`, which lets crew see weekly hours per job without seeing anyone's time entries or any dollars. The dashboard is Jobs and crew > Jobs > Dashboard.
