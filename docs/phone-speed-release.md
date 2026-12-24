# Release: faster loading on phones

Branch `release/speed`: `main` at `05a8208` plus `8da6615`, `779a4e0` and `5bee689`.

## What ships

- The CRM home and leads pages arrive with their data already in them.
- CRM, Inbox, Overview and Settings ask for their data sooner.
- Smaller WebP logos.
- The service worker no longer stores CRM pages, which can now contain customer details. Its cache is renamed, clearing what an older worker stored.

No database migrations, new dependencies, environment variables or cron jobs.

## Checks run

- Type check and `npm run build`: pass.
- Unit and UI tests: 2372 passed, 2 failed, both in `tests/ui/intro-video.test.tsx`, as before this release.
- Integration tests: 980 of 980 passed. Some runs had a failure in `studio-embed-endpoints` or `crm-gcal`. The first also fails on `main` without these commits; the second is known to be timing-dependent.
- Local production build with sample data:
  - The server sends CRM data only to a signed-in member of that organization. Signed-out visitors and another account got none, including when asking for the organization by cookie.
  - CRM home, leads, contacts, Inbox, Overview and Settings load at phone and desktop widths. The only errors were the Inbox reply check returning 422 on the sample account.
  - Lead search filters, and switching organization replaces the data.

## Not checked

- Loading times with the production database.
- A real iPhone, and an existing installed service worker updating.

## After merging

Open the CRM home and leads on a phone, and switch organization once if you have two.

## Rollback

Revert the merge commit and redeploy. If rolling back, give the service worker cache a new name again so phones drop the newer one.
