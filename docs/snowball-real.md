# Real snowball mode (rear camera)

A second way to play Snowball: the iPhone's rear camera becomes the field. Point
the crosshair at anything in the room — a wall, a TV, a sofa, a person — and
throw. A solid crosshair means a surface was found. A dashed ring estimates a point 3 m ahead. Connected iPhones in the
same room see the same snow and the same players. Classic Snowball is unchanged.

## How it plays

1. **Point** the phone at the room. A crosshair sits at the centre of the screen.
2. **Aim** by moving the phone: the crosshair is the camera's optical axis.
3. **Hold** to charge (Classic `snowPower` tiers: snow → ice → gold) and
   **release** to throw. Holding past 1 s turns the throw into an **ice ball**
   (badge under the crosshair: HOLD → ICE → GOLD ICE; the ball in flight turns
   faceted blue, gold at the top tier) and past 2.4 s into gold ice. The ball flies
   a ballistic arc that ends exactly on the point under the crosshair.
4. A person in the way is snowed (and scores, and is told they were hit); anything
   else leaves a snow splat pinned to that physical surface, where it stays for
   the rest of the session, including after turning away.

There is no object detection, no target selection and no detection control.

## Why the previous build threw somewhere else (root causes)

The previous Real mode passed every test and every build check and still could
not be aimed. The causes were in the aiming path, not in the AR plumbing:

1. **The throw never used the aim point.** `launchVelocity` built the ball's
   velocity as `forward * speed + up * lift + right * steer`, where `lift`
   (1.2–3.5 m/s up) and `steer` (up to ±1.4 m/s sideways) came from the finger's
   drag in pixels, not from where the phone pointed. With gravity at −6.4 m/s²
   the ball passed above the crosshair early and dropped 0.3–1.4 m below it at a
   wall 3 m away, and any diagonal drag pushed it sideways. No drag value landed
   on the crosshair.
2. **The preview lied about the trajectory.** Aim-guide dots and nameplates were
   projected into the native viewport (full screen 390×844) but drawn as
   percentages of `.snow-real-field`, which starts below the header and is
   shorter than the screen. The dots were compressed and shifted, so even the
   visual feedback pointed somewhere else than the throw went. `addTargetAt` had
   the same mismatch (pointer position normalised to the field rect, native
   interpreting it against the full AR view).
3. **Only detected things could be hit.** Objects existed only if Vision
   objectness saliency fired (≈3 Hz, 3 consecutive frames, ≤2 per frame) or the
   player tapped **＋Target**. A throw at a wall, TV or sofa that Vision had not
   recognised flew through the room and ended in "Miss!" after 4 s, which is why
   the mode felt like "detecting and selecting objects" instead of throwing.
4. The centre ray alone could not validate off-centre tracking. The camera now
   uses the inverse of ARKit's portrait view matrix. Vision detections are mapped
   through the frame's display transform, including aspect-fill cropping. Both
   the body and the participant anchor retain their measured world height.

## What changed (Dec 2026 rework)

| Area | Before | Now |
|---|---|---|
| Aim | drag vector → fixed lift + steer | crosshair = screen centre = camera optical axis; native raycasts it (ARKit planes + LiDAR depth) and sends the surface point in every frame |
| Trajectory | forward + lift + steer, gravity | exact ballistic solve `v = (aim − origin)/flight − ½·g·flight`, so the ball is at the aim point at `flight`; preview and ball use the same closed-form curve |
| Charge | strength + steering | strength, speed (flatter arc) and Classic kind only; the landing point never moves. Past 1 s the throw is an ice ball, shown as a HOLD → ICE → GOLD ICE badge under the crosshair, a cyan/gold crosshair and a faceted blue/gold ball in flight |
| Surfaces | Vision saliency or **＋Target** | every throw lands on whatever the crosshair is on; snow becomes a splat pinned with an ARKit world anchor (`snowball.splat.<id>`), shared through ARKit collaboration |
| Vision | people + objectness saliency | people only (moving targets + multiplayer player identification) |
| UI | no crosshair, nameplates for people and objects, off-screen chips with metres, **＋Target**, detection mission text | crosshair, charge ring + HOLD/ICE/GOLD ICE badge, hit flash at the crosshair, player nameplate (name + ♥), simple mission text |
| Removed | `SnowballSaliencyFilter`, object depth/plane placement, `SnowballObjectBook` + dormant-object bookkeeping and matching, `addTargetAt`, object targets | replaced by `aimPoint` / `launchThrow` / `simulateThrow` and `SnowballSplatBook` |

## Requirement checklist

| # | Requirement | Where | State |
|---|-------------|-------|-------|
| 1 | Uses the rear camera (not the front camera) | `SnowballAR.swift` `ARWorldTrackingConfiguration` | implemented |
| 2 | Any visible physical surface is hittable — wall, TV, furniture, floor, people — with no object detection and no target selection | Crosshair aim: ARKit raycast through the screen centre (`estimatedPlane`, which includes the LiDAR depth mesh) → LiDAR depth at the centre pixel → 3 m straight ahead; `aimPoint` snaps the reading onto the crosshair ray and clamps it; `SnowballARCore.SnowballGeometry.centreAim` / `surfaceTransform` | implemented |
| 3 | Snowballs travel to the intended aim point with a predictable trajectory | `ballisticVelocity` / `launchThrow` / `makeBall` / `ballPosition` in `snowballReal.js`; the ball is at the aim point at `flight` by construction, preview dots use the same closed-form curve | implemented |
| 4 | Snow accumulates on physical surfaces and stays attached to them | Surface splats: `addSplat` creates `ARAnchor` `snowball.splat.<id>` with y = hit normal, `SnowballSplatBook` caps at 64 (oldest evicted), anchors are authoritative on relocalisation; snow on people stays local to the person (`addSnowPatch`, `patchWorldPoint`) and moves with them | implemented |
| 5 | Throw mechanic reuses the Classic engine | `snowPower`, `soloVolley`, `snowReward`, `shotDamage`, `maxLife` from `src/lib/snowball.js`; no duplicated scoring rules | implemented |
| 6 | Household multiplayer | Separate `snow_real` room, registered device keys and validated throws | implemented |
| 7 | Every connected player is clearly visible and linked to an account | Participant beacon (peer's phone position) + nameplate with `PersonAvatar`, name and hearts; off-screen arrow chip; beacon replaced by the detected person when linked (snow carried over); detected people linked only when unambiguous (`linkMargin` 0.5 m, `keepMargin` 0.3 m); unlinked people and all objects are unlabelled | implemented |
| 8 | Shared snow | ARKit collaboration anchors for surfaces, authenticated nearby messages for people and patches | implemented |
| 9 | Relative positioning of players | ARKit `ARParticipantAnchor` gives world position (and therefore bearing); NearbyInteraction (`NISession` + discovery tokens) gives distance; `NSNearbyInteractionUsageDescription` is declared | implemented; NI distance needs a UWB iPhone (11+) |
| 10 | Camera privacy | Image processing stays on device. Paired phones share local AR maps. Online scoring uses relative vectors. | implemented |
| 11 | Pure logic and the aiming maths are unit tested | `src/lib/snowballReal.test.js` (crosshair ray, aim point/snap/clamp, ballistic solve over poses × distances × charges, regression against lift/steer, guide == flight, person in the path, splats; fixture `tests/fixtures/snowball-real-frames.json`), `src/components/SnowballReal.test.jsx` (tap-to-throw at the crosshair, wall splat, person hit, player label, hit alert, vibrate once), `tests/native-snowball/main.swift` (projection, centre ray == forward for a turned phone, aim projection to the crosshair, splat anchor basis, splat book, tracker, identity, hit ledger, room gate) | implemented |
| 12 | Physical device validation | See "Testing on iPhones" below | **not done by the coding agent** |


## Architecture

```
SnowballGame (Classic, untouched)
  └─ "Real" button ──► SnowballReal.jsx   (portal dialog, lobby, full-screen HUD/overlay)
                         ├─ src/lib/snowballReal.js  aiming, ballistics, snow, scoring (pure)
                         ├─ src/lib/snowballAR.js    Capacitor bridge
                         └─ SnowballAR plugin (Swift)
                              ├─ ARKit world tracking + collaboration anchors
                              ├─ Crosshair aim: raycast + LiDAR depth
                              ├─ Vision human detection/tracking (people only)
                              ├─ Surface snow splats (world anchors)
                              ├─ MultipeerConnectivity transport (room-scoped)
                              ├─ NearbyInteraction ranging
                              └─ SceneKit rendering of balls/patches/splats/beacons
```

### Who owns what

- **Swift (`SnowballAR.swift`)** owns the camera, AR session, the crosshair aim,
  Vision people tracking, surface snow anchors, Multipeer, NearbyInteraction and
  3D rendering. It sends the web layer a compact `frame` event roughly 15 times a
  second: view-projection matrix, camera transform, viewport size, tracking
  state, the `aim` point under the crosshair, people in view, shared people,
  participants and shared snow patches.
- **JavaScript (`src/lib/snowballReal.js`)** owns the gameplay: snapping the aim
  onto the crosshair ray, the ballistic solve, projectile flight and person
  collision, snow, player association and scoring through the shared Classic
  functions. All of it is pure and testable without a phone.
- **UI (`SnowballReal.jsx`)** draws a full-screen overlay whose coordinate space
  is the native camera view's: `0..100%` of `.snow-real-view` is `0..1` of the
  AR projection, so the crosshair at its centre is the centre of the camera
  image and projected dots/nameplates land where the native scene is.

### Native plugin API (`SnowballAR`)

| Method | Purpose |
|--------|---------|
| `identityKey()` | Get the public key for the authenticated Real lobby |
| `start({roomCode, userId, name, players, ticket})` | Start AR + camera permission; `players` is the room roster used to validate peers |
| `stop()` | Stop session, Multipeer, NI, restore webview transparency and orientation |
| `sync({targets, balls})` | Send people (capsule + snow patches in target-local metres) and live ball position + velocity for rendering |
| `addSplat({id, position, normal, radius})` | Pin a snow splat on a physical surface (world anchor) and share it with the room |
| `notifyHit({userId, kind, hitId})` | Tell a linked room player they were snowed (after the server accepted the hit) |
| `openSettings()` | Open iOS Settings after a denied permission |
| event `frame` | `{matrix[16], camera[16], width, height, tracking, aim{point,normal,source}, targets[], shared[], participants[], sharedPatches[], peers}` |
| event `hit` | `{userId, name, kind, hitId}`: another phone snowed this player |
| event `status` | `{permission, camera, localNetwork, peers, interrupted, error}` |

Matrices are 16-element column-major arrays (same layout as `simd_float4x4` and
`float4x4`), so the JS math uses no transpose conventions.


### Aiming maths

- **Crosshair ray.** The crosshair is the screen centre; in portrait ARKit's
  camera looks down −Z, so the ray is `normalize(−camera.columns.2)` from the
  camera's translation (`crosshairRay`, `SnowballGeometry.forward`). The native
  raycast is taken at the centre of the AR view, so its hit point lies on that
  ray.
- **Aim point.** `aimPoint` projects the native reading onto the crosshair ray
  (`along = dot(surface − origin, direction)`), clamps the distance to
  `[0.6 m, 24 m]`, and flips the normal so it faces the player. Without a
  reading it uses `origin + direction · 3 m` (`source: "ray"`).
- **Ballistic solve.** With constant gravity `g` and flight time `t`:
  `p(t) = origin + v·t + ½g t²`, so `v = (aim − origin)/t − ½g t` places the ball
  on the aim point at exactly `t`. `t = clamp(distance / speed, 0.12 s, 1.6 s)`
  with `speed = 6 + 6·charge` m/s, so charge makes the throw faster and flatter
  without moving the landing point. `ballPosition` is the closed form, so the
  preview and the live ball are the same curve at any frame rate.
- **Landing.** The runtime steps the curve; a person capsule touched on the way
  is hit (`collide`), otherwise at `t = flight` the ball is placed exactly on the
  aim point and a splat is created there with the surface normal.
- **Ball size and kind.** The ball in flight has radius `ballRadius` (0.015 m,
  i.e. a 3 cm snowball) and leaves the camera 0.4 m ahead, so it does not fill
  the view at release; a charged (ice) ball is `ballRadius · 1.2` (0.018 m).
  `ballRow` carries `kind`, which the renderer uses to tint the ball (white
  snow, faceted blue ice, gold ice). The splat left on a surface is `splatRadius`
  (0.065 m) whatever the charge.
- **Tests that hold this down** (`src/lib/snowballReal.test.js`,
  `tests/native-snowball/main.swift`):
  - the centre-screen ray equals the camera forward vector for upright, yawed and
    pitched phones (both JS and Swift);
  - the aim point is exactly `origin + direction · distance` for every pose and
    distance, snaps an off-axis reading back onto the ray, clamps 0.1 m → 0.6 m
    and 60 m → 24 m, falls back to 3 m with no reading, and keeps the normal
    facing the player;
  - the ball is at the aim point at `flight` (distance < 1e-9) for 4 poses × 4
    distances × 5 charges, for off-centre aims too (the old lift/steer regression);
  - the aim point projects to the exact screen centre (screen 195, 422 of 390×844);
  - the preview dots are the same curve as the flight and end on the aim point;
  - stepping the curve at 1/60 s and 1/10 s gives the same position;
  - a person before the aim point is hit, a person behind it or to the side is
    not; with nobody there the splat lands on the surface;
  - the splat anchor basis is orthonormal, right-handed, y = normal.

### Multiplayer flow

1. The authenticated `snow_real` RPC creates a separate Real room. Each phone
   registers a signing public key. The private key stays in the native plugin.
   The six-character code is for joining through the app.
2. Bonjour advertises a digest of the room UUID. A connected peer must sign a
   fresh challenge tied to the account and AR session. Gameplay, mapping data,
   ranging tokens and scoring tickets are exchanged only after verification.
3. ARKit sends critical collaboration updates reliably. Surface splats are
   shared as anchors once. Each receiver transforms a peer's person observations
   through its local participant anchor. Players see connection and alignment
   status separately.
4. The server records a launch with a relative aim vector and a charge value.
   Contact requires the shot ID, the paired player's ticket, elapsed flight time
   and the relative target centre. The server checks timing, recomputes the arc
   and capsule intersection, determines shield damage and points, and consumes
   the shot. The target alert follows an accepted hit and retries until acknowledged
   or expired. Camera images and room maps never go to the scoring server.
5. The server cannot independently see the room. AR measurements still depend
   on the client. A new app process creates a new key, so a live match requires
   the same app process. Lobby participants can register their new key by rejoining.

### Known limitations

- Surface snow is pinned where the crosshair landed. If a surface is physically
  moved or removed (a sofa pushed away, a TV taken off the wall), its splats stay
  where they were until the 64-splat cap evicts them; they are only visual, so a
  leftover splat never blocks a throw.
- Aim depth comes from ARKit: on LiDAR phones stable nearer depth wins over a background
  plane; on other phones it needs a detected plane under the crosshair. With
  neither, the aim is 3 m straight ahead (crosshair drawn dashed) and the splat
  is pinned there, so a throw into open space still shows snow but it may sit in
  mid-air.
- Snow on people lives in the person's local frame; a person who leaves and
  comes back within 4 s (`SnowballReidentifier`) or 6 s in the web layer
  (`updateRetired`) keeps their snow, after that it is gone.
- Vision is used only for people (`VNDetectHumanRectanglesRequest` +
  `VNTrackObjectRequest`). A person who is never detected in the open is still
  reachable in a room through their participant beacon (their phone position).
- Real mode is locked to portrait while open (the camera projection and the
  crosshair assume it), and restores the app's normal orientation on close.
- NearbyInteraction distance requires a UWB chip (iPhone 11 and later); the
  bearing of a player comes from their ARKit participant anchor.
- ARKit collaboration requires both phones on the same local network with Local
  Network permission granted; first launch shows the iOS prompt.
- Visual consistency across phones depends on ARKit relocalisation; if a phone
  loses tracking, positions may drift until it relocalises.
- Player identification is by ARKit participant anchor (matched through the
  admitted peer's session id) and by proximity with a 0.5 m separation margin.
  Two people standing within about a metre of one phone are deliberately not
  identified (no scoring; the beacon remains hittable).
- Hit alerts travel phone-to-phone; if the *hit RPC response* itself is lost
  after the server applied the hit, the thrower shows the connection error and
  no alert is sent (the server state, lives and points stay authoritative).
- Snow patches on one person are capped at 36 (`maxSnowPatches`), surface splats
  at 64 (`maxSplats`); scene objects are capped at 64 (`SnowballSplatBook`).
- Camera buffers are copied on the ARKit delegate queue at ~9 Hz for Vision; a
  low-power phone may prefer a lower rate (`lastVisionAt` in `SnowballAR.swift`).
- Not verified on physical iPhones in this change (see below). Passing tests and
  a successful build are not evidence of playability.

## Testing on iPhones

1. Build and install on both phones: `npm run ios:sync && ALLOW_PROVISIONING_UPDATES=1 npm run ios:device -- <device-id>`
   (or a signed build without installing: see "Device build" below).
2. Open Snowball → **Real**. Allow Camera and Local Network (Nearby Interaction
   is requested the first time two phones range).
3. **Aim, the core check:** stand 2–3 m from a wall. The crosshair sits in the
   middle of the screen with the room behind it. Tap (quick release) and watch
   the ball: it must fly to the crosshair and a snow blob must appear on the
   wall exactly under the crosshair. Repeat while pointing at the TV, the floor,
   a sofa and the ceiling. Move the phone slowly while aiming and confirm the
   blob stays where the crosshair was when you released.
4. **Charge into ice:** press and keep holding. Under the crosshair the badge
   starts at HOLD, then after about a second it reads **ICE** (cyan, crosshair
   glows cyan) and after about 2.4 s **GOLD ICE** (gold); the meter at the bottom
   says HOLD FOR ICE → ICE BALL · −2 → GOLD ICE · −3. Release: the ball is pale
   blue (gold at the top tier), flies faster and flatter, the guide dots follow
   the arc and end under the crosshair, and the snow still appears under the
   crosshair. A quick tap throws a small white snowball. Scores change only for
   people.
5. **No detection step:** confirm there is no **＋Target** button, no object
   nameplates, no "detecting" text, and that turning to a wall that has never
   been looked at still accepts a throw immediately.
6. **Persistence:** splat snow on several walls, turn fully away for more than
   10 s, turn back: the snow is still on those walls. Walk to another spot and
   look back: it stays on the same spots.
7. **People:** throw at a person in the room — the ball snows them (snow moves
   with them), and in solo the header score goes up. Throw at the wall behind a
   person: the ball either hits the person on the way or lands on the wall.
8. **Online:** phone A creates a room and starts; phone B joins with the code.
   Both show the other player as a labelled beacon (replaced by the detected
   person when in view, with an off-screen arrow if behind you). Surface snow
   thrown on A appears on B at the same spot (and vice versa). A hit on a linked
   player vibrates the hit phone once and shows "… snowed you!", and lives (♥)
   drop on the hit phone's next room refresh. Stand close together and confirm
   an ambiguous person is not named and hitting them does not tell the other
   phone they were hit. Turn Wi-Fi off during a hit and back on within ~10 s to
   confirm the alert still arrives (once). Turn Wi-Fi off to confirm the peer's
   live targets disappear and pinned splats remain. Reconnect and check alignment. Rotate a
   phone into landscape and confirm Real mode stays portrait and leaves portrait
   properly on close.

### Device build

```sh
npm run ios:sync
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug \
  -sdk iphoneos -destination 'generic/platform=iOS' \
  -derivedDataPath .build/device -clonedSourcePackagesDirPath .build/SourcePackages \
  -allowProvisioningUpdates LETM3GO_COMMIT=$(sh scripts/source-commit.sh) build
```

## Automated tests

```sh
npm test                                   # web, gameplay and database tests
npm run test:native:snowball               # geometry and peer proof tests
npm run ios:build                          # compiles SnowballAR.swift for the simulator
```
