import Foundation
import UIKit
import ARKit
import Vision
import SceneKit
import AVFoundation
import CoreVideo
import Capacitor
import CryptoKit

// Rear-camera "Real" snowball mode: point, aim, throw. The native side owns the
// camera, AR session, the crosshair aim (ARKit raycast / LiDAR depth), Vision
// people tracking, surface snow anchors, the room-scoped peer link and the 3D
// scene; every game rule (charge, ballistic throw, hits, snow, scoring) stays in
// src/lib/snowballReal.js. Frames (including the aim point under the crosshair)
// go up; people, their snow patches and balls in flight come back down through
// `sync`. Nothing in the gameplay path requires an object to be detected.

private struct SnowballSnapshot {
    var camera: simd_float4x4
    var sensor: simd_float4x4
    var display: CGAffineTransform
    var generation: UUID
    var projection: simd_float4x4
    var viewport: CGSize
    var time: TimeInterval
    // ARKit scene depth for the same frame (LiDAR devices), retained until the
    // asynchronous Vision pass has read it.
    var depth: CVPixelBuffer?
}

private struct SnowballLocalTarget {
    var id: String
    var trackID: String?
    var kind: String
    var center: SIMD3<Float>
    var radius: Float
    var height: Float
    var confidence: Float
    var updatedAt: TimeInterval
    var broadcastAt: TimeInterval
}

private struct SnowballRemoteTarget {
    var id: String
    var kind: String
    var center: SIMD3<Float>
    var radius: Float
    var height: Float
    var userID: String
    var updatedAt: TimeInterval
}

private struct SnowballSharedPatch {
    var id: String
    var targetID: String
    var local: SIMD3<Float>
    var radius: Float
    var from: String
}

private struct SnowballRenderPatch {
    var id: String
    var local: SIMD3<Float>
    var radius: Float
}

private struct SnowballRenderTarget {
    var id: String
    var center: SIMD3<Float>
    var radius: Float
    var height: Float
    var patches: [SnowballRenderPatch]
}

private struct SnowballRenderBall {
    var id: String
    var position: SIMD3<Float>
    var velocity: SIMD3<Float>
    var radius: Float
    // "snow" (white), "ice" or "perfect" (gold): a charged throw is an ice ball,
    // so the ball in flight is tinted to match what the crosshair promised.
    var kind: String
}

private struct SnowballRenderState {
    var targets: [String: SnowballRenderTarget] = [:]
    var balls: [String: SnowballRenderBall] = [:]
}

// The size the rendered capsule was built for, so a refined object capsule is
// rebuilt when ARKit depth or a plane replaces the first estimate.
private struct SnowballNodeSize: Equatable {
    var radius: Float
    var height: Float
}

// Where a synced ball was and how fast it was going, so the renderer can keep
// it moving between the web layer's sync frames.
private struct SnowballBallMotion {
    var position: SIMD3<Float>
    var velocity: SIMD3<Float>
    var at: TimeInterval
}

// The AR view needs to tell the plugin when its size changes (rotation, split
// view), so the projection matrix and Vision coordinates stay in step.
private final class SnowballARView: ARSCNView {
    var onResize: ((CGSize) -> Void)?
    override func layoutSubviews() {
        super.layoutSubviews()
        onResize?(bounds.size)
    }
}

@objc(SnowballARPlugin)
public class SnowballARPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SnowballARPlugin"
    public let jsName = "SnowballAR"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "identityKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sync", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "addSplat", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "notifyHit", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise)
    ]

    // While Real mode runs the interface is locked to portrait, so the camera
    // projection and Vision orientation stay valid. JourneyViewController reads
    // this flag in supportedInterfaceOrientations.
    static var orientationLocked = false

    private var arSession = ARSession()
    private var pendingStart: UUID?
    private var generation = UUID()
    private var stateGeneration = UUID() // snowQueue only
    private let visionSlot = DispatchSemaphore(value: 1)
    private var sequence = VNSequenceRequestHandler()
    private var visionGeneration: UUID?
    private let identity = Curve25519.Signing.PrivateKey()
    private var playerKeys: [String: Data] = [:]
    private var arView: SnowballARView?
    private var previousBackground: UIColor?
    private var previousOpaque = true
    // Game-state callbacks send from snowQueue, session lifecycle runs on main.
    private let linkLock = NSLock()
    private var activeLink: SnowballLink?
    private var link: SnowballLink? {
        get { linkLock.lock(); defer { linkLock.unlock() }; return activeLink }
        set { linkLock.lock(); activeLink = newValue; linkLock.unlock() }
    }
    private var running = false
    private let viewportLock = NSLock()
    private var viewport = CGSize(width: 390, height: 844)
    private var hello: SnowballHello?
    private var roster: [String] = []
    private var peers: [SnowballPeerInfo] = []
    private var knownPeerIDs = Set<String>()
    private var distances: [String: Float] = [:]

    // Game state lives on `snowQueue`: Vision results, peer messages and `sync`
    // all touch it from different threads.
    private let snowQueue = DispatchQueue(label: "app.letm3go.snowball.state")
    private let visionQueue = DispatchQueue(label: "app.letm3go.snowball.vision")
    private let snapshotLock = NSLock()
    private var snapshot: SnowballSnapshot?
    private var tracker = SnowballTracker()
    private var trackTarget: [String: String] = [:]
    private var tracking: [(track: String, request: VNTrackObjectRequest)] = []
    private var localTargets: [String: SnowballLocalTarget] = [:]
    private var remoteTargets: [String: SnowballRemoteTarget] = [:]
    // Snow that lands on a physical surface is pinned with one ARKit world
    // anchor per splat, so it stays on that spot for the whole session.
    private var splats = SnowballSplatBook()
    private var splatAnchors: [String: ARAnchor] = [:]
    private var suppressed = Set<String>()
    private var aliases = SnowballSnowIndex()
    private var receivedPatches: [String: SnowballSharedPatch] = [:]
    private var broadcastPatches = Set<String>()
    private var reidentifier = SnowballReidentifier()
    private var renderState = SnowballRenderState()
    private var nodes: [String: SCNNode] = [:]
    private var nodeSizes: [String: SnowballNodeSize] = [:]
    private var splatNodes: [String: SCNNode] = [:]
    private var ballNodes: [String: SCNNode] = [:]
    private var ballMotion: [String: SnowballBallMotion] = [:]
    private var lastVisionAt: TimeInterval = 0
    private var lastEmitAt: TimeInterval = 0
    private var lastRenderAt: TimeInterval = 0
    private var lastRebroadcastAt: TimeInterval = 0
    // MARK: - Capacitor methods

    @objc func identityKey(_ call: CAPPluginCall) {
        call.resolve(["key": identity.publicKey.rawRepresentation.base64EncodedString()])
    }

    @objc func start(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard ARWorldTrackingConfiguration.isSupported else { call.reject("AR tracking is unavailable."); return }
            let request = UUID()
            self.pendingStart = request
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                DispatchQueue.main.async {
                    guard let self, self.pendingStart == request else { call.reject("Camera start cancelled."); return }
                    self.pendingStart = nil
                    guard granted else {
                        self.notifyStatus(["permission": "denied", "camera": "denied", "error": "camera_permission"])
                        call.reject("Camera permission is required for Real snowball.")
                        return
                    }
                    let players = call.getArray("players") ?? []
                    self.roster = Self.rosterIDs(players)
                    self.playerKeys = [:]
                    for case let p as [String: Any] in players {
                        if let id = p["userId"] as? String, let key = p["peerKey"] as? String {
                            self.playerKeys[id] = Data(base64Encoded: key)
                        }
                    }
                    let room = call.getString("roomCode") ?? ""
                    let user = call.getString("userId") ?? ""
                    guard room.isEmpty || self.playerKeys[user] == self.identity.publicKey.rawRepresentation else {
                        call.reject("Rejoin the room on this phone."); return
                    }
                    self.begin(room: room, userID: user, name: call.getString("name") ?? "Player", ticket: call.getString("ticket") ?? "")
                    guard self.running else { call.reject("Camera view unavailable."); return }
                    call.resolve(["camera": "granted"])
                }
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.stopSession()
            call.resolve()
        }
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(url, options: [:]) { _ in call.resolve() }
            } else {
                call.resolve()
            }
        }
    }

    // This phone snowed a linked player: tell that player's phone so they can
    // alert once. The alert is addressed to the account (not broadcast) and is
    // retried until acknowledged, so a brief connection drop cannot lose it.
    @objc func notifyHit(_ call: CAPPluginCall) {
        let userID = call.getString("userId") ?? ""
        let kind = call.getString("kind") ?? "snow"
        let hitId = call.getString("hitId") ?? ""
        let finalId = hitId.isEmpty ? UUID().uuidString : hitId
        guard !userID.isEmpty else { call.resolve(); return }
        DispatchQueue.main.async { [weak self] in
            self?.link?.notifyHit(userID: userID, kind: kind, hitId: finalId)
        }
        call.resolve(["hitId": finalId])
    }

    // The roster is the list of accounts allowed to become visible players. It
    // accepts plain ids or the room rows (`{userId, name}`).
    private static func rosterIDs(_ value: [Any]?) -> [String] {
        guard let value = value else { return [] }
        return value.compactMap { entry in
            if let id = entry as? String { return id }
            if let row = entry as? [String: Any] {
                return (row["userId"] as? String) ?? (row["id"] as? String)
            }
            return nil
        }
    }

    // MARK: - Lifecycle

    private func begin(room: String, userID: String, name: String, ticket: String) {
        stopSession()
        guard let webView = bridge?.webView, let host = webView.superview else { return }
        arSession = ARSession()
        let current = generation
        let view = SnowballARView(frame: webView.bounds)
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.session = arSession
        view.delegate = self
        view.automaticallyUpdatesLighting = false
        view.onResize = { [weak self] size in self?.setViewport(size) }
        host.insertSubview(view, belowSubview: webView)
        arView = view
        previousBackground = webView.backgroundColor
        previousOpaque = webView.isOpaque
        // The web UI is drawn on top of the camera image.
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        setViewport(view.bounds.size)
        setOrientationLock(true)

        arSession.delegate = self
        let configuration = ARWorldTrackingConfiguration()
        // Keep camera copies and Vision inference affordable on A14 devices.
        if !ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth),
           let format = ARWorldTrackingConfiguration.supportedVideoFormats
            .filter({ $0.imageResolution.width >= 1280 && $0.framesPerSecond == 30 })
            .min(by: { $0.imageResolution.width < $1.imageResolution.width }) {
            configuration.videoFormat = format
        }
        configuration.planeDetection = [.horizontal, .vertical]
        configuration.isCollaborationEnabled = !room.isEmpty
        configuration.environmentTexturing = .none
        // Metric depth for object placement on LiDAR phones; the smoothed map is
        // steadier for things sitting still on a table or shelf.
        if ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth) {
            configuration.frameSemantics.insert(.sceneDepth)
            if ARWorldTrackingConfiguration.supportsFrameSemantics(.smoothedSceneDepth) {
                configuration.frameSemantics.insert(.smoothedSceneDepth)
            }
        }
        running = true
        arSession.run(configuration, options: [.resetTracking, .removeExistingAnchors])

        let hello = SnowballHello(room: room, userID: userID, name: name, sessionID: arSession.identifier.uuidString)
        self.hello = hello
        snowQueue.async {
            self.stateGeneration = current
            self.tracker = SnowballTracker()
            self.trackTarget = [:]
            self.tracking = []
            self.localTargets = [:]
            self.remoteTargets = [:]
            self.splats.reset()
            self.splatAnchors = [:]
            self.suppressed = []
            self.aliases.reset()
            self.receivedPatches = [:]
            self.broadcastPatches = []
            self.reidentifier.reset()
            self.renderState = SnowballRenderState()
        }
        if !room.isEmpty && !userID.isEmpty {
            let link = SnowballLink(room: room, hello: hello, roster: roster, keys: playerKeys, identity: identity, ticket: ticket)
            wire(link)
            link.start()
            self.link = link
        }
        notifyStatus(["permission": "granted", "camera": "granted", "peers": peers.count])
    }

    private func stopSession() {
        generation = UUID()
        pendingStart = nil
        arView?.delegate = nil
        running = false
        link?.stop()
        link = nil
        arSession.pause()
        arSession.delegate = nil
        let hadView = arView != nil
        arView?.removeFromSuperview()
        arView = nil
        // Only undo the webview transparency if this session changed it.
        if hadView, let webView = bridge?.webView {
            webView.isOpaque = previousOpaque
            webView.backgroundColor = previousBackground ?? .systemBackground
            webView.scrollView.backgroundColor = previousBackground ?? .systemBackground
        }
        setOrientationLock(false)
        peers = []
        knownPeerIDs = []
        distances = [:]
        snapshotLock.lock()
        snapshot = nil
        snapshotLock.unlock()
        snowQueue.async {
            self.stateGeneration = UUID()
            self.tracking = []
            self.localTargets = [:]
            self.remoteTargets = [:]
            self.splats.reset()
            self.splatAnchors = [:]
            self.receivedPatches = [:]
            self.suppressed = []
            self.broadcastPatches = []
            self.aliases.reset()
            self.reidentifier.reset()
            self.renderState = SnowballRenderState()
        }
        nodes.removeAll()
        nodeSizes.removeAll()
        splatNodes.removeAll()
        ballNodes.removeAll()
        ballMotion.removeAll()
    }

    private func setViewport(_ size: CGSize) {
        guard size.width > 1, size.height > 1 else { return }
        viewportLock.lock()
        viewport = size
        viewportLock.unlock()
    }

    private func currentViewport() -> CGSize {
        viewportLock.lock()
        defer { viewportLock.unlock() }
        return viewport
    }

    // Real mode draws a portrait camera projection and portrait Vision boxes, so
    // the interface is kept upright while it runs.
    private func setOrientationLock(_ locked: Bool) {
        guard SnowballARPlugin.orientationLocked != locked else { return }
        SnowballARPlugin.orientationLocked = locked
        DispatchQueue.main.async { [weak self] in
            let controller = self?.bridge?.viewController
            if #available(iOS 16.0, *) {
                controller?.setNeedsUpdateOfSupportedInterfaceOrientations()
            } else {
                UIViewController.attemptRotationToDeviceOrientation()
            }
        }
    }

    // MARK: - Peer link

    private func wire(_ link: SnowballLink) {
        link.onPeers = { [weak self] list in
            guard let self = self else { return }
            self.peers = list
            let rows = list.map { ["userId": $0.userID, "name": $0.name, "ticket": $0.ticket ?? ""] as [String: Any] }
            self.notifyListeners("peers", data: ["peers": rows])
            self.notifyStatus(["peers": list.count])
            let connected = Set(list.map { $0.userID })
            let arrived = connected.subtracting(self.knownPeerIDs)
            self.knownPeerIDs = connected
            self.distances = self.distances.filter { connected.contains($0.key) }
            self.snowQueue.async {
                self.prunePeers(connected: connected)
                // A phone that just (re)joined missed every snow patch sent
                // before it arrived: announce them all again (peers drop ids
                // they already have).
                if !arrived.isEmpty { self.broadcastPatches = [] }
            }
        }
        link.onTarget = { [weak self] wire, peer in
            // Raw world origins differ across phones. Transform the sender's
            // camera-relative pose via its locally aligned participant anchor.
            guard let self, let id = wire.id, let p = wire.position, p.count == 3,
                  p.allSatisfy({ $0.isFinite && abs($0) <= 30 }),
                  let frame = self.arSession.currentFrame,
                  let anchor = frame.anchors.first(where: { $0 is ARParticipantAnchor &&
                      $0.sessionIdentifier?.uuidString == peer.sessionID }) else { return }
            let center = SnowballGeometry.transformPoint(anchor.transform, SIMD3<Float>(p[0],p[1],p[2]))
            guard simd_distance(center, SnowballGeometry.worldPosition(frame.camera.transform)) > 0.7 else { return }
            let target = SnowballRemoteTarget(id: id, kind: wire.object ?? "person",
                                              center: center,
                                              radius: 0.34, height: 1.6,
                                              userID: peer.userID, updatedAt: CACurrentMediaTime())
            self.snowQueue.async {
                // A peer reconnected and re-sent their target: replace it.
                self.remoteTargets[id] = target
            }
        }
        link.onRemove = { [weak self] id in
            self?.snowQueue.async { self?.dropRemoteTarget(id) }
        }
        link.onSnow = { [weak self] wire, peer in
            guard let self = self, let id = wire.id, let targetID = wire.targetId,
                  let local = wire.local, local.count == 3 else { return }
            let patch = SnowballSharedPatch(id: id, targetID: targetID,
                                            local: SIMD3<Float>(local[0], local[1], local[2]),
                                            radius: wire.radius ?? 0.065, from: peer.userID)
            self.snowQueue.async { self.receivedPatches[id] = patch }
        }
        link.onHit = { [weak self] peer, wire in
            guard let self = self else { return }
            self.notifyListeners("hit", data: ["userId": peer.userID, "name": peer.name, "kind": wire.object ?? "snow", "hitId": wire.hitId ?? ""])
        }
        // ARKit delivers the original anchor in the receiver's coordinate
        // system. Creating a second anchor from a peer's raw metres is incorrect.
        link.onCollaboration = { [weak self] data in
            self?.arSession.update(with: data)
        }
        link.onDistance = { [weak self] peer, distance in
            guard let self = self else { return }
            if let distance = distance { self.distances[peer.userID] = distance }
            else { self.distances.removeValue(forKey: peer.userID) }
        }
    }

    // Runs on `snowQueue`: drop targets and patches that belong to phones which
    // are no longer in the room, so a peer leaving or dropping out cannot leave
    // ghost snow behind.
    private func prunePeers(connected: Set<String>) {
        let staleTargets = SnowballPeerCleanup.removeTargets(owners: remoteTargets.mapValues { $0.userID }, peers: connected)
        for id in staleTargets { remoteTargets.removeValue(forKey: id) }
        var live = Set(localTargets.keys)
        for id in remoteTargets.keys { live.insert(aliases.resolve(id)) }
        let patchTargets = receivedPatches.mapValues { aliases.resolve($0.targetID) }
        let stalePatches = SnowballPeerCleanup.removePatches(owners: receivedPatches.mapValues { $0.from },
                                                             targets: patchTargets, peers: connected, liveTargets: live)
        for id in stalePatches { receivedPatches.removeValue(forKey: id) }
        // A phone that left takes its surface snow with it; this phone's own
        // splats (from == nil) stay.
        for id in splats.removeOwned(by: connected) { dropSplatAnchor(id) }
    }

    // Runs on `snowQueue`.
    private func dropRemoteTarget(_ id: String) {
        remoteTargets.removeValue(forKey: id)
        var live = Set(localTargets.keys)
        for targetID in remoteTargets.keys { live.insert(aliases.resolve(targetID)) }
        let patchTargets = receivedPatches.mapValues { aliases.resolve($0.targetID) }
        let stale = receivedPatches.filter { patch in
            guard let target = patchTargets[patch.key] else { return true }
            return !live.contains(target)
        }.map { $0.key }
        for patchID in stale { receivedPatches.removeValue(forKey: patchID) }
    }

    private func notifyStatus(_ extra: [String: Any]) {
        let current = generation
        DispatchQueue.main.async { [weak self] in
            guard self?.generation == current else { return }
            var data: [String: Any] = ["permission": "granted", "camera": "granted", "peers": self?.peers.count ?? 0]
            for (key, value) in extra { data[key] = value }
            self?.notifyListeners("status", data: data)
        }
    }

    // MARK: - Scene description from JavaScript

    private static func vector(_ value: Any?) -> SIMD3<Float>? {
        guard let list = value as? [Any], list.count == 3,
              let x = (list[0] as? NSNumber)?.floatValue,
              let y = (list[1] as? NSNumber)?.floatValue,
              let z = (list[2] as? NSNumber)?.floatValue else { return nil }
        return SIMD3<Float>(x, y, z)
    }

    private static func number(_ value: Any?) -> Float? {
        return (value as? NSNumber)?.floatValue ?? (value as? Double).map { Float($0) }
    }

    // JavaScript owns the merged target list: canonical ids, aliases of ids that
    // lost the merge, snow patches in target-local coordinates and balls in flight.
    // Replacing the whole render state each call keeps both sides converged without
    // a second reconciliation implementation in Swift.
    @objc func sync(_ call: CAPPluginCall) {
        var targets: [SnowballRenderTarget] = []
        var aliasPairs: [(old: String, current: String)] = []
        var patches: [(targetID: String, patch: SnowballRenderPatch)] = []
        for case let row as [String: Any] in call.getArray("targets") ?? [] {
            guard let id = row["id"] as? String, !id.isEmpty, let center = SnowballARPlugin.vector(row["center"]) else { continue }
            for alias in (row["aliases"] as? [Any])?.compactMap({ $0 as? String }) ?? [] where !alias.isEmpty && alias != id {
                aliasPairs.append((alias, id))
            }
            var targetPatches: [SnowballRenderPatch] = []
            for case let p as [String: Any] in row["patches"] as? [Any] ?? [] {
                guard let pid = p["id"] as? String, let local = SnowballARPlugin.vector(p["local"]) else { continue }
                let patch = SnowballRenderPatch(id: pid, local: local, radius: SnowballARPlugin.number(p["radius"]) ?? 0.065)
                targetPatches.append(patch)
                patches.append((id, patch))
            }
            targets.append(SnowballRenderTarget(id: id, center: center,
                                                radius: SnowballARPlugin.number(row["radius"]) ?? 0.34,
                                                height: SnowballARPlugin.number(row["height"]) ?? 1.6,
                                                patches: targetPatches))
        }
        var balls: [SnowballRenderBall] = []
        for case let row as [String: Any] in call.getArray("balls") ?? [] {
            guard let id = row["id"] as? String, let position = SnowballARPlugin.vector(row["position"]) else { continue }
            let velocity = SnowballARPlugin.vector(row["velocity"]) ?? SIMD3<Float>(0, 0, 0)
            balls.append(SnowballRenderBall(id: id, position: position, velocity: velocity,
                                            radius: SnowballARPlugin.number(row["radius"]) ?? 0.015,
                                            kind: (row["kind"] as? String) ?? "snow"))
        }
        snowQueue.async {
            // Aliases are exactly the ids the web layer merged into another
            // target this frame. Replacing (not accumulating) them means a local
            // target comes back if the merged target disappears.
            self.suppressed = Set(aliasPairs.map { $0.old })
            for pair in aliasPairs {
                self.aliases.alias(pair.old, to: pair.current)
                // Snow already announced under the old id must not be announced
                // again after the web layer renamed its patches.
                for patchID in Array(self.broadcastPatches) where patchID.hasPrefix(pair.old + "|") {
                    self.broadcastPatches.insert(pair.current + String(patchID.dropFirst(pair.old.count)))
                }
            }
            self.renderState.targets = Dictionary(targets.map { ($0.id, $0) }, uniquingKeysWith: { _, new in new })
            self.renderState.balls = Dictionary(balls.map { ($0.id, $0) }, uniquingKeysWith: { _, new in new })
            // Patches this phone scored are announced once; patches that arrived
            // from a peer are already on the other phone and are never echoed back.
            for entry in patches where !self.broadcastPatches.contains(entry.patch.id) && self.receivedPatches[entry.patch.id] == nil {
                self.broadcastPatches.insert(entry.patch.id)
                var wire = SnowballWire(kind: "snow")
                wire.id = entry.patch.id
                wire.targetId = self.aliases.resolve(entry.targetID)
                wire.local = [entry.patch.local.x, entry.patch.local.y, entry.patch.local.z]
                wire.radius = entry.patch.radius
                self.link?.broadcast(wire)
            }
        }
        call.resolve()
    }

    // A throw landed on a physical surface: pin the snow where the crosshair hit.
    // The splat gets a world anchor, so it stays on the wall, TV or floor for the
    // whole session and is shared with the other phone in the room.
    @objc func addSplat(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? UUID().uuidString
        let radius = Float(call.getDouble("radius") ?? 0.065)
        guard let point = SnowballARPlugin.vector(call.getArray("position")) else { call.resolve(); return }
        let normal = SnowballARPlugin.vector(call.getArray("normal")) ?? SIMD3<Float>(0, 1, 0)
        let splat = SnowballSplat(id: id, position: point, normal: normal, radius: radius, from: nil, createdAt: CACurrentMediaTime())
        snowQueue.async {
            self.install(splat, anchor: true)
        }
        call.resolve()
    }

    // Runs on `snowQueue`. `anchor` adds an ARKit world anchor for a splat that
    // was created here or received over the peer link; a splat discovered in the
    // frame's anchors (shared by ARKit collaboration) is already anchored.
    private func install(_ splat: SnowballSplat, anchor: Bool) {
        guard splats.records[splat.id] == nil else { return }
        let evicted = splats.add(splat)
        for victim in evicted { dropSplatAnchor(victim) }
        if anchor {
            let anchor = ARAnchor(name: SnowballSplatBook.anchorName(for: splat.id),
                                  transform: SnowballGeometry.surfaceTransform(position: splat.position, normal: splat.normal))
            splatAnchors[splat.id] = anchor
            let current = stateGeneration
            DispatchQueue.main.async { [weak self] in
                guard let self, self.generation == current else { return }
                self.arSession.add(anchor: anchor)
            }
        }
    }

    // Runs on `snowQueue`: the splat leaves the scene and its anchor is removed.
    private func dropSplatAnchor(_ id: String) {
        splats.remove(id)
        if let anchor = splatAnchors.removeValue(forKey: id) {
            DispatchQueue.main.async { [weak self] in self?.arSession.remove(anchor: anchor) }
        }
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.splatNodes[id]?.removeFromParentNode()
            self.splatNodes.removeValue(forKey: id)
        }
    }

    // MARK: - Frames

    private func trackingName(_ state: ARCamera.TrackingState) -> String {
        switch state {
        case .normal: return "normal"
        case .notAvailable: return "notAvailable"
        case .limited: return "limited"
        @unknown default: return "limited"
        }
    }

    // Prefer a stable foreground depth over a plane behind the object.
    // Phones without LiDAR use the centre raycast and an explicit estimate.
    private func currentAim(_ snap: SnowballSnapshot) -> [String: Any] {
        var plane: (point: SIMD3<Float>, normal: SIMD3<Float>)?
        if let view = arView,
           let query = view.raycastQuery(from: CGPoint(x: view.bounds.midX, y: view.bounds.midY),
                                         allowing: .estimatedPlane, alignment: .any),
           let hit = arSession.raycast(query).first {
            plane = (SnowballGeometry.worldPosition(hit.worldTransform), SnowballGeometry.axis(hit.worldTransform, 1))
        }
        let gap = plane.map { simd_distance($0.point, SnowballGeometry.worldPosition(snap.camera)) }
        let depth = Self.depthSample(snap.depth, box: CGRect(x: 0.5, y: 0.5, width: 0, height: 0))
        let choice = SnowballGeometry.aimSource(depth: depth, plane: gap)
        let aim: (point: SIMD3<Float>, normal: SIMD3<Float>)
        if choice == "surface", let plane { aim = plane }
        else { aim = SnowballGeometry.centreAim(camera: snap.camera, distance: choice == "depth" ? (depth ?? 3) : 3) }
        return ["point": [aim.point.x, aim.point.y, aim.point.z],
                "normal": [aim.normal.x, aim.normal.y, aim.normal.z], "source": choice]
    }

    private func emit(snapshot snap: SnowballSnapshot, anchors: [(String, SIMD3<Float>)], tracking: String, aim: [String: Any]) {
        guard running, snap.generation == generation else { return }
        var payload: [String: Any] = [
            "matrix": SnowballGeometry.flatten(SnowballGeometry.viewProjection(projection: snap.projection, camera: snap.camera)),
            "camera": SnowballGeometry.flatten(snap.camera),
            "width": Double(snap.viewport.width),
            "height": Double(snap.viewport.height),
            "tracking": tracking,
            "aim": aim
        ]
        let localHello = hello
        let localDistances = distances
        let peerRows = peers.map { ["userId": $0.userID, "name": $0.name] }
        snowQueue.sync {
            var targets: [[String: Any]] = []
            for t in localTargets.values where !suppressed.contains(t.id) && snap.time - t.updatedAt < 0.6 {
                targets.append(["id": t.id, "kind": t.kind,
                                "center": [t.center.x, t.center.y, t.center.z],
                                "radius": t.radius, "height": t.height, "confidence": t.confidence])
            }
            var shared: [[String: Any]] = []
            for r in remoteTargets.values where !suppressed.contains(r.id) && aliases.resolve(r.id) == r.id && snap.time - r.updatedAt < 1.2 {
                // No account is attached: the peer's camera found this person or
                // object, which says nothing about who it is. Linking happens in
                // the web layer from the participant's position, never from the
                // phone that happened to see it.
                shared.append(["id": r.id, "kind": r.kind,
                               "center": [r.center.x, r.center.y, r.center.z],
                               "radius": r.radius, "height": r.height])
            }
            var sharedPatches: [[String: Any]] = []
            for p in receivedPatches.values {
                sharedPatches.append(["id": p.id, "targetId": aliases.resolve(p.targetID),
                                      "local": [p.local.x, p.local.y, p.local.z], "radius": p.radius])
            }
            var participants: [[String: Any]] = []
            var bySession: [String: SnowballPeerInfo] = [:]
            for peer in peers { if let sid = peer.sessionID { bySession[sid] = peer } }
            for entry in anchors where entry.0 != localHello?.sessionID {
                guard let peer = bySession[entry.0] else { continue }
                var row: [String: Any] = ["id": peer.userID, "name": peer.name,
                                          "isLocal": false,
                                          "position": [entry.1.x, entry.1.y, entry.1.z]]
                do {
                    let userID = peer.userID
                    row["userId"] = userID
                    if let distance = localDistances[userID] { row["distance"] = distance }
                }
                participants.append(row)
            }
            // A connected phone without a participant anchor still gets listed, with
            // a ranging distance when NearbyInteraction has one.
            for peer in peers where (peer.sessionID ?? "") == "" || !anchors.contains(where: { $0.0 == peer.sessionID }) {
                var row: [String: Any] = ["id": peer.userID, "userId": peer.userID, "name": peer.name, "isLocal": false]
                if let distance = localDistances[peer.userID] { row["distance"] = distance }
                participants.append(row)
            }
            payload["targets"] = targets
            payload["shared"] = shared
            payload["sharedPatches"] = sharedPatches
            payload["participants"] = participants
        }
        payload["peers"] = peerRows
        notifyListeners("frame", data: payload)
    }

    // ARKit recycles its camera buffers; Vision runs asynchronously, so it gets a
    // private copy of the frame.
    private static func copyPixelBuffer(_ source: CVPixelBuffer) -> CVPixelBuffer? {
        let width = CVPixelBufferGetWidth(source)
        let height = CVPixelBufferGetHeight(source)
        let format = CVPixelBufferGetPixelFormatType(source)
        var created: CVPixelBuffer?
        let attributes: [CFString: Any] = [kCVPixelBufferIOSurfacePropertiesKey: [:]]
        guard CVPixelBufferCreate(kCFAllocatorDefault, width, height, format, attributes as CFDictionary, &created) == kCVReturnSuccess,
              let destination = created else { return nil }
        CVPixelBufferLockBaseAddress(source, .readOnly)
        CVPixelBufferLockBaseAddress(destination, [])
        defer {
            CVPixelBufferUnlockBaseAddress(destination, [])
            CVPixelBufferUnlockBaseAddress(source, .readOnly)
        }
        if CVPixelBufferIsPlanar(source) {
            for plane in 0..<CVPixelBufferGetPlaneCount(source) {
                guard let src = CVPixelBufferGetBaseAddressOfPlane(source, plane),
                      let dst = CVPixelBufferGetBaseAddressOfPlane(destination, plane) else { return nil }
                let srcPitch = CVPixelBufferGetBytesPerRowOfPlane(source, plane)
                let dstPitch = CVPixelBufferGetBytesPerRowOfPlane(destination, plane)
                let rows = min(CVPixelBufferGetHeightOfPlane(source, plane), CVPixelBufferGetHeightOfPlane(destination, plane))
                let bytes = min(srcPitch, dstPitch)
                for row in 0..<rows {
                    memcpy(dst + row * dstPitch, src + row * srcPitch, bytes)
                }
            }
        } else if let src = CVPixelBufferGetBaseAddress(source), let dst = CVPixelBufferGetBaseAddress(destination) {
            memcpy(dst, src, min(CVPixelBufferGetDataSize(source), CVPixelBufferGetDataSize(destination)))
        }
        return destination
    }
}

// MARK: - ARSessionDelegate

extension SnowballARPlugin: ARSessionDelegate {
    public func session(_ session: ARSession, didUpdate frame: ARFrame) {
        guard running, session === arSession else { return }
        let size = currentViewport()
        let snap = SnowballSnapshot(camera: simd_inverse(frame.camera.viewMatrix(for: .portrait)),
                                    sensor: frame.camera.transform,
                                    display: frame.displayTransform(for: .portrait, viewportSize: size),
                                    generation: generation,
                                    projection: frame.camera.projectionMatrix(for: .portrait, viewportSize: size, zNear: 0.001, zFar: 100),
                                    viewport: size, time: CACurrentMediaTime(),
                                    depth: frame.smoothedSceneDepth?.depthMap ?? frame.sceneDepth?.depthMap)
        snapshotLock.lock()
        snapshot = snap
        snapshotLock.unlock()
        let now = snap.time
        if case .normal = frame.camera.trackingState, now - lastVisionAt >= 0.11, visionSlot.wait(timeout: .now()) == .success {
            lastVisionAt = now
            if let copied = SnowballARPlugin.copyPixelBuffer(frame.capturedImage) {
                visionQueue.async {
                    defer { self.visionSlot.signal() }
                    if self.visionGeneration != snap.generation {
                        self.sequence = VNSequenceRequestHandler()
                        self.visionGeneration = snap.generation
                    }
                    self.processVision(copied, snap)
                }
            } else { visionSlot.signal() }
        }
        if now - lastEmitAt >= 0.066 {
            lastEmitAt = now
            let anchors: [(String, SIMD3<Float>)] = frame.anchors.compactMap { anchor in
                guard let participant = anchor as? ARParticipantAnchor, let sessionID = participant.sessionIdentifier else { return nil }
                return (sessionID.uuidString, SnowballGeometry.worldPosition(participant.transform))
            }
            // ARKit anchors are authoritative for where surface snow is: when the
            // world map relocalises, the splat moves with the physical surface.
            let splatAnchors: [(id: String, anchor: ARAnchor)] = frame.anchors.compactMap { anchor in
                guard let id = SnowballSplatBook.id(fromAnchorName: anchor.name) else { return nil }
                return (id, anchor)
            }
            let tracking = trackingName(frame.camera.trackingState)
            DispatchQueue.main.async {
                guard self.generation == snap.generation else { return }
                let aim = self.currentAim(snap)
                self.emit(snapshot: snap, anchors: anchors, tracking: tracking, aim: aim)
            }
            snowQueue.async {
                self.refreshSplatAnchors(splatAnchors, now: now)
                self.expireParked(now: now)
                self.rebroadcastTargets(now: now)
            }
        }
    }

    public func session(_ session: ARSession, didOutputCollaborationData data: ARSession.CollaborationData) {
        guard running, session === arSession else { return }
        link?.broadcastCollaboration(data)
    }

    public func sessionWasInterrupted(_ session: ARSession) {
        guard running, session === arSession else { return }
        notifyStatus(["interrupted": true])
    }

    public func sessionInterruptionEnded(_ session: ARSession) {
        guard running, session === arSession else { return }
        notifyStatus(["interrupted": false])
    }

    public func session(_ session: ARSession, didFailWithError error: Error) {
        guard running, session === arSession else { return }
        var status: [String: Any] = ["error": error.localizedDescription]
        if let arError = error as? ARError, arError.code == .cameraUnauthorized {
            status["permission"] = "denied"
            status["camera"] = "denied"
        }
        notifyStatus(status)
    }
}

// MARK: - Vision person detection and tracking

extension SnowballARPlugin {
    private func currentSnapshot() -> SnowballSnapshot? {
        snapshotLock.lock()
        defer { snapshotLock.unlock() }
        return snapshot
    }

    // ARKit scene depth (LiDAR) at a Vision box in the same frame. The depth map
    // keeps the sensor's landscape layout while the Vision box is in the portrait
    // frame; values are metres along the camera's optical axis. A 3x3 median
    // rejects single-pixel holes at object edges.
    private static func depthSample(_ buffer: CVPixelBuffer?, box: CGRect) -> Float? {
        guard let buffer = buffer, CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_DepthFloat32 else { return nil }
        let width = CVPixelBufferGetWidth(buffer), height = CVPixelBufferGetHeight(buffer)
        guard let pixel = SnowballGeometry.depthPixel(for: box, width: width, height: height) else { return nil }
        CVPixelBufferLockBaseAddress(buffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(buffer) else { return nil }
        let stride = CVPixelBufferGetBytesPerRow(buffer)
        var values: [Float] = []
        for dy in -1...1 {
            for dx in -1...1 {
                let x = pixel.x + dx, y = pixel.y + dy
                guard x >= 0, x < width, y >= 0, y < height else { continue }
                let value = base.advanced(by: y * stride + x * MemoryLayout<Float32>.size).assumingMemoryBound(to: Float32.self).pointee
                if value.isFinite && value > 0.05 { values.append(value) }
            }
        }
        guard values.count >= 5 else { return nil }
        values.sort()
        let median = values[values.count / 2]
        guard values.filter({ abs($0 - median) < max(0.08, median * 0.05) }).count >= 5 else { return nil }
        return median
    }

    private func makeDetection(box: CGRect, kind: String, confidence: Float, snap: SnowballSnapshot) -> SnowballDetection? {
        let depth = SnowballARPlugin.depthSample(snap.depth, box: box)
        guard let world = SnowballGeometry.personWorldPoint(box: SnowballGeometry.viewportBox(box, display: snap.display), size: snap.viewport,
                                                            camera: snap.camera, projection: snap.projection,
                                                            measuredDepth: depth) else { return nil }
        return SnowballDetection(box: box, center: world.center, kind: kind, confidence: confidence)
    }

    // Vision is kept for one thing only: people. Real mode no longer detects or
    // selects objects, so a throw can land on any surface under the crosshair
    // without waiting for Vision to recognise anything.
    fileprivate func processVision(_ buffer: CVPixelBuffer, _ snap: SnowballSnapshot) {
        let humans = VNDetectHumanRectanglesRequest()
        humans.upperBodyOnly = false
        // `tracking` is only mutated on `snowQueue`, so read it there too.
        let following = snowQueue.sync { tracking }
        var requests: [VNRequest] = following.map { entry -> VNRequest in
            entry.request.isLastFrame = false
            return entry.request
        }
        requests.append(humans)
        do {
            try sequence.perform(requests, on: buffer, orientation: .right)
        } catch {
            return
        }
        var detections: [SnowballDetection] = []
        var surviving: [(track: String, request: VNTrackObjectRequest)] = []
        var followed: [CGRect] = []
        // A tracking request carries its own optical-flow state between frames. When
        // it loses the person its track is dropped, and the identity tracker above
        // expires the target after `maxAge`.
        for entry in following {
            guard let observation = (entry.request.results as? [VNDetectedObjectObservation])?.first,
                  observation.confidence >= 0.25 else { continue }
            entry.request.inputObservation = observation
            surviving.append(entry)
            followed.append(observation.boundingBox)
            if let detection = makeDetection(box: observation.boundingBox, kind: "person", confidence: observation.confidence, snap: snap) {
                detections.append(detection)
            }
        }
        for observation in humans.results ?? [] where observation.confidence >= 0.35 {
            let box = observation.boundingBox
            if followed.contains(where: { SnowballTracker.iou($0, box) > 0.35 }) { continue }
            if let detection = makeDetection(box: box, kind: "person", confidence: observation.confidence, snap: snap) {
                detections.append(detection)
            }
        }
        snowQueue.async {
            guard self.stateGeneration == snap.generation, CACurrentMediaTime() - snap.time < 0.5 else { return }
            let update = self.tracker.update(detections, at: snap.time)
            self.tracking = surviving
            self.apply(update, now: snap.time)
        }
    }

    private func apply(_ update: SnowballTracker.Update, now: TimeInterval) {
        for track in update.appeared {
            let id: String
            if let known = trackTarget[track.id] {
                id = known
            } else if let revived = reidentifier.claim(kind: track.kind, center: track.center, at: now) {
                // The same person came back after a short tracking loss: keep
                // their id so the snow already on them moves with them.
                id = revived
                trackTarget[track.id] = id
            } else {
                id = UUID().uuidString
                trackTarget[track.id] = id
            }
            let target = SnowballLocalTarget(id: id, trackID: track.id, kind: track.kind,
                                             center: track.center, radius: 0.34, height: 1.6,
                                             confidence: track.confidence,
                                             updatedAt: now, broadcastAt: localTargets[id]?.broadcastAt ?? 0)
            localTargets[id] = target
            broadcast(target, now: now)
            if !tracking.contains(where: { $0.track == track.id }) {
                let request = VNTrackObjectRequest(detectedObjectObservation: VNDetectedObjectObservation(boundingBox: track.box))
                request.isLastFrame = false
                tracking.append((track.id, request))
            }
        }
        for track in update.tracks where track.lastSeen == now {
            guard let id = trackTarget[track.id], var target = localTargets[id] else { continue }
            target.center = track.center
            target.confidence = track.confidence
            target.updatedAt = now
            localTargets[id] = target
            broadcast(target, now: now)
        }
        for trackID in update.lost {
            guard let id = trackTarget.removeValue(forKey: trackID) else { continue }
            tracking.removeAll { $0.track == trackID }
            guard let target = localTargets[id] else { continue }
            // Park the target instead of deleting it straight away: a person who
            // steps behind a chair for a moment gets their snow back.
            reidentifier.park(id: id, kind: target.kind, center: target.center, at: now)
        }
    }

    // Runs on `snowQueue`. ARKit anchors are authoritative for where a surface
    // splat is: when the world map relocalises the snow moves with the surface.
    // Anchors shared by the peer's session arrive here as well, so snow on a wall
    // survives even if the peer's splat message was lost.
    private func refreshSplatAnchors(_ found: [(id: String, anchor: ARAnchor)], now: TimeInterval) {
        for entry in found {
            let position = SnowballGeometry.worldPosition(entry.anchor.transform)
            let normal = SnowballGeometry.axis(entry.anchor.transform, 1)
            if splats.records[entry.id] != nil {
                splats.move(entry.id, position: position, normal: normal)
            } else {
                splatAnchors[entry.id] = entry.anchor
                install(SnowballSplat(id: entry.id, position: position, normal: normal, radius: 0.065, from: nil, createdAt: now), anchor: false)
            }
        }
    }

    // Runs on `snowQueue`: parked people who were not seen again after the grace
    // period leave the scene and tell the other phones.
    private func expireParked(now: TimeInterval) {
        for id in reidentifier.expire(at: now) {
            guard localTargets.removeValue(forKey: id) != nil else { continue }
            guard !suppressed.contains(id) else { continue }
            var wire = SnowballWire(kind: "remove")
            wire.id = id
            link?.broadcast(wire)
        }
    }

    // Re-announce currently visible people for late joiners. Surface anchors
    // travel only through ARKit collaboration, never a second manual anchor.
    private func rebroadcastTargets(now: TimeInterval) {
        guard link != nil, now - lastRebroadcastAt >= 1 else { return }
        lastRebroadcastAt = now
        for target in Array(localTargets.values) where now - target.updatedAt < 0.6 {
            broadcast(target, now: now)
        }
    }

    // Target poses go to the other phones a few times a second. Ids that lost the
    // merge in JavaScript (`suppressed`) are never announced again.
    private func broadcast(_ target: SnowballLocalTarget, now: TimeInterval) {
        guard let link = link, !suppressed.contains(target.id) else { return }
        guard now - target.broadcastAt >= 0.25 else { return }
        var wire = SnowballWire(kind: "target")
        wire.id = target.id
        wire.object = target.kind
        guard let snap = currentSnapshot(), snap.generation == stateGeneration else { return }
        let relative = SnowballGeometry.transformPoint(simd_inverse(snap.sensor), target.center)
        wire.position = [relative.x, relative.y, relative.z]
        wire.radius = target.radius
        wire.height = target.height
        link.broadcast(wire)
        localTargets[target.id]?.broadcastAt = now
    }
}

// MARK: - SceneKit rendering

extension SnowballARPlugin: ARSCNViewDelegate {
    // Every frame advances the balls that are already flying, and every 50 ms
    // picks up the scene description JavaScript synced. Reading the state on
    // `snowQueue` asynchronously keeps the SceneKit render thread free.
    public func renderer(_ renderer: SCNSceneRenderer, updateAtTime time: TimeInterval) {
        DispatchQueue.main.async { [weak self, weak renderer] in
            guard let self, renderer === self.arView else { return }
            self.advanceBalls()
        }
        let now = CACurrentMediaTime()
        if now - lastRenderAt < 0.05 { return }
        lastRenderAt = now
        snowQueue.async { [weak self] in
            guard let self = self else { return }
            let state = self.renderState
            let splatRows = self.splats.all()
            DispatchQueue.main.async { [weak renderer] in
                guard renderer === self.arView else { return }
                self.render(state: state)
                self.render(splats: splatRows)
            }
        }
    }

    // Surface snow: a flattened snow blob lying on the surface each splat hit,
    // posed by the splat's ARKit anchor transform (y axis = surface normal).
    private func render(splats rows: [SnowballSplat]) {
        guard running, let view = arView else { return }
        let root = view.scene.rootNode
        var live = Set<String>()
        for splat in rows {
            live.insert(splat.id)
            let node: SCNNode
            if let existing = splatNodes[splat.id] {
                node = existing
            } else {
                node = SCNNode()
                node.name = "splat:" + splat.id
                // The anchor name carries the tier to other phones as well.
                let gold = splat.id.hasPrefix("splat-perfect-")
                let blob = gold || splat.id.hasPrefix("splat-ice-")
                    ? crystal(radius: splat.radius, gold: gold)
                    : makeSnowNode(radius: splat.radius, name: "blob")
                blob.simdScale = SIMD3<Float>(1, 0.45, 1)
                blob.simdPosition = SIMD3<Float>(0, splat.radius * 0.2, 0)
                node.addChildNode(blob)
                splatNodes[splat.id] = node
                root.addChildNode(node)
            }
            node.simdTransform = SnowballGeometry.surfaceTransform(position: splat.position, normal: splat.normal)
        }
        for id in Array(splatNodes.keys) where !live.contains(id) {
            splatNodes[id]?.removeFromParentNode()
            splatNodes.removeValue(forKey: id)
        }
    }

    // Between sync frames the ball keeps its synced velocity, so flight reads as
    // one smooth throw instead of 20 Hz jumps.
    private func advanceBalls() {
        guard running else { return }
        let now = CACurrentMediaTime()
        for (id, motion) in ballMotion {
            guard let node = ballNodes[id] else { continue }
            let dt = Float(max(0, min(0.25, now - motion.at)))
            node.simdPosition = motion.position + motion.velocity * dt
        }
    }

    private func render(state: SnowballRenderState) {
        guard running, let view = arView else { return }
        let now = CACurrentMediaTime()
        let root = view.scene.rootNode
        var liveTargets = Set<String>()
        for target in state.targets.values {
            liveTargets.insert(target.id)
            let node: SCNNode
            if let existing = nodes[target.id] {
                node = existing
            } else {
                node = SCNNode()
                node.name = "target:" + target.id
                nodes[target.id] = node
                root.addChildNode(node)
            }
            node.simdPosition = target.center
            // The capsule tracks the collision capsule the web layer tests against,
            // so a ball that visibly clips a person is a hit and one that passes
            // beside them is not.
            let size = nodeSizes[target.id]
            if size?.radius != target.radius || size?.height != target.height {
                nodeSizes[target.id] = SnowballNodeSize(radius: target.radius, height: target.height)
                node.geometry = makeTargetGeometry(radius: target.radius, height: target.height)
            } else if node.geometry == nil {
                node.geometry = makeTargetGeometry(radius: target.radius, height: target.height)
            }
            syncPatches(of: node, patches: target.patches)
        }
        for id in Array(nodes.keys) where !liveTargets.contains(id) {
            nodes[id]?.removeFromParentNode()
            nodes.removeValue(forKey: id)
            nodeSizes.removeValue(forKey: id)
        }
        var liveBalls = Set<String>()
        for ball in state.balls.values {
            liveBalls.insert(ball.id)
            let node: SCNNode
            if let existing = ballNodes[ball.id] {
                node = existing
            } else {
                node = makeBallNode(ball)
                ballNodes[ball.id] = node
                root.addChildNode(node)
            }
            node.simdPosition = ball.position
            ballMotion[ball.id] = SnowballBallMotion(position: ball.position, velocity: ball.velocity, at: now)
        }
        for id in Array(ballNodes.keys) where !liveBalls.contains(id) {
            ballNodes[id]?.removeFromParentNode()
            ballNodes.removeValue(forKey: id)
            ballMotion.removeValue(forKey: id)
        }
    }

    // Snow patches arrive in target-local metres, so they ride along with the
    // target node as children. A new patch pops in so the impact is visible.
    private func syncPatches(of node: SCNNode, patches: [SnowballRenderPatch]) {
        var existing: [String: SCNNode] = [:]
        for child in node.childNodes {
            if let name = child.name, name.hasPrefix("patch:") {
                existing[String(name.dropFirst(6))] = child
            }
        }
        var keep = Set<String>()
        for patch in patches {
            keep.insert(patch.id)
            let child: SCNNode
            if let found = existing[patch.id] {
                child = found
            } else {
                child = makeSnowNode(radius: patch.radius, name: "patch:" + patch.id)
                child.simdScale = SIMD3<Float>(0.3, 0.3, 0.3)
                child.runAction(.scale(to: 1, duration: 0.18))
                node.addChildNode(child)
            }
            child.simdPosition = patch.local
        }
        for (id, child) in existing where !keep.contains(id) {
            child.removeFromParentNode()
        }
    }

    private func snowMaterial(opacity: CGFloat, tint: UIColor = UIColor(white: 0.97, alpha: 1),
                              glow: UIColor = UIColor(white: 0.45, alpha: 1)) -> SCNMaterial {
        let material = SCNMaterial()
        material.diffuse.contents = tint
        material.emission.contents = glow
        material.lightingModel = .constant
        material.transparency = opacity
        material.isDoubleSided = true
        return material
    }

    private func makeTargetGeometry(radius: Float, height: Float) -> SCNGeometry {
        let r = CGFloat(max(radius, 0.08))
        // Same capsule the throw is tested against in snowballReal.js (segment
        // `height` long plus a radius at each end), so a ball that visibly clips
        // the capsule is a hit and one that passes over is not.
        let geometry = SCNCapsule(capRadius: r, height: max(CGFloat(height), 0.1) + r * 2)
        geometry.materials = [snowMaterial(opacity: 0.18)]
        return geometry
    }

    private func makeSnowNode(radius: Float, name: String) -> SCNNode {
        let node = SCNNode()
        node.name = name
        let geometry = SCNSphere(radius: CGFloat(max(radius, 0.02)))
        geometry.segmentCount = 10
        geometry.materials = [snowMaterial(opacity: 0.85)]
        node.geometry = geometry
        return node
    }

    // Alternating facets stay legible against the camera image even without
    // scene lighting. Additive emission would clip saturated highlights to white.
    private func crystal(radius: Float, gold: Bool) -> SCNNode {
        let colors: [UInt32] = gold
            ? [0xC34A00, 0xFF9700, 0xFFE444, 0xFFF7B8]
            : [0x0039AD, 0x0079F5, 0x00DDFF, 0xB8FAFF]
        var vertices = [SCNVector3(0, radius, 0), SCNVector3(0, -radius, 0)]
        var faces = Array(repeating: [Int32](), count: colors.count)
        for i in 0..<8 {
            let angle = Float(i) * .pi / 4
            vertices.append(SCNVector3(radius * cos(angle), 0, radius * sin(angle)))
            let a = Int32(i + 2), b = Int32((i + 1) % 8 + 2)
            faces[[1,3,2,0,1,2,3,0][i]] += [0,b,a]
            faces[[0,2,1,3,0,1,2,1][i]] += [1,a,b]
        }
        let geometry = SCNGeometry(sources: [SCNGeometrySource(vertices: vertices)],
                                   elements: faces.map { SCNGeometryElement(indices: $0, primitiveType: .triangles) })
        geometry.materials = colors.map { rgb in
            let tint = UIColor(red: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                               blue: CGFloat(rgb & 255) / 255, alpha: 1)
            return snowMaterial(opacity: 1, tint: tint, glow: .black)
        }
        return SCNNode(geometry: geometry)
    }

    private func makeBallNode(_ ball: SnowballRenderBall) -> SCNNode {
        let node: SCNNode
        if ball.kind == "ice" || ball.kind == "perfect" {
            node = crystal(radius: ball.radius, gold: ball.kind == "perfect")
            node.eulerAngles.x = 0.32
            if !UIAccessibility.isReduceMotionEnabled {
                node.runAction(.repeatForever(.rotateBy(x: 1.8, y: 3.2, z: 0.6, duration: 0.55)))
            }
        } else {
            let geometry = SCNSphere(radius: CGFloat(ball.radius))
            geometry.segmentCount = 16
            geometry.materials = [snowMaterial(opacity: 1, tint: .white, glow: .black)]
            node = SCNNode(geometry: geometry)
        }
        node.name = "ball:" + ball.id
        return node
    }
}
