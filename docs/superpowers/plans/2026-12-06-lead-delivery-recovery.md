# ARR Hub lead delivery and analytics rollout

- Persist a time-limited delivery reservation before the external send. Reclaim pending or expired reservations through the normal staging and production web runtime. Preserve records with an ambiguous external outcome for reconciliation.
- Record the website submission reference and contact matching keys atomically. Reuse recorded website leads when they are re-entered, including through a fresh Hub form. Keep raw contact information out of GA4. Automatic comparison covers website leads registered in the Hub.
- Wire the public website GA4 snapshot into production Traffic and keep the collector identity read-only and scoped to the environment. Preserve Cloudflare reporting.
- Commit the scoped release to GitHub. Verify a populated staging dashboard, recovery of a reservation abandoned before dispatch, and replay of a recorded website lead. Use these checks as the production rollout gate.
