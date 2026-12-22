# Frost Siege

Open **Snowball fight → Frost**. The campaign has 20 levels. Every fifth level ends with a boss. In Endless Storm, clear four waves to enable **Bank run**. Every fifth wave brings back a boss. A run banks automatically at 30 minutes if eligible.

## Controls

Pull down and release the slingshot. Hold for one second of active simulation for ice or 2.4 seconds for gold. Tap a target for the rifle, spread shot or cryo blast. Hold and steer the cannon. The nuke has a separate detonation button. Its single charge destroys crates and costs two points of cover, with excess damage going to hearts.

Switching weapons takes 320 ms and retains each weapon's ammunition and heat. The cannon cools and rifle reloads continue while stowed. Wave supplies replenish carried rifles and cryo launchers. The nuke never reloads. Losing focus or hiding the app pauses play and discards any unfinished gesture.

## Progress and verification

A signed-in sync reserves up to 64 run IDs and seeds per device and 640 active tickets per account. Ranked play pins one ticket locally before starting. Abandoning or restarting keeps the seed. Completion advances the queue. Tickets stop being offered after 30 days. The server allows a run to finish by day 31 and accepts delayed uploads through day 120. The next account sync removes expired records. Runs using a reservation can be played offline. With no reservations left, the game shows practice mode until a successful sync. Practice runs earn no XP.

Ranked starts first reserve a 2 MB slot in IndexedDB. Completion replaces the slot with the log and updates the queue and profile atomically. Legacy localStorage saves migrate on successful write. If the transaction fails, localStorage holds the outstanding changes when possible. If both stores fail, keep the app open, export the replay backup and reconnect. Clearing app data or device eviction can erase unsynced runs.

Pending results are provisional. The client keeps the last confirmed profile and reapplies only unresolved compatible runs after synchronisation. The Edge Function verifies the account, reservation, allowed contacts, equipped weapons, level and terminal replay. The database serializes writes per account, checks revisions, rejects overlapping plays and commits each ID once. A sync response includes the accepted IDs among the device's pending runs, so lost responses do not require awarding progress again.

Daily and weekly progress uses the UTC completion date, with weeks beginning Monday. Historical mission totals are kept separately from the current period. Weekly scores use earned XP, including mission rewards. All-time rankings use total XP. Weapon best scores reflect points earned by that weapon's impacts in a run.

Offline verification has limits. A valid replay proves an outcome is reachable. It cannot establish who made the inputs or the exact offline wall-clock time. The device clock must be reasonably accurate. Reservations and time checks limit reuse and bound the accepted interval. Unsubmitted results depend on local storage.

## Release and checks

1. Apply `20261221140000_frost_siege.sql`, `20261222090000_frost_campaign.sql` and `20261222120000_frost_reservations.sql` in timestamp order, skipping migrations already applied. The update keeps the existing sync signature. Check that authenticated users can call `frost_sync` and `frost_submission` and cannot write tickets or call either commit function.
2. Deploy the `frost-siege` Edge Function with its shared replay modules. Confirm duplicate handling and both ticketed replay versions before publishing clients. The function uses a read-only reservation check, authenticated session and service-only commit. Keep this verifier available during a client rollback.
3. Release the version 2 client only after those checks. Ticketed version 1 runs from `313ff8b` retain their original combat timing. Earlier instant-hit runs have no reservation. They and incompatible versions receive HTTP 426 and remain available for backup in the new client. They cannot earn verified XP automatically. Previously verified progression stays in the account.

- `npm test` covers the shared simulation, replay, UI, queue and PGlite database tests.
- `npm run test:postgres` runs the repository's local PostgreSQL concurrency suite.
- `npm run check:edge`, `npm run lint` and `npm run build` check the function and application bundles.
- `node scripts/frost-balance.mjs` samples three seeds per cell. Rows identify reaction delay and starting weapon. Columns cover levels 1, 5, 7, 10, 12, 15, 17, 20 and 21. Values are wins out of three. Add `--mixed` for ten seeds with tactical weapon switching and a fully unlocked arsenal. These scripted inputs are repeatable comparisons, not human win rates.

Validate touch cancellation, safe areas, audio unlock, haptics, backgrounding, memory use and sustained frame rate on physical iPhones. Use two signed-in devices to check a queued run spanning a UTC reset, reconnection, family rankings and an interrupted upload against the deployed backend.
