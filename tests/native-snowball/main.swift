import Foundation
import CoreGraphics
import simd
import CryptoKit

// Compiles only SnowballARCore.swift: the geometry, identity, anchor names and
// room gating rules of the rear-camera game, without ARKit or a phone.
var assertions = 0
func check(_ ok: @autoclosure () -> Bool, _ message: String) {
    assertions += 1
    if !ok() { fatalError("FAIL: " + message) }
}

func perspective(focal: Float, near: Float = 0.1, far: Float = 100) -> simd_float4x4 {
    var m = simd_float4x4(0)
    m.columns.0 = SIMD4<Float>(focal, 0, 0, 0)
    m.columns.1 = SIMD4<Float>(0, focal, 0, 0)
    m.columns.2 = SIMD4<Float>(0, 0, -(far + near) / (far - near), -1)
    m.columns.3 = SIMD4<Float>(0, 0, -2 * far * near / (far - near), 0)
    return m
}

let size = CGSize(width: 390, height: 844)
let camera = SnowballGeometry.translation(SIMD3<Float>(0, 1.5, 0))
let projection = perspective(focal: 1.7)
let viewProjection = SnowballGeometry.viewProjection(projection: projection, camera: camera)

// --- matrices ----------------------------------------------------------------
check(SnowballGeometry.flatten(matrix_identity_float4x4) == [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], "identity flattens column-major")
let moved = SnowballGeometry.flatten(SnowballGeometry.translation(SIMD3<Float>(1, 2, 3)))
check(Array(moved[12...14]) == [1, 2, 3], "translation sits in the last column")

// --- projection ---------------------------------------------------------------
let straight = SnowballGeometry.project(SIMD3<Float>(0, 1.5, -2), viewProjection: viewProjection, size: size)
check(straight != nil, "a point in front projects")
check(abs((straight?.point.x ?? -1) - size.width / 2) < 0.5, "a point straight ahead lands in the middle horizontally")
check(abs((straight?.point.y ?? -1) - size.height / 2) < 0.5, "a point level with the camera lands in the middle vertically")
check(straight?.onScreen == true, "a point in the middle is on screen")
check(SnowballGeometry.project(SIMD3<Float>(0, 1.5, 2), viewProjection: viewProjection, size: size) == nil, "a point behind the camera does not project")

let high = SnowballGeometry.project(SIMD3<Float>(0, 2.5, -2), viewProjection: viewProjection, size: size)
check((high?.point.y ?? 999) < size.height / 2, "higher in the world is higher on screen")
check(high?.onScreen == true, "2.5 m up, 2 m ahead is on screen")
let aside = SnowballGeometry.project(SIMD3<Float>(40, 1.5, -2), viewProjection: viewProjection, size: size)
check(aside == nil || aside?.onScreen == false, "far to the side is off screen")

// Same numbers as projectPoint in snowballReal.js: focal 1, half-height point.
let unit = perspective(focal: 1)
let unitVP = SnowballGeometry.viewProjection(projection: unit, camera: matrix_identity_float4x4)
let quarter = SnowballGeometry.project(SIMD3<Float>(0, 1.5, -2), viewProjection: unitVP, size: CGSize(width: 100, height: 100))
check(abs((quarter?.ndc.y ?? 9) - 0.75) < 0.001, "ndc y matches the web projection")
check(abs((quarter?.point.y ?? 9) - 12.5) < 0.01, "screen y is measured from the top")

// --- rays --------------------------------------------------------------------
let centreRay = SnowballGeometry.ray(screen: CGPoint(x: size.width / 2, y: size.height / 2), size: size, camera: camera, projection: projection)
check(SnowballGeometry.distance(centreRay.origin, SIMD3<Float>(0, 1.5, 0)) < 0.001, "the ray starts at the camera")
check(abs(centreRay.direction.z + 1) < 0.01, "the centre ray of an upright camera points down -Z")
let rightRay = SnowballGeometry.ray(screen: CGPoint(x: size.width * 0.75, y: size.height / 2), size: size, camera: camera, projection: projection)
check(rightRay.direction.x > 0.05, "touching the right half looks right")

// --- person rectangles -------------------------------------------------------
let box = CGRect(x: 0.4, y: 0.15, width: 0.2, height: 0.85)
let person = SnowballGeometry.personWorldPoint(box: box, size: size, camera: camera, projection: projection)
check(person != nil, "a full-height person is placed in the room")
check(abs((person?.distance ?? 0) - 1.7) < 0.02, "an 85%-tall box is about 1.7 m away for a 1.7 m person")
check(abs((person?.center.x ?? 9)) < 0.05, "a centred box is centred ahead")
check((person?.center.z ?? 0) < -1.5, "the person stands in front of the camera")
check(abs((person?.center.y ?? 0) - 1.65) < 0.001, "the centre follows the visible person")
let smaller = SnowballGeometry.personWorldPoint(box: CGRect(x: 0.45, y: 0.3, width: 0.1, height: 0.42), size: size, camera: camera, projection: projection)
check((smaller?.distance ?? 0) > (person?.distance ?? 0) * 1.8, "a smaller box is farther away")
check(SnowballGeometry.personWorldPoint(box: CGRect(x: 0, y: 0, width: 0.1, height: 0.01), size: size, camera: camera, projection: projection) == nil, "a sliver is ignored")

// --- rigid inverse matches the web helper ------------------------------------
let s = Float(1 / 2.0.squareRoot())
var rotated = matrix_identity_float4x4
rotated.columns.0 = SIMD4<Float>(s, 0, s, 0)
rotated.columns.1 = SIMD4<Float>(0, 1, 0, 0)
rotated.columns.2 = SIMD4<Float>(-s, 0, s, 0)
rotated.columns.3 = SIMD4<Float>(1, 2, 3, 1)
let point = SIMD3<Float>(0.4, -0.7, 2.1)
let back = SnowballGeometry.transformPoint(SnowballGeometry.invertRigid(rotated), SnowballGeometry.transformPoint(rotated, point))
check(SnowballGeometry.distance(back, point) < 1e-4, "invertRigid undoes rotation and translation")
// --- keeping one identity per person -----------------------------------------
func detection(box: CGRect, kind: String = "person", center: SIMD3<Float>) -> SnowballDetection {
    return SnowballDetection(box: box, center: center, kind: kind, confidence: 0.9)
}
check(abs(SnowballTracker.iou(CGRect(x: 0, y: 0, width: 1, height: 1), CGRect(x: 0, y: 0, width: 1, height: 1)) - 1) < 0.001, "identical boxes overlap fully")
check(SnowballTracker.iou(CGRect(x: 0, y: 0, width: 0.2, height: 0.5), CGRect(x: 0.5, y: 0, width: 0.2, height: 0.5)) == 0, "separate boxes do not overlap")

let tracker = SnowballTracker()
let leftBox = CGRect(x: 0.15, y: 0.2, width: 0.18, height: 0.6)
let rightBox = CGRect(x: 0.62, y: 0.2, width: 0.18, height: 0.6)
let left = detection(box: leftBox, center: SIMD3<Float>(-0.6, 1.1, -2.4))
let right = detection(box: rightBox, center: SIMD3<Float>(0.6, 1.1, -2.4))

let first = tracker.update([left, right], at: 100)
check(first.tracks.isEmpty && first.appeared.isEmpty, "one frame is not enough to place a target")
let second = tracker.update([left, right], at: 100.033)
check(second.tracks.count == 2 && second.appeared.count == 2, "the second frame creates both targets")
check(Set(second.appeared.map { $0.id }).count == 2, "each person gets a different id")
let leftID = second.tracks.first { $0.box.midX < 0.5 }?.id ?? ""
let rightID = second.tracks.first { $0.box.midX >= 0.5 }?.id ?? ""

// Small camera movement: the boxes drift, the ids must not swap.
let driftedLeft = detection(box: leftBox.offsetBy(dx: 0.02, dy: -0.01), center: SIMD3<Float>(-0.55, 1.1, -2.38))
let driftedRight = detection(box: rightBox.offsetBy(dx: -0.015, dy: 0.005), center: SIMD3<Float>(0.61, 1.1, -2.42))
let third = tracker.update([driftedLeft, driftedRight], at: 100.066)
check(third.appeared.isEmpty, "a tracked person is not announced again")
check(third.tracks.first { $0.box.midX < 0.5 }?.id == leftID, "the left person keeps their id")
check(third.tracks.first { $0.box.midX >= 0.5 }?.id == rightID, "the right person keeps their id")
// A target that stays still while the camera moves is smoothed, not teleported.
let smoothed = third.tracks.first { $0.id == leftID }?.center.x ?? 0
check(smoothed > -0.6 && smoothed < -0.5, "the centre eases towards the new observation")

// One person leaves the frame: the other keeps its identity.
let fourth = tracker.update([driftedLeft], at: 100.099)
check(fourth.lost.isEmpty && fourth.tracks.count == 2, "a brief miss keeps both targets")
let fifth = tracker.update([driftedLeft], at: 101.5)
check(fifth.lost == [rightID], "a target unseen for longer than maxAge is lost")
check(fifth.tracks.map { $0.id } == [leftID], "the person still in frame stays")

let empty = tracker.update([], at: 103)
check(empty.lost == [leftID] && empty.tracks.isEmpty, "everyone leaving clears the scene")
tracker.reset()
check(tracker.tracks.isEmpty, "reset clears the tracker")
let personTracker = SnowballTracker()
let personDetection = SnowballDetection(box: leftBox, center: left.center, kind: "person", confidence: 0.9)
check(personTracker.update([personDetection], at: 300).appeared.isEmpty, "a person still needs two frames")
check(personTracker.update([personDetection], at: 300.1).appeared.count == 1, "a person appears on the second frame")

// --- identity across a short tracking loss -------------------------------------
var reid = SnowballReidentifier()
reid.park(id: "keep-me", kind: "person", center: SIMD3<Float>(0, 1.1, -2), at: 10)
check(reid.claim(kind: "person", center: SIMD3<Float>(0.3, 1.1, -2.1), at: 11) == "keep-me", "a reappearing person takes their old id back")
check(reid.parked.isEmpty, "a claimed id is no longer parked")
reid.park(id: "far", kind: "person", center: SIMD3<Float>(0, 1.1, -2), at: 10)
check(reid.claim(kind: "person", center: SIMD3<Float>(2, 1.1, -2), at: 11) == nil, "a different spot is a different person")
check(reid.claim(kind: "object", center: SIMD3<Float>(0, 1.1, -2), at: 11) == nil, "an object never takes a person's id")
check(reid.expire(at: 14.5) == ["far"], "a parked id expires after the grace period")
reid.park(id: "late", kind: "person", center: SIMD3<Float>(0, 1.1, -2), at: 20)
check(reid.claim(kind: "person", center: SIMD3<Float>(0, 1.1, -2), at: 25) == nil, "a claim after the grace period is refused")

// --- dropped peers leave no ghost snow -----------------------------------------
let targetOwners = ["t1": "u-a", "t2": "u-b"]
check(SnowballPeerCleanup.removeTargets(owners: targetOwners, peers: ["u-a"]) == ["t2"], "targets from a dropped phone are removed")
check(SnowballPeerCleanup.removeTargets(owners: targetOwners, peers: ["u-a", "u-b"]).isEmpty, "connected phones keep their targets")
let patchOwners = ["p1": "u-a", "p2": "u-b", "p3": "u-c"]
let patchTargets = ["p1": "target-a", "p2": "target-b", "p3": "target-c"]
check(SnowballPeerCleanup.removePatches(owners: patchOwners, targets: patchTargets, peers: ["u-a", "u-b", "u-c"], liveTargets: ["target-a", "target-b"]) == ["p3"], "snow for a vanished target is removed")
check(SnowballPeerCleanup.removePatches(owners: patchOwners, targets: patchTargets, peers: ["u-a"], liveTargets: ["target-a"]) == ["p2", "p3"], "snow from dropped phones and vanished targets is removed")
// --- aliases when a phone adopts the other phone's target ----------------------
var aliasIndex = SnowballSnowIndex()
check(aliasIndex.resolve("zzz") == "zzz", "an unknown id resolves to itself")
aliasIndex.alias("zzz", to: "aaa")
check(aliasIndex.resolve("zzz") == "aaa", "packages sent under the old id land on the adopted target")
check(aliasIndex.resolve("aaa") == "aaa", "the adopted id is unchanged")
aliasIndex.alias("aaa", to: "bbb")
check(aliasIndex.resolve("zzz") == "bbb" && aliasIndex.resolve("aaa") == "bbb", "an alias chain follows the newest id")
aliasIndex.alias("bbb", to: "bbb")
check(aliasIndex.resolve("bbb") == "bbb", "an id is never aliased to itself")
aliasIndex.reset()
check(aliasIndex.resolve("zzz") == "zzz", "reset forgets aliases")

// --- who may join the room -----------------------------------------------------
let hello = SnowballHello(room: "AB12CD", userID: "u-a", name: "Ada")
let decodedHello = SnowballPeerGate.hello(from: SnowballPeerGate.encode(hello))
check(decodedHello == hello, "a hello survives encoding")
check(SnowballPeerGate.admits(hello, room: "ab12cd", roster: ["u-a", "u-b"]), "the room code is matched without case")
check(!SnowballPeerGate.admits(hello, room: "AB12CD", roster: []), "no access without a roster")
check(!SnowballPeerGate.admits(hello, room: "ZZ99ZZ", roster: ["u-a"]), "a different room code is refused")
check(!SnowballPeerGate.admits(hello, room: "AB12CD", roster: ["u-b"]), "an account outside the household is refused")
check(SnowballPeerGate.hello(from: Data("not json".utf8)) == nil, "garbage is not a hello")
check(SnowballPeerGate.hello(from: Data("{\"kind\":\"other\",\"room\":\"AB12CD\",\"userID\":\"u-a\",\"name\":\"Ada\",\"version\":1}".utf8)) == nil, "another message kind is not a hello")
check(SnowballPeerGate.hello(from: Data("{\"kind\":\"snowball-hello\",\"room\":\"AB12CD\",\"userID\":\"\",\"name\":\"Ada\",\"version\":1}".utf8)) == nil, "a hello without an account is ignored")



// --- crosshair aim: the ray through the screen centre ---------------------------
// The crosshair is the middle of the screen, which in portrait is the camera's
// optical axis (-Z), so the aim ray is the camera forward vector. This is the
// same value snowballReal.js computes from the camera transform the frame carries.
let facing = SnowballGeometry.forward(camera)
check(abs(facing.z + 1) < 0.001 && abs(facing.x) < 0.001 && abs(facing.y) < 0.001, "an upright camera looks straight down -Z")
let centreRayAgain = SnowballGeometry.ray(screen: CGPoint(x: size.width / 2, y: size.height / 2), size: size, camera: camera, projection: projection)
check(SnowballGeometry.distance(centreRayAgain.direction, facing) < 0.001, "the centre-screen ray is the camera forward vector")
// A phone yawed 30° right and pitched down: the forward vector follows it, stays
// unit length, and the centre ray still agrees with it.
func rotationY(_ angle: Float) -> simd_float4x4 {
    var m = matrix_identity_float4x4
    m.columns.0 = SIMD4<Float>(cos(angle), 0, -sin(angle), 0)
    m.columns.1 = SIMD4<Float>(0, 1, 0, 0)
    m.columns.2 = SIMD4<Float>(sin(angle), 0, cos(angle), 0)
    return m
}
func rotationX(_ angle: Float) -> simd_float4x4 {
    var m = matrix_identity_float4x4
    m.columns.0 = SIMD4<Float>(1, 0, 0, 0)
    m.columns.1 = SIMD4<Float>(0, cos(angle), sin(angle), 0)
    m.columns.2 = SIMD4<Float>(0, -sin(angle), cos(angle), 0)
    return m
}
let yaw = Float.pi / 6
let pitch = Float(-0.35)
var turned = simd_mul(rotationY(-yaw), rotationX(pitch))
turned.columns.3 = SIMD4<Float>(1, 1.4, 2, 1)
let turnedForward = SnowballGeometry.forward(turned)
check(abs(simd_length(turnedForward) - 1) < 0.001, "forward stays unit length however the phone is held")
check(turnedForward.x > 0.4 && turnedForward.y < 0, "forward turns right and down with the phone")
let turnedCentre = SnowballGeometry.ray(screen: CGPoint(x: size.width / 2, y: size.height / 2), size: size, camera: turned, projection: projection)
check(SnowballGeometry.distance(turnedCentre.direction, turnedForward) < 0.001, "a turned phone's centre ray is still its forward vector")
check(SnowballGeometry.distance(turnedCentre.origin, SIMD3<Float>(1, 1.4, 2)) < 0.001, "the aim ray starts at the camera")

// A surface point 3 m ahead of an upright phone is where the crosshair lands and
// projects back onto the screen centre (the throw preview ends on the crosshair).
let wall = SnowballGeometry.centreAim(camera: camera, distance: 3)
check(abs(wall.point.z + 3) < 0.001 && abs(wall.point.x) < 0.001 && abs(wall.point.y - 1.5) < 0.001, "the fallback aim is 3 m along the ray")
check(wall.normal.z > 0.99, "the fallback normal faces back at the player")
if let onScreen = SnowballGeometry.project(wall.point, viewProjection: viewProjection, size: size) {
    check(abs(onScreen.point.x - size.width / 2) < 0.5 && abs(onScreen.point.y - size.height / 2) < 0.5, "the aim point projects to the crosshair")
} else {
    check(false, "the aim point is in front of the camera")
}

// A raycast result carries the surface normal in its y axis.
let hitTransform = SnowballGeometry.surfaceTransform(position: SIMD3<Float>(0, 1.5, -3), normal: SIMD3<Float>(0, 0, 1))
let hitNormal = SnowballGeometry.axis(hitTransform, 1)
check(abs(hitNormal.z - 1) < 0.001 && abs(hitNormal.x) < 0.001, "a splat anchor keeps the hit surface normal")
check(SnowballGeometry.distance(SnowballGeometry.worldPosition(hitTransform), SIMD3<Float>(0, 1.5, -3)) < 0.001, "a splat anchor sits at the hit point")
// The anchor's basis is orthonormal and right-handed, so the flattened snow blob
// lies flat on the surface instead of standing on edge.
let bx = SnowballGeometry.axis(hitTransform, 0)
let by = SnowballGeometry.axis(hitTransform, 1)
let bz = SnowballGeometry.axis(hitTransform, 2)
check(abs(simd_dot(bx, by)) < 0.001 && abs(simd_dot(by, bz)) < 0.001 && abs(simd_dot(bx, bz)) < 0.001, "the splat basis is orthonormal")
check(simd_length(simd_cross(bx, by) - bz) < 0.001, "the splat basis is right-handed")
let floorTransform = SnowballGeometry.surfaceTransform(position: SIMD3<Float>(1, 0, -2), normal: SIMD3<Float>(0, 1, 0))
check(abs(SnowballGeometry.axis(floorTransform, 1).y - 1) < 0.001, "a floor splat lies flat on the floor")
let slantedTransform = SnowballGeometry.surfaceTransform(position: SIMD3<Float>(0, 1, -2), normal: SIMD3<Float>(0.6, 0, 0.8))
let slantedNormal = SnowballGeometry.axis(slantedTransform, 1)
check(abs(slantedNormal.x - 0.6) < 0.001 && abs(slantedNormal.z - 0.8) < 0.001, "a slanted normal is normalised into the anchor")
check(abs(simd_length(simd_cross(SnowballGeometry.axis(slantedTransform, 0), slantedNormal)) - 1) < 0.001, "a slanted splat basis stays orthonormal")
check(SnowballGeometry.axis(SnowballGeometry.surfaceTransform(position: .zero, normal: .zero), 1).y == 1, "a zero normal falls back to up")

let measuredPerson = SnowballGeometry.personWorldPoint(box: box, size: size, camera: camera, projection: projection, measuredDepth: 2.2)
check(abs((measuredPerson?.distance ?? 0) - 2.2) < 0.001, "scene depth places a person at the measured distance")
check((measuredPerson?.center.z ?? 0) < (person?.center.z ?? 0), "the measured person is farther than the height guess said")


// --- surface snow splats: capped, anchored, owned ------------------------------
var splatBook = SnowballSplatBook()
splatBook.maxSplats = 3
for index in 0..<3 {
    splatBook.add(SnowballSplat(id: "s\(index)", position: SIMD3<Float>(Float(index), 1, -3), normal: SIMD3<Float>(0, 0, 1), radius: 0.11, from: nil, createdAt: Double(index)))
}
check(splatBook.all().count == 3, "splats fit below the cap")
let evictedSplat = splatBook.add(SnowballSplat(id: "s3", position: SIMD3<Float>(3, 1, -3), normal: SIMD3<Float>(0, 0, 1), radius: 0.11, from: nil, createdAt: 4))
check(evictedSplat == ["s0"], "the oldest splat is evicted at the cap")
check(splatBook.records["s0"] == nil && splatBook.records["s3"] != nil, "the evicted splat leaves the book")
check(splatBook.add(SnowballSplat(id: "s3", position: SIMD3<Float>(9, 9, 9), normal: SIMD3<Float>(0, 0, 1), radius: 0.11, from: nil, createdAt: 5)).isEmpty, "adding a splat twice does not evict anything")
check(abs((splatBook.records["s3"]?.position.x ?? 9) - 3) < 0.001, "a duplicate splat id keeps the first position")
splatBook.move("s3", position: SIMD3<Float>(3, 2, -4), normal: SIMD3<Float>(0, 1, 0))
check(abs((splatBook.records["s3"]?.position.y ?? 0) - 2) < 0.001 && abs((splatBook.records["s3"]?.normal.y ?? 0) - 1) < 0.001, "relocalisation moves the splat with its anchor")
let remoteSplat = splatBook.add(SnowballSplat(id: "peer-1", position: .zero, normal: SIMD3<Float>(0, 0, 1), radius: 0.11, from: "u-b", createdAt: 6))
check(remoteSplat == ["s1"], "a remote splat counts towards the cap")
check(splatBook.removeOwned(by: ["u-a"]) == ["peer-1"], "a splat from a dropped phone is removed")
check(splatBook.records["s3"] != nil, "this phone's own splats stay when a peer drops")
check(SnowballSplatBook.id(fromAnchorName: SnowballSplatBook.anchorName(for: "abc")) == "abc", "splat anchor names carry the splat id")
check(SnowballSplatBook.id(fromAnchorName: "snowball.splat.") == nil, "an empty splat anchor name carries no id")
check(SnowballSplatBook.id(fromAnchorName: "snowball.obj.x") == nil, "unrelated anchors are ignored")


// --- accepted hits: one alert, retried until acknowledged ---------------------
var ledger = SnowballHitLedger()
ledger.queue(hitId: "h1", userID: "u-b", kind: "snow", at: 100)
let firstDue = ledger.due(at: 100)
check(firstDue.count == 1 && firstDue[0].hitId == "h1", "a new accepted hit is sent once")
ledger.markSent("h1", at: 100)
check(ledger.due(at: 100.2).isEmpty, "an alert is not resent before the retry interval")
let retriedHit = ledger.due(at: 100.6)
check(retriedHit.count == 1 && retriedHit[0].hitId == "h1", "an unacknowledged alert is retried")
ledger.markSent("h1", at: 100.6)
ledger.ack("h1", from: "u-c")
check(ledger.pending.count == 1, "another player cannot acknowledge the intended recipient's hit")
ledger.ack("h1", from: "u-b")
check(ledger.pending.isEmpty && ledger.due(at: 103).isEmpty, "an acknowledged alert is not sent again")
ledger.queue(hitId: "h2", userID: "u-b", kind: "snow", at: 200)
check(ledger.due(at: 200 + 21).isEmpty && ledger.pending.isEmpty, "an alert older than the TTL is dropped")
var inbox = SnowballHitLedger()
check(inbox.receive("h1"), "the first alert is shown")
check(!inbox.receive("h1"), "a retried alert with the same id is not shown again")
check(inbox.receive("h2"), "a new hit is shown")
check(inbox.receive(nil), "an older peer without hit ids still alerts")
var once = SnowballHitLedger()
once.queue(hitId: "h1", userID: "u-b", kind: "snow", at: 10)
once.queue(hitId: "h1", userID: "u-b", kind: "snow", at: 11)
check(once.due(at: 12).count == 1, "queueing the same hit twice sends one alert")

// --- depth map pixel for a Vision box -----------------------------------------
let centrePixel = SnowballGeometry.depthPixel(for: CGRect(x: 0.3, y: 0.4, width: 0.2, height: 0.2), width: 256, height: 192)
check(centrePixel?.x == 128 && centrePixel?.y == 115, "a box centre maps into the landscape depth map")
let rightPixel = SnowballGeometry.depthPixel(for: CGRect(x: 0.85, y: 0.45, width: 0.1, height: 0.1), width: 256, height: 192)
check(rightPixel?.y == 19, "the right of the portrait view is the top of the depth map")

let crop = CGAffineTransform(a: 0, b: 1, c: -1.5, d: 0, tx: 1.25, ty: 0)
let visible = SnowballGeometry.viewportBox(CGRect(x: 0.6, y: 0.1, width: 0.2, height: 0.7), display: crop)
check(abs(visible.midX - 0.8) < 0.0001 && abs(visible.midY - 0.45) < 0.0001, "portrait aspect fill corrects off-centre Vision detections")
let lowCamera = SnowballGeometry.translation(SIMD3<Float>(0, -1, 0))
let lowPerson = SnowballGeometry.personWorldPoint(box: box, size: size, camera: lowCamera, projection: projection)
check(abs((lowPerson?.center.y ?? 0) + 0.85) < 0.001, "world origin is not a floor")
check(SnowballGeometry.aimSource(depth: 1.2, plane: 3) == "depth", "foreground beats wall")
check(SnowballGeometry.aimSource(depth: 3, plane: 2.96) == "surface", "preserve surface normal for equivalent depth")
check(SnowballGeometry.aimSource(depth: nil, plane: 2) == "surface", "non-LiDAR plane")
check(SnowballGeometry.aimSource(depth: nil, plane: nil) == "ray", "non-LiDAR fallback")
let phoneKey = Curve25519.Signing.PrivateKey()
var proof = hello
proof.signature = try! phoneKey.signature(for: SnowballPeerGate.message(hello, challenge: "first"))
let publicKey = phoneKey.publicKey.rawRepresentation
check(SnowballPeerGate.verify(proof, challenge: "first", key: publicKey), "registered device proof")
check(!SnowballPeerGate.verify(proof, challenge: "second", key: publicKey), "old proof cannot be replayed")
proof.userID = "other"
check(!SnowballPeerGate.verify(proof, challenge: "first", key: publicKey), "account is bound to proof")
print("snowball native tests passed: \(assertions) assertions")
