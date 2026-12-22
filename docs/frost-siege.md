# Frost Siege

Open **Snowball fight → Frost**. The campaign has 20 levels. Every fifth level ends with a boss. In Endless Storm, clear four waves to enable **Bank run**. Every fifth wave brings back a boss. A run banks automatically at 30 minutes if eligible.

## Controls

Pull down and release the slingshot. Hold for one second of active simulation for ice or 2.4 seconds for gold. Tap a target for the rifle, spread shot or cryo blast. Hold and steer the cannon. The nuke has a separate detonation button. Its single charge destroys crates and costs two points of cover, with excess damage going to hearts.

Switching weapons takes 320 ms and retains each weapon's ammunition and heat. Heat dissipates while the cannon is equipped. Losing focus or hiding the app pauses play and discards any unfinished gesture.

## Progress and verification

A signed-in sync reserves 64 run IDs and seeds for that device. A completed run is saved locally before the result transition. Runs using a reservation can be played offline. With no reservations left, the game shows practice mode until a successful sync. Practice runs earn no XP.

Pending results are provisional. The Edge Function verifies the account, reservation, allowed contacts, equipped weapons, level and terminal replay. The database serializes writes per account, checks revisions, rejects overlapping plays and commits each ID once. A sync response includes the accepted IDs among the device's pending runs, so lost responses do not require awarding progress again.

Daily and weekly progress uses the UTC completion date, with weeks beginning Monday. Historical mission totals are kept separately from the current period. Weekly scores use earned XP, including mission rewards. All-time rankings use total XP. Weapon best scores reflect points earned by that weapon's impacts in a run.

Offline verification has limits. A valid replay proves an outcome is reachable. It cannot establish who made the inputs or the exact offline wall-clock time. The device clock must be reasonably accurate. Reservations and time checks limit reuse and bound the accepted interval. Unsubmitted results depend on local storage.

## Release and checks

Apply the database migrations through `20261222090000_frost_campaign.sql`, then deploy the `frost-siege` function and updated client together. The older client lacks device reservations. Pending runs recorded under the earlier instant-hit rules cannot be verified by the new engine.

- `npm test` covers the shared simulation, replay, UI, queue and PGlite database tests.
- `npm run test:postgres` runs the repository's local PostgreSQL concurrency suite.
- `npm run check:edge`, `npm run lint` and `npm run build` check the function and application bundles.
- `node scripts/frost-balance.mjs` samples three seeds per cell. Rows identify reaction delay and starting weapon. Columns cover levels 1, 5, 7, 10, 12, 15, 17, 20 and 21. Values are wins out of three. These scripted inputs are repeatable comparisons, not human win rates.

Validate touch cancellation, safe areas, audio unlock, haptics, backgrounding, memory use and sustained frame rate on physical iPhones. Use two signed-in devices to check a queued run spanning a UTC reset, reconnection, family rankings and an interrupted upload against the deployed backend.
