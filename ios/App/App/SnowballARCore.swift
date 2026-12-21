import Foundation
import CoreGraphics
import simd
import CryptoKit

// Pure geometry, tracking and room gating for the rear-camera snowball mode.
// Nothing here touches ARKit, Vision, SceneKit or MultipeerConnectivity, so
// tests/native-snowball compiles it with swiftc on a Mac and the rules that
// matter (projection, identity, anchor names, who may join) are tested without
// a phone. The matrices use the same 16-float column-major layout that
// snowballReal.js reads.

enum SnowballGeometry {
    static func flatten(_ m: simd_float4x4) -> [Float] {
        let c = m.columns
        return [
            c.0.x, c.0.y, c.0.z, c.0.w,
            c.1.x, c.1.y, c.1.z, c.1.w,
            c.2.x, c.2.y, c.2.z, c.2.w,
            c.3.x, c.3.y, c.3.z, c.3.w,
        ]
    }

    // ARKit's camera transform maps camera space into world space, so the view
    // matrix is its inverse. The result projects world points straight to clip space.
    static func viewProjection(projection: simd_float4x4, camera: simd_float4x4) -> simd_float4x4 {
        return simd_mul(projection, simd_inverse(camera))
    }

    static func worldPosition(_ transform: simd_float4x4) -> SIMD3<Float> {
        let t = transform.columns.3
        return SIMD3<Float>(t.x, t.y, t.z)
    }

    static func translation(_ p: SIMD3<Float>) -> simd_float4x4 {
        var m = matrix_identity_float4x4
        m.columns.3 = SIMD4<Float>(p.x, p.y, p.z, 1)
        return m
    }

    // Screen point (points, origin top-left) of a world point. Same maths as
    // projectPoint in snowballReal.js, so JS overlays sit exactly on native anchors.
    static func project(_ point: SIMD3<Float>, viewProjection: simd_float4x4, size: CGSize) -> (point: CGPoint, ndc: SIMD3<Float>, onScreen: Bool)? {
        let clip = simd_mul(viewProjection, SIMD4<Float>(point.x, point.y, point.z, 1))
        guard clip.w > 0.001 else { return nil }
        let ndc = SIMD3<Float>(clip.x / clip.w, clip.y / clip.w, clip.z / clip.w)
        guard ndc.z >= -1, ndc.z <= 1 else { return nil }
        let x = CGFloat((ndc.x + 1) / 2) * size.width
        let y = CGFloat(1 - (ndc.y + 1) / 2) * size.height
        return (CGPoint(x: x, y: y), ndc, abs(ndc.x) <= 1 && abs(ndc.y) <= 1)
    }

    // World-space ray through a screen point, starting at the camera.
    static func ray(screen: CGPoint, size: CGSize, camera: simd_float4x4, projection: simd_float4x4) -> (origin: SIMD3<Float>, direction: SIMD3<Float>) {
        let w = max(1, size.width), h = max(1, size.height)
        let ndc = SIMD3<Float>(Float(screen.x / w * 2 - 1), Float(1 - screen.y / h * 2), 1)
        let inverse = simd_inverse(simd_mul(projection, simd_inverse(camera)))
        let far = inverse * SIMD4<Float>(ndc.x, ndc.y, 1, 1)
        let near = inverse * SIMD4<Float>(ndc.x, ndc.y, -1, 1)
        let farPoint = SIMD3<Float>(far.x, far.y, far.z) / far.w
        let nearPoint = SIMD3<Float>(near.x, near.y, near.z) / near.w
        let origin = worldPosition(camera)
        let delta = farPoint - nearPoint
        let length = simd_length(delta)
        return (origin, length > 1e-6 ? delta / length : SIMD3<Float>(0, 0, -1))
    }
    // Undo Vision's .right rotation and bottom-left origin, then let ARKit
    // handle orientation and aspect-fill cropping. Leave the bounds unclipped
    // so a person partly outside the viewport retains their estimated height.
    static func viewportBox(_ box: CGRect, display: CGAffineTransform) -> CGRect {
        let raw = CGRect(x: 1 - box.maxY, y: 1 - box.maxX, width: box.height, height: box.width)
        let visible = raw.applying(display)
        return CGRect(x: visible.minX, y: 1 - visible.maxY, width: visible.width, height: visible.height)
    }

    static func personWorldPoint(box: CGRect, size: CGSize, camera: simd_float4x4, projection: simd_float4x4, personHeight: Float = 1.7, measuredDepth: Float? = nil) -> (center: SIMD3<Float>, distance: Float)? {
        guard box.height > 0.03 else { return nil }
        let screen = CGPoint(x: box.midX * size.width, y: (1 - box.midY) * size.height)
        let ray = ray(screen: screen, size: size, camera: camera, projection: projection)
        let focal = projection.columns.1.y
        guard focal > 0.01 else { return nil }
        let estimated = focal * personHeight / Float(box.height * 2)
        let distance = measuredDepth.flatMap { value in value.isFinite && value >= 0.4 && value <= 12 ? value : nil } ?? estimated
        let forward = -SIMD3<Float>(camera.columns.2.x, camera.columns.2.y, camera.columns.2.z)
        let along = simd_dot(ray.direction, forward)
        guard along > 0.05 else { return nil }
        let world = ray.origin + ray.direction * (distance / along)
        // ARKit's world origin is the initial camera, not the floor.
        return (world, distance)
    }

    // ARKit's camera looks down -Z, and in portrait that axis is the centre of
    // the screen. The crosshair ray is therefore the camera's forward vector,
    // which is exactly what the web layer uses for the aim point.
    static func forward(_ camera: simd_float4x4) -> SIMD3<Float> {
        let f = -SIMD3<Float>(camera.columns.2.x, camera.columns.2.y, camera.columns.2.z)
        let l = simd_length(f)
        return l > 1e-6 ? f / l : SIMD3<Float>(0, 0, -1)
    }

    // Normalised axis of a transform (0 = x, 1 = y, 2 = z). An ARKit raycast
    // result carries the surface normal in its y axis.
    static func axis(_ transform: simd_float4x4, _ index: Int) -> SIMD3<Float> {
        let c = index == 0 ? transform.columns.0 : index == 1 ? transform.columns.1 : transform.columns.2
        let v = SIMD3<Float>(c.x, c.y, c.z)
        let l = simd_length(v)
        return l > 1e-6 ? v / l : SIMD3<Float>(0, 1, 0)
    }

    // Where the crosshair points when no surface was measured: straight ahead of
    // the camera, with a normal facing back at the player.
    static func aimSource(depth: Float?, plane: Float?) -> String {
        if let depth, depth.isFinite, (0.3...12).contains(depth), depth + 0.08 < (plane ?? .infinity) { return "depth" }
        return plane == nil ? "ray" : "surface"
    }

    static func centreAim(camera: simd_float4x4, distance: Float) -> (point: SIMD3<Float>, normal: SIMD3<Float>) {
        let dir = forward(camera)
        return (worldPosition(camera) + dir * distance, -dir)
    }

    // Pose for a snow splat anchor: position on the surface, y axis along the
    // surface normal, x/z orthonormal and right-handed. Snow splats are placed
    // with this transform so they lie on the physical surface they hit.
    static func surfaceTransform(position: SIMD3<Float>, normal: SIMD3<Float>) -> simd_float4x4 {
        let length = simd_length(normal)
        let n = length > 1e-6 ? normal / length : SIMD3<Float>(0, 1, 0)
        let reference = abs(n.y) > 0.9 ? SIMD3<Float>(1, 0, 0) : SIMD3<Float>(0, 1, 0)
        var x = simd_cross(reference, n)
        let l = simd_length(x)
        x = l > 1e-6 ? x / l : SIMD3<Float>(1, 0, 0)
        let z = simd_cross(x, n)
        var m = matrix_identity_float4x4
        m.columns.0 = SIMD4<Float>(x.x, x.y, x.z, 0)
        m.columns.1 = SIMD4<Float>(n.x, n.y, n.z, 0)
        m.columns.2 = SIMD4<Float>(z.x, z.y, z.z, 0)
        m.columns.3 = SIMD4<Float>(position.x, position.y, position.z, 1)
        return m
    }

    // ARKit depth maps keep the sensor's landscape orientation while Vision boxes
    // are in the portrait frame (`.right` orientation), so a box centre maps to
    // depth pixel (1 - y, 1 - x). Shared with the plugin's depth sampler.
    static func depthPixel(for box: CGRect, width: Int, height: Int) -> (x: Int, y: Int)? {
        guard width > 0, height > 0 else { return nil }
        let x = Int((1 - box.midY) * CGFloat(width))
        let y = Int((1 - box.midX) * CGFloat(height))
        return (min(width - 1, max(0, x)), min(height - 1, max(0, y)))
    }

    // Inverse of a rigid transform: no scale, so the transpose of the rotation
    // plus the negated rotated eye is exact. Matches invertRigid in snowballReal.js.
    static func invertRigid(_ m: simd_float4x4) -> simd_float4x4 {
        let r0 = SIMD3<Float>(m.columns.0.x, m.columns.0.y, m.columns.0.z)
        let r1 = SIMD3<Float>(m.columns.1.x, m.columns.1.y, m.columns.1.z)
        let r2 = SIMD3<Float>(m.columns.2.x, m.columns.2.y, m.columns.2.z)
        let t = SIMD3<Float>(m.columns.3.x, m.columns.3.y, m.columns.3.z)
        var out = matrix_identity_float4x4
        out.columns.0 = SIMD4<Float>(r0.x, r1.x, r2.x, 0)
        out.columns.1 = SIMD4<Float>(r0.y, r1.y, r2.y, 0)
        out.columns.2 = SIMD4<Float>(r0.z, r1.z, r2.z, 0)
        out.columns.3 = SIMD4<Float>(-simd_dot(r0, t), -simd_dot(r1, t), -simd_dot(r2, t), 1)
        return out
    }

    static func transformPoint(_ m: simd_float4x4, _ p: SIMD3<Float>) -> SIMD3<Float> {
        let r = simd_mul(m, SIMD4<Float>(p.x, p.y, p.z, 1))
        let w = abs(r.w) > 1e-6 ? r.w : 1
        return SIMD3<Float>(r.x / w, r.y / w, r.z / w)
    }

    static func distance(_ a: SIMD3<Float>, _ b: SIMD3<Float>) -> Float {
        return simd_length(a - b)
    }
}
// One detection in one camera frame.
struct SnowballDetection: Equatable {
    var box: CGRect          // normalized, origin bottom-left (Vision convention)
    var center: SIMD3<Float>
    var kind: String         // "person"
    var confidence: Float
}

struct SnowballTrack: Equatable {
    var id: String
    var box: CGRect
    var center: SIMD3<Float>
    var kind: String
    var confidence: Float
    var lastSeen: TimeInterval
    var hits: Int
}

// One identity per detected person across frames. Greedy best match (IoU first,
// then nearest centre) so two people standing close never swap ids, and a target
// is only shown after it has been seen in two frames.
final class SnowballTracker {
    var maxAge: TimeInterval = 1.2
    var minHits = 2
    var minIoU: Float = 0.18
    var maxCenterDistance: Float = 0.9
    // Two detections overlapping this much in one frame describe the same thing.
    var duplicateIoU: Float = 0.32
    var smoothing: Float = 0.45
    private(set) var tracks: [SnowballTrack] = []
    private var nextIndex = 0

    struct Update {
        var tracks: [SnowballTrack]     // still visible or briefly missing
        var appeared: [SnowballTrack]   // just reached minHits, so anchor them
        var lost: [String]              // gone for longer than maxAge
    }

    static func iou(_ a: CGRect, _ b: CGRect) -> Float {
        let inter = a.intersection(b)
        guard !inter.isNull, inter.width > 0, inter.height > 0 else { return 0 }
        let overlap = Float(inter.width * inter.height)
        let union = Float(a.width * a.height + b.width * b.height) - overlap
        return union > 0 ? overlap / union : 0
    }

    func reset() {
        tracks = []
        nextIndex = 0
    }

    // How well a detection continues a track. Kinds never mix.
    private func matchScore(track: SnowballTrack, detection: SnowballDetection) -> Float {
        guard track.kind == detection.kind else { return 0 }
        let overlap = SnowballTracker.iou(track.box, detection.box)
        if overlap >= minIoU { return overlap + 0.5 }
        let gap = SnowballGeometry.distance(track.center, detection.center)
        if gap <= maxCenterDistance { return 0.25 * (1 - gap / maxCenterDistance) + 0.25 }
        return 0
    }

    func update(_ detections: [SnowballDetection], at time: TimeInterval) -> Update {
        struct Pair {
            var track: Int
            var detection: Int
            var score: Float
        }
        var pairs: [Pair] = []
        for (ti, track) in tracks.enumerated() {
            for (di, detection) in detections.enumerated() {
                let score = matchScore(track: track, detection: detection)
                if score > 0 { pairs.append(Pair(track: ti, detection: di, score: score)) }
            }
        }
        pairs.sort { $0.score > $1.score }
        var takenTracks = Set<Int>(), takenDetections = Set<Int>()
        var appeared: [SnowballTrack] = []
        for pair in pairs {
            guard !takenTracks.contains(pair.track), !takenDetections.contains(pair.detection) else { continue }
            takenTracks.insert(pair.track); takenDetections.insert(pair.detection)
            let detection = detections[pair.detection]
            var track = tracks[pair.track]
            let before = track.hits
            track.center = track.center + (detection.center - track.center) * smoothing
            track.box = detection.box
            track.confidence = detection.confidence
            track.lastSeen = time
            track.hits += 1
            tracks[pair.track] = track
            if before < minHits && track.hits >= minHits { appeared.append(track) }
        }
        for (di, detection) in detections.enumerated() where !takenDetections.contains(di) {
            // A second box on the same person must not become a second target.
            if tracks.contains(where: { SnowballTracker.iou($0.box, detection.box) >= duplicateIoU }) { continue }
            nextIndex += 1
            let track = SnowballTrack(id: "t\(nextIndex)", box: detection.box, center: detection.center,
                                      kind: detection.kind, confidence: detection.confidence, lastSeen: time, hits: 1)
            tracks.append(track)
            if minHits <= 1 { appeared.append(track) }
        }
        var lost: [String] = []
        tracks.removeAll { track in
            let gone = time - track.lastSeen > maxAge
            if gone { lost.append(track.id) }
            return gone
        }
        return Update(tracks: tracks.filter { $0.hits >= minHits }, appeared: appeared, lost: lost)
    }
}

// Identity across a short tracking loss. When a track disappears its target id
// is parked; a new track of the same kind that starts near the parked centre
// takes that id back, so the snow already on the person stays on them.
struct SnowballReidentifier {
    struct Parked: Equatable {
        var id: String
        var kind: String
        var center: SIMD3<Float>
        var at: TimeInterval
    }
    var grace: TimeInterval = 4
    var maxDistance: Float = 0.8
    private(set) var parked: [String: Parked] = [:]

    mutating func park(id: String, kind: String, center: SIMD3<Float>, at: TimeInterval) {
        guard !id.isEmpty else { return }
        parked[id] = Parked(id: id, kind: kind, center: center, at: at)
    }

    mutating func claim(kind: String, center: SIMD3<Float>, at: TimeInterval) -> String? {
        _ = expire(at: at)
        let match = parked.values
            .filter { $0.kind == kind }
            .map { (entry: $0, gap: SnowballGeometry.distance($0.center, center)) }
            .filter { $0.gap <= maxDistance }
            .min { $0.gap < $1.gap }
        guard let found = match else { return nil }
        parked.removeValue(forKey: found.entry.id)
        return found.entry.id
    }

    @discardableResult
    mutating func expire(at: TimeInterval) -> [String] {
        let gone = parked.filter { at - $0.value.at > grace }.map { $0.key }.sorted()
        for id in gone { parked.removeValue(forKey: id) }
        return gone
    }

    mutating func forget(_ id: String) { parked.removeValue(forKey: id) }
    mutating func reset() { parked = [:] }
}

// Remote targets and snow patches are only valid while the phone that sent them
// is connected and the target they belong to still exists. A dropped peer's
// targets disappear instead of lingering as ghost snow on this phone.
enum SnowballPeerCleanup {
    static func removeTargets(owners: [String: String], peers: Set<String>) -> [String] {
        return owners.filter { !peers.contains($0.value) }.map { $0.key }.sorted()
    }

    static func removePatches(owners: [String: String], targets: [String: String], peers: Set<String>, liveTargets: Set<String>) -> [String] {
        return owners.filter { entry in
            guard peers.contains(entry.value) else { return true }
            guard let target = targets[entry.key] else { return true }
            return !liveTargets.contains(target)
        }.map { $0.key }.sorted()
    }
}
// Snow patches are drawn on the target they belong to. When a phone adopts the
// other phone's anchor id for the same person, patches still arriving under the
// old id are attached to the surviving target instead of being dropped.
struct SnowballSnowIndex {
    private var aliases: [String: String] = [:]

    mutating func alias(_ old: String, to current: String) {
        guard !old.isEmpty, !current.isEmpty, old != current else { return }
        aliases[old] = current
        // A chain (a -> b -> c) resolves to the newest id.
        for (key, value) in aliases where value == old { aliases[key] = current }
    }

    func resolve(_ targetID: String) -> String {
        return aliases[targetID] ?? targetID
    }

    mutating func reset() { aliases = [:] }
}

// --- Snow splats on physical surfaces ----------------------------------------

// Every throw that does not hit a person lands on the surface under the
// crosshair. The splat is pinned with an ARKit world anchor named after its id,
// so the snow stays on the physical spot while the player turns away, walks
// around or the world map relocalises. Splats are not collision targets: snow
// accumulates on anything visible, nothing has to be detected and nothing can
// become an invisible wall.
struct SnowballSplat: Equatable {
    var id: String
    var position: SIMD3<Float>
    var normal: SIMD3<Float>
    var radius: Float
    var from: String?       // account that threw it; nil on the phone that threw it
    var createdAt: TimeInterval
}

struct SnowballSplatBook {
    static let anchorPrefix = "snowball.splat."
    var maxSplats = 64
    private(set) var records: [String: SnowballSplat] = [:]
    private var order: [String] = []

    static func anchorName(for id: String) -> String {
        return anchorPrefix + id
    }

    static func id(fromAnchorName name: String?) -> String? {
        guard let name = name, name.hasPrefix(anchorPrefix) else { return nil }
        let id = String(name.dropFirst(anchorPrefix.count))
        return id.isEmpty ? nil : id
    }

    // Adds a splat and returns the ids of the oldest splats that had to be
    // evicted to stay under the cap (their anchors are removed by the caller).
    @discardableResult
    mutating func add(_ splat: SnowballSplat) -> [String] {
        if records[splat.id] != nil { return [] }
        var evicted: [String] = []
        while records.count >= maxSplats {
            guard let victim = order.first ?? records.keys.sorted().first else { break }
            records.removeValue(forKey: victim)
            order.removeAll { $0 == victim }
            evicted.append(victim)
        }
        records[splat.id] = splat
        order.append(splat.id)
        return evicted
    }

    mutating func move(_ id: String, position: SIMD3<Float>, normal: SIMD3<Float>? = nil) {
        guard var record = records[id] else { return }
        record.position = position
        if let normal = normal { record.normal = normal }
        records[id] = record
    }

    mutating func remove(_ id: String) {
        records.removeValue(forKey: id)
        order.removeAll { $0 == id }
    }

    // Drops every splat received from a phone that is no longer connected.
    @discardableResult
    mutating func removeOwned(by owners: Set<String>) -> [String] {
        let gone = records.values.filter { splat in
            guard let from = splat.from else { return false }
            return !owners.contains(from)
        }.map { $0.id }.sorted()
        for id in gone { remove(id) }
        return gone
    }

    func all() -> [SnowballSplat] {
        return order.compactMap { records[$0] }
    }

    mutating func reset() {
        records = [:]
        order = []
    }
}


// --- Hit alerts that must arrive exactly once --------------------------------

// A hit the server accepted is announced to the other phone over the peer link.
// The link can drop between the server accepting the hit and the alert arriving,
// so the announcement is kept until the other phone acknowledges it (or the TTL
// runs out) and retried; the receiving phone remembers recent hit ids so a
// retried alert never vibrates twice.
struct SnowballHitLedger {
    struct Pending: Equatable {
        var hitId: String
        var userID: String
        var kind: String
        var createdAt: TimeInterval
        var sentAt: TimeInterval
    }
    var ttl: TimeInterval = 20
    var retryInterval: TimeInterval = 0.5
    var remembered = 64
    private(set) var pending: [String: Pending] = [:]
    private(set) var seen: [String] = []
    private var order: [String] = []

    mutating func queue(hitId: String, userID: String, kind: String, at time: TimeInterval) {
        guard !hitId.isEmpty, !userID.isEmpty, pending[hitId] == nil else { return }
        pending[hitId] = Pending(hitId: hitId, userID: userID, kind: kind, createdAt: time, sentAt: 0)
        order.append(hitId)
    }

    // Hits whose alert should be (re)sent now: new, or unanswered for longer
    // than the retry interval, and not older than the TTL.
    mutating func due(at time: TimeInterval) -> [Pending] {
        var expired: [String] = []
        var ready: [Pending] = []
        for id in order {
            guard let entry = pending[id] else { continue }
            if time - entry.createdAt > ttl { expired.append(id); continue }
            guard entry.sentAt == 0 || time - entry.sentAt >= retryInterval else { continue }
            ready.append(entry)
        }
        for id in expired { pending.removeValue(forKey: id) }
        order.removeAll { pending[$0] == nil }
        return ready.sorted { $0.createdAt < $1.createdAt }
    }

    mutating func markSent(_ hitId: String, at time: TimeInterval) {
        pending[hitId]?.sentAt = time
    }

    mutating func ack(_ hitId: String, from userID: String) {
        guard pending[hitId]?.userID == userID else { return }
        guard pending.removeValue(forKey: hitId) != nil else { return }
        order.removeAll { $0 == hitId }
    }

    // True when an incoming alert is new and should be shown/vibrated. A nil or
    // empty id (an older peer) is treated as new rather than silently dropped.
    mutating func receive(_ hitId: String?) -> Bool {
        guard let id = hitId, !id.isEmpty else { return true }
        if seen.contains(id) { return false }
        seen.append(id)
        if seen.count > remembered { seen.removeFirst(seen.count - remembered) }
        return true
    }

    mutating func reset() {
        pending = [:]
        seen = []
        order = []
    }
}

// --- Who may join a snowball room -------------------------------------------

struct SnowballHello: Codable, Equatable {
    var kind: String     // "snowball-hello"
    var room: String     // six-character room code from snow_room
    var userID: String
    var name: String
    var signature: Data?
    var version: Int
    // ARKit's ARParticipantAnchor names the peer's ARSession, so this is what
    // links a participant anchor to a household account.
    var sessionID: String?

    init(room: String, userID: String, name: String, version: Int = 2, sessionID: String? = nil) {
        self.kind = "snowball-hello"; self.room = room; self.userID = userID; self.name = name; self.version = version
        self.sessionID = sessionID
    }
}

enum SnowballPeerGate {
    static func encode(_ hello: SnowballHello) -> Data {
        return (try? JSONEncoder().encode(hello)) ?? Data()
    }

    static func hello(from data: Data) -> SnowballHello? {
        guard let hello = try? JSONDecoder().decode(SnowballHello.self, from: data),
              hello.kind == "snowball-hello", !hello.room.isEmpty, !hello.userID.isEmpty else { return nil }
        return hello
    }

    // Only a preliminary roster check. Admission also requires a fresh proof
    // signed by the key registered by this account in the authenticated lobby.
    static func message(_ hello: SnowballHello, challenge: String) -> Data {
        let fields = ["letm3go-real-v2", hello.room, hello.userID, hello.name, hello.sessionID ?? "", challenge]
        return (try? JSONEncoder().encode(fields)) ?? Data()
    }

    static func verify(_ hello: SnowballHello, challenge: String, key: Data) -> Bool {
        guard hello.version == 2, let signature = hello.signature,
              let publicKey = try? Curve25519.Signing.PublicKey(rawRepresentation: key) else { return false }
        return publicKey.isValidSignature(signature, for: message(hello, challenge: challenge))
    }

    static func admits(_ hello: SnowballHello, room: String, roster: [String]) -> Bool {
        guard hello.room.uppercased() == room.uppercased(), !hello.userID.isEmpty else { return false }
        return hello.version == 2 && roster.contains(hello.userID)
    }
}
