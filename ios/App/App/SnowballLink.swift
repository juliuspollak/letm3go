import Foundation
import ARKit
import CryptoKit
import MultipeerConnectivity
import NearbyInteraction

// Discovery exposes only a digest of the private room UUID. A fresh challenge
// proves possession of each account's registered signing key before gameplay.
struct SnowballPeerInfo: Equatable {
    var peer: MCPeerID
    var userID: String
    var name: String
    var sessionID: String?
    var ticket: String?
}

// One shape for every play message; `kind` says which fields matter. Codable
// keeps malformed peers harmless: a message that does not decode is dropped.
struct SnowballWire: Codable {
    var kind: String            // "target" | "remove" | "snow" | "hit" | "hitAck" | "token"
    var id: String?             // target id, splat id, or the hit player's user id
    var targetId: String?
    var object: String?         // "person", or the snowball kind on a hit
    var position: [Float]?      // sensor-relative metres
    var local: [Float]?         // target-local metres (snow patches)
    var radius: Float?
    var height: Float?
    var index: Int?
    var token: String?          // base64 NearbyInteraction discovery token
    var hitId: String?          // one id per accepted hit, so a retry is not shown twice

    init(kind: String) { self.kind = kind }
}

final class SnowballLink: NSObject {
    static let serviceType = "letm3go-snw"

    private(set) var room: String
    private(set) var hello: SnowballHello
    private(set) var roster: [String]
    private(set) var peers: [SnowballPeerInfo] = []
    private let me: MCPeerID
    private let session: MCSession
    private let advertiser: MCNearbyServiceAdvertiser
    private let browser: MCNearbyServiceBrowser
    private var admitted = Set<MCPeerID>()
    private var identities: [MCPeerID: SnowballHello] = [:]
    private var ranging: [MCPeerID: NISession] = [:]
    private var running = false
    private let identity: Curve25519.Signing.PrivateKey
    private let keys: [String: Data]
    private let ticket: String
    private let tag: String
    private var nextHandshake = [MCPeerID:TimeInterval]()
    private var challenges = [MCPeerID:String]()
    private var tickets = [MCPeerID:String]()
    // Accepted hits are announced to the player's phone until it acknowledges
    // them, and incoming announcements are remembered by id, so a hit vibrates
    // exactly once even if the link drops in between.
    private var hits = SnowballHitLedger()
    private var retryTimer: Timer?
    private var discovered = Set<MCPeerID>()
    private var retryAt = [MCPeerID:TimeInterval]()
    private func reconnect() {
        guard running else { return }
        let now = CACurrentMediaTime()
        for peer in discovered where !session.connectedPeers.contains(peer) && (retryAt[peer] ?? 0) <= now {
            retryAt[peer] = now + 6
            browser.invitePeer(peer, to: session, withContext: Data(room.utf8), timeout: 5)
        }
        // The other phone may send its ticket before we have verified its proof.
        for peer in session.connectedPeers where (nextHandshake[peer] ?? 0) <= now {
            if !admitted.contains(peer) {
                challenge(peer)
            } else if tickets[peer] == nil {
                nextHandshake[peer] = now + 2
                send(SnowballWire(kind: "ticketRequest"), to: peer, mode: .reliable)
            }
        }
    }

    // Callbacks are called on the main queue.
    var onPeers: (([SnowballPeerInfo]) -> Void)?
    var onTarget: ((SnowballWire, SnowballPeerInfo) -> Void)?
    var onRemove: ((String) -> Void)?
    var onSnow: ((SnowballWire, SnowballPeerInfo) -> Void)?
    // A peer says this phone's player was hit: `wire.object` is the snowball kind.
    var onHit: ((SnowballPeerInfo, SnowballWire) -> Void)?
    var onCollaboration: ((ARSession.CollaborationData) -> Void)?
    var onDistance: ((SnowballPeerInfo, Float?) -> Void)?

    init(room: String, hello: SnowballHello, roster: [String], keys: [String:Data], identity: Curve25519.Signing.PrivateKey, ticket: String) {
        self.keys = keys
        self.identity = identity
        self.ticket = ticket
        self.tag = Data(SHA256.hash(data: Data(room.utf8))).base64EncodedString()
        self.room = room
        self.hello = hello
        self.roster = roster
        // Display names only need to be unique per session; the account is in the hello.
        self.me = MCPeerID(displayName: "snow-" + UUID().uuidString.prefix(8))
        self.session = MCSession(peer: me, securityIdentity: nil, encryptionPreference: .required)
        self.advertiser = MCNearbyServiceAdvertiser(peer: me, discoveryInfo: ["game": tag], serviceType: SnowballLink.serviceType)
        self.browser = MCNearbyServiceBrowser(peer: me, serviceType: SnowballLink.serviceType)
        super.init()
        session.delegate = self
        advertiser.delegate = self
        browser.delegate = self
    }
    func start() {
        guard !running else { return }
        running = true
        advertiser.startAdvertisingPeer()
        browser.startBrowsingForPeers()
        retryTimer?.invalidate()
        retryTimer = Timer.scheduledTimer(withTimeInterval: hits.retryInterval, repeats: true) { [weak self] _ in
            self?.reconnect()
            self?.flushPendingHits()
        }
        if let timer = retryTimer { RunLoop.main.add(timer, forMode: .common) }
    }

    func stop() {
        running = false
        retryTimer?.invalidate()
        retryTimer = nil
        advertiser.stopAdvertisingPeer()
        browser.stopBrowsingForPeers()
        for (_, ni) in ranging { ni.invalidate() }
        ranging.removeAll()
        session.disconnect()
        admitted.removeAll()
        identities.removeAll()
        discovered.removeAll()
        retryAt.removeAll()
        nextHandshake.removeAll()
        challenges.removeAll()
        tickets.removeAll()
        hits.reset()
        peers = []
        onPeers?([])
    }

    // MARK: hit alerts

    // Queues the alert for one accepted hit and tries to deliver it now. Main queue.
    func notifyHit(userID: String, kind: String, hitId: String) {
        hits.queue(hitId: hitId, userID: userID, kind: kind, at: CACurrentMediaTime())
        flushPendingHits()
    }

    // Resends unanswered alerts; a hit created while the phones were disconnected
    // goes out as soon as the other phone is back in the room.
    private func flushPendingHits() {
        guard running else { return }
        let now = CACurrentMediaTime()
        for hit in hits.due(at: now) {
            guard let peer = peers.first(where: { $0.userID == hit.userID })?.peer,
                  admitted.contains(peer), session.connectedPeers.contains(peer) else { continue }
            var wire = SnowballWire(kind: "hit")
            wire.id = hit.userID
            wire.object = hit.kind
            wire.hitId = hit.hitId
            send(wire, to: peer, mode: .reliable)
            hits.markSent(hit.hitId, at: now)
        }
    }

    private func acknowledge(_ hitId: String, to peer: MCPeerID) {
        var wire = SnowballWire(kind: "hitAck")
        wire.hitId = hitId
        wire.id = hello.userID
        send(wire, to: peer, mode: .reliable)
    }

    // MARK: sending

    func broadcast(_ wire: SnowballWire) {
        if !Thread.isMainThread {
            DispatchQueue.main.async { [weak self] in self?.broadcast(wire) }
            return
        }
        guard running else { return }
        guard let data = try? JSONEncoder().encode(wire) else { return }
        let targets = session.connectedPeers.filter { admitted.contains($0) }
        guard !targets.isEmpty else { return }
        try? session.send(data, toPeers: targets, with: .reliable)
    }

    func broadcastCollaboration(_ data: ARSession.CollaborationData) {
        let targets = session.connectedPeers.filter { admitted.contains($0) }
        guard !targets.isEmpty else { return }
        guard let payload = try? NSKeyedArchiver.archivedData(withRootObject: data, requiringSecureCoding: true) else { return }
        try? session.send(payload, toPeers: targets, with: data.priority == .critical ? .reliable : .unreliable)
    }

    private func send(_ wire: SnowballWire, to peer: MCPeerID, mode: MCSessionSendDataMode) {
        guard let data = try? JSONEncoder().encode(wire) else { return }
        try? session.send(data, toPeers: [peer], with: mode)
    }

    private func challenge(_ peer: MCPeerID) {
        nextHandshake[peer] = CACurrentMediaTime() + 2
        let nonce = challenges[peer] ?? UUID().uuidString
        challenges[peer] = nonce
        var request = SnowballWire(kind: "challenge")
        request.id = nonce
        send(request, to: peer, mode: .reliable)
    }

    private func sendAccess(to peer: MCPeerID) {
        var access = SnowballWire(kind: "ticket")
        access.token = ticket
        send(access, to: peer, mode: .reliable)
        sendRangingToken(to: peer)
    }

    private func refreshPeers() {
        let list = session.connectedPeers.compactMap { peer -> SnowballPeerInfo? in
            guard admitted.contains(peer), let hello = identities[peer] else { return nil }
            return SnowballPeerInfo(peer: peer, userID: hello.userID, name: hello.name, sessionID: hello.sessionID, ticket: tickets[peer])
        }
        peers = list
        onPeers?(list)
    }

    // MARK: ranging

    private func startRanging(with peer: MCPeerID, token: Data) {
        if #available(iOS 16.0, *) {
            guard NISession.isSupported else { return }
            guard let remote = try? NSKeyedUnarchiver.unarchivedObject(ofClass: NIDiscoveryToken.self, from: token) else { return }
            let ni = ranging[peer] ?? NISession()
            ni.delegate = self
            ranging[peer] = ni
            ni.run(NINearbyPeerConfiguration(peerToken: remote))
        }
    }

    private func sendRangingToken(to peer: MCPeerID) {
        if #available(iOS 16.0, *) {
            guard NISession.isSupported else { return }
            let ni = ranging[peer] ?? NISession()
            ni.delegate = self
            ranging[peer] = ni
            let local: NIDiscoveryToken? = ni.discoveryToken
            guard let token = local,
                  let data = try? NSKeyedArchiver.archivedData(withRootObject: token, requiringSecureCoding: true) else { return }
            var wire = SnowballWire(kind: "token")
            wire.token = data.base64EncodedString()
            send(wire, to: peer, mode: .reliable)
        }
    }

    private func peerInfo(for peer: MCPeerID) -> SnowballPeerInfo? {
        peers.first { $0.peer == peer }
    }

    private func handle(_ wire: SnowballWire, from peer: MCPeerID) {
        if wire.kind == "challenge", let nonce = wire.id, UUID(uuidString: nonce) != nil {
            var proof = hello
            proof.signature = try? identity.signature(for: SnowballPeerGate.message(hello, challenge: nonce))
            try? session.send(SnowballPeerGate.encode(proof), toPeers: [peer], with: .reliable)
            return
        }
        guard admitted.contains(peer) else { return }
        switch wire.kind {
        case "ticketRequest":
            sendAccess(to: peer)
        case "ticket":
            guard let value = wire.token, UUID(uuidString: value) != nil else { return }
            tickets[peer] = value
            refreshPeers()
        case "token":
            if let encoded = wire.token, let data = Data(base64Encoded: encoded) {
                startRanging(with: peer, token: data)
            }
        case "target":
            if let info = peerInfo(for: peer) { onTarget?(wire, info) }
        case "snow":
            if let info = peerInfo(for: peer) { onSnow?(wire, info) }
        case "hit":
            // Only an alert addressed to this phone's account is delivered, and a
            // retried alert with an id already seen is acknowledged but not shown
            // again: one accepted hit, one vibration.
            guard let id = wire.id, id == hello.userID, let info = peerInfo(for: peer) else { return }
            let fresh = hits.receive(wire.hitId)
            if let hitId = wire.hitId, !hitId.isEmpty { acknowledge(hitId, to: peer) }
            if fresh { onHit?(info, wire) }
        case "hitAck":
            if let hitId = wire.hitId, let info = peerInfo(for: peer) { hits.ack(hitId, from: info.userID) }
        case "remove":
            if let id = wire.id { onRemove?(id) }
        default:
            break
        }
    }
}

// MARK: - MCSessionDelegate

extension SnowballLink: MCSessionDelegate {
    func session(_ session: MCSession, peer peerID: MCPeerID, didChange state: MCSessionState) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, self.running else { return }
            switch state {
            case .connected:
                self.challenge(peerID)
            case .notConnected:
                self.challenges[peerID] = nil
                self.nextHandshake[peerID] = nil
                self.tickets[peerID] = nil
                self.admitted.remove(peerID)
                self.identities.removeValue(forKey: peerID)
                self.ranging[peerID]?.invalidate()
                self.ranging.removeValue(forKey: peerID)
                self.refreshPeers()
            default:
                break
            }
        }
    }

    func session(_ session: MCSession, didReceive data: Data, fromPeer peerID: MCPeerID) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, self.running else { return }
            if let hello = SnowballPeerGate.hello(from: data) {
                guard hello.userID != self.hello.userID,
                      SnowballPeerGate.admits(hello, room: self.room, roster: self.roster),
                      let nonce = self.challenges[peerID], let key = self.keys[hello.userID],
                      SnowballPeerGate.verify(hello, challenge: nonce, key: key) else { return }
                self.challenges[peerID] = nil
                self.admitted.insert(peerID)
                self.identities[peerID] = hello
                self.sendAccess(to: peerID)
                self.refreshPeers()
                return
            }
            if let wire = try? JSONDecoder().decode(SnowballWire.self, from: data) {
                self.handle(wire, from: peerID)
                return
            }
            guard self.admitted.contains(peerID) else { return }
            // ARKit collaboration data (not JSON, not a hello).
            if #available(iOS 13.4, *) {
                if let collaboration = try? NSKeyedUnarchiver.unarchivedObject(ofClass: ARSession.CollaborationData.self, from: data) {
                    self.onCollaboration?(collaboration)
                }
            }
        }
    }

    func session(_ session: MCSession, didReceive stream: InputStream, withName streamName: String, fromPeer peerID: MCPeerID) {
        stream.close()
    }

    func session(_ session: MCSession, didStartReceivingResourceWithName resourceName: String, fromPeer peerID: MCPeerID, with progress: Progress) {}

    func session(_ session: MCSession, didFinishReceivingResourceWithName resourceName: String, fromPeer peerID: MCPeerID, at localURL: URL?, withError error: Error?) {}
}

// MARK: - Advertiser / browser delegates

extension SnowballLink: MCNearbyServiceAdvertiserDelegate {
    func advertiser(_ advertiser: MCNearbyServiceAdvertiser, didReceiveInvitationFromPeer peerID: MCPeerID, withContext context: Data?, invitationHandler: @escaping (Bool, MCSession?) -> Void) {
        DispatchQueue.main.async {
            let ok = self.running && context == Data(self.room.utf8)
            invitationHandler(ok, ok ? self.session : nil)
        }
    }
}

extension SnowballLink: MCNearbyServiceBrowserDelegate {
    func browser(_ browser: MCNearbyServiceBrowser, foundPeer peerID: MCPeerID, withDiscoveryInfo info: [String: String]?) {
        DispatchQueue.main.async {
            guard self.running, info?["game"] == self.tag,
                  self.me.displayName < peerID.displayName else { return }
            self.discovered.insert(peerID)
            self.reconnect()
        }
    }

    func browser(_ browser: MCNearbyServiceBrowser, lostPeer peerID: MCPeerID) {
        DispatchQueue.main.async {
            self.discovered.remove(peerID)
            self.retryAt[peerID] = nil
        }
    }
}

// MARK: - NearbyInteraction

extension SnowballLink: NISessionDelegate {
    func session(_ session: NISession, didUpdate nearbyObjects: [NINearbyObject]) {
        let distance = nearbyObjects.first?.distance
        DispatchQueue.main.async { [weak self] in
            guard let self, let peer = self.ranging.first(where: { $0.value === session })?.key, let info = self.peerInfo(for: peer) else { return }
            self.onDistance?(info, distance)
        }
    }

    func session(_ session: NISession, didRemove nearbyObjects: [NINearbyObject], reason: NINearbyObject.RemovalReason) {}

    func session(_ session: NISession, didInvalidateWith error: Error) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let peer = self.ranging.first(where: { $0.value === session })?.key else { return }
            self.ranging.removeValue(forKey: peer)
        }
    }
}
