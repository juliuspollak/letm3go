import Foundation
import CoreLocation
import CoreMotion

// iPhone integration for the shared WorkoutProtectionEngine. It reuses the
// existing manual workout state, Core Motion updates, location observations,
// saved places, pause/resume/finish transitions and persistence.
extension LocationRecorder {
    func protectionPresence(_ trip: RecordedActivity, now: Double = Date().timeIntervalSince1970) -> RecordingPresence {
        RecordingPresence(device: RecordingPresence.iPhone, ownerID: ownerID, sessionID: trip.id,
                          activity: trip.activity, state: trip.state == "recording" ? "recording" : "paused",
                          startedAt: trip.startedAt, updatedAt: now)
    }

    func configureWorkoutProtectionFromActive() {
        guard let trip = active else {
            workoutProtection = nil
            WorkoutNotificationCenter.shared.refresh(iphone: nil, watch: WatchSessionManager.shared.watchRecording)
            return
        }
        let now = Date().timeIntervalSince1970
        let authorized = CMMotionActivityManager.isActivityAvailable() &&
            CMMotionActivityManager.authorizationStatus() == .authorized
        let configuration = WorkoutProtectionConfiguration(
            sessionID: trip.id, activity: trip.activity, indoor: !trip.requiresGPS,
            startedAt: trip.startedAt, initialLocation: protectionAnchor(for: trip),
            savedPlaces: places, motionMonitoring: authorized && trip.state == "recording",
            restored: trip.details?.endProtection)
        var engine = WorkoutProtectionEngine(configuration: configuration)
        engine.setRecording(trip.state == "recording", at: now)
        workoutProtection = engine
        protectionLastMotionAt = trip.startedAt
        if trip.state == "recording" { startWorkoutProtectionMonitoring() }
        // A background/foreground relaunch is a legitimate wake: immediately
        // evaluate Core Motion history for the period the process did not observe.
        tickWorkoutProtection(now: now)
    }

    private func protectionAnchor(for trip: RecordedActivity) -> GPSPoint? {
        if trip.requiresGPS, let last = trip.points.last { return last }
        let now = Date().timeIntervalSince1970
        if let fix = lastShareFix, now - fix.timestamp.timeIntervalSince1970 <= WorkoutProtectionPolicy.locationMaximumAge,
           fix.horizontalAccuracy >= 0, fix.horizontalAccuracy <= WorkoutProtectionPolicy.locationMaximumAccuracy {
            return sharePoint(fix)
        }
        if let fix = manager.location, now - fix.timestamp.timeIntervalSince1970 <= WorkoutProtectionPolicy.locationMaximumAge,
           fix.horizontalAccuracy >= 0, fix.horizontalAccuracy <= WorkoutProtectionPolicy.locationMaximumAccuracy {
            return sharePoint(fix)
        }
        return nil
    }

    func startWorkoutProtectionMonitoring() {
        guard active?.state == "recording" else { return }
        if CMMotionActivityManager.isActivityAvailable() { startMotionUpdates() }
        WorkoutNotificationCenter.shared.requestAuthorizationIfNeeded()
        refreshWorkoutProtectionNotifications()
    }

    func refreshWorkoutProtectionNotifications(now: Double = Date().timeIntervalSince1970) {
        let iphone = active.map { protectionPresence($0, now: now) }
        WorkoutNotificationCenter.shared.refresh(iphone: iphone, watch: currentWatchRecording, now: now)
    }

    func noteWorkoutProtectionMotion(_ evidence: MotionEvidence, now: Double) {
        guard let trip = active, trip.state == "recording",
              var engine = workoutProtection, engine.configuration.sessionID == trip.id else { return }
        protectionLastMotionAt = max(protectionLastMotionAt ?? 0, now)
        let before = engine.record
        let action = engine.observe(motion: evidence, now: now)
        workoutProtection = engine
        if let action {
            applyWorkoutProtection(action, tripID: trip.id)
        } else if engine.record != before {
            persistWorkoutProtectionRecord(engine.record, tripID: trip.id)
        }
    }

    func noteWorkoutProtectionLocation(_ locations: [CLLocation], now: Double = Date().timeIntervalSince1970) {
        guard let trip = active, trip.state == "recording",
              var engine = workoutProtection, engine.configuration.sessionID == trip.id else { return }
        let before = engine.record
        var action: WorkoutProtectionAction?
        for location in locations {
            let point = GPSPoint(latitude: location.coordinate.latitude, longitude: location.coordinate.longitude,
                                 timestamp: location.timestamp.timeIntervalSince1970,
                                 accuracy: location.horizontalAccuracy, altitude: location.altitude,
                                 speed: max(0, location.speed))
            action = engine.observe(location: point, now: now)
            if action != nil { break }
        }
        workoutProtection = engine
        if let action {
            applyWorkoutProtection(action, tripID: trip.id)
        } else if engine.record != before {
            persistWorkoutProtectionRecord(engine.record, tripID: trip.id)
        }
    }

    func tickWorkoutProtection(now: Double = Date().timeIntervalSince1970) {
        recoverWorkoutProtectionHistory(now: now)
        guard let trip = active, trip.state == "recording",
              var engine = workoutProtection, engine.configuration.sessionID == trip.id else {
            refreshWorkoutProtectionNotifications(now: now)
            return
        }
        let before = engine.record
        let action = engine.tick(now: now)
        workoutProtection = engine
        if let action {
            applyWorkoutProtection(action, tripID: trip.id)
        } else if engine.record != before {
            persistWorkoutProtectionRecord(engine.record, tripID: trip.id)
        }
        refreshWorkoutProtectionNotifications(now: now)
    }
}

extension LocationRecorder {
    func recoverWorkoutProtectionHistory(now: Double = Date().timeIntervalSince1970) {
        guard let trip = active, trip.state == "recording", let engine = workoutProtection,
              engine.configuration.sessionID == trip.id, !protectionHistoryInFlight,
              motionHistory.authorisation == "authorized" else { return }
        let from = max(trip.resumedAt ?? trip.startedAt, protectionLastMotionAt ?? trip.startedAt)
        guard now - from >= 60 else { return }
        protectionHistoryInFlight = true
        let owner = ownerID, sessionID = trip.id
        motionHistory.query(from: from, to: now) { [weak self] marks in
            guard let self else { return }
            self.protectionHistoryInFlight = false
            guard let marks, self.ownerID == owner, let current = self.active, current.id == sessionID,
                  current.state == "recording", var engine = self.workoutProtection,
                  engine.configuration.sessionID == sessionID else { return }
            self.protectionLastMotionAt = max(self.protectionLastMotionAt ?? from, now)
            let before = engine.record
            let action = engine.observe(history: marks, from: from, to: now, now: now)
            self.workoutProtection = engine
            if let action {
                self.applyWorkoutProtection(action, tripID: sessionID)
            } else if engine.record != before {
                self.persistWorkoutProtectionRecord(engine.record, tripID: sessionID)
            }
            self.refreshWorkoutProtectionNotifications(now: now)
        }
    }

    private func applyWorkoutProtection(_ action: WorkoutProtectionAction, tripID: String) {
        guard let trip = active, trip.id == tripID else { return }
        switch action {
        case .autoPause(let event):
            guard trip.state == "recording" else { return }
            let suspected = event.suspectedEndAt ?? event.detectedAt
            do {
                try transition("pause", at: suspected, protectionEvent: event)
                if WorkoutProtectionPolicy.shouldDeliverNotification(sessionID: trip.id,
                    remoteSessionID: currentWatchRecording?.sessionID) {
                    WorkoutNotificationCenter.shared.notify(event: event, activity: trip.activity,
                                                            sessionID: trip.id, device: RecordingPresence.iPhone)
                }
                recordDiagnostic("protection", "Workout automatically paused after sustained vehicle movement",
                                 details: ["suspectedEndAt": String(Int(suspected)), "episode": event.episodeKey])
                notifyJourneyChange()
                WatchSessionManager.shared.noteRecorderChanged(force: true)
            } catch {
                recordDiagnostic("error", "Workout could not be paused automatically",
                                 details: ["reason": error.localizedDescription])
            }
        case .reminder(let event):
            guard trip.state == "recording" else { return }
            if let record = workoutProtection?.record { persistWorkoutProtectionRecord(record, tripID: trip.id) }
            if WorkoutProtectionPolicy.shouldDeliverNotification(sessionID: trip.id,
                remoteSessionID: currentWatchRecording?.sessionID) {
                WorkoutNotificationCenter.shared.notify(event: event, activity: trip.activity,
                                                        sessionID: trip.id, device: RecordingPresence.iPhone)
            }
            recordDiagnostic("protection", "Workout end reminder sent",
                             details: ["reason": event.reason.rawValue, "episode": event.episodeKey])
        }
    }

    func persistWorkoutProtectionRecord(_ record: WorkoutProtectionRecord, tripID: String) {
        guard var trip = active, trip.id == tripID, let storage else { return }
        var details = trip.details ?? ActivityDetails()
        details.endProtection = record
        trip.details = details
        trip.updatedAt = Date().timeIntervalSince1970
        do { try storage.save(trip); active = trip }
        catch { lastError = "Workout protection state could not be saved: \(error.localizedDescription)" }
    }

    // Notification actions use the same explicit transitions as the app. A stale
    // or repeated action is harmless because it must match the current session,
    // state and still-active reminder episode.
    func handleWorkoutProtectionNotification(action: String, sessionID: String, reason: String,
                                             episodeKey: String, deliveredAt: Double) {
        guard let trip = active, trip.id.lowercased() == sessionID.lowercased() else { return }
        let now = Date().timeIntervalSince1970
        if workoutProtection?.configuration.sessionID != trip.id { configureWorkoutProtectionFromActive() }
        guard let engine = workoutProtection, engine.configuration.sessionID == trip.id else { return }
        let protectionReason = WorkoutProtectionReason(rawValue: reason)
        if let protectionReason {
            guard engine.acceptsNotificationAction(action, reason: protectionReason, episodeKey: episodeKey) else { return }
            if protectionReason == .vehicle {
                guard trip.state == "paused" else { return }
            } else {
                guard trip.state == "recording" else { return }
            }
        } else if reason == "longRunning" {
            guard action == WorkoutProtectionPolicy.endAction || action == WorkoutProtectionPolicy.keepAction,
                  !engine.record.suppressedEpisodes.contains(episodeKey),
                  currentLongRunningReminder(episodeKey, trip: trip, now: now) else { return }
            if trip.state == "recording", let resumedAt = trip.resumedAt, deliveredAt < resumedAt { return }
        } else {
            return
        }
        switch action {
        case WorkoutProtectionPolicy.endAction:
            do {
                try transition("finish")
                WorkoutNotificationCenter.shared.cancel(sessionID: sessionID)
                notifyJourneyChange()
                WatchSessionManager.shared.noteRecorderChanged(force: true)
            } catch {
                lastError = "Workout could not be finished: \(error.localizedDescription)"
            }
        case WorkoutProtectionPolicy.resumeAction:
            guard trip.state == "paused" else { return }
            do {
                try transition("resume")
                notifyJourneyChange()
                WatchSessionManager.shared.noteRecorderChanged(force: true)
            } catch {
                lastError = "Workout could not be resumed: \(error.localizedDescription)"
            }
        case WorkoutProtectionPolicy.keepAction:
            guard var engine = workoutProtection, engine.configuration.sessionID == trip.id else { return }
            if let reason = protectionReason {
                guard trip.state == "recording" else { return }
                engine.acknowledge(reason: reason, episodeKey: episodeKey)
                recordDiagnostic("protection", "Workout end reminder kept recording",
                                 details: ["reason": reason.rawValue, "episode": episodeKey])
            } else {
                engine.acknowledgeReminder(episodeKey: episodeKey)
                recordDiagnostic("protection", "Long-running workout reminder kept recording",
                                 details: ["episode": episodeKey])
            }
            workoutProtection = engine
            persistWorkoutProtectionRecord(engine.record, tripID: trip.id)
        default:
            break
        }
    }

    private func currentLongRunningReminder(_ episodeKey: String, trip: RecordedActivity, now: Double) -> Bool {
        guard !episodeKey.isEmpty else { return false }
        let presence = protectionPresence(trip, now: now)
        return ForgottenRecording.reminders(for: presence, now: now).contains { $0.id == episodeKey }
    }

    func requestOpenActiveWorkout() {
        guard active != nil || automaticTrip != nil else { return }
        if let handler = openRecordingRequestHandler { handler() } else { pendingOpenRecordingRequest = true }
    }

    func flushPendingOpenRecordingRequest() {
        guard pendingOpenRecordingRequest, let handler = openRecordingRequestHandler else { return }
        pendingOpenRecordingRequest = false
        handler()
    }
}
