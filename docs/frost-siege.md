# Frost Siege

Frost Siege is the only game. Open it from **❄ Play** on Home or by holding the Record button, then tap **Play** or **Continue**. Levels, weapons, missions, statistics and family rankings sit under the home screen. Clearing a level opens the next one immediately, even without a connection. The campaign has 20 levels. Every fifth level ends with a boss. In Endless Storm, clear four waves to enable **Bank run**. Every fifth wave brings back a boss. A run banks automatically at 30 minutes if eligible.

## Controls

Pull down and release the slingshot. Hold for one second of active simulation for ice or 2.4 seconds for gold. Tap a target for the rifle, spread shot or cryo blast. Hold and steer the cannon. The nuke has a separate detonation button. Its single charge destroys crates and costs two points of cover, with excess damage going to hearts.

Switching weapons takes 320 ms and retains each weapon's ammunition and heat. The cannon cools and rifle reloads continue while stowed. Wave supplies replenish carried rifles and cryo launchers. The nuke never reloads. Losing focus or hiding the app pauses play and discards any unfinished gesture.

## Progress and verification

Personal progress is saved on this device at the end of every game. IndexedDB keeps the campaign and any optional verified replays separate. The game imports earlier localStorage saves. Keep the app installed while waiting for an account backup. Clearing local data can erase unsynced runs.

A private account save syncs automatically on opening, returning to the foreground, reconnecting and completing a run. An owner-only row stores progress and a last-completed ID per device. The client reapplies unsaved summaries on top of the latest revision, checking for concurrent changes and lost responses. It keeps the newest 64 unsaved summaries, and runs banked before this release carry over from the old queue on the first backup. Without a configured service, the campaign still awards XP, missions, weapons and levels locally.

Family scores use a separate verified record. Only runs with a server reservation can appear on that board. A rejected or delayed submission has no effect on personal progress. An unavailable board stays hidden. Family reservations last 30 days and the upload grace period ends on day 120.

Daily and weekly progress uses the UTC completion date, with weeks beginning Monday. Historical mission totals are kept separately from the current period. Weekly scores use earned XP, including mission rewards. All-time rankings use total XP. Weapon best scores reflect points earned by that weapon's impacts in a run.

Offline verification has limits. A valid replay proves an outcome is reachable. It cannot establish who made the inputs or the exact offline wall-clock time. The device clock must be reasonably accurate. Reservations and time checks limit reuse and bound the accepted interval. Unsubmitted results depend on local storage.

## Release and checks

1. Apply `20261221140000_frost_siege.sql`, `20261222090000_frost_campaign.sql`, `20261222120000_frost_reservations.sql` and `20261222160000_frost_personal_saves.sql` in timestamp order, skipping migrations already applied. The update keeps the existing sync signature. Check that authenticated users can call `frost_sync` and `frost_submission` and cannot write tickets or call either commit function.
2. Deploy the `frost-siege` Edge Function with its shared replay modules. Confirm duplicate handling and ticketed replay versions 1, 2 and 3 before publishing clients. The function uses a read-only reservation check, authenticated session and service-only commit. Keep this verifier available during a client rollback.
3. Version 3 projects ground contact, scale and lane positions from the same field used for aiming and collisions. Earlier ticketed runs retain the previous rules. Older instant-hit replays lack a reservation and stay on the device. Personal saves never write verified scores. The campaign can run independently before the online services are available.
4. Apply `20261223090000_retire_snow_modes.sql` with the client update that ships Frost Siege alone. It drops the retired Classic, Online, Team Battle and Real RPCs, their private broadcast policy and the snowball notification index. `snow_rooms`, `snow_players` and `snow_flights` keep their rows and stay unreachable, so nothing is deleted. Installed clients lose the retired modes and their Play button keeps opening Frost Siege; no `frost_*` RPC changes.

- `npm test` covers the shared simulation, replay, UI, queue and PGlite database tests.
- `npm run test:postgres` runs the repository's local PostgreSQL concurrency suite.
- `npm run check:edge`, `npm run lint` and `npm run build` check the function and application bundles.
- `node scripts/frost-balance.mjs` samples three seeds per cell. Rows identify reaction delay and starting weapon. Columns cover levels 1, 5, 7, 10, 12, 15, 17, 20 and 21. Values are wins out of three. Add `--mixed` for ten seeds with tactical weapon switching and a fully unlocked arsenal. These scripted inputs are repeatable comparisons, not human win rates.

Validate touch cancellation, safe areas, audio unlock, haptics, backgrounding, memory use and sustained frame rate on physical iPhones. Use two signed-in devices to check a queued run spanning a UTC reset, reconnection, family rankings and an interrupted upload against the deployed backend.
