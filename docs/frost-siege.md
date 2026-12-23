# Frost Siege

Frost Siege is the only game. Open it from **❄ Play** on Home or by holding the Record button, then tap **Play** or **Continue**. Levels, weapons, missions, statistics and family rankings sit under the home screen. Clearing a level opens the next one immediately, even without a connection. The campaign has 20 levels. Every fifth level ends with a boss. In Endless Storm, clear four waves to enable **Bank run**. Every fifth wave brings back a boss. A run banks automatically at 30 minutes if eligible.

## Controls

Drag the pouch back and release the slingshot: the ball leaves in the opposite direction to the drag, and the dotted guide is the exact path the projectile will fly. Pulling further always throws higher and further up to the draw limit; hold for one second of active simulation for ice or 2.4 seconds for gold.

The Frost Rifle and Avalanche Cannon aim directly at the finger: tap a target or slide before releasing to adjust. A tap within a finger's width picks the target under it, and the reticle shows the impact point and the blast area. The avalanche cannon opens fire on contact, keeps firing while the finger stays down and follows it as it slides.

The weapon chip in the bottom corner opens a radial selector with the loadout on it: the Classic Slingshot, the Frost Rifle and the Avalanche Cannon. Each carries its own ammunition, heat and readiness, so a stowed rifle still reloads and a stowed cannon still cools. A profile that has unlocked one weapon keeps the chip as a read-out. Picking a weapon closes the selector, abandons any aim in flight and takes 320 ms to settle; a pick made inside that window waits for it instead of being lost, and the battlefield ignores touches while the selector is open.

Supply drops replace the old mystery crate. Every supply is a shoot-to-activate container on the snow with its own emblem, colour and draining window: Shield Repair rebuilds one block of cover, or two when the barricade is nearly gone, Recovery restores a heart, Overcharge makes every shot heavier and wider for fifteen seconds, Deep Freeze stops the field, Weapon Supplies refills the rifle and vents the cannon, and the Frost Nuke clears the battlefield, wrecks the supplies near it and costs two cover. Only the player's own shot opens a supply: a bomb blast or an avalanche wrecks one without paying out, and never sets off a nuke. The nuke is only ever dropped for a camp that can pay its cover cost, and ammunition only arrives when a gun has something to take. Losing focus or hiding the app pauses play and discards any unfinished gesture.

Every shot, kill, blast, meteor and bolt leaves a mark on the field: craters, scorch marks, splats, ice chips, debris and churned snow behind walking enemies. Marks stay for the whole level and are capped, so a long run keeps a constant drawing cost. The pilot holds each weapon at its grip and support points, aims it at the target and recoils along the barrel.

## Campaign and enemies

Each of the twenty levels names its formations, enemy mix, pace and objective. Levels 3, 8, 12 and 18 also ask for moving friend bubbles: hit the required number of bubbles in addition to clearing the waves, and the level stays open until they are hit. Bubbles use friend avatars when the player has friends on the board and fall back to a plain snow pal otherwise, so the objective never stalls offline.

Enemies pick their own tempo and stopping distance. Spiders and stalkers swarm in staggered arrivals, stalkers sidestep between lanes to flank, armoured enemies brace behind the barricade line, brutes slam from range and rush once wounded, bombers dash in to detonate, snipers stop at their own standoff depth and fire bolts that can be shot down, and saucers bomb from above. Nearby attackers coordinate their strikes. Early levels ramp up through wave size, pace and formations rather than extra health, and bosses end levels 5, 10, 15 and 20.

## Progress and verification

Personal progress is saved on this device at the end of every game. IndexedDB keeps the campaign and any optional verified replays separate. The game imports earlier localStorage saves. Keep the app installed while waiting for an account backup. Clearing local data can erase unsynced runs.

A private account save syncs automatically on opening, returning to the foreground, reconnecting and completing a run. An owner-only row stores progress and a last-completed ID per device. The client reapplies unsaved summaries on top of the latest revision, checking for concurrent changes and lost responses. It keeps the newest 64 unsaved summaries, and runs banked before this release carry over from the old queue on the first backup. Without a configured service, the campaign still awards XP, missions, weapons and levels locally.

Family scores use a separate verified record. Only runs with a server reservation can appear on that board. A rejected or delayed submission has no effect on personal progress. An unavailable board stays hidden. Family reservations last 30 days and the upload grace period ends on day 120.

Daily and weekly progress uses the UTC completion date, with weeks beginning Monday. Historical mission totals are kept separately from the current period. Weekly scores use earned XP, including mission rewards. All-time rankings use total XP. Weapon best scores reflect points earned by that weapon's impacts in a run.

Offline verification has limits. A valid replay proves an outcome is reachable. It cannot establish who made the inputs or the exact offline wall-clock time. The device clock must be reasonably accurate. Reservations and time checks limit reuse and bound the accepted interval. Unsubmitted results depend on local storage.

## Release and checks

1. Apply `20261221140000_frost_siege.sql`, `20261222090000_frost_campaign.sql`, `20261222120000_frost_reservations.sql` and `20261222160000_frost_personal_saves.sql` in timestamp order, skipping migrations already applied. The update keeps the existing sync signature. Check that authenticated users can call `frost_sync` and `frost_submission` and cannot write tickets or call either commit function.
2. Deploy the `frost-siege` Edge Function with its shared replay modules. Confirm duplicate handling and ticketed replay versions 1, 2, 3 and 4 before publishing clients. The function uses a read-only reservation check, authenticated session and service-only commit. Keep this verifier available during a client rollback.
3. Version 3 projects ground contact, scale and lane positions from the same field used for aiming and collisions. Earlier ticketed runs retain the previous rules. Older instant-hit replays lack a reservation and stay on the device. Personal saves never write verified scores. The campaign can run independently before the online services are available.
4. Apply `20261223090000_retire_snow_modes.sql` with the client update that ships Frost Siege alone. It drops the retired Classic, Online, Team Battle and Real RPCs, their private broadcast policy and the snowball notification index. `snow_rooms`, `snow_players` and `snow_flights` keep their rows and stay unreachable, so nothing is deleted. Installed clients lose the retired modes and their Play button keeps opening Frost Siege; no `frost_*` RPC changes.
5. Version 4 introduces the authored campaign, enemy roles, friend objectives, direct-fire snapping and the single slingshot arc. It needs no migration: rules versions 1, 2 and 3 keep their original tiers, enemy behaviour and trajectory, and `tests/fixtures/frost-legacy-replays.json` replays recorded logs from those builds unchanged. Deploy the Edge Function before shipping the client, because it now accepts version 4.
6. Version 6 trims the loadout to the Classic Slingshot, Frost Rifle and Avalanche Cannon and turns the mystery crate into battlefield supplies, with the Frost Nuke as a crate instead of a weapon. Ice Breaker and Cryo Launcher keep their definitions for the runs that recorded them; `weaponUnlocked()` still resolves a retired weapon so an older replay verifies, while `weaponSelectable()` and `selectedWeapon()` keep a retired weapon out of the campaign screen and out of the engine. `tests/fixtures/frost-v6-replays.json` records the current rules and is re-recorded whenever they change; the v1 to v5 fixtures are never touched. Supply drops answer to the level's own budget, to pressure and to a camp that is nearly out of hearts or cover, so levels 10, 15 and 20 hand out recovery without handing out a win. Deploy the `frost-siege` function with the client, because it shares the engine that decides what a supply does.

- `npm test` covers the shared simulation, replay, UI, queue and PGlite database tests.
- `npm run test:postgres` runs the repository's local PostgreSQL concurrency suite.
- `npm run check:edge`, `npm run lint` and `npm run build` check the function and application bundles.
- `node scripts/frost-balance.mjs` samples five seeds per cell. Rows identify reaction delay and starting weapon. Columns cover levels 1 to 20 in order. Values are wins out of five. Add `--mixed` for ten seeds with tactical weapon switching and a fully unlocked arsenal, and `--supplies` to also shoot supply crates so each row is followed by the number of crates opened in that cell. These scripted inputs are repeatable comparisons, not human win rates.

Validate touch cancellation, safe areas, audio unlock, haptics, backgrounding, memory use and sustained frame rate on physical iPhones. Use two signed-in devices to check a queued run spanning a UTC reset, reconnection, family rankings and an interrupted upload against the deployed backend.
