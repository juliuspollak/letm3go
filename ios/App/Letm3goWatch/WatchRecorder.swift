import Foundation
import CoreLocation
import CoreMotion

import HealthKit
import Combine
import WatchKit
import UserNotifications

// The watch records independently of the phone. An HKWorkoutSession keeps the app
// and its location updates alive with the wrist down, and every finished ride is
// written to a durable outbox before it is offered to the phone. The phone
// acknowledges a ride only after it has saved it, so a lost connection, a locked
// phone or a watch restart never loses a ride.
//
// The recording rules themselves (segments, pause/resume, duration, distance)
// live in WatchActivityCore.swift so they can be tested without a watch, and so
// the watch and the phone compute identical numbers for the same fixes.
@MainActor
final class WatchRecorder: NSObject, ObservableObject {
    static let shared = WatchRecorder()
    @Published private(set) var state = "idle"
    @Published private(set) var distanceMeters: Double = 0
    @Published private(set) var activeSeconds: Double = 0
    @Published private(set) var pointCount = 0
    @Published private(set) var status = "Ready to ride"
    @Published private(set) var segmentFeedback:WatchSegmentFeedback?
    @Published private(set) var segmentBackgroundAlerts=false
    private var segmentEngine=WatchLiveSegments()
    private var segmentOwnerID:String?

    @Published private(set) var permission = "unknown"
    @Published private(set) var pendingCount = 0
    @Published var activity = "MTB" {
        didSet { UserDefaults.standard.set(activity, forKey: Self.activityKey) }
    }
    // The setup of the ride being recorded, the last setup per activity, the
    // recent rides and the ride just finished (for its summary).
    @Published private(set) var config = WatchStartConfig(activity: "MTB")
    @Published private(set) var memory = WatchStartMemory()
    @Published private(set) var history: [WatchHistoryEntry] = []
    @Published private(set) var lastFinished: WatchHistoryEntry?
    @Published private(set) var lastFixAt: Double?
    @Published private(set) var currentSpeed: Double?
    @Published private(set) var elevationGain: Double = 0
    @Published private(set) var heartRate: WatchHeartRateDisplay = .off
    @Published private(set) var heartRateSummary: WatchHeartRateSummary?
    // Rope skipping: live jumps, cadence and Active / Resting / Paused, and the finished totals.
    @Published private(set) var rope = WatchRopeReading.idle
    @Published private(set) var ropeSummary: RopeSkippingSummary?
    // Set while checkpoints are not reaching storage. The ride is only in memory,
    // so the screen must not imply it is safe.
    @Published private(set) var storageWarning: String?
    @Published private(set) var startBlocked: RecordingPresence?
    @Published private(set) var otherRecording: RecordingPresence?
    @Published private(set) var openRecordingRequest = 0
    @Published private(set) var recordingLock = WatchRecordingLock()
    var screenLockMode: WatchScreenLockMode { .forActivity(draft?.activity ?? config.activity) }
    var softLocked: Bool { recordingLock.state == .onScreen || recordingLock.state == .awaitingWaterLock }
    var waterLockActive: Bool { recordingLock.state == .waterLocked }

    static let activityKey = "watch.activity"
    // Fixes are persisted at most this often, which bounds flash wear without
    // risking more than a few seconds of a ride.
    private static let persistInterval = 5.0

    private let manager = CLLocationManager()
    private let protectionMotion = CMMotionActivityManager()
    private var protectionMotionRunning = false
    private var protection: WorkoutProtectionEngine?
    private let health = HKHealthStore()
    private let store = WatchRideDraftStore(directory: WatchPaths.draftDirectory)
    private var workout: HKWorkoutSession?
    private var builder: HKLiveWorkoutBuilder?
    private var draft: WatchRideDraft?
    private var ticker: Timer?
    private var finishing = false
    private var lastPersistAt = 0.0
    private var pendingStart = false
    private var healthWorkoutSaves = true
    private var healthRequestRideID: String?
    private var collectionFailure = false
    // User intent is separate from the effective data cutoff, which a delayed
    // HealthKit timestamp may move backward. Old resumes cannot undo this button tap.
    private var lastManualPauseAt: Double?
    private var sessionFailure = false
    private var heartRateWaitingSince: Double?
    private var lastHeartRate: WatchHeartRateSample?
    private var lastPresenceAt = 0.0
    // The last ride handed to the phone, so its end travels with the idle presence.
    private var handedOff: WatchRideDraft?
    private var heartRateGapOpen = false
    private var awaitingHealth = false
    private var gpsSilent = false
    private var restoredWhileRecording = false
    private var recoveringWorkout = false
    private var heartSidecarLogged = false
    private let energyJobs = WatchEnergyJobStore(directory: WatchPaths.energyJobDirectory)
    private let ropeMotion = WatchRopeMotion()
    @Published private(set) var finishedKiteHeights: [Double] = []
    private let kiteDiagnostic = KiteDiagnosticRecorder.shared
    private var workoutRecoveryResolved = false
    private var orphanRecoveryInFlight = false

    func canReleaseDiagnostic(_ id: String, from diagnostics: KiteSessionStore) -> Bool {
        guard workoutRecoveryResolved else { return false }
        if let draft, !diagnostics.readyToSend(id, pendingRide: draft.id) { return false }
        do {
            return diagnostics.readyToSend(id, pendingRide: try store.pendingRideID())
        } catch {
            // Restore will quarantine a broken draft. Until then its identity is unknown.
            return false
        }
    }

    override init() {
        super.init()
        manager.delegate = self
        manager.activityType = .fitness
        activity = UserDefaults.standard.string(forKey: Self.activityKey) ?? "MTB"
        if !WatchCatalog.activities.contains(activity) { activity = "MTB" }
        config = WatchStartConfig(activity: activity)
        kiteDiagnostic.onJump = { [weak self] id, height in
            guard let self, var ride = self.draft, ride.id == id, ride.activity == "Kitesurfing", ride.isRecording else { return }
            var heights = ride.kiteJumpHeights ?? []
            guard heights.count < 1000 else { return }
            heights.append(height)
            ride.kiteJumpHeights = heights
            self.draft = ride
        }
        loadAccountData()
        WatchConnectivitySession.shared.receiveHistory = { [weak self] synced in
            Task { @MainActor in self?.applySynced(synced) }
        }
        permission = Self.permissionLabel(manager.authorizationStatus)
        pendingCount = WatchTransferQueue.shared.pendingCount()
        WatchWorkoutNotificationCenter.shared.install()
    }

    var isRecording: Bool { draft?.isRecording == true }
    var hasRide: Bool { draft != nil }
    var canStart: Bool { draft == nil }
    var isPaused: Bool { draft?.state == "paused" }

    // MARK: - Start memory and history (per account)

    private static func key(_ name: String) -> String {
        "watch." + name + "." + (WatchConnectivitySession.shared.ownerID ?? "none")
    }
    // Called at launch and when the phone reports another account.
    func loadAccountData() {
        if segmentOwnerID != WatchConnectivitySession.shared.ownerID {segmentEngine.configure(nil,activity:activity);segmentFeedback=nil;segmentOwnerID=WatchConnectivitySession.shared.ownerID}
        let defaults = UserDefaults.standard
        memory = defaults.data(forKey: Self.key("memory")).flatMap { try? JSONDecoder().decode(WatchStartMemory.self, from: $0) } ?? WatchStartMemory()
        history = defaults.data(forKey: Self.key("history")).flatMap { try? JSONDecoder().decode([WatchHistoryEntry].self, from: $0) } ?? []
    }
    private func saveMemory() {
        if let data = try? JSONEncoder().encode(memory) { UserDefaults.standard.set(data, forKey: Self.key("memory")) }
    }
    private func record(_ entry: WatchHistoryEntry) {
        history = WatchHistory.adding(entry, to: history)
        saveHistory()
    }
    private func saveHistory() {
        if let data = try? JSONEncoder().encode(history) { UserDefaults.standard.set(data, forKey: Self.key("history")) }
    }
    private func applySynced(_ synced: [WatchHistoryEntry]) {
        // The owner may have changed in the same delivery.
        loadAccountData()
        let outbox = Set(WatchConnectivitySession.shared.outboxEntries().map { $0.id.lowercased() })
        history = WatchHistory.merged(local: history, synced: synced, outbox: outbox)
        saveHistory()
    }
    // The equipment last used for an activity, if the watch has a bike list or
    // remembers one.
    func rememberedEquipment(for activity: String) -> WatchEquipment? { memory.equipment(for: activity) }

    #if DEBUG
    // Simulator screenshots only (Letm3goWatchApp -demoScreen). Sample data in
    // memory: no location, workout, draft file, outbox entry or transfer.
    func loadDemo(_ screen: String) {
        let now = Date().timeIntervalSince1970
        let levo = WatchEquipment(id: "demo-2", name: "Turbo Levo", kind: "ebike")
        memory = WatchStartMemory()
        memory.remember(WatchStartConfig(activity: "MTB", equipment: levo))
        history = [
            WatchHistoryEntry(id: "demo-1", activity: "MTB", equipmentID: levo.id, equipmentName: levo.name, equipmentKind: levo.kind,
                              startedAt: now - 3 * 3600, endedAt: now - 3 * 3600 + 4325, activeSeconds: 4325, distanceMeters: 18_420, queued: true,
                              averageHeartRate: 136, maximumHeartRate: 171),
            WatchHistoryEntry(id: "demo-2", activity: "Running", startedAt: now - 26 * 3600, endedAt: now - 26 * 3600 + 1934,
                              activeSeconds: 1934, distanceMeters: 6_210, queued: true),
            WatchHistoryEntry(id: "demo-3", activity: "Hiking", startedAt: now - 4 * 86400, endedAt: now - 4 * 86400 + 9020,
                              activeSeconds: 9020, distanceMeters: 11_870, queued: true),
        ]
        let iPhone = RecordingPresence(device: RecordingPresence.iPhone, ownerID: nil, sessionID: "P", activity: "Running", state: "recording", startedAt: now, updatedAt: now)
        if screen == "ready-blocked" { startBlocked = iPhone }
        if screen == "summary" { lastFinished = history.first; return }
        guard screen.hasPrefix("recording") || screen == "controls" || screen == "controls-paused" || screen == "finish" else { return }
        config = WatchStartConfig(activity: "MTB", equipment: levo, indoor: false)
        if screen.hasPrefix("recording-water") { config = WatchStartConfig(activity: "Kitesurfing") }
        if screen == "recording-indoor" { config = WatchStartConfig(activity: "Running", indoor: true) }
        draft = WatchRideDraft(activity: config.activity, startedAt: now - 1843, equipment: config.equipment, indoor: config.indoor == true)
        state = "recording"
        distanceMeters = 7_842
        activeSeconds = 1_843
        lastFixAt = now
        currentSpeed = 5.2
        elevationGain = 214
        heartRate = .live(142)
        heartRateSummary = WatchHeartRateSummary(average: 136, maximum: 171, minimum: 88, samples: 368, gaps: 0)
        switch screen {
        case "controls-paused":
            draft?.pause(at: now)
            state = "paused"
            heartRate = .paused
        case "recording-waiting": heartRate = .waiting; heartRateSummary = nil
        case "recording-unavailable": heartRate = .unavailable; heartRateSummary = nil
        case "recording-softlock": recordingLock.arm(.holdToUnlock)
        case "recording-water": recordingLock.arm(.waterLock); recordingLock.observeWaterLock(true)
        case "recording-water-pending": recordingLock.arm(.waterLock)
        case "recording-conflict": otherRecording = iPhone
        case "recording-storage": storageWarning = "Not saving · Watch storage problem"
        default: break
        }
    }

    // Drives the real recorder against real storage on a simulator, with no HealthKit
    // or GPS hardware: scripts/watch-self-check.sh runs it and reads the result.
    func runSelfCheck() {
        var failures: [String] = []
        func check(_ ok: Bool, _ name: String) { if !ok { failures.append(name) } }
        let check0 = Date().timeIntervalSince1970
        func heart(_ t: Double, _ bpm: Double) { ingestHeartRate(WatchHeartRateSample(timestamp: t, bpm: bpm)) }
        func fix(_ n: Double, at t: Double) {
            ingest([CLLocation(coordinate: CLLocationCoordinate2D(latitude: -33.8 + n * 0.0001, longitude: 151), altitude: 10,
                               horizontalAccuracy: 5, verticalAccuracy: 5, course: 0, speed: 2, timestamp: Date(timeIntervalSince1970: t))])
        }
        try? store.clear()
        draft = nil

        // Start writes the draft before anything else; a second recorder finds it paused.
        activity = "Running"; config = WatchStartConfig(activity: "Running")
        beginRide()
        check(draft != nil && state == "recording" && storageWarning == nil, "start")
        check((try? store.load()) != nil, "first draft on disk")
        heart(check0 + 0.1, 118)
        fix(0, at: check0 + 0.1)
        check(heartRate == .live(118), "live reading shown")
        check(heartRateSummary?.maximum == 118, "summary while recording")
        persist(force: true)
        let crashed = WatchRideDraftStore(directory: WatchPaths.draftDirectory)
        var reopened = (try? crashed.loadRestorable()) ?? nil
        reopened?.reopenPaused()
        check(reopened?.state == "paused" && reopened?.heartRate.count == 1 && reopened?.points.count == 1, "restore keeps fixes and readings")

        pause()
        check(isPaused && heartRate == .paused, "pause")
        heart(check0 + 0.2, 150)
        check(draft?.heartRate.count == 1, "no reading while paused")
        resume()
        check(isRecording && heartRate == .waiting, "resume waits for the sensor")

        // A short manual workout with no GPS is kept when the rider saves it.
        discard()
        check(draft == nil && state == "idle" && (try? store.load()) == nil, "discard clears the draft")
        var short = WatchRideDraft(activity: "Other", startedAt: check0 - 20, ownerID: "self-check", indoor: true)
        short.ingest(heartRate: WatchHeartRateSample(timestamp: check0 - 10, bpm: 90), now: check0)
        draft = short
        finish()
        check(lastFinished?.queued == true && lastFinished?.averageHeartRate == 90, "short indoor workout saved")
        let queued = lastFinished.flatMap { WatchTransferQueue.shared.transfer($0.id) }
        check(queued?.ownerID == "self-check" && queued?.heartRate?.count == 1, "owner from start and readings queued")
        if let id = lastFinished?.id { WatchTransferQueue.shared.discard(id) }

        WatchDiagnostics.log("watch", "Self-check finished")
        let result = failures.isEmpty ? "WATCH-SELF-CHECK PASS" : "WATCH-SELF-CHECK FAIL: \(failures.joined(separator: ", "))"
        if let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
            try? result.write(to: folder.appendingPathComponent("watch-self-check.txt"), atomically: true, encoding: .utf8)
        }
    }
    #endif

    // Starts a ride with this setup. A bike that has not synced never blocks it. A
    // current recording on the iPhone does, until the rider says to start anyway.
    func start(_ setup: WatchStartConfig, anyway: Bool = false) {
        guard draft == nil, setup.isValid else { return }
        let link = WatchConnectivitySession.shared
        if !anyway, case .blocked(let other) = CrossDeviceRecording.start(remote: link.remoteRecording, ownerID: link.ownerID, now: Date().timeIntervalSince1970) {
            startBlocked = other
            WatchDiagnostics.log("conflict", "Watch start held: recording on iPhone")
            return
        }
        if anyway, link.remoteRecording != nil { WatchDiagnostics.log("conflict", "Watch started alongside an iPhone recording") }
        startBlocked = nil
        config = setup
        activity = setup.activity
        start()
    }

    // MARK: - Lifecycle

    func restore() {
        guard draft == nil else { return }
        // Retry any finalization jobs left by a previous ride regardless of draft.
        retryEnergyJobs()
        let restored: WatchRideDraft?
        do {
            restored = try store.loadRestorable()
        } catch {
            // Moved aside, so it stays recoverable and cannot be overwritten by the
            // next ride.
            let kept = (try? store.quarantine(now: Date().timeIntervalSince1970)) != nil
            status = "An unfinished ride could not be read"
            WatchDiagnostics.log("error", "Watch draft unreadable", ["reason": kept ? "quarantined" : "quarantineFailed"])
            refresh()
            if kept { recoverOrphanWorkout() }
            return
        }
        restoredWhileRecording = restored?.isRecording == true
        guard var ride = restored else {
            refresh()
            recoverOrphanWorkout()
            return
        }
        workoutRecoveryResolved = true
        // A crash between saving a finished ride and queueing it: complete the hand-off.
        if ride.isFinished {
            restoredWhileRecording = false
            adopt(ride)
            config = rideConfig(ride)
            handOff(ride, now: ride.endedAt ?? Date().timeIntervalSince1970)
            return
        }
        // A ride interrupted by a crash or a watch restart is reopened paused: the
        // time the app was not running is never credited to the ride.
        ride.reopenPaused()
        if WatchCatalog.isRopeSkipping(ride.activity) { ropeMotion.restore(ride.ropeSkipping ?? .empty); rope = ropeMotion.reading() }
        adopt(ride)
        persist(force: true)
        state = ride.state
        // The restored ride's own setup, so a finish attaches the same bike.
        config = rideConfig(ride)
        activity = ride.activity
        heartRate = .paused
        heartRateSummary = ride.heartRateSummary
        status = ride.points.isEmpty ? "Restored an unfinished ride" : "Restored \(Self.clock(activeSeconds)) ride"
        WatchDiagnostics.log("watch", "Watch recording restored", ["points": String(ride.points.count), "heartRateSamples": String(ride.heartRate.count)])
        noteHeartSidecar()
        recoverActiveWorkout()
        // A paused ride only heartbeats from the ticker, and the iPhone's lease
        // depends on hearing it.
        startTicker()
        announcePresence(force: true)
        configureProtection(for: ride, now: Date().timeIntervalSince1970)
    }

    private func rideConfig(_ ride: WatchRideDraft) -> WatchStartConfig {
        WatchStartConfig(activity: ride.activity, equipment: ride.equipment, indoor: ride.indoor)
    }

    func start() {
        guard draft == nil else { return }
        if !ActivityCapabilities.of(config.activity, indoor: config.indoor == true).gps { beginRide(); return }
        switch manager.authorizationStatus {
        case .notDetermined:
            // Wait for the delegate to report an authorised status: starting now
            // would record nothing if the prompt is declined.
            pendingStart = true
            manager.requestWhenInUseAuthorization()
            return
        case .denied, .restricted:
            status = "Allow location access in Settings › Privacy › Location"
            return
        default:
            break
        }
        beginRide()
    }

    // Called when the app returns to the foreground: the link may have reconnected
    // and the watch may be holding rides the phone has not acknowledged.
    func enableSegmentAlerts(){
        UNUserNotificationCenter.current().requestAuthorization(options:[.alert,.sound]) {allowed,_ in
            DispatchQueue.main.async {self.segmentBackgroundAlerts=allowed}
        }
    }
    private func segmentAlert(_ event:String,_ feedback:WatchSegmentFeedback){
        if WKExtension.shared().applicationState == .active {
            WKInterfaceDevice.current().play(event=="start" ? .start : event=="finish" ? .success : .notification)
            return
        }
        guard segmentBackgroundAlerts else {return}
        let content=UNMutableNotificationContent();content.sound = .default
        content.title=event=="start" ? feedback.name : "\(feedback.name) complete"
        if event=="start" {content.body=feedback.bestSeconds.map {"PR \(WatchFormat.clock($0))"} ?? "Segment started"}
        else if feedback.interrupted {content.body="Incomplete GPS timing. No PR comparison."}
        else if let pr=feedback.bestSeconds {
            let delta=Int((feedback.elapsedSeconds-pr).rounded())
            content.body="\(WatchFormat.clock(feedback.elapsedSeconds)) \u{00b7} " + (feedback.newRecord ? "New PR, \(abs(delta))s faster" : delta==0 ? "Matched your PR" : "\(abs(delta))s slower than PR")
        } else {content.body="\(WatchFormat.clock(feedback.elapsedSeconds)) \u{00b7} first recorded attempt"}
        let id="segment-\(draft?.id ?? "")-\(feedback.id)-\(feedback.startedAt)-\(event)"
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier:id,content:content,trigger:nil))
    }
    func refresh() {
        UNUserNotificationCenter.current().getNotificationSettings {settings in
            DispatchQueue.main.async {self.segmentBackgroundAlerts=settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional}
        }

        pendingCount = WatchTransferQueue.shared.pendingCount()
        WatchConnectivitySession.shared.sendPending()
        retryEnergyJobs()
    }

    private func beginRide() {
        let now = Date().timeIntervalSince1970
        handedOff = nil
        if config.activity != activity { config = WatchStartConfig(activity: activity) }
        var ride = WatchRideDraft(activity: activity, startedAt: now, equipment: config.equipment,
                                  ownerID: WatchConnectivitySession.shared.ownerID, indoor: config.indoor == true)
        ride.checkpoint(at: now)
        // Nothing starts until the ride exists on disk: a recording that cannot be
        // saved must not look like one that can.
        do {
            try store.save(ride)
        } catch {
            status = "Can't start · Watch storage unavailable"
            WatchDiagnostics.log("error", "Watch draft could not be created", ["reason": "storage"])
            return
        }
        draft = ride
        segmentOwnerID=ride.ownerID
        segmentEngine.configure(WatchConnectivitySession.shared.segmentCatalogue,activity:ride.activity)
        segmentFeedback=nil
        memory.remember(config)
        saveMemory()
        lastFinished = nil
        lastFixAt = nil
        currentSpeed = nil
        elevationGain = 0
        state = "recording"
        status = "Recording · watch-only"
        storageWarning = nil
        distanceMeters = 0
        activeSeconds = 0
        pointCount = 0
        lastPersistAt = now
        lastHeartRate = nil
        heartRateWaitingSince = now
        heartRateGapOpen = false
        heartRate = .waiting
        heartRateSummary = nil
        ropeSummary = nil
        rope = .idle
        if WatchCatalog.isRopeSkipping(ride.activity) { ropeMotion.begin(at: now); rope = ropeMotion.reading() }
        awaitingHealth = false; healthRequestRideID = nil
        collectionFailure = false; sessionFailure = false
        if ride.activity == "Kitesurfing" { kiteDiagnostic.begin(rideID: ride.id, ownerID: ride.ownerID) }
        if ride.activity == "Kitesurfing" { kiteDiagnostic.restoreEstimates(ride.kiteJumpHeights ?? []) }
        startLocation()
        lockScreen()
        requestHealthAccessThenStartWorkout()
        startTicker()
        WatchDiagnostics.log("watch", "Watch recording started", ["activity": ride.activity, "indoor": String(ride.indoor)])
        announcePresence(force: true)
        configureProtection(for: ride, now: now)
    }

    // MARK: - Ride control

    func pause() {
        guard isRecording else { return }
        let now = Date().timeIntervalSince1970
        lastManualPauseAt = now
        pause(at: now)
    }

    private func pause(at pausedNow: Double, pauseSession: Bool = true, protectionRecord: WorkoutProtectionRecord? = nil) {
        guard var ride = draft, ride.isRecording || (ride.state == "paused" && pausedNow < (ride.pausedAt ?? pausedNow)) else { return }
        segmentEngine.interrupt()
        segmentFeedback=segmentEngine.feedback
        if var engine = protection, engine.configuration.sessionID == ride.id {
            engine.setRecording(false, at: pausedNow)
            protection = engine
            if protectionRecord == nil { ride.endProtection = engine.record }
        }
        if let protectionRecord {
            let excluded = ride.pauseForWorkoutProtection(at: pausedNow, record: protectionRecord)
            if var engine = protection, engine.configuration.sessionID == ride.id {
                engine.noteAutoPauseExcludedFixes(excluded)
                protection = engine
                ride.endProtection = engine.record
            }
        } else {
            ride.pause(at: pausedNow)
        }
        pauseRopeCounting(&ride, at: pausedNow)
        kiteDiagnostic.pause(rideID: ride.id)
        apply(ride, now: pausedNow)
        heartRateSummary = ride.heartRateSummary
        state = "paused"
        status = "Paused"
        heartRate = .paused
        stopProtectionMotionUpdates()
        persist(force: true)
        manager.stopUpdatingLocation()
        if pauseSession, workout?.state == .running { workout?.pause() }
        announcePresence(force: true)
    }

    // Every way a rope skipping ride stops recording (the button, the workout controls, the system ending
    // the session) comes through here: the sensor stops, the count so far is kept with the ride, and
    // nothing that arrives later is counted. Resume restarts it.
    private func pauseRopeCounting(_ ride: inout WatchRideDraft, at time: Double) {
        guard WatchCatalog.isRopeSkipping(ride.activity) else { return }
        ropeMotion.pause(at: time)
        ride.ropeSkipping = ropeMotion.summary(totalSeconds: ride.duration(at: time))
        rope = ropeMotion.reading()
    }

    func resume() {
        guard var ride = draft, ride.state == "paused" else { return }
        let resumedNow = Date().timeIntervalSince1970
        if protection?.configuration.sessionID != ride.id {
            configureProtection(for: ride, now: resumedNow)
        }
        if var engine = protection, engine.configuration.sessionID == ride.id {
            engine.setRecording(true, at: resumedNow)
            protection = engine
            ride.endProtection = engine.record
        }
        ride.resume(at: resumedNow)
        draft = ride
        if ride.activity == "Kitesurfing" { kiteDiagnostic.begin(rideID: ride.id, ownerID: ride.ownerID) }
        if ride.activity == "Kitesurfing" { kiteDiagnostic.restoreEstimates(ride.kiteJumpHeights ?? []) }
        if WatchCatalog.isRopeSkipping(ride.activity) {
            ropeMotion.resume(at: resumedNow)
            rope = ropeMotion.reading()
        }
        state = "recording"
        status = "Recording"
        heartRateWaitingSince = Date().timeIntervalSince1970
        lastHeartRate = nil
        heartRate = .waiting
        persist(force: true)
        startLocation()
        if collectionFailure || sessionFailure { discardWorkout() }
        if WatchWorkoutLifecycle.startsNewSession(hasSession: workout != nil, recovering: recoveringWorkout) {
            requestHealthAccessThenStartWorkout()
        } else if workout?.state == .paused {
            workout?.resume()
        }
        lockScreen()
        startTicker()
        announcePresence(force: true)
        startProtectionMotionUpdates()
        WatchWorkoutNotificationCenter.shared.requestAuthorizationIfNeeded()
    }

    func lockScreen() {
        guard hasRide else { return }
        recordingLock.arm(screenLockMode)
        refreshRecordingLock()
        WatchDiagnostics.log("watch", "Recording lock armed", ["activity": config.activity, "lock": String(describing: recordingLock.state)])
    }

    func softUnlock() {
        guard recordingLock.canUnlockOnScreen else { return }
        recordingLock.unlockOnScreen()
        WKInterfaceDevice.current().play(.success)
    }

    func discard() {
        if let draft {
            kiteDiagnostic.finish(rideID: draft.id, discard: true)
            WatchWorkoutNotificationCenter.shared.cancel(sessionID: draft.id)
        }
        stopProtectionMotionUpdates()
        protection = nil
        ticker?.invalidate(); ticker = nil
        manager.stopUpdatingLocation()
        // A discarded ride leaves nothing behind in Apple Health.
        discardWorkout()
        ropeMotion.discard(); rope = .idle; ropeSummary = nil
        draft = nil
        do {
            try store.clear()
        } catch {
            WatchDiagnostics.log("error", "Watch draft could not be removed", ["reason": "storage"])
        }
        state = "idle"; status = "Ride discarded"
        distanceMeters = 0; activeSeconds = 0; pointCount = 0
        heartRate = .off; heartRateSummary = nil; storageWarning = nil
        recordingLock.reset()
        finishing = false
        WatchDiagnostics.log("watch", "Watch recording discarded")
        announcePresence(force: true)
        retryUnresolvedWorkoutRecovery()
    }

    private func adopt(_ ride: WatchRideDraft) {
        draft = ride
        state = ride.state
        distanceMeters = ride.metrics.distanceMeters
        activeSeconds = ride.duration(at: Date().timeIntervalSince1970)
        pointCount = ride.points.count
        elevationGain = ride.metrics.elevationGainMeters
    }

    // MARK: - Persistence

    // Returns false when the ride could not be written. Callers that delete data
    // (finish, discard) must respect the result instead of assuming success.
    @discardableResult
    private func persist(force: Bool) -> Bool {
        guard let ride = draft else { return true }
        let now = Date().timeIntervalSince1970
        guard force || now - lastPersistAt >= Self.persistInterval else { return true }
        do {
            try store.save(ride)
            lastPersistAt = now
            noteHeartSidecar()
            if storageWarning != nil {
                storageWarning = nil
                WatchDiagnostics.log("watch", "Watch checkpoints are saving again")
            }
            return true
        } catch {
            if storageWarning == nil { WatchDiagnostics.log("error", "Watch checkpoint failed", ["reason": "storage"]) }
            storageWarning = "Not saving · Watch storage problem"
            return false
        }
    }

    // The ride is saved, so the screen stays calm; the export says what was at risk.
    private func noteHeartSidecar() {
        guard store.heartSidecarFailed != heartSidecarLogged else { return }
        heartSidecarLogged = store.heartSidecarFailed
        WatchDiagnostics.log("health", heartSidecarLogged ? "Heart rate readings are not reaching storage" : "Heart rate readings are saving again")
    }

    func ingest(_ samples: [CLLocation]) {
        guard var ride = draft, ride.isRecording else { return }
        kiteDiagnostic.ingestGPS(samples, rideID: ride.id)
        let now = Date().timeIntervalSince1970
        var accepted = false
        for location in samples {
            let fix = WatchRideFix(
                latitude: location.coordinate.latitude,
                longitude: location.coordinate.longitude,
                timestamp: location.timestamp.timeIntervalSince1970,
                accuracy: location.horizontalAccuracy,
                altitude: location.altitude,
                speed: location.speed)
            if case .accepted = ride.ingest(fix, now: now) {
                accepted = true
                let link=WatchConnectivitySession.shared
                if ride.ownerID==link.ownerID,segmentOwnerID==ride.ownerID,!ride.indoor,let point=ride.points.last {
                    // A cache arriving after start may be used before the first candidate;
                    // geometry and PRs stay fixed for the rest of this recording.
                    if segmentEngine.starts==0,let catalogue=link.segmentCatalogue,segmentEngine.revision != catalogue.revision {segmentEngine.configure(catalogue,activity:ride.activity)}
                    let events=segmentEngine.ingest(point)
                    segmentFeedback=segmentEngine.feedback
                    for event in events {
                        segmentAlert(event.kind,event.feedback)
                    }
                } else {segmentEngine.configure(nil,activity:ride.activity);segmentFeedback=nil}
            }
        }
        if accepted {
            lastFixAt = now
            currentSpeed = samples.last.map(\.speed).flatMap { $0 >= 0 ? $0 : nil }
        }
        guard accepted || ride.points.count != pointCount else {
            noteProtectionLocation(samples, now: now)
            return
        }
        // Folding the elapsed time in now means a crash costs milliseconds of
        // duration, never the whole stretch since the last save.
        ride.checkpoint(at: now)
        apply(ride, now: now)
        persist(force: false)
        noteProtectionLocation(samples, now: now)
    }

    private func apply(_ ride: WatchRideDraft, now: Double) {
        draft = ride
        distanceMeters = ride.metrics.distanceMeters
        activeSeconds = ride.duration(at: now)
        pointCount = ride.points.count
        elevationGain = ride.metrics.elevationGainMeters
    }

    // The workout session keeps this process running, and Core Location delivers to a
    // running app. Do not set allowsBackgroundLocationUpdates here: Core Location
    // asserted on it on the Watch simulator, even with `location` in WKBackgroundModes,
    // which ends the app the moment a recording starts.
    private func startLocation() {
        guard let ride = draft, ActivityCapabilities.of(ride.activity, indoor: ride.indoor).gps else { return }
        let chosen = precision(for: ride.activity)
        manager.desiredAccuracy = chosen == .high ? kCLLocationAccuracyBestForNavigation : chosen == .balanced ? kCLLocationAccuracyBest : kCLLocationAccuracyNearestTenMeters
        manager.distanceFilter = chosen.distanceFilter < 0 ? kCLDistanceFilterNone : chosen.distanceFilter
        manager.startUpdatingLocation()
    }
    // Chosen per activity on this Watch, and read again if a recording is restored.
    private static func precisionKey(_ activity: String) -> String { "watch.precision." + activity }
    func precision(for activity: String) -> RecordingPrecision {
        RecordingPrecision.resolved(UserDefaults.standard.string(forKey: Self.precisionKey(activity)), activity: activity)
    }
    func setPrecision(_ value: RecordingPrecision, activity: String) {
        UserDefaults.standard.set(value.rawValue, forKey: Self.precisionKey(activity))
    }

    // Whether GPS really keeps arriving with the wrist down can only be seen on a
    // Watch, so each silence and its screen state go into the diagnostic export.
    private func noteGPSSilence(now: Double) {
        guard let ride = draft, ride.isRecording, !ride.indoor else { return }
        let since = lastFixAt ?? ride.startedAt
        let silent = now - since > WatchTransferLimits.outageGap
        if silent, !gpsSilent {
            gpsSilent = true
            WatchDiagnostics.log("watch", "Watch GPS silent while recording", ["reason": Self.applicationState])
        } else if !silent, gpsSilent {
            gpsSilent = false
            WatchDiagnostics.log("watch", "Watch GPS returned", ["reason": Self.applicationState])
        }
    }
    private static var applicationState: String {
        switch WKExtension.shared().applicationState {
        case .active: return "active"
        case .inactive: return "inactive"
        default: return "background"
        }
    }

    private func startTicker() {
        ticker?.invalidate()
        let timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.tick() }
        }
        timer.tolerance = 0.2
        ticker = timer
    }

    private func tick() {
        refreshRecordingLock()
        // A paused ride is still an open recording, so the iPhone keeps hearing of it.
        announcePresence(force: false)
        let now = Date().timeIntervalSince1970
        tickProtection(now: now)
        guard var ride = draft, ride.isRecording else { return }
        ride.checkpoint(at: now)
        if WatchCatalog.isRopeSkipping(ride.activity) {
            ropeMotion.advance(to: now)
            ride.ropeSkipping = ropeMotion.summary(totalSeconds: ride.duration(at: now))
            let reading = ropeMotion.reading()
            if reading.sensorAvailable != rope.sensorAvailable {
                WatchDiagnostics.log("motion", reading.sensorAvailable ? "Motion samples resumed" : "Motion samples unavailable")
            }
            rope = reading
        }
        apply(ride, now: now)
        persist(force: false)
        refreshHeartRateDisplay(now: now)
        noteGPSSilence(now: now)
        refreshCrossDevice(now: now)
    }

    // MARK: - Workout end protection

    private func configureProtection(for ride: WatchRideDraft, now: Double) {
        let available = CMMotionActivityManager.isActivityAvailable()
        let status = CMMotionActivityManager.authorizationStatus()
        let monitoring = available && status != .denied && status != .restricted && ride.isRecording
        let configuration = WorkoutProtectionConfiguration(
            sessionID: ride.id, activity: ride.activity,
            indoor: !ActivityCapabilities.of(ride.activity, indoor: ride.indoor).gps,
            startedAt: ride.startedAt, savedPlaces: [], motionMonitoring: monitoring,
            restored: ride.endProtection)
        var engine = WorkoutProtectionEngine(configuration: configuration)
        engine.setRecording(ride.isRecording, at: now)
        protection = engine
        if ride.isRecording {
            startProtectionMotionUpdates()
            WatchWorkoutNotificationCenter.shared.requestAuthorizationIfNeeded()
        } else {
            stopProtectionMotionUpdates()
        }
    }

    private func startProtectionMotionUpdates() {
        guard !protectionMotionRunning, let ride = draft, ride.isRecording,
              CMMotionActivityManager.isActivityAvailable() else { return }
        let status = CMMotionActivityManager.authorizationStatus()
        guard status != .denied, status != .restricted else { return }
        protectionMotionRunning = true
        protectionMotion.startActivityUpdates(to: .main) { [weak self] activity in
            guard let self, let activity else { return }
            Task { @MainActor in self.ingestProtectionMotion(activity) }
        }
    }

    private func stopProtectionMotionUpdates() {
        guard protectionMotionRunning else { return }
        protectionMotion.stopActivityUpdates()
        protectionMotionRunning = false
    }

    private func ingestProtectionMotion(_ activity: CMMotionActivity) {
        guard let ride = draft, ride.isRecording, var engine = protection,
              engine.configuration.sessionID == ride.id else { return }
        let now = Date().timeIntervalSince1970
        var types: [String] = []
        if activity.walking { types.append("Walking") }
        if activity.running { types.append("Running") }
        if activity.cycling { types.append("Cycling") }
        if activity.automotive { types.append("Driving") }
        if activity.stationary { types.append("Stationary") }
        let confidence = activity.confidence == .high ? "high" : activity.confidence == .medium ? "medium" : "low"
        let evidence = MotionEvidence(types: types, confidence: confidence, timestamp: now, continuous: true,
                                      startedAt: activity.startDate.timeIntervalSince1970)
        let before = engine.record
        let action = engine.observe(motion: evidence, now: now)
        protection = engine
        if let action {
            applyProtection(action, rideID: ride.id)
        } else if engine.record != before {
            draft?.endProtection = engine.record
            persist(force: true)
        }
    }

    private func noteProtectionLocation(_ samples: [CLLocation], now: Double) {
        guard let ride = draft, ride.isRecording, var engine = protection,
              engine.configuration.sessionID == ride.id else { return }
        let before = engine.record
        var action: WorkoutProtectionAction?
        for location in samples {
            let point = GPSPoint(latitude: location.coordinate.latitude, longitude: location.coordinate.longitude,
                                 timestamp: location.timestamp.timeIntervalSince1970,
                                 accuracy: location.horizontalAccuracy, altitude: location.altitude,
                                 speed: max(0, location.speed))
            action = engine.observe(location: point, now: now)
            if action != nil { break }
        }
        protection = engine
        if let action {
            applyProtection(action, rideID: ride.id)
        } else if engine.record != before {
            draft?.endProtection = engine.record
            persist(force: true)
        }
    }

    private func tickProtection(now: Double) {
        guard let ride = draft, ride.isRecording, var engine = protection,
              engine.configuration.sessionID == ride.id else { return }
        let before = engine.record
        let action = engine.tick(now: now)
        protection = engine
        if let action {
            applyProtection(action, rideID: ride.id)
        } else if engine.record != before {
            draft?.endProtection = engine.record
            persist(force: true)
        }
    }


    private func applyProtection(_ action: WorkoutProtectionAction, rideID: String) {
        guard let ride = draft, ride.id == rideID else { return }
        switch action {
        case .autoPause(let event):
            guard ride.isRecording, let suspected = event.suspectedEndAt ?? Optional(event.detectedAt) else { return }
            let record = protection?.record ?? WorkoutProtectionRecord(autoPause: event)
            pause(at: suspected, protectionRecord: record)
            if WorkoutProtectionPolicy.shouldDeliverNotification(sessionID: ride.id,
                remoteSessionID: WatchConnectivitySession.shared.remoteRecording?.sessionID) {
                WatchWorkoutNotificationCenter.shared.notify(event: event, activity: ride.activity, sessionID: ride.id)
            }
            WatchDiagnostics.log("protection", "Watch workout automatically paused",
                                 ["suspectedEndAt": String(Int(suspected)), "episode": event.episodeKey])
            WKInterfaceDevice.current().play(.notification)
        case .reminder(let event):
            guard ride.isRecording else { return }
            if let record = protection?.record {
                draft?.endProtection = record
                persist(force: true)
            }
            if WorkoutProtectionPolicy.shouldDeliverNotification(sessionID: ride.id,
                remoteSessionID: WatchConnectivitySession.shared.remoteRecording?.sessionID) {
                WatchWorkoutNotificationCenter.shared.notify(event: event, activity: ride.activity, sessionID: ride.id)
            }
            WatchDiagnostics.log("protection", "Watch workout end reminder",
                                 ["reason": event.reason.rawValue, "episode": event.episodeKey])
            WKInterfaceDevice.current().play(.notification)
        }
    }

    func handleProtectionNotification(action: String, sessionID: String, reason: String, episodeKey: String) {
        guard let ride = draft, ride.id.lowercased() == sessionID.lowercased() else { return }
        let now = Date().timeIntervalSince1970
        if protection?.configuration.sessionID != ride.id { configureProtection(for: ride, now: now) }
        guard let engine = protection, engine.configuration.sessionID == ride.id,
              let protectionReason = WorkoutProtectionReason(rawValue: reason),
              engine.acceptsNotificationAction(action, reason: protectionReason, episodeKey: episodeKey) else { return }
        if protectionReason == .vehicle {
            guard ride.state == "paused" else { return }
        } else {
            guard ride.isRecording else { return }
        }
        switch action {
        case WorkoutProtectionPolicy.endAction:
            finish()
        case WorkoutProtectionPolicy.resumeAction:
            resume()
        case WorkoutProtectionPolicy.keepAction:
            guard var engine = protection, engine.configuration.sessionID == ride.id else { return }
            engine.acknowledge(reason: protectionReason, episodeKey: episodeKey)
            protection = engine
            draft?.endProtection = engine.record
            persist(force: true)
            WatchDiagnostics.log("protection", "Watch workout reminder kept recording",
                                 ["reason": protectionReason.rawValue, "episode": episodeKey])
        default:
            break
        }
    }

    func openActiveWorkoutFromNotification() {
        guard hasRide else { return }
        openRecordingRequest += 1
    }


    // MARK: - Finish

    // Ordering matters: the finished ride is written, then handed to the durable
    // outbox, and only then is the draft removed. Every step before the hand-off
    // keeps the ride on screen so a failure is retryable; no step can leave the
    // watch with neither a draft nor a queued transfer.
    func finish() {
        guard let current = draft, !finishing else { return }
        finishing = true
        stopProtectionMotionUpdates()
        WatchWorkoutNotificationCenter.shared.cancel(sessionID: current.id)
        ticker?.invalidate(); ticker = nil
        manager.stopUpdatingLocation()

        let now = Date().timeIntervalSince1970
        var ride = current
        kiteDiagnostic.pause(rideID: ride.id)
        ride.finish(at: now)
        if WatchCatalog.isRopeSkipping(ride.activity) {
            ropeMotion.finish(at: now)
            ride.ropeSkipping = ropeMotion.summary(totalSeconds: ride.duration(at: now))
            ride.ropeMotionTrace = ropeMotion.diagnosticTrace() ?? ride.ropeMotionTrace
            ropeSummary = ride.ropeSkipping
            rope = ropeMotion.reading()
        }
        apply(ride, now: now)

        guard ride.isKeepable else {
            kiteDiagnostic.finish(rideID: ride.id, discard: true)
            // Under a second with no fix and no reading: there is nothing to save. The
            // summary screen says so, and nothing is written to Apple Health.
            draft = nil
            try? store.clear()
            state = "idle"; activeSeconds = 0; distanceMeters = 0; pointCount = 0
            heartRate = .off; heartRateSummary = nil
            finishing = false
            status = "Nothing was recorded"
            discardWorkout()
            recordingLock.reset()
            WatchDiagnostics.log("watch", "Watch recording too short to keep")
            announcePresence(force: true)
            return
        }

        do {
            try store.save(ride)
        } catch {
            finishFailed(ride, now: now)
            return
        }
        handOff(ride, now: now)
    }

    // The ride is still in memory and on screen; the rider can press finish again.
    private func finishFailed(_ ride: WatchRideDraft, now: Double) {
        var retry = ride
        retry.reopenAfterFailedFinish(at: now)
        if WatchCatalog.isRopeSkipping(retry.activity) {
            ropeMotion.restore(retry.ropeSkipping ?? .empty); rope = ropeMotion.reading(); ropeSummary = nil
        }
        apply(retry, now: now)
        state = retry.state
        finishing = false
        heartRate = .paused
        if workout?.state == .running { workout?.pause() }
        status = "Storage full · ride not saved yet"
        WatchDiagnostics.log("error", "Watch finish could not be saved", ["reason": "storage"])
    }

    private func handOff(_ ride: WatchRideDraft, now: Double) {
        // The account that was open when the ride began, whatever the phone says now.
        // Only a draft from an earlier build falls back to the current account.
        let owner = ride.ownerCaptured ? ride.ownerID : WatchConnectivitySession.shared.ownerID
        let transfer = ride.transfer(now: now, ownerID: owner, deviceID: WatchDevice.identifier, appVersion: WatchDevice.appVersion)
        var job: WatchEnergyJob?
        if let transfer {
            do {
                try WatchTransferQueue.shared.enqueue(transfer)
            } catch {
                finishFailed(ride, now: now)
                return
            }

            // Persist the scoped late-finalization job BEFORE the draft is deleted: the
            // draft is the only durable copy of the measured sessions, and the job must
            // survive base-ride receipt/deletion and process death. No base ride means
            // no enrichment, so the job exists only when a transfer was enqueued.
            let energyJob = WatchEnergyJob(
                rideID: ride.id, revision: 2,
                ownerID: owner, deviceID: WatchDevice.identifier, appVersion: WatchDevice.appVersion,
                activity: ride.activity, startedAt: ride.startedAt, endedAt: ride.endedAt ?? now,
                activeSeconds: ride.duration(at: now), externalUUID: ride.id,
                sessions: ride.energySessions, energy: ride.energySnapshot, state: "pending", now: now)
            do {
                try energyJobs.replace(energyJob)
                job = energyJob
            } catch {
                // Energy must never block finish: the base ride is already queued and
                // keeps its pending snapshot. A failed job write only drops the late
                // finalization, never the ride.
                WatchDiagnostics.log("error", "Energy finalization job could not be written", ["reason": error.localizedDescription])
            }
        }

        // The ride joins the watch's recent list as soon as it is safe.
        let summary = ride.heartRateSummary
        var entry = WatchHistoryEntry(id: ride.id, activity: ride.activity, equipmentID: ride.equipment?.id,
                                      equipmentName: ride.equipment?.name, equipmentKind: ride.equipment?.kind,
                                      startedAt: ride.startedAt, endedAt: ride.endedAt ?? now, activeSeconds: ride.duration(at: now),
                                      distanceMeters: ride.metrics.distanceMeters, queued: transfer != nil)
        entry.averageHeartRate = summary?.average
        entry.maximumHeartRate = summary?.maximum
        entry.indoor = ride.indoor ? true : nil
        record(entry)
        finishedKiteHeights = ride.kiteJumpHeights ?? []
        lastFinished = entry
        heartRateSummary = summary
        heartRate = .off

        // The transfer is durable, so the draft is expendable. Even if clearing it
        // fails the draft is marked queued and never restored or re-sent.
        try? store.markQueued(ride)
        try? store.clear()
        draft = nil
        protection = nil
        handedOff = ride
        kiteDiagnostic.finish(rideID: ride.id)
        state = "finished"
        status = transfer == nil ? "Ride too short to import" : "Saved · waiting for iPhone"
        pendingCount = WatchTransferQueue.shared.pendingCount()
        WatchConnectivitySession.shared.sendPending()
        recordingLock.reset()
        WatchDiagnostics.log("watch", "Watch recording queued", ["points": String(ride.points.count),
            "heartRateSamples": String(ride.heartRate.count), "heartRateGaps": String(summary?.gaps ?? 0)])
        announcePresence(force: true)

        finishWorkout(jumpCount: ride.healthWorkoutJumpCount) { [weak self] saved, reading, collectionEnded in
            guard let self else { return }
            self.finishing = false
            self.retryUnresolvedWorkoutRecovery()
            self.status = saved ? "Saved to Health · waiting for iPhone" : "Saved · waiting for iPhone"
            self.pendingCount = WatchTransferQueue.shared.pendingCount()
            if let job, collectionEnded {
                self.finalizeEnergyJob(jobID: job.id, reading: reading)
            }
            WatchConnectivitySession.shared.flushDiagnostics()
        }
    }

    nonisolated private static func permissionLabel(_ status: CLAuthorizationStatus) -> String {
        switch status {
        case .authorizedAlways, .authorizedWhenInUse: return "authorized"
        case .denied: return "denied"
        case .restricted: return "restricted"
        case .notDetermined: return "unknown"
        @unknown default: return "unknown"
        }
    }

    private static func clock(_ seconds: Double) -> String {
        let total = max(0, Int(seconds.rounded()))
        return String(format: "%d:%02d", total / 60, total % 60)
    }

    // Stable, install-scoped identity for the transfer payload. The phone only uses
    // it for diagnostics, so a short random token is enough and avoids asking the
    // watch for a device name.
    enum WatchDevice {
        private static let key = "watch.device"

        static var identifier: String {
            if let existing = UserDefaults.standard.string(forKey: key) { return existing }
            let value = String(UUID().uuidString.prefix(8)).lowercased()
            UserDefaults.standard.set(value, forKey: key)
            return value
        }

        static var appVersion: String? {
            Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String
        }
    }
}

extension WatchRecorder: CLLocationManagerDelegate {
    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        let label = Self.permissionLabel(status)
        let authorised = status == .authorizedAlways || status == .authorizedWhenInUse
        Task { @MainActor in
            self.permission = label
            // A start requested before the prompt was answered only proceeds once
            // the user has actually granted access.
            if self.pendingStart {
                self.pendingStart = false
                if authorised {
                    self.beginRide()
                } else {
                    self.status = "Allow location access in Settings › Privacy › Location"
                }
            }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let samples = locations
        Task { @MainActor in self.ingest(samples) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        let message = error.localizedDescription
        Task { @MainActor in
            // A failed update is not fatal: the ride stays open and Core Location
            // keeps delivering fixes.
            if self.draft?.isRecording == true { self.status = "GPS: \(message)" }
        }
    }
}

extension WatchRecorder: HKWorkoutSessionDelegate, HKLiveWorkoutBuilderDelegate {
    private static var heartRateType: HKQuantityType? { HKQuantityType.quantityType(forIdentifier: .heartRate) }
    nonisolated private static var activeEnergyType: HKQuantityType? { HKQuantityType.quantityType(forIdentifier: .activeEnergyBurned) }
    nonisolated private static var basalEnergyType: HKQuantityType? { HKQuantityType.quantityType(forIdentifier: .basalEnergyBurned) }

    private static func configureDataSource(_ source: HKLiveWorkoutDataSource, ropeSkipping: Bool) {
        let bodyMetrics = Set([HKQuantityTypeIdentifier.heartRate, .activeEnergyBurned, .basalEnergyBurned]
            .compactMap { HKQuantityType.quantityType(forIdentifier: $0) })
        if ropeSkipping {
            // HealthKit can collect pedometer distance even with location disabled.
            for type in source.typesToCollect.subtracting(bodyMetrics) {
                source.disableCollection(for: type)
            }
        }
        for type in bodyMetrics { source.enableCollection(for: type, predicate: nil) }
    }

    // Cumulative builder statistics for active and resting energy, in kcal. Zero is
    // measured; a missing statistic is a missing reading, never an inferred zero.
    nonisolated private static func energyReading(_ builder: HKLiveWorkoutBuilder) -> WatchEnergyReading {
        let active = activeEnergyType.flatMap { builder.statistics(for: $0)?.sumQuantity()?.doubleValue(for: .kilocalorie()) }
        let basal = basalEnergyType.flatMap { builder.statistics(for: $0)?.sumQuantity()?.doubleValue(for: .kilocalorie()) }
        return WatchEnergy.reading(activeKcal: active, basalKcal: basal)
    }

    // The session needs the answer: starting it behind the first prompt failed, which
    // cost a first ride its background recording and its heart rate. Location already
    // runs, so a slow or declined prompt never delays or stops the ride.
    private func requestHealthAccessThenStartWorkout() {
        guard let rideID = draft?.id, draft?.isRecording == true else { return }
        guard !awaitingHealth || healthRequestRideID != rideID else { return }
        healthRequestRideID = rideID
        guard HKHealthStore.isHealthDataAvailable() else {
            WatchDiagnostics.log("health", "HealthKit unavailable on this Watch")
            noWorkoutSession()
            return
        }
        awaitingHealth = true
        heartRate = .authorizing
        WatchDiagnostics.log("health", "Health authorization requested")
        var read: Set<HKObjectType> = [HKObjectType.workoutType()]
        for identifier: HKQuantityTypeIdentifier in [.heartRate, .activeEnergyBurned, .distanceCycling, .distanceWalkingRunning, .basalEnergyBurned] {
            if let type = HKQuantityType.quantityType(forIdentifier: identifier) { read.insert(type) }
        }
        let share: Set<HKSampleType> = [HKObjectType.workoutType()]
        health.requestAuthorization(toShare: share, read: read) { granted, error in
            Task { @MainActor in
                guard self.draft?.id == rideID, self.healthRequestRideID == rideID else { return }
                self.awaitingHealth = false
                WatchDiagnostics.log("health", "Health authorization completed", ["granted": String(granted), "code": String((error as NSError?)?.code ?? 0)])
                if !granted || error != nil { WatchDiagnostics.log("health", "HealthKit authorisation not granted") }
                // Apple does not reveal whether reading was allowed: a declined heart
                // rate shows up only as silence, which the display reports as such.
                if self.health.authorizationStatus(for: HKObjectType.workoutType()) == .sharingDenied {
                    WatchDiagnostics.log("health", "Workout sharing denied in Health settings")
                }
                guard self.draft?.isRecording == true else { return }
                self.heartRateWaitingSince = Date().timeIntervalSince1970
                self.startWorkout()
            }
        }
    }

    private func noWorkoutSession() {
        // Recording still works while the app is on screen; only background
        // recording and heart rate depend on the workout session.
        status = "Recording without a workout session"
        heartRate = .unavailable
        refreshRecordingLock()
    }

    private func startWorkout() {
        guard HKHealthStore.isHealthDataAvailable(), workout == nil, var ride = draft else { return }
        collectionFailure = false; sessionFailure = false
        let classification = WatchWorkoutClassifier.classify(ride.activity, indoor: ride.indoor)
        let configuration = HKWorkoutConfiguration()
        configuration.activityType = Self.workoutType(classification.type)
        configuration.locationType = classification.indoor ? .indoor : .outdoor
        healthWorkoutSaves = classification.savesToHealth
        // A fresh workout opens a fresh measured segment. Recovery reuses its id.
        let jumpBaseline = WatchCatalog.isRopeSkipping(ride.activity) ? ropeMotion.reading().jumps : nil
        ride.beginEnergySession(at: Date().timeIntervalSince1970, ropeJumpsAtStart: jumpBaseline)
        draft = ride
        do {
            let session = try HKWorkoutSession(healthStore: health, configuration: configuration)
            let builder = session.associatedWorkoutBuilder()
            let source = HKLiveWorkoutDataSource(healthStore: health, workoutConfiguration: configuration)
            // Heart rate plus active and resting energy come from this one source.
            Self.configureDataSource(source, ropeSkipping: WatchCatalog.isRopeSkipping(ride.activity))
            builder.dataSource = source
            session.delegate = self
            builder.delegate = self
            workout = session
            self.builder = builder
            let start = Date()
            session.startActivity(with: start)
            let rideID = ride.id
            builder.beginCollection(withStart: start) { began, error in
                guard began, error == nil else {
                    Task { @MainActor in
                        guard self.draft?.id == rideID, self.builder === builder else { return }
                        self.collectionFailure = true
                        self.heartRate = .collectionFailed
                        self.status = "Heart rate collection failed · pause and resume to retry"
                        WatchDiagnostics.log("health", "Workout collection did not begin", ["code": String((error as NSError?)?.code ?? 0)])
                    }
                    return
                }
                // One Letm3go ride is one Health workout, findable by its id.
                Task { @MainActor in
                    guard self.draft?.id == rideID, self.builder === builder else { return }
                    WatchDiagnostics.log("health", "Workout collection started")
                }
                builder.addMetadata([HKMetadataKeyExternalUUID: rideID]) { _, _ in }
            }
        } catch {
            sessionFailure = true
            WatchDiagnostics.log("health", "Workout session could not start", ["code": String((error as NSError).code)])
            noWorkoutSession()
        }
    }

    // After a crash watchOS keeps the session running: rejoining it keeps Health as
    // one workout and returns the sensor stream, while the ride stays paused until
    // the rider resumes.
    private func recoverActiveWorkout() {
        guard HKHealthStore.isHealthDataAvailable(), workout == nil, let requestedRideID = draft?.id else { return }
        let requestedAt = Date().timeIntervalSince1970
        recoveringWorkout = true
        health.recoverActiveWorkoutSession { session, _ in
            Task { @MainActor in
                self.recoveringWorkout = false
                guard let session else {
                    // Nothing to rejoin, and the rider has already resumed.
                    if self.draft?.isRecording == true, self.workout == nil { self.requestHealthAccessThenStartWorkout() }
                    return
                }
                guard WatchWorkoutLifecycle.acceptsRecovery(requestedRideID: requestedRideID,
                                                            currentRideID: self.draft?.id, hasSession: self.workout != nil),
                      var ride = self.draft else {
                    // A recovery requested for a discarded/replaced draft cannot adopt
                    // its session into the replacement or overwrite a new live builder.
                    if session !== self.workout, !self.finishing, session.state != .ended,
                       WatchWorkoutLifecycle.predatesRecoveryRequest(sessionStartedAt: session.startDate?.timeIntervalSince1970,
                                                                     requestedAt: requestedAt) {
                        session.end()
                        session.associatedWorkoutBuilder().discardWorkout()
                    }
                    if self.draft?.isRecording == true, self.workout == nil { self.requestHealthAccessThenStartWorkout() }
                    return
                }
                self.healthWorkoutSaves = WatchWorkoutClassifier.classify(ride.activity, indoor: ride.indoor).savesToHealth
                session.delegate = self
                self.workout = session
                let builder = session.associatedWorkoutBuilder()
                builder.delegate = self
                if builder.dataSource == nil {
                    let source = HKLiveWorkoutDataSource(healthStore: self.health, workoutConfiguration: session.workoutConfiguration)
                    Self.configureDataSource(source, ropeSkipping: WatchCatalog.isRopeSkipping(ride.activity))
                    builder.dataSource = source
                } else if let source = builder.dataSource {
                    // A prior build may have joined without energy collection: enable it
                    // now so recovered sessions keep producing active and resting energy.
                    Self.configureDataSource(source, ropeSkipping: WatchCatalog.isRopeSkipping(ride.activity))
                }
                self.builder = builder
                // Rejoining the SAME workout keeps the SAME measured segment identity.
                ride.recoverEnergySession(at: Date().timeIntervalSince1970)
                self.draft = ride
                WatchDiagnostics.log("health", "Workout session recovered after an interruption")
                switch WatchWorkoutLifecycle.afterRecovery(rideWasRecording: self.restoredWhileRecording, sessionRunning: session.state == .running, rideRecordingNow: ride.isRecording) {
                case .resumeRide: self.resume()
                case .pauseSession: session.pause()
                case .resumeSession: session.resume()
                default: break
                }
            }
        }
    }

    // Launch with no draft but a live session: nothing to attach it to.
    func retryUnresolvedWorkoutRecovery() {
        if !workoutRecoveryResolved { restore() }
    }

    private func recoverOrphanWorkout(retries: Int = 2) {
        guard !orphanRecoveryInFlight else { return }
        guard HKHealthStore.isHealthDataAvailable() else {
            workoutRecoveryResolved = true
            kiteDiagnostic.retryUndelivered()
            return
        }
        orphanRecoveryInFlight = true
        let requestedAt = Date().timeIntervalSince1970
        health.recoverActiveWorkoutSession { session, error in
            Task { @MainActor in
                self.orphanRecoveryInFlight = false
                switch WatchWorkoutLifecycle.orphanRecovery(hasSession: session != nil, failed: error != nil) {
                case .unknown:
                    guard retries > 0 else { return }
                    try? await Task.sleep(for: .seconds(retries == 2 ? 5 : 15))
                    guard !self.workoutRecoveryResolved, self.draft == nil else { return }
                    self.recoverOrphanWorkout(retries: retries - 1)
                case .recovered, .absent:
                    if let session, self.draft == nil, self.workout == nil, !self.finishing, session.state != .ended,
                       WatchWorkoutLifecycle.predatesRecoveryRequest(sessionStartedAt: session.startDate?.timeIntervalSince1970,
                                                                     requestedAt: requestedAt) {
                        session.end()
                        session.associatedWorkoutBuilder().discardWorkout()
                        WatchDiagnostics.log("health", "Stray workout session ended")
                    }
                    self.workoutRecoveryResolved = true
                    self.kiteDiagnostic.retryUndelivered()
                }
            }
        }
    }

    // Called by watchOS when it relaunches the app for an interrupted workout.
    func handleWorkoutRecovery() { restore() }

    private func finishWorkout(jumpCount: Int? = nil, _ completion: @escaping (Bool, WatchEnergyReading, Bool) -> Void) {
        guard let session = workout, let builder = builder else {
            completion(false, WatchEnergy.reading(activeKcal: nil, basalKcal: nil), false)
            return
        }
        workout = nil
        self.builder = nil
        let saves = healthWorkoutSaves
        session.end()
        builder.endCollection(withEnd: Date()) { ended, _ in
            // After endCollection the cumulative statistics are complete. `ended`
            // reports whether collection ended so callers can tell a confirmed
            // reading from none.
            let reading = Self.energyReading(builder)
            guard saves else {
                builder.discardWorkout()
                Task { @MainActor in completion(false, reading, ended) }
                return
            }
            let save: @Sendable () -> Void = {
                builder.finishWorkout { saved, _ in
                    Task { @MainActor in
                        if saved == nil { WatchDiagnostics.log("health", "Workout was not saved to Health") }
                        completion(saved != nil, reading, ended)
                    }
                }
            }
            if ended, let jumpCount {
                builder.addMetadata(["au.jpollak.journey.jumpCount": jumpCount]) { _, _ in save() }
            } else {
                save()
            }
        }
    }

    private func discardWorkout() {
        guard let session = workout, let builder = builder else { return }
        workout = nil
        self.builder = nil
        session.end()
        builder.discardWorkout()
    }

    // Captures the final statistics of the session that just ended into the ride's
    // durable per-session readings. For a system-ended workout this is the only
    // chance to record that session's complete totals before a replacement session.
    private func applyFinalEnergy(_ reading: WatchEnergyReading, rideID: String, sessionID: String) {
        guard var ride = draft, ride.id == rideID else { return }
        ride.applyEnergy(reading, sessionID: sessionID)
        ride.finalizeEnergySession(id: sessionID, at: Date().timeIntervalSince1970)
        draft = ride
        persist(force: true)
    }

    // After endCollection and finishWorkout the final statistics are known: refresh
    // the job's energy, then enqueue the durable energy-only enrichment. A failed
    // write/queue leaves the job retryable instead of being dropped.
    private func finalizeEnergyJob(jobID: String, reading: WatchEnergyReading) {
        var jobs = energyJobs.load()
        guard let index = jobs.firstIndex(where: { $0.id == jobID }) else { return }
        var job = jobs[index]
        if let sessionIndex = job.sessions.indices.last {
            job.sessions[sessionIndex] = WatchEnergy.applying(reading, to: job.sessions[sessionIndex])
            job.sessions[sessionIndex] = WatchEnergy.finalizing(job.sessions[sessionIndex], endedAt: job.endedAt)
        }
        job.energy = WatchEnergy.finalEnergy(job.sessions)
        job.state = job.energy?.state ?? "unavailable"
        job.finalized = true
        enqueueFinalized(job)
        pendingCount = WatchTransferQueue.shared.pendingCount()
        WatchConnectivitySession.shared.sendPending()
    }

    // Enqueue a finalized job's enrichment and retire its durable record. A failed
    // enqueue keeps the job finalized && !enqueued for `retryEnergyJobs` to retry;
    // a failed remove keeps it finalized && enqueued for a later retire. Enqueue is
    // idempotent by id, so a retry is safe.
    private func enqueueFinalized(_ job: WatchEnergyJob) {
        do {
            try WatchTransferQueue.shared.enqueue(job.enrichment())
        } catch {
            var retry = job
            retry.attempts += 1
            retry.nextAttemptAt = Date().timeIntervalSince1970 + WatchQueuePolicy.delay(afterAttempts: retry.attempts)
            retry.lastError = error.localizedDescription
            try? energyJobs.replace(retry)
            WatchDiagnostics.log("error", "Energy finalization could not be queued", ["reason": "storage"])
            return
        }
        var enqueued = job
        enqueued.enqueued = true
        do {
            try energyJobs.remove(id: job.id)
        } catch {
            try? energyJobs.replace(enqueued)
        }
    }

    // Retries failed finalization for jobs created by this producer. Only
    // newly-created pending jobs are queried, using their captured external UUID
    // and time bounds; historical activities are never scanned or backfilled.
    func retryEnergyJobs() {
        // A foreground refresh during an in-flight finishWorkout would query a workout
        // that has not been saved yet: wait for the finish to complete.
        guard !finishing else { return }
        let now = Date().timeIntervalSince1970
        var jobs = energyJobs.load()
        guard !jobs.isEmpty else { return }
        var changed = false
        var removeIDs = Set<String>()
        for index in jobs.indices {
            guard let action = jobs[index].nextAction(now: now) else { continue }
            switch action {
            case .query:
                jobs[index].attempts += 1
                jobs[index].nextAttemptAt = now + WatchQueuePolicy.delay(afterAttempts: jobs[index].attempts)
                changed = true
                queryFinalEnergy(jobID: jobs[index].id, externalUUID: jobs[index].externalUUID,
                                 startedAt: jobs[index].startedAt, endedAt: jobs[index].endedAt)
            case .enqueue:
                do {
                    try WatchTransferQueue.shared.enqueue(jobs[index].enrichment())
                    jobs[index].enqueued = true
                } catch {
                    jobs[index].attempts += 1
                    jobs[index].nextAttemptAt = now + WatchQueuePolicy.delay(afterAttempts: jobs[index].attempts)
                    jobs[index].lastError = error.localizedDescription
                }
                changed = true
            case .remove:
                removeIDs.insert(jobs[index].id)
                changed = true
            }
        }
        if !removeIDs.isEmpty { jobs.removeAll { removeIDs.contains($0.id) } }
        if changed { try? energyJobs.save(jobs) }
        pendingCount = WatchTransferQueue.shared.pendingCount()
        WatchConnectivitySession.shared.sendPending()
    }

    private func queryFinalEnergy(jobID: String, externalUUID: String, startedAt: Double, endedAt: Double) {
        guard UUID(uuidString: externalUUID) != nil else {
            failEnergyJob(jobID: jobID, reason: "invalid-external-uuid")
            return
        }
        // The metadata value is stored as the ride id STRING, so the predicate must
        // match the string, not a UUID. One ride can also save several workouts with
        // that metadata (system end then replacement): take the latest by end date.
        let byUUID = HKQuery.predicateForObjects(withMetadataKey: HKMetadataKeyExternalUUID, allowedValues: [externalUUID])
        let window = HKQuery.predicateForSamples(withStart: Date(timeIntervalSince1970: startedAt),
                                                 end: Date(timeIntervalSince1970: endedAt), options: [])
        let predicate = NSCompoundPredicate(andPredicateWithSubpredicates: [byUUID, window])
        let newest = NSSortDescriptor(key: HKSampleSortIdentifierEndDate, ascending: false)
        let query = HKSampleQuery(sampleType: HKObjectType.workoutType(), predicate: predicate, limit: 1, sortDescriptors: [newest]) { [weak self] _, samples, error in
            guard error == nil, let workout = samples?.first as? HKWorkout else {
                Task { @MainActor in self?.failEnergyJob(jobID: jobID, reason: "no-workout") }
                return
            }
            let active = Self.activeEnergyType.flatMap { workout.statistics(for: $0)?.sumQuantity()?.doubleValue(for: .kilocalorie()) }
            let basal = Self.basalEnergyType.flatMap { workout.statistics(for: $0)?.sumQuantity()?.doubleValue(for: .kilocalorie()) }
            let reading = WatchEnergy.reading(activeKcal: active, basalKcal: basal)
            Task { @MainActor in self?.finalizeEnergyJob(jobID: jobID, reading: reading) }
        }
        health.execute(query)
    }

    // A bounded, honest outcome: after repeated failures nothing is available, so
    // the job is finalized as unavailable rather than retrying forever or falsely
    // claiming the HealthKit permission was denied.
    private func failEnergyJob(jobID: String, reason: String) {
        var jobs = energyJobs.load()
        guard let index = jobs.firstIndex(where: { $0.id == jobID }) else { return }
        var job = jobs[index]
        job.attempts += 1
        job.lastError = reason
        if job.attempts >= WatchEnergyJob.retryLimit {
            // Retries exhausted without a confirmed reading. When any session already
            // measured a value the base ride carries it as pending, so the job retires
            // without sending. Only a ride that measured nothing sends unavailable.
            if let energy = WatchEnergy.exhaustedEnergy(job.sessions) {
                job.energy = energy
                job.state = "unavailable"
                job.finalized = true
                enqueueFinalized(job)
            } else {
                try? energyJobs.remove(id: jobID)
            }
        } else {
            job.nextAttemptAt = Date().timeIntervalSince1970 + WatchQueuePolicy.delay(afterAttempts: job.attempts)
            try? energyJobs.replace(job)
        }
        pendingCount = WatchTransferQueue.shared.pendingCount()
        WatchConnectivitySession.shared.sendPending()
    }

    nonisolated func workoutSession(_ workoutSession: HKWorkoutSession, didChangeTo toState: HKWorkoutSessionState,
                                    from fromState: HKWorkoutSessionState, date: Date) {
        switch toState {
        case .ended:
            DispatchQueue.main.async { self.systemEndedWorkout(workoutSession, at: date) }
        case .paused:
            // The rider paused from the workout controls: pause the ride with the
            // same rules as the in-app button.
            // Process the transition that occurred, even if HealthKit has already resumed.
            // Main-queue delivery preserves callback receipt order; session identity still
            // rejects callbacks from workouts replaced before this block executes.
            DispatchQueue.main.async {
                guard workoutSession === self.workout,
                      self.draft?.hasRecordedPause(at: date.timeIntervalSince1970) == false else { return }
                self.pause(at: date.timeIntervalSince1970, pauseSession: false)
            }
        case .running:
            DispatchQueue.main.async {
                guard workoutSession === self.workout, workoutSession.state == .running, !self.sessionFailure else { return }
                WatchDiagnostics.log("health", "Workout session running")
                let latestPause = [self.lastManualPauseAt, self.draft?.pausedAt].compactMap { $0 }.max()
                switch WatchWorkoutLifecycle.sessionRunning(fromPaused: fromState == .paused, rideState: self.draft?.state,
                                                           eventAt: date.timeIntervalSince1970, latestPauseAt: latestPause) {
                case .resumeRide: self.resume()
                case .pauseSession: workoutSession.pause()
                default: break
                }
                self.refreshRecordingLock()
            }
        default:
            break
        }
    }

    // The system can end a session (workout controls, low power, a crash). The ride
    // is kept and paused at the moment the session ended, so the time the app was
    // not observing is never credited to the ride.
    private func systemEndedWorkout(_ ended: HKWorkoutSession, at date: Date) {
        guard !finishing, ended === workout else { return }
        // Capture the ride and session BEFORE the asynchronous finish: the callback
        // must apply the ended session's total to that session of that ride, never
        // to a newer session or a ride that has since been replaced.
        let rideID = draft?.id
        let sessionID = draft?.activeEnergySessionID
        pause(at: date.timeIntervalSince1970, pauseSession: false)
        finishWorkout(jumpCount: draft?.healthWorkoutJumpCount) { [weak self] _, reading, _ in
            guard let self, let rideID, let sessionID else { return }
            self.applyFinalEnergy(reading, rideID: rideID, sessionID: sessionID)
        }
        WatchDiagnostics.log("health", "Workout session ended by the system")
        status = "Workout ended · finish to save this ride"
        WKInterfaceDevice.current().play(.failure)
    }

    nonisolated func workoutSession(_ workoutSession: HKWorkoutSession, didFailWithError error: Error) {
        let message = error.localizedDescription
        let failedAt = Date().timeIntervalSince1970
        DispatchQueue.main.async {
            guard workoutSession === self.workout else { return }
            guard !self.finishing else { return }
            self.pause(at: failedAt)
            self.sessionFailure = true
            self.heartRate = .sessionFailed
            self.status = "Workout stopped: \(message)"
            WatchDiagnostics.log("health", "Workout session failed", ["code": String((error as NSError).code)])
        }
    }

    nonisolated func workoutBuilder(_ workoutBuilder: HKLiveWorkoutBuilder, didCollectDataOf collectedTypes: Set<HKSampleType>) {
        if let type = HKQuantityType.quantityType(forIdentifier: .heartRate), collectedTypes.contains(type),
           let statistics = workoutBuilder.statistics(for: type), let quantity = statistics.mostRecentQuantity(),
           let interval = statistics.mostRecentQuantityDateInterval() {
            let sample = WatchHeartRateSample(timestamp: interval.end.timeIntervalSince1970,
                                              bpm: quantity.doubleValue(for: HKUnit.count().unitDivided(by: .minute())))
            Task { @MainActor in
                guard workoutBuilder === self.builder else { return }
                self.ingestHeartRate(sample)
            }
        }
        guard let activeType = Self.activeEnergyType, let basalType = Self.basalEnergyType,
              collectedTypes.contains(activeType) || collectedTypes.contains(basalType) else { return }
        let reading = Self.energyReading(workoutBuilder)
        Task { @MainActor in
            guard workoutBuilder === self.builder else { return }
            self.ingestEnergy(reading)
        }
    }

    nonisolated func workoutBuilderDidCollectEvent(_ workoutBuilder: HKLiveWorkoutBuilder) {}

    private func ingestHeartRate(_ sample: WatchHeartRateSample) {
        guard var ride = draft, ride.isRecording else { return }
        let now = Date().timeIntervalSince1970
        guard ride.ingest(heartRate: sample, now: now) else { return }
        if heartRateGapOpen {
            heartRateGapOpen = false
            WatchDiagnostics.log("health", "Heart rate readings resumed", ["heartRateSamples": String(ride.heartRate.count)])
        }
        if ride.heartRate.count == 1 { WatchDiagnostics.log("health", "First heart rate sample received", ["heartRateSamples": "1"]) }
        draft = ride
        lastHeartRate = sample
        heartRate = .live(sample.bpm)
        heartRateSummary = ride.heartRateSummary
        let protectionBefore = protection?.record
        if var engine = protection, engine.configuration.sessionID == ride.id {
            engine.observeHeartRate(bpm: sample.bpm, at: sample.timestamp)
            protection = engine
        }
        if protection?.record != protectionBefore { draft?.endProtection = protection?.record }
        persist(force: false)
    }

    private func ingestEnergy(_ reading: WatchEnergyReading) {
        guard var ride = draft, ride.isRecording else { return }
        ride.applyEnergy(reading)
        draft = ride
        persist(force: false)
    }

    private func refreshHeartRateDisplay(now: Double) {
        guard isRecording else { return }
        if awaitingHealth { heartRate = .authorizing; return }
        if sessionFailure { heartRate = .sessionFailed; return }
        if collectionFailure { heartRate = .collectionFailed; return }
        let running = workout?.state == .running || workout?.state == .prepared
        heartRate = WatchHeartRate.display(recording: true, sessionRunning: WatchWorkoutLifecycle.sensorExpected(sessionRunning: running, awaitingHealth: awaitingHealth),
                                           last: lastHeartRate, waitingSince: heartRateWaitingSince, now: now)
        if heartRate == .unavailable, !heartRateGapOpen {
            heartRateGapOpen = true
            WatchDiagnostics.log("health", "Heart rate unavailable", ["heartRateSamples": String(draft?.heartRate.count ?? 0)])
        }
    }

    private static func workoutType(_ name: String) -> HKWorkoutActivityType {
        switch name {
        case "walking": return .walking
        case "running": return .running
        case "hiking": return .hiking
        case "cycling": return .cycling
        case "surfingSports": return .surfingSports
        case "mixedCardio": return .mixedCardio
        case "pilates": return .pilates
        case "traditionalStrengthTraining": return .traditionalStrengthTraining
        case "jumpRope": return .jumpRope
        default: return .other
        }
    }

    // MARK: - Recording screen lock

    func refreshRecordingLock() {
        #if DEBUG
        // Sample screens have no live workout or device lock to observe.
        if ProcessInfo.processInfo.arguments.contains("-demoScreen") { return }
        #endif
        guard hasRide, screenLockMode == .waterLock,
              recordingLock.state == .awaitingWaterLock || waterLockActive else { return }
        let device = WKInterfaceDevice.current()
        var next = recordingLock
        next.observeWaterLock(device.isWaterLockEnabled)
        if next.shouldRequestWaterLock(active: WKExtension.shared().applicationState == .active,
                                       running: workout?.state == .running,
                                       uptime: ProcessInfo.processInfo.systemUptime) {
            device.enableWaterLock()
            next.observeWaterLock(device.isWaterLockEnabled)
        }
        if next != recordingLock {
            if next.state != recordingLock.state {
                WatchDiagnostics.log("watch", "Water Lock changed", ["state": String(describing: next.state)])
            }
            recordingLock = next
        }
    }

    // MARK: - Other device

    private func presence(now: Double) -> RecordingPresence {
        let owner = WatchConnectivitySession.shared.ownerID
        guard let ride = draft else {
            var idle = RecordingPresence.idle(device: RecordingPresence.watch, ownerID: owner, now: now)
            // Says when the workout ended, not when this message happened to be sent.
            if let ended = handedOff {
                idle.sessionID = ended.id; idle.activity = ended.activity
                idle.startedAt = ended.startedAt; idle.endedAt = ended.endedAt
            }
            return idle
        }
        var presence = RecordingPresence(device: RecordingPresence.watch, ownerID: ride.ownerID ?? owner, sessionID: ride.id, activity: ride.activity,
                                         state: ride.isRecording ? "recording" : "paused", startedAt: ride.startedAt, updatedAt: now)
        if !ActivityCapabilities.of(ride.activity, indoor: ride.indoor).gps { presence.usesGPS = false }
        return presence
    }

    private func announcePresence(force: Bool) {
        let now = Date().timeIntervalSince1970
        guard force || now - lastPresenceAt >= CrossDeviceRecording.heartbeat else { return }
        lastPresenceAt = now
        WatchConnectivitySession.shared.announce(presence(now: now))
    }

    private func refreshCrossDevice(now: Double) {
        let link = WatchConnectivitySession.shared
        let conflict = CrossDeviceRecording.conflict(localSession: draft?.id, remote: link.remoteRecording, ownerID: draft?.ownerID ?? link.ownerID, now: now)
        let other = conflict ? link.remoteRecording : nil
        if other != nil, otherRecording == nil { WatchDiagnostics.log("conflict", "Recording on both Watch and iPhone: both kept") }
        otherRecording = other
    }
    func clearStartBlock() { startBlocked = nil }
}
// Actionable watch notifications for intelligent workout end protection. The
// iPhone remains responsible for the 2 h / 6 h forgotten-recording reminders;
// these immediate notifications are only produced by the Watch's own recording.
final class WatchWorkoutNotificationCenter: NSObject, UNUserNotificationCenterDelegate {
    static let shared = WatchWorkoutNotificationCenter()
    private let center = UNUserNotificationCenter.current()

    private override init() { super.init() }

    func install() {
        let end = UNNotificationAction(identifier: WorkoutProtectionPolicy.endAction,
                                       title: "End Workout", options: [.destructive])
        let resume = UNNotificationAction(identifier: WorkoutProtectionPolicy.resumeAction,
                                          title: "Resume Workout", options: [])
        let keep = UNNotificationAction(identifier: WorkoutProtectionPolicy.keepAction,
                                        title: "Keep Recording", options: [])
        let autoPause = UNNotificationCategory(identifier: WorkoutProtectionPolicy.categoryAutoPause,
                                               actions: [end, resume], intentIdentifiers: [], options: [])
        let reminder = UNNotificationCategory(identifier: WorkoutProtectionPolicy.categoryReminder,
                                              actions: [end, keep], intentIdentifiers: [], options: [])
        center.setNotificationCategories([autoPause, reminder])
        center.delegate = self
    }

    func requestAuthorizationIfNeeded() {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-watchSelfCheck") { return }
        #endif
        center.getNotificationSettings { [weak self] settings in
            guard settings.authorizationStatus == .notDetermined else { return }
            self?.center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
        }
    }

    func notify(event: WorkoutProtectionEvent, activity: String, sessionID: String) {
        let text = WorkoutProtectionMessage.text(for: event, activity: activity)
        let content = UNMutableNotificationContent()
        content.title = text.title
        content.body = text.body
        content.sound = .default
        content.categoryIdentifier = WorkoutProtectionPolicy.notificationCategory(for: event.reason)
        content.threadIdentifier = sessionID
        content.userInfo = [
            "route": ["screen": "record"],
            WorkoutProtectionPolicy.sessionKey: sessionID,
            WorkoutProtectionPolicy.reasonKey: event.reason.rawValue,
            WorkoutProtectionPolicy.episodeKey: event.episodeKey,
            WorkoutProtectionPolicy.deviceKey: RecordingPresence.watch
        ]
        let id = WorkoutProtectionPolicy.notificationIdentifier(sessionID: sessionID, event: event)
        center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
    }

    func cancel(sessionID: String) {
        let prefix = WorkoutProtectionPolicy.notificationPrefix + sessionID.lowercased() + "."
        center.getPendingNotificationRequests { [weak self] requests in
            guard let self else { return }
            let ids = requests.map(\.identifier).filter { $0.hasPrefix(prefix) }
            if !ids.isEmpty { self.center.removePendingNotificationRequests(withIdentifiers: ids) }
        }
        center.getDeliveredNotifications { [weak self] notifications in
            guard let self else { return }
            let ids = notifications.map(\.request.identifier).filter { $0.hasPrefix(prefix) }
            if !ids.isEmpty { self.center.removeDeliveredNotifications(withIdentifiers: ids) }
        }
    }

    private func isProtection(_ notification: UNNotification) -> Bool {
        notification.request.identifier.hasPrefix(WorkoutProtectionPolicy.notificationPrefix)
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler(isProtection(notification) ? [.banner, .sound] : [])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        guard isProtection(response.notification) else { completionHandler(); return }
        let action = response.actionIdentifier
        if action == UNNotificationDismissActionIdentifier { completionHandler(); return }
        if action == UNNotificationDefaultActionIdentifier {
            Task { @MainActor in WatchRecorder.shared.openActiveWorkoutFromNotification() }
            completionHandler()
            return
        }
        let info = response.notification.request.content.userInfo
        let sessionID = info[WorkoutProtectionPolicy.sessionKey] as? String ?? ""
        let reason = info[WorkoutProtectionPolicy.reasonKey] as? String ?? ""
        let episode = info[WorkoutProtectionPolicy.episodeKey] as? String ?? ""
        Task { @MainActor in
            WatchRecorder.shared.handleProtectionNotification(action: action, sessionID: sessionID,
                                                              reason: reason, episodeKey: episode)
        }
        completionHandler()
    }
}
