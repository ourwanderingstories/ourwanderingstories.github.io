# Wander Notes

A personal travel diary for two people who love to travel.

## Hosting

GitHub Pages serves the website and the saved public stories and photographs. Supabase powers the existing administrator sign-in, trip editing, photo uploads, likes, and moderated comments when available. The website continues to show its last successful published backup when the database is not available. It never permits editing from a stale backup.

## Updating the saved copy

After adding, editing or deleting a journey, run the **Refresh and publish site** workflow from the repository's Actions tab. This refreshes the public snapshot from Supabase and publishes it to GitHub Pages. If the database is paused or a download fails, the workflow stops without replacing the previous successful snapshot. A manually invoked workflow does not require a recurring keep-alive job.

Only published travel stories and their public photos are included in the snapshot, with the browser's existing public configuration; no passwords, secret keys or reader comments are included. GitHub Free Pages uses a public repository. Removing a journey from the live diary and refreshing the snapshot removes it from the current site but not necessarily from older public Git commit history or other people's copies.

Published website files live in the repository root. `refresh-backup.mjs` is the backup refresh script.
