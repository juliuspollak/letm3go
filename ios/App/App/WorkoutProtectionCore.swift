import Foundation

// MARK: - Workout end protection

// Intelligent end-of-workout monitoring for manually started workouts. The rules
// live here, independent of Core Motion, Core Location and UserNotifications, so
// the iPhone, Apple Watch and native tests all make the same decision from the
// same timestamped evidence. Automatic journeys are deliberately not handled
// here: they already have AutomaticDetector and their own stop/continuation model.
enum WorkoutProtectionReason: String, Codable, Equatable {
    case vehicle
    case leftIndoorLocation
    case arrivalAtPlace
    case inactivity
}

struct WorkoutProtectionEvent: Codable, Equatable {
    var reason: WorkoutProtectionReason
    var detectedAt: Double
    // The actual end of exercise, only when evidence supports one (Core Motion's
    // recorded start of the vehicle episode or the start of sustained history).
    var suspectedEndAt: Double?
    var episodeKey: String
    var evidence: [String]
    var placeName: String?
    // Fixes after the suspected end that were retained privately, never counted
    // in the workout's route, duration or distance.
    var excludedFixes: Int?
    // Set when the person explicitly chooses Resume Workout.
    var resolvedAt: Double?
    var inactivitySeconds: Double?

    init(reason: WorkoutProtectionReason, detectedAt: Double, suspectedEndAt: Double? = nil,
         episodeKey: String, evidence: [String] = [], placeName: String? = nil,
         excludedFixes: Int? = nil, resolvedAt: Double? = nil, inactivitySeconds: Double? = nil) {
        self.reason = reason
        self.detectedAt = detectedAt
        self.suspectedEndAt = suspectedEndAt
        self.episodeKey = episodeKey
        self.evidence = evidence
        self.placeName = placeName
        self.excludedFixes = excludedFixes
        self.resolvedAt = resolvedAt
        self.inactivitySeconds = inactivitySeconds
    }
}

// Persisted with the active workout (ActivityDetails / WatchRideMeta). Optional
// and decoded defensively so older activities and Watch drafts remain readable.
struct WorkoutProtectionRecord: Codable, Equatable {
    var autoPause: WorkoutProtectionEvent?
    var remindedEpisodes: [String]
    var suppressedEpisodes: [String]
    // The reminder currently presented to the user. Cleared when they acknowledge
    // it or recording changes state, so a delayed action from an obsolete
    // notification cannot act on the workout later.
    var activeReminder: WorkoutProtectionEvent?
    static let episodeLimit = 24

    init(autoPause: WorkoutProtectionEvent? = nil, remindedEpisodes: [String] = [],
         suppressedEpisodes: [String] = [], activeReminder: WorkoutProtectionEvent? = nil) {
        self.autoPause = autoPause
        self.remindedEpisodes = remindedEpisodes
        self.suppressedEpisodes = suppressedEpisodes
        self.activeReminder = activeReminder
    }

    func hasPendingAutoPause(_ episodeKey: String) -> Bool {
        guard let event = autoPause else { return false }
        return event.episodeKey == episodeKey && event.resolvedAt == nil
    }

    func hasActiveReminder(_ reason: WorkoutProtectionReason, episodeKey: String) -> Bool {
        guard let reminder = activeReminder else { return false }
        return reminder.reason == reason && reminder.episodeKey == episodeKey
    }

    private enum CodingKeys: String, CodingKey {
        case autoPause, remindedEpisodes, suppressedEpisodes, activeReminder
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        autoPause = try? container.decodeIfPresent(WorkoutProtectionEvent.self, forKey: .autoPause)
        remindedEpisodes = (try? container.decodeIfPresent([String].self, forKey: .remindedEpisodes)) ?? []
        suppressedEpisodes = (try? container.decodeIfPresent([String].self, forKey: .suppressedEpisodes)) ?? []
        activeReminder = try? container.decodeIfPresent(WorkoutProtectionEvent.self, forKey: .activeReminder)
    }
}

enum WorkoutProtectionAction: Equatable {
    case autoPause(WorkoutProtectionEvent)
    case reminder(WorkoutProtectionEvent)
}

struct WorkoutProtectionConfiguration: Equatable {
    var sessionID: String
    var activity: String
    var indoor: Bool
    var startedAt: Double
    var initialLocation: GPSPoint?
    var savedPlaces: [SavedPlace]
    // True while Core Motion live updates are running for this workout. Missing
    // permission leaves this false; inactivity is then only judged from existing
    // location observations (and never invented from silence).
    var motionMonitoring: Bool
    var restored: WorkoutProtectionRecord?

    init(sessionID: String, activity: String, indoor: Bool, startedAt: Double,
         initialLocation: GPSPoint? = nil, savedPlaces: [SavedPlace] = [],
         motionMonitoring: Bool = false, restored: WorkoutProtectionRecord? = nil) {
        self.sessionID = sessionID
        self.activity = activity
        self.indoor = indoor
        self.startedAt = startedAt
        self.initialLocation = initialLocation
        self.savedPlaces = savedPlaces
        self.motionMonitoring = motionMonitoring
        self.restored = restored
    }
}
enum WorkoutProtectionPolicy {
    // Reuse the existing motion evidence freshness (AutomaticDetector: 30 s) and
    // retain a short bridge across Core Motion's state-change callbacks.
    static let motionFreshSeconds: Double = 30
    static let automotiveEvidenceGapSeconds: Double = 45
    // Confident high/medium vehicle motion must be sustained for 45 s. Medium
    // confidence without GPS corroboration waits the upper end of the 30–60 s
    // initial range. Historical evidence waits the conservative 60 s.
    static let automotiveConfirmationSeconds: Double = 45
    static let automotiveMediumConfirmationSeconds: Double = 60
    static let automotiveHistoryConfirmationSeconds: Double = 60
    static let automotiveResetSeconds: Double = 90
    // A confirmed departure is ~200 m beyond both the anchor and the current fix
    // uncertainty, using the same accuracy limits as route geometry (65 m).
    static let departureMeters: Double = 200
    static let departureResetMeters: Double = 100
    static let locationMaximumAge: Double = 120
    static let locationMaximumAccuracy: Double = 65
    // Existing place awareness already treats ten minutes without leaving an area
    // as a dwell. Reuse it so "arrived home" does not create a conflicting threshold.
    static let arrivalDwellSeconds: Double = DwellInference.settleSeconds
    // Existing forgotten-recording reminders run at 2 h and 6 h. Protection
    // reminders use their own prefix so the same session can be cancelled cleanly.
    static let notificationPrefix = "letm3go.workout.protection."
    static let categoryAutoPause = "LETM3GO_WORKOUT_AUTOPAUSE"
    static let categoryReminder = "LETM3GO_WORKOUT_REMINDER"
    static let endAction = "LETM3GO_WORKOUT_END"
    static let resumeAction = "LETM3GO_WORKOUT_RESUME"
    static let keepAction = "LETM3GO_WORKOUT_KEEP"
    static let sessionKey = "workoutSessionID"
    static let reasonKey = "workoutProtectionReason"
    static let episodeKey = "workoutProtectionEpisode"
    static let deviceKey = "workoutProtectionDevice"

    static func isIndoor(_ activity: String, indoor: Bool) -> Bool {
        indoor || !ActivityCapabilities.of(activity).gps
    }

    // A manual Driving workout is compatible with automotive movement. Every
    // other manual workout is not: sustained vehicle travel cannot be exercise.
    static func automotiveIncompatible(_ activity: String) -> Bool {
        activity != "Driving"
    }

    // Only activities where sustained stillness is meaningful get an inactivity
    // reminder. Strength/gym/Pilates/rope skipping/Other are deliberately absent:
    // resting between sets, yoga and low-movement exercise are legitimate.
    static func inactivitySeconds(_ activity: String) -> Double? {
        switch activity {
        case "Running": return 20 * 60
        case "Cycling", "MTB", "Road cycling": return 30 * 60
        case "Walking": return 45 * 60
        case "Hiking", "Kitesurfing": return 90 * 60
        default: return nil
        }
    }

    static func workoutDescription(_ activity: String) -> String {
        switch activity {
        case "Strength training": return "strength workout"
        case "Gym": return "general workout"
        case "MTB": return "mountain biking workout"
        case "Other": return "workout"
        default: return WatchCatalog.title(activity).lowercased() + " workout"
        }
    }

    static func notificationCategory(for reason: WorkoutProtectionReason) -> String {
        reason == .vehicle ? categoryAutoPause : categoryReminder
    }

    static func notificationIdentifier(sessionID: String, event: WorkoutProtectionEvent) -> String {
        notificationPrefix + sessionID.lowercased() + "." + event.episodeKey
    }

    // Normal recording ownership prevents both devices recording at once. If the
    // same session is ever visible on both (for example during a conflict or a
    // delayed hand-off), only the owning device presents its notification.
    static func shouldDeliverNotification(sessionID: String, remoteSessionID: String?) -> Bool {
        guard let remote = remoteSessionID, !remote.isEmpty else { return true }
        return remote.lowercased() != sessionID.lowercased()
    }
}

enum WorkoutProtectionMessage {
    static func text(for event: WorkoutProtectionEvent, activity: String) -> (title: String, body: String) {
        switch event.reason {
        case .vehicle:
            return ("Finished your workout?",
                    "Your \(WorkoutProtectionPolicy.workoutDescription(activity)) was paused because you appear to be travelling in a vehicle.")
        case .leftIndoorLocation:
            return ("Still working out?", "It looks like you've left your workout location.")
        case .arrivalAtPlace:
            return ("Still working out?", "It looks like you've arrived at \(event.placeName ?? "another location").")
        case .inactivity:
            let minutes = max(1, Int(((event.inactivitySeconds ?? 0) / 60).rounded(.down)))
            return ("Still working out?",
                    "Your \(WorkoutProtectionPolicy.workoutDescription(activity)) has had no movement for \(minutes) minutes.")
        }
    }
}

// The single shared state machine. Every observation method is deterministic:
// it takes the evidence's timestamps and the caller's `now`, never the wall clock.
struct WorkoutProtectionEngine {
    let configuration: WorkoutProtectionConfiguration
    private(set) var isRecording: Bool
    private(set) var record: WorkoutProtectionRecord
    private var reminded: Set<String>
    private var suppressed: Set<String>
    private var lastMotion: MotionEvidence?
    private var lastHeartRateAt: Double?
    private var automotiveStart: Double?
    private var automotiveLastSeen: Double?
    private var automotiveLastEvidenceAt: Double?
    private var automotiveQuietSince: Double?
    private var automotiveConfidence = "low"
    private var automotiveGPSCorroborated = false
    private var suppressAutomotiveUntilCleared = false
    private var segmentStartedAt: Double
    private var lastActivityAt: Double
    private var lastValidLocation: GPSPoint?
    private var anchor: GPSPoint?
    private var anchorPlaceID: String?
    private var leftAnchorPlace = false
    private var activeDepartureEpisode: String?
    private var insidePlaceSince: (id: String, name: String, since: Double)?
    private var activeArrivalEpisode: String?

    init(configuration: WorkoutProtectionConfiguration) {
        self.configuration = configuration
        let restored = configuration.restored ?? WorkoutProtectionRecord()
        record = restored
        reminded = Set(restored.remindedEpisodes)
        suppressed = Set(restored.suppressedEpisodes)
        // A resolved automatic pause with a still-suppressed episode means the user
        // resumed while that vehicle journey may still be continuing. Restore the
        // suppression after backgrounding, suspension or relaunch too.
        suppressAutomotiveUntilCleared = restored.autoPause?.resolvedAt != nil &&
            restored.suppressedEpisodes.contains { $0.hasPrefix("vehicle-") }
        if suppressAutomotiveUntilCleared {
            automotiveLastEvidenceAt = restored.autoPause?.resolvedAt
        }
        // A resolved automatic pause is an active recording again; only an
        // unresolved one is paused. Callers still apply the persisted trip state.
        isRecording = restored.autoPause.map { $0.resolvedAt != nil } ?? true
        segmentStartedAt = configuration.startedAt
        lastActivityAt = configuration.startedAt
        anchor = configuration.initialLocation
        if let initial = configuration.initialLocation,
           let place = configuration.savedPlaces.naming(initial) {
            anchorPlaceID = place.id
        }
    }

    private mutating func syncRecord() {
        record.remindedEpisodes = Array(reminded.sorted().suffix(WorkoutProtectionRecord.episodeLimit))
        record.suppressedEpisodes = Array(suppressed.sorted().suffix(WorkoutProtectionRecord.episodeLimit))
    }

    private mutating func resetAutomotiveCandidate() {
        automotiveStart = nil
        automotiveLastSeen = nil
        automotiveConfidence = "low"
        automotiveGPSCorroborated = false
    }

    private mutating func clearActiveReminder(ifEpisode key: String? = nil) {
        guard let reminder = record.activeReminder else { return }
        if let key, reminder.episodeKey != key { return }
        record.activeReminder = nil
    }

    private mutating func clearVehicleSuppression() {
        let before = suppressed.count
        suppressed = suppressed.filter { !$0.hasPrefix("vehicle-") }
        automotiveLastEvidenceAt = nil
        automotiveQuietSince = nil
        suppressAutomotiveUntilCleared = false
        if suppressed.count != before { syncRecord() }
    }

    // Call with the workout's real transition. Resuming resolves an automatic pause
    // and suppresses the same vehicle episode; the engine never resumes by itself.
    mutating func setRecording(_ recording: Bool, at now: Double) {
        if recording {
            if !isRecording {
                var vehicleSuppression = suppressAutomotiveUntilCleared ||
                    (record.autoPause?.resolvedAt != nil && suppressed.contains { $0.hasPrefix("vehicle-") })
                if let auto = record.autoPause, auto.resolvedAt == nil {
                    record.autoPause?.resolvedAt = now
                    suppressed.insert(auto.episodeKey)
                    vehicleSuppression = true
                }
                if vehicleSuppression {
                    // The same vehicle journey may still be in progress. Start a fresh
                    // quiet window at resume; only observed non-automotive evidence
                    // covering the reset interval can clear it.
                    suppressAutomotiveUntilCleared = true
                    automotiveLastEvidenceAt = now
                    automotiveQuietSince = nil
                }
                segmentStartedAt = now
                lastActivityAt = max(lastActivityAt, now)
                resetAutomotiveCandidate()
                insidePlaceSince = nil
                activeDepartureEpisode = nil
                activeArrivalEpisode = nil
                clearActiveReminder()
                syncRecord()
            }
            isRecording = true
        } else {
            resetAutomotiveCandidate()
            automotiveQuietSince = nil
            if isRecording {
                insidePlaceSince = nil
                activeDepartureEpisode = nil
                activeArrivalEpisode = nil
                clearActiveReminder()
                syncRecord()
            }
            isRecording = false
        }
    }

    // The person chose Keep Recording for a lower-confidence reminder, or Resume
    // Workout for an automatic pause. Acknowledged evidence is never repeated for
    // the same episode; a new episode has a new key.
    mutating func acknowledge(reason: WorkoutProtectionReason, episodeKey: String) {
        if reason == .vehicle {
            suppressed.insert(episodeKey)
        } else {
            reminded.insert(episodeKey)
            clearActiveReminder(ifEpisode: episodeKey)
        }
        syncRecord()
    }

    // The legacy 2 h / 6 h forgotten-recording reminders share the same actionable
    // notification category. Keeping one records its episode in the existing
    // persisted suppression list so its delayed End action is rejected too.
    mutating func acknowledgeReminder(episodeKey: String) {
        guard !episodeKey.isEmpty else { return }
        suppressed.insert(episodeKey)
        syncRecord()
    }

    // Notification actions are accepted only for the state they were created for:
    // an unresolved automatic pause, or the currently presented reminder. Repeating
    // an action after acknowledgement, pause/resume or completion is ignored.
    func acceptsNotificationAction(_ action: String, reason: WorkoutProtectionReason, episodeKey: String) -> Bool {
        guard !episodeKey.isEmpty else { return false }
        switch reason {
        case .vehicle:
            guard action == WorkoutProtectionPolicy.endAction || action == WorkoutProtectionPolicy.resumeAction else { return false }
            return !isRecording && record.hasPendingAutoPause(episodeKey)
        default:
            guard isRecording,
                  action == WorkoutProtectionPolicy.endAction || action == WorkoutProtectionPolicy.keepAction else { return false }
            return record.hasActiveReminder(reason, episodeKey: episodeKey)
        }
    }

    // The caller's existing pause transition may retain later fixes privately.
    // Keep the persisted event in sync with how many were excluded.
    mutating func noteAutoPauseExcludedFixes(_ count: Int) {
        record.autoPause?.excludedFixes = count
        syncRecord()
    }

    // Apple Watch heart-rate readings are supporting evidence that exercise is
    // still happening during a rest: they only defer an inactivity reminder and
    // never suppress vehicle detection or auto-pause.
    mutating func observeHeartRate(bpm: Double, at time: Double) {
        guard isRecording, bpm.isFinite, bpm >= 100, bpm <= 230, time.isFinite else { return }
        lastHeartRateAt = time
        lastActivityAt = max(lastActivityAt, time)
        if record.activeReminder?.reason == .inactivity { clearActiveReminder() }
    }
}

extension WorkoutProtectionEngine {
    // Live Core Motion. Returns an automatic pause once sustained automotive
    // movement is confirmed for an incompatible workout; the caller performs the
    // existing pause transition and shows the actionable notification.
    mutating func observe(motion: MotionEvidence, now: Double) -> WorkoutProtectionAction? {
        guard isRecording else { return nil }
        lastMotion = motion
        let fresh = now >= motion.timestamp && now - motion.timestamp <= WorkoutProtectionPolicy.motionFreshSeconds
        if fresh && AutomaticDetector.credibleMovement(motion, now: now) {
            lastActivityAt = max(lastActivityAt, now)
            if record.activeReminder?.reason == .inactivity { clearActiveReminder() }
        }
        guard WorkoutProtectionPolicy.automotiveIncompatible(configuration.activity) else {
            resetAutomotiveCandidate()
            return nil
        }
        guard fresh else {
            if let last = automotiveLastSeen,
               now - last > WorkoutProtectionPolicy.automotiveEvidenceGapSeconds {
                resetAutomotiveCandidate()
            }
            return nil
        }
        let driving = motion.types.contains("Driving")
        let stationary = motion.types.contains("Stationary")
        let gpsMoving = gpsCorroboratesVehicle(now: now)
        let moving = driving && (!stationary || gpsMoving)
        let confident = motion.confidence != "low"
        let nonAutomotive = confident && !moving &&
            motion.types.contains { ["Stationary", "Walking", "Running", "Cycling"].contains($0) }
        if suppressAutomotiveUntilCleared {
            if confident && moving {
                if let quiet = automotiveQuietSince,
                   let start = motionEpisodeStart(motion, now: now),
                   start - quiet >= WorkoutProtectionPolicy.automotiveResetSeconds {
                    // A verified quiet interval ended before this new vehicle episode.
                    clearVehicleSuppression()
                } else {
                    // Still the resumed journey; missing callbacks never expire it.
                    automotiveLastEvidenceAt = max(automotiveLastEvidenceAt ?? now, now)
                    automotiveQuietSince = nil
                    resetAutomotiveCandidate()
                    return nil
                }
            } else if nonAutomotive {
                if let quiet = automotiveQuietSince {
                    if now - quiet >= WorkoutProtectionPolicy.automotiveResetSeconds {
                        clearVehicleSuppression()
                    }
                } else {
                    automotiveQuietSince = now
                }
                resetAutomotiveCandidate()
                return nil
            } else {
                resetAutomotiveCandidate()
                return nil
            }
        }
        guard driving, confident, moving else {
            resetAutomotiveCandidate()
            return nil
        }
        let highConfidence = motion.confidence == "high" || gpsMoving
        let started = reliableAutomotiveStart(motion, now: now)
        automotiveStart = min(automotiveStart ?? started, started)
        automotiveLastSeen = now
        automotiveLastEvidenceAt = now
        automotiveConfidence = highConfidence ? "high" : "medium"
        automotiveGPSCorroborated = automotiveGPSCorroborated || gpsMoving
        let confirmed = automotiveConfidence == "high" || automotiveGPSCorroborated
        let required = confirmed ? WorkoutProtectionPolicy.automotiveConfirmationSeconds
            : WorkoutProtectionPolicy.automotiveMediumConfirmationSeconds
        let since = automotiveStart ?? started
        guard now - since >= required else { return nil }
        let suspectedEnd = max(segmentStartedAt, since)
        let key = "vehicle-\(Int(suspectedEnd.rounded()))"
        if suppressAutomotiveUntilCleared || suppressed.contains(key) || reminded.contains(key) { return nil }
        var evidence = ["Core Motion: Driving (\(motion.confidence))",
                        "Sustained automotive movement for \(Int(now - since))s"]
        if automotiveGPSCorroborated { evidence.append("GPS speed corroborated vehicle movement") }
        let event = WorkoutProtectionEvent(reason: .vehicle, detectedAt: now, suspectedEndAt: suspectedEnd,
                                           episodeKey: key, evidence: evidence)
        record.autoPause = event
        clearActiveReminder()
        reminded.insert(key)
        resetAutomotiveCandidate()
        isRecording = false
        syncRecord()
        return .autoPause(event)
    }

    private func reliableAutomotiveStart(_ motion: MotionEvidence, now: Double) -> Double {
        let start = motion.startedAt
        if start.isFinite, start > 0, start <= now, now - start <= 300,
           start >= configuration.startedAt - 5 {
            return max(segmentStartedAt, start)
        }
        return max(segmentStartedAt, now)
    }

    private func motionEpisodeStart(_ motion: MotionEvidence, now: Double) -> Double? {
        let start = motion.startedAt
        guard start.isFinite, start > 0, start <= now else { return nil }
        return start
    }

    private func gpsCorroboratesVehicle(now: Double) -> Bool {
        guard let fix = lastValidLocation,
              now - fix.timestamp >= 0, now - fix.timestamp <= 20,
              fix.accuracy >= 0, fix.accuracy <= 35, fix.speed >= 6 else { return false }
        return true
    }
}

extension WorkoutProtectionEngine {
    // Existing location observations only: the caller never starts GPS for an
    // indoor workout just to call this. A stale or inaccurate fix is ignored.
    mutating func observe(location point: GPSPoint, now: Double) -> WorkoutProtectionAction? {
        guard isRecording, validLocation(point, now: now) else { return nil }
        let measuredSpeed = movementSpeed(to: point)
        if (point.speed >= 0.8 && point.speed <= 35) || (measuredSpeed.map { $0 >= 0.8 && $0 <= 35 } ?? false) {
            lastActivityAt = max(lastActivityAt, now)
            if record.activeReminder?.reason == .inactivity { clearActiveReminder() }
        }
        lastValidLocation = point
        if anchor == nil {
            anchor = point
            anchorPlaceID = configuration.savedPlaces.naming(point)?.id
        }
        let place = configuration.savedPlaces.naming(point)
        if let startPlace = anchorPlaceID, place?.id != startPlace { leftAnchorPlace = true }
        if configuration.indoor, let anchor {
            let reach = anchor.distance(to: point) - max(anchor.accuracy, point.accuracy) / 2
            if reach >= WorkoutProtectionPolicy.departureMeters {
                if activeDepartureEpisode == nil {
                    activeDepartureEpisode = "departure-\(Int(now.rounded()))"
                }
                if let key = activeDepartureEpisode, !reminded.contains(key), !suppressed.contains(key) {
                    let event = WorkoutProtectionEvent(
                        reason: .leftIndoorLocation, detectedAt: now, episodeKey: key,
                        evidence: ["Confirmed departure \(Int(reach)) m from the indoor workout location"])
                    record.activeReminder = event
                    reminded.insert(key)
                    syncRecord()
                    return .reminder(event)
                }
            } else if reach <= WorkoutProtectionPolicy.departureResetMeters {
                if let active = activeDepartureEpisode {
                    activeDepartureEpisode = nil
                    clearActiveReminder(ifEpisode: active)
                }
            }
        }
        if let place {
            if insidePlaceSince?.id != place.id {
                if let active = activeArrivalEpisode {
                    activeArrivalEpisode = nil
                    clearActiveReminder(ifEpisode: active)
                }
                insidePlaceSince = (place.id != anchorPlaceID || leftAnchorPlace)
                    ? (id: place.id, name: place.name, since: now) : nil
            }
            if let inside = insidePlaceSince, inside.id == place.id,
               now - inside.since >= WorkoutProtectionPolicy.arrivalDwellSeconds {
                let key = activeArrivalEpisode ?? "arrival-\(place.id)-\(Int(inside.since.rounded()))"
                activeArrivalEpisode = key
                if !reminded.contains(key), !suppressed.contains(key) {
                    let event = WorkoutProtectionEvent(
                        reason: .arrivalAtPlace, detectedAt: now, episodeKey: key,
                        evidence: ["Stayed at \(place.name) for \(Int(now - inside.since))s"],
                        placeName: place.name)
                    record.activeReminder = event
                    reminded.insert(key)
                    syncRecord()
                    return .reminder(event)
                }
            }
        } else {
            if let active = activeArrivalEpisode {
                activeArrivalEpisode = nil
                clearActiveReminder(ifEpisode: active)
            }
            insidePlaceSince = nil
        }
        return nil
    }

    // Called by the existing 30-second recorder timer, after a wake-up and on a
    // foreground return. Handles extended inactivity and expires stale evidence.
    mutating func tick(now: Double) -> WorkoutProtectionAction? {
        guard isRecording else { return nil }
        if let last = automotiveLastSeen,
           now - last > WorkoutProtectionPolicy.automotiveEvidenceGapSeconds {
            resetAutomotiveCandidate()
        }
        guard let threshold = WorkoutProtectionPolicy.inactivitySeconds(configuration.activity) else { return nil }
        let observed = configuration.motionMonitoring || lastMotion != nil || lastValidLocation != nil || lastHeartRateAt != nil
        guard observed else { return nil }
        let silent = now - lastActivityAt
        guard silent >= threshold else { return nil }
        let key = "inactivity-\(Int(lastActivityAt.rounded()))"
        if reminded.contains(key) || suppressed.contains(key) { return nil }
        let event = WorkoutProtectionEvent(
            reason: .inactivity, detectedAt: now, episodeKey: key,
            evidence: ["No movement observed for \(Int(silent / 60)) minutes"],
            inactivitySeconds: silent)
        record.activeReminder = event
        reminded.insert(key)
        syncRecord()
        return .reminder(event)
    }

    private func validLocation(_ point: GPSPoint, now: Double) -> Bool {
        point.latitude.isFinite && point.longitude.isFinite &&
            abs(point.latitude) <= 90 && abs(point.longitude) <= 180 &&
            point.accuracy >= 0 && point.accuracy <= WorkoutProtectionPolicy.locationMaximumAccuracy &&
            point.timestamp.isFinite && point.timestamp <= now + 5 &&
            now - point.timestamp <= WorkoutProtectionPolicy.locationMaximumAge
    }

    private func movementSpeed(to point: GPSPoint) -> Double? {
        guard let previous = lastValidLocation else { return nil }
        let seconds = point.timestamp - previous.timestamp
        guard seconds > 0, seconds <= 30 else { return nil }
        let distance = previous.distance(to: point)
        let accuracyFloor = max(5, (previous.accuracy + point.accuracy) / 2)
        guard distance >= accuracyFloor else { return nil }
        return distance / seconds
    }
}

extension WorkoutProtectionEngine {
    // Core Motion history for a period the process did not observe live (locked,
    // suspended or relaunched). Marks are coarse state changes; a confident
    // vehicle span lasting at least 60 s confirms the same automatic pause, at
    // the start of that span, without inventing an end time.
    mutating func observe(history marks: [MotionMark], from: Double, to: Double,
                          now: Double) -> WorkoutProtectionAction? {
        guard isRecording else { return nil }
        let ordered = marks.sorted { $0.at < $1.at }
        if !ordered.isEmpty, lastMotion == nil {
            lastMotion = MotionEvidence(types: [], confidence: "low", timestamp: min(to, now), continuous: true)
        }
        struct Span { var start: Double; var end: Double; var kind: String; var confident: Bool }
        var spans: [Span] = []
        for (index, mark) in ordered.enumerated() {
            let start = max(mark.at, from)
            let end = min(index + 1 < ordered.count ? ordered[index + 1].at : to, to)
            guard end > start else { continue }
            spans.append(Span(start: start, end: end, kind: mark.kind, confident: mark.confident))
        }
        if let movementEnd = spans.filter({ $0.confident && ["walking", "cycling"].contains($0.kind) }).map(\.end).max() {
            lastActivityAt = max(lastActivityAt, movementEnd)
        }
        if !WorkoutProtectionPolicy.automotiveIncompatible(configuration.activity),
           let vehicleEnd = spans.filter({ $0.confident && $0.kind == "vehicle" }).map(\.end).max() {
            lastActivityAt = max(lastActivityAt, vehicleEnd)
            return nil
        }
        guard WorkoutProtectionPolicy.automotiveIncompatible(configuration.activity) else { return nil }
        for span in spans where span.confident {
            let evidenceEnd = max(span.start, min(span.end, now))
            if span.kind == "vehicle" {
                if suppressAutomotiveUntilCleared {
                    if let quiet = automotiveQuietSince,
                       span.start - quiet >= WorkoutProtectionPolicy.automotiveResetSeconds {
                        clearVehicleSuppression()
                    } else {
                        automotiveLastEvidenceAt = max(automotiveLastEvidenceAt ?? evidenceEnd, evidenceEnd)
                        automotiveQuietSince = nil
                        continue
                    }
                }
                let start = max(span.start, segmentStartedAt)
                let end = max(start, min(span.end, now))
                let seconds = end - start
                guard seconds >= WorkoutProtectionPolicy.automotiveHistoryConfirmationSeconds else { continue }
                let key = "vehicle-\(Int(start.rounded()))"
                if suppressed.contains(key) || reminded.contains(key) { continue }
                let event = WorkoutProtectionEvent(
                    reason: .vehicle, detectedAt: now, suspectedEndAt: start, episodeKey: key,
                    evidence: ["Core Motion history: sustained vehicle movement for \(Int(seconds))s"])
                record.autoPause = event
                clearActiveReminder()
                reminded.insert(key)
                resetAutomotiveCandidate()
                isRecording = false
                syncRecord()
                return .autoPause(event)
            }
            if suppressAutomotiveUntilCleared,
               ["walking", "cycling", "stationary", "parkedVehicle"].contains(span.kind) {
                let quietStart = max(span.start, automotiveLastEvidenceAt ?? span.start)
                let quietEnd = max(quietStart, evidenceEnd)
                if quietEnd - quietStart >= WorkoutProtectionPolicy.automotiveResetSeconds {
                    // A genuine quiet break since the resumed journey: a later vehicle
                    // span is a new journey and may be evaluated normally.
                    clearVehicleSuppression()
                } else if quietEnd > quietStart {
                    automotiveQuietSince = min(automotiveQuietSince ?? quietStart, quietStart)
                }
            }
        }
        return nil
    }
}

extension RecordedActivity {
    // Pause at the suspected end of exercise, preserving later fixes privately
    // and recomputing the route's distance. No interpolated timestamp or route
    // is created; all retained fixes are real observations.
    @discardableResult
    mutating func pauseForWorkoutProtection(at cutoff: Double, now: Double, record: WorkoutProtectionRecord) -> Int {
        guard state == "recording" else { return 0 }
        let start = resumedAt ?? startedAt
        let safe = max(startedAt, min(max(start, cutoff), now))
        var excluded = 0
        if let last = points.last, last.timestamp > safe {
            let after = points.filter { $0.timestamp > safe }
            excluded = after.count
            preservePrivateRoute(after)
            points.removeAll { $0.timestamp > safe }
            distanceMeters = measuredDistance
        }
        pause(at: safe)
        var metadata = details ?? ActivityDetails()
        var stored = record
        if var auto = stored.autoPause { auto.excludedFixes = excluded; stored.autoPause = auto }
        metadata.endProtection = stored
        metadata.trackingNotes = Array(((metadata.trackingNotes ?? []) + [
            "Workout automatically paused after sustained vehicle movement",
            "Fixes after the suspected end excluded from duration and distance: \(excluded)"
        ]).suffix(24))
        details = metadata
        updatedAt = now
        return excluded
    }
}

extension WatchRideDraft {
    // WatchRecorder's existing pause already removes later fixes and heart rate
    // and rebuilds metrics. This records why it paused and how many fixes were set
    // aside, while keeping the rigorous duration/health rules in one place.
    @discardableResult
    mutating func pauseForWorkoutProtection(at cutoff: Double, record: WorkoutProtectionRecord) -> Int {
        guard state == "recording" else { return 0 }
        let before = points.count
        pause(at: cutoff)
        var stored = record
        let excluded = max(0, before - points.count)
        if var auto = stored.autoPause { auto.excludedFixes = excluded; stored.autoPause = auto }
        endProtection = stored
        return excluded
    }
}

