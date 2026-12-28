import Foundation

// MARK: Intelligent workout end protection
func workoutProtectionTests(_ check: (Bool, String) -> Void) {
func protectionFix(_ metres: Double, _ time: Double, speed: Double, accuracy: Double = 8) -> GPSPoint {
    GPSPoint(latitude: -33 + metres / 111_320, longitude: 151, timestamp: time, accuracy: accuracy, altitude: 0, speed: speed)
}

func protectionMotion(_ types: [String], _ confidence: String, at time: Double, startedAt: Double? = nil) -> MotionEvidence {
    MotionEvidence(types: types, confidence: confidence, timestamp: time, continuous: true, startedAt: startedAt ?? time)
}
func protectionConfig(_ activity: String, indoor: Bool, start: Double, places: [SavedPlace] = [],
                      initial: GPSPoint? = nil, monitoring: Bool = true) -> WorkoutProtectionConfiguration {
    WorkoutProtectionConfiguration(sessionID: "session-\(activity)", activity: activity, indoor: indoor,
                                   startedAt: start, initialLocation: initial, savedPlaces: places,
                                   motionMonitoring: monitoring)
}
do {
    // Indoor strength workout followed by driving home.
    var engine = WorkoutProtectionEngine(configuration: protectionConfig("Strength training", indoor: true, start: 1000))
    engine.setRecording(true, at: 1000)
    check(engine.observe(motion: protectionMotion(["Driving"], "high", at: 2000, startedAt: 1990), now: 2000) == nil,
          "brief vehicle motion does not pause a strength workout")
    let action = engine.observe(motion: protectionMotion(["Driving"], "high", at: 2040, startedAt: 1990), now: 2040)
    guard case .autoPause(let event)? = action else { fatalError("sustained high-confidence vehicle movement must auto-pause") }
    check(event.suspectedEndAt == 1990, "the suspected end is Core Motion's vehicle episode start")
    check(engine.record.hasPendingAutoPause(event.episodeKey) && !engine.record.hasPendingAutoPause("older"), "only the current pause accepts notification actions")
    check(!engine.isRecording, "auto-paused engine stops monitoring until the user resumes")
    check(engine.tick(now: 9000) == nil && engine.observe(motion: protectionMotion(["Driving"], "high", at: 2050, startedAt: 1990), now: 2050) == nil,
          "an ignored automatic-pause notification never repeats or silently finishes")
    let message = WorkoutProtectionMessage.text(for: event, activity: "Strength training")
    check(message.title == "Finished your workout?" &&
          message.body == "Your strength workout was paused because you appear to be travelling in a vehicle.",
          "automatic-pause notification explains why the workout was paused")
    check(WorkoutProtectionPolicy.notificationCategory(for: .vehicle) == WorkoutProtectionPolicy.categoryAutoPause &&
          WorkoutProtectionPolicy.notificationCategory(for: .leftIndoorLocation) == WorkoutProtectionPolicy.categoryReminder,
          "auto-pause and lower-confidence reminders use their distinct action categories")

    // Resume suppresses the same vehicle episode; genuinely new movement later can re-evaluate.
    engine.setRecording(true, at: 3000)
    check(!engine.record.hasPendingAutoPause(event.episodeKey), "resuming invalidates old auto-pause notification actions")
    check(engine.record.autoPause?.resolvedAt == 3000 && engine.record.suppressedEpisodes.contains(event.episodeKey),
          "Resume Workout resolves the pause and suppresses the same episode")
    check(engine.observe(motion: protectionMotion(["Driving"], "high", at: 3050, startedAt: 1990), now: 3050) == nil,
          "resuming while still driving cannot immediately auto-pause again")
    check(engine.observe(motion: protectionMotion(["Stationary"], "high", at: 3060), now: 3060) == nil,
          "stationary evidence clears the vehicle candidate")
    check(engine.observe(motion: protectionMotion(["Driving"], "high", at: 3150, startedAt: 3150), now: 3150) == nil,
          "a new vehicle episode starts its own confirmation window")
    let second = engine.observe(motion: protectionMotion(["Driving"], "high", at: 3195, startedAt: 3150), now: 3195)
    guard case .autoPause(let secondEvent)? = second else { fatalError("new sustained vehicle episode must pause again") }
    check(secondEvent.episodeKey != event.episodeKey, "a genuinely new episode has a new identity")

    // Recorded workout statistics after automatic pausing.
    var trip = RecordedActivity(activity: "MTB", startedAt: 1000, resumedAt: 1000, title: "MTB")
    trip.details = ActivityDetails()
    for step in 0...10 {
        let exercise = protectionFix(Double(step) * 20, 1000 + Double(step) * 10, speed: 2, accuracy: 5)
        check(trip.accept(exercise, now: exercise.timestamp), "exercise fix recorded")
    }
    let p3 = protectionFix(500, 1110, speed: 30, accuracy: 5)
    check(trip.accept(p3, now: 1110), "a driving fix arrives after exercise ended")
    let withDriving = trip.distanceMeters
    let autoEvent = WorkoutProtectionEvent(reason: .vehicle, detectedAt: 1120, suspectedEndAt: 1100, episodeKey: "vehicle-1100")
    let record = WorkoutProtectionRecord(autoPause: autoEvent)
    let excluded = trip.pauseForWorkoutProtection(at: 1100, now: 1120, record: record)
    check(excluded == 1 && trip.state == "paused", "auto-pause pauses and sets aside post-exercise fixes")
    check(trip.points.count == 11 && trip.points.allSatisfy { $0.timestamp <= 1100 }, "route keeps only real exercise fixes")
    check(trip.distanceMeters < withDriving && abs(trip.distanceMeters - trip.measuredDistance) < 0.001,
          "post-exercise driving never inflates recorded distance")
    check(trip.privateRoutePoints?.contains(p3) == true, "excluded fixes are retained privately, not silently discarded")
    check(trip.duration(at: 9999) == 100, "recorded duration ends at the suspected end of exercise")
    check(trip.details?.endProtection?.autoPause?.suspectedEndAt == 1100 &&
          trip.details?.endProtection?.autoPause?.excludedFixes == 1, "suspected end and exclusion are persisted")
    var finished = trip
    if let suspected = finished.details?.endProtection?.autoPause?.suspectedEndAt {
        finished.finish(at: max(finished.startedAt, min(9999, suspected)))
    }
    check(finished.state == "finished" && finished.endedAt == 1100 && finished.duration(at: 9999) == 100,
          "ending an auto-paused workout preserves its real end timestamp and duration")
    let reloaded = try! JSONDecoder().decode(RecordedActivity.self, from: JSONEncoder().encode(finished))
    check(reloaded.details?.endProtection?.autoPause?.suspectedEndAt == 1100,
          "automatic-pause evidence survives storage and recovery")
}


do {
    // MTB ride followed by travelling in a car.
    var mtb = WorkoutProtectionEngine(configuration: protectionConfig("MTB", indoor: false, start: 1000))
    mtb.setRecording(true, at: 1000)
    _ = mtb.observe(motion: protectionMotion(["Cycling"], "high", at: 1200), now: 1200)
    _ = mtb.observe(motion: protectionMotion(["Driving"], "high", at: 2000, startedAt: 1990), now: 2000)
    guard case .autoPause(let mtbEvent)? = mtb.observe(motion: protectionMotion(["Driving"], "high", at: 2045, startedAt: 1990), now: 2045) else {
        fatalError("a mountain-bike ride must auto-pause after sustained driving")
    }
    check(mtbEvent.suspectedEndAt == 1990 && !mtb.isRecording, "MTB ride pauses at the vehicle episode start")

    // Walking around a gym without leaving.
    var gym = WorkoutProtectionEngine(configuration: protectionConfig("Gym", indoor: true, start: 1000,
        initial: protectionFix(0, 1000, speed: 0, accuracy: 5)))
    gym.setRecording(true, at: 1000)
    for step in 0...20 {
        let time = 1000 + Double(step) * 60
        _ = gym.observe(motion: protectionMotion(["Walking"], "high", at: time), now: time)
        _ = gym.observe(location: protectionFix(Double(step % 3) * 30, time, speed: 1, accuracy: 8), now: time)
    }
    check(gym.tick(now: 4000) == nil && gym.isRecording,
          "walking around a gym without leaving is not a departure or automatic pause")

    // Resting between sets and low-movement yoga/Pilates.
    var strength = WorkoutProtectionEngine(configuration: protectionConfig("Strength training", indoor: true, start: 1000))
    strength.setRecording(true, at: 1000)
    _ = strength.observe(motion: protectionMotion(["Stationary"], "high", at: 1000), now: 1000)
    check(strength.tick(now: 4600) == nil && strength.isRecording,
          "resting between strength sets for an hour is not inactivity protection")
    var yoga = WorkoutProtectionEngine(configuration: protectionConfig("Pilates", indoor: true, start: 1000))
    yoga.setRecording(true, at: 1000)
    _ = yoga.observe(motion: protectionMotion(["Stationary"], "high", at: 1000), now: 1000)
    check(yoga.tick(now: 8200) == nil && yoga.isRecording,
          "low-movement yoga/Pilates never triggers inactivity protection")

    // Indoor cycling: cycling movement is legitimate, then a genuinely long stillness is reminded about.
    var indoorCycle = WorkoutProtectionEngine(configuration: protectionConfig("Cycling", indoor: true, start: 1000))
    indoorCycle.setRecording(true, at: 1000)
    for time in stride(from: 1000.0, through: 1600.0, by: 60.0) {
        check(indoorCycle.observe(motion: protectionMotion(["Cycling"], "high", at: time), now: time) == nil,
              "indoor cycling motion never auto-pauses")
    }
    check(indoorCycle.tick(now: 3000) == nil, "indoor cycling rest still below the inactivity threshold")
    guard case .reminder(let inactivity)? = indoorCycle.tick(now: 3500) else {
        fatalError("extended stillness during a cycling workout must remind the user")
    }
    check(inactivity.reason == .inactivity && indoorCycle.isRecording,
          "inactivity reminder continues recording until the user decides")
    check(WorkoutProtectionMessage.text(for: inactivity, activity: "Cycling").title == "Still working out?",
          "inactivity uses the reminder wording")
}


do {
    // GPS drift and isolated incorrect motion classifications.
    var drift = WorkoutProtectionEngine(configuration: protectionConfig("Walking", indoor: true, start: 1000,
        initial: protectionFix(0, 1000, speed: 0, accuracy: 5)))
    drift.setRecording(true, at: 1000)
    _ = drift.observe(motion: protectionMotion(["Driving"], "high", at: 2000, startedAt: 1990), now: 2000)
    _ = drift.observe(motion: protectionMotion(["Walking"], "high", at: 2010), now: 2010)
    check(drift.tick(now: 2100) == nil, "one isolated incorrect vehicle classification cannot auto-pause")
    check(drift.observe(location: protectionFix(500, 2200, speed: 1, accuracy: 100), now: 2200) == nil,
          "a poor-accuracy location is ignored for departure")
    check(drift.observe(location: protectionFix(500, 1600, speed: 1, accuracy: 5), now: 2300) == nil,
          "a stale location is ignored for departure")
    check(drift.observe(location: protectionFix(180, 2400, speed: 1, accuracy: 10), now: 2400) == nil,
          "GPS drift within the 200 m uncertainty is not a departure")
    var medium = WorkoutProtectionEngine(configuration: protectionConfig("Running", indoor: false, start: 1000, monitoring: false))
    medium.setRecording(true, at: 1000)
    _ = medium.observe(motion: protectionMotion(["Driving"], "medium", at: 2000, startedAt: 1990), now: 2000)
    check(medium.observe(motion: protectionMotion(["Driving"], "medium", at: 2049, startedAt: 1990), now: 2049) == nil,
          "medium-confidence vehicle motion waits for 60 seconds")
    guard case .autoPause? = medium.observe(motion: protectionMotion(["Driving"], "medium", at: 2050, startedAt: 1990), now: 2050) else {
        fatalError("sustained 60-second medium-confidence vehicle motion is high confidence")
    }

    // Leaving an indoor workout location on foot, with Keep Recording suppression.
    var leave = WorkoutProtectionEngine(configuration: protectionConfig("Gym", indoor: true, start: 1000,
        initial: protectionFix(0, 1000, speed: 0, accuracy: 5)))
    leave.setRecording(true, at: 1000)
    check(leave.observe(location: protectionFix(100, 1100, speed: 1, accuracy: 5), now: 1100) == nil,
          "walking inside the workout area is not departure")
    guard case .reminder(let left)? = leave.observe(location: protectionFix(210, 1200, speed: 1, accuracy: 5), now: 1200) else {
        fatalError("confirmed departure from an indoor workout must remind")
    }
    check(left.reason == .leftIndoorLocation && leave.isRecording,
          "departure reminder continues recording until the user decides")
    check(WorkoutProtectionMessage.text(for: left, activity: "Gym").body == "It looks like you've left your workout location.",
          "departure reminder uses the expected message")
    leave.acknowledge(reason: .leftIndoorLocation, episodeKey: left.episodeKey)
    check(leave.observe(location: protectionFix(230, 1300, speed: 1, accuracy: 5), now: 1300) == nil,
          "Keep Recording suppresses repeated reminders for the same departure episode")
    _ = leave.observe(location: protectionFix(0, 1400, speed: 1, accuracy: 5), now: 1400)
    guard case .reminder(let laterLeft)? = leave.observe(location: protectionFix(220, 1500, speed: 1, accuracy: 5), now: 1500) else {
        fatalError("a new departure after returning is genuinely new evidence")
    }
    check(laterLeft.episodeKey != left.episodeKey, "a new departure gets a new episode identity")
}


do {
    // Returning home with a workout still running.
    let home = SavedPlace(id: "home", name: "Home", kind: "home", latitude: -33, longitude: 151, radius: 150)
    var homeEngine = WorkoutProtectionEngine(configuration: protectionConfig("Walking", indoor: false, start: 1000,
        places: [home], initial: protectionFix(0, 1000, speed: 0, accuracy: 5)))
    homeEngine.setRecording(true, at: 1000)
    check(homeEngine.observe(location: protectionFix(0, 1600, speed: 0, accuracy: 5), now: 1600) == nil,
          "staying at the starting place is not an arrival at another location")
    _ = homeEngine.observe(location: protectionFix(1000, 1700, speed: 10, accuracy: 5), now: 1700)
    check(homeEngine.observe(location: protectionFix(0, 1800, speed: 10, accuracy: 5), now: 1800) == nil,
          "arrival needs the existing dwell period, not a single fix")
    guard case .reminder(let arrived)? = homeEngine.observe(location: protectionFix(0, 2400, speed: 0, accuracy: 5), now: 2400) else {
        fatalError("returning home and staying should remind about a running workout")
    }
    check(arrived.reason == .arrivalAtPlace && arrived.placeName == "Home" && homeEngine.isRecording,
          "arrival reminder names the place and continues recording")

    // Historical Core Motion evidence after suspension/relaunch.
    var historyEngine = WorkoutProtectionEngine(configuration: protectionConfig("MTB", indoor: false, start: 1000))
    historyEngine.setRecording(true, at: 1000)
    let marks = [MotionMark(at: 1000, kind: "walking", confident: true),
                 MotionMark(at: 2000, kind: "vehicle", confident: true),
                 MotionMark(at: 2070, kind: "stationary", confident: true)]
    guard case .autoPause(let historyEvent)? = historyEngine.observe(history: marks, from: 1000, to: 2200, now: 2200) else {
        fatalError("sustained historical vehicle movement must pause on the next wake")
    }
    check(historyEvent.suspectedEndAt == 2000 && !historyEngine.isRecording,
          "historical evidence pauses at the start of the vehicle span")
    check(historyEngine.observe(history: marks, from: 1000, to: 2200, now: 2200) == nil,
          "the same episode seen live and in history cannot notify twice")
    var briefHistory = WorkoutProtectionEngine(configuration: protectionConfig("Running", indoor: false, start: 1000))
    briefHistory.setRecording(true, at: 1000)
    check(briefHistory.observe(history: [MotionMark(at: 2000, kind: "vehicle", confident: true),
                                        MotionMark(at: 2040, kind: "stationary", confident: true)],
                               from: 1000, to: 2100, now: 2100) == nil,
          "brief historical vehicle movement is not enough")
    let restoredRecord = WorkoutProtectionRecord(autoPause: historyEvent)
    var restoredEngine = WorkoutProtectionEngine(configuration: WorkoutProtectionConfiguration(
        sessionID: "restored", activity: "MTB", indoor: false, startedAt: 1000, restored: restoredRecord))
    check(!restoredEngine.isRecording && restoredEngine.tick(now: 9000) == nil,
          "a restored automatic pause stays paused and never auto-resumes")

    // Missing permissions and offline operation.
    var noMotion = WorkoutProtectionEngine(configuration: protectionConfig("Running", indoor: false, start: 1000, monitoring: false))
    noMotion.setRecording(true, at: 1000)
    _ = noMotion.observe(location: protectionFix(0, 1100, speed: 0, accuracy: 5), now: 1100)
    guard case .reminder(let offline)? = noMotion.tick(now: 2300) else {
        fatalError("location-only inactivity works offline when motion permission is missing")
    }
    check(offline.reason == .inactivity, "offline inactivity reminder needs no network or push delivery")
    var noEvidence = WorkoutProtectionEngine(configuration: protectionConfig("Strength training", indoor: true, start: 1000, monitoring: false))
    noEvidence.setRecording(true, at: 1000)
    check(noEvidence.tick(now: 10000) == nil, "missing motion and location permissions never invent inactivity")
    var heartSupported = WorkoutProtectionEngine(configuration: protectionConfig("Running", indoor: false, start: 1000, monitoring: false))
    heartSupported.setRecording(true, at: 1000)
    _ = heartSupported.observe(location: protectionFix(0, 1000, speed: 0, accuracy: 5), now: 1000)
    heartSupported.observeHeartRate(bpm: 150, at: 2000)
    check(heartSupported.tick(now: 2300) == nil,
          "Watch heart rate supporting evidence defers an inactivity reminder")
}


do {
    // Watch recording statistics and persistence after automatic pausing.
    var watch = WatchRideDraft(activity: "MTB", startedAt: 1000)
    for step in 0...10 {
        let timestamp = 1000 + Double(step) * 10
        _ = watch.ingest(WatchRideFix(latitude: -33 + Double(step) * 20 / 111_320, longitude: 151,
                                      timestamp: timestamp, accuracy: 5, altitude: 0, speed: 2), now: timestamp)
    }
    _ = watch.ingest(WatchRideFix(latitude: -33 + 500 / 111_320, longitude: 151, timestamp: 1110, accuracy: 5, altitude: 0, speed: 30), now: 1110)
    let watchWithDriving = watch.metrics.distanceMeters
    let watchRecord = WorkoutProtectionRecord(autoPause: WorkoutProtectionEvent(
        reason: .vehicle, detectedAt: 1120, suspectedEndAt: 1100, episodeKey: "vehicle-1100"))
    let watchExcluded = watch.pauseForWorkoutProtection(at: 1100, record: watchRecord)
    check(watch.state == "paused" && watch.duration(at: 9000) == 100 && watchExcluded == 1,
          "Watch automatic pause excludes driving time and later fixes")
    check(watch.metrics.distanceMeters < watchWithDriving, "Watch distance excludes the driving period")
    check(watch.endProtection?.autoPause?.suspectedEndAt == 1100 && watch.endProtection?.autoPause?.excludedFixes == 1,
          "Watch draft persists the suspected end and excluded fix count")
    let restoredWatch = WatchRideDraft(meta: watch.meta, points: watch.points)
    check(restoredWatch.endProtection?.autoPause?.suspectedEndAt == 1100 && restoredWatch.state == "paused",
          "Watch draft recovery keeps automatic-pause evidence and paused state")
    let transfer = WatchActivityTransfer(id: UUID().uuidString, ownerID: "owner", activity: "MTB",
                                         startedAt: 1000, endedAt: 1210, activeSeconds: 100,
                                         points: [], endProtection: watchRecord)
    let decodedTransfer = try! JSONDecoder().decode(WatchActivityTransfer.self, from: JSONEncoder().encode(transfer))
    check(decodedTransfer.endProtection?.autoPause?.suspectedEndAt == 1100,
          "Watch protection evidence survives transfer encoding")
    let imported = WatchActivityImport.activity(from: transfer, now: 1300)
    check(imported?.details?.endProtection?.autoPause?.suspectedEndAt == 1100,
          "imported Watch activity keeps automatic-pause evidence")

    // Simultaneous iPhone/Watch visibility must never produce two notifications
    // for the same session, while separate sessions each remain owned by their device.
    check(WorkoutProtectionPolicy.shouldDeliverNotification(sessionID: "ABC", remoteSessionID: nil),
          "a single device delivers its notification")
    check(!WorkoutProtectionPolicy.shouldDeliverNotification(sessionID: "ABC", remoteSessionID: "abc"),
          "the same session visible on both devices does not duplicate notifications")
    check(WorkoutProtectionPolicy.shouldDeliverNotification(sessionID: "ABC", remoteSessionID: "OTHER"),
          "different sessions remain independently owned")
    var phoneSide = WorkoutProtectionEngine(configuration: WorkoutProtectionConfiguration(
        sessionID: "SHARED", activity: "Strength training", indoor: true, startedAt: 1000))
    var watchSide = WorkoutProtectionEngine(configuration: WorkoutProtectionConfiguration(
        sessionID: "SHARED", activity: "Strength training", indoor: true, startedAt: 1000))
    phoneSide.setRecording(true, at: 1000)
    watchSide.setRecording(true, at: 1000)
    _ = phoneSide.observe(motion: protectionMotion(["Driving"], "high", at: 2000, startedAt: 1990), now: 2000)
    _ = watchSide.observe(motion: protectionMotion(["Driving"], "high", at: 2000, startedAt: 1990), now: 2000)
    guard case .autoPause(let phoneEvent)? = phoneSide.observe(motion: protectionMotion(["Driving"], "high", at: 2040, startedAt: 1990), now: 2040),
          case .autoPause(let watchEvent)? = watchSide.observe(motion: protectionMotion(["Driving"], "high", at: 2040, startedAt: 1990), now: 2040) else {
        fatalError("both devices detect the same sustained vehicle episode")
    }
    check(!phoneSide.isRecording && !watchSide.isRecording && phoneEvent.suspectedEndAt == watchEvent.suspectedEndAt,
          "both devices reach the same paused timestamp")
    check(!WorkoutProtectionPolicy.shouldDeliverNotification(sessionID: "SHARED", remoteSessionID: "shared"),
          "the shared session produces one notification, not one per device")
}


do {
    // Resuming during a continuing drive must not auto-pause again until
    // automotive evidence genuinely clears, including after recovery.
    var engine = WorkoutProtectionEngine(configuration: protectionConfig("MTB", indoor: false, start: 1000))
    engine.setRecording(true, at: 1000)
    _ = engine.observe(motion: protectionMotion(["Driving"], "high", at: 2000, startedAt: 1990), now: 2000)
    guard case .autoPause(let first)? = engine.observe(motion: protectionMotion(["Driving"], "high", at: 2040, startedAt: 1990), now: 2040) else {
        fatalError("initial sustained vehicle episode must pause")
    }
    engine.setRecording(true, at: 3000)
    check(engine.observe(motion: protectionMotion(["Driving"], "high", at: 3050, startedAt: 3040), now: 3050) == nil,
          "resuming while driving keeps the vehicle episode suppressed")
    check(engine.observe(motion: protectionMotion(["Driving"], "high", at: 3100, startedAt: 3040), now: 3100) == nil,
          "continued driving after resume remains suppressed past the confirmation window")
    check(engine.observe(motion: protectionMotion(["Stationary"], "high", at: 3195), now: 3195) == nil,
          "stationary evidence clears the vehicle candidate without pausing")
    let afterClear = engine.observe(motion: protectionMotion(["Driving"], "high", at: 3335, startedAt: 3290), now: 3335)
    guard case .autoPause(let next)? = afterClear else {
        fatalError("a genuinely new journey after silence must pause")
    }
    check(next.episodeKey != first.episodeKey, "a genuinely new live journey has a new identity")

    // Historical motion after resume uses the same suppression rules.
    var live = WorkoutProtectionEngine(configuration: protectionConfig("Running", indoor: false, start: 1000))
    live.setRecording(true, at: 1000)
    _ = live.observe(motion: protectionMotion(["Driving"], "high", at: 2000, startedAt: 1990), now: 2000)
    guard case .autoPause(let paused)? = live.observe(motion: protectionMotion(["Driving"], "high", at: 2040, startedAt: 1990), now: 2040) else {
        fatalError("initial running vehicle episode must pause")
    }
    live.setRecording(true, at: 3000)
    let resumedRecord = live.record
    let continuing = [MotionMark(at: 3000, kind: "vehicle", confident: true),
                      MotionMark(at: 3600, kind: "stationary", confident: true)]
    check(live.observe(history: continuing, from: 3000, to: 3600, now: 3600) == nil,
          "historical vehicle evidence after resume is suppressed for the same journey")
    check(live.isRecording && live.record.autoPause?.resolvedAt == 3000,
          "history suppression does not undo the explicit resume")
    check(!live.record.hasPendingAutoPause(paused.episodeKey), "the resumed episode stays resolved")

    // Backgrounding or relaunch rebuilds the engine from the persisted record.
    var recovered = WorkoutProtectionEngine(configuration: WorkoutProtectionConfiguration(
        sessionID: "session-Running", activity: "Running", indoor: false, startedAt: 1000,
        motionMonitoring: true, restored: resumedRecord))
    recovered.setRecording(true, at: 3500)
    check(recovered.observe(history: [MotionMark(at: 3400, kind: "vehicle", confident: true),
                                      MotionMark(at: 3600, kind: "stationary", confident: true)],
                            from: 3000, to: 3600, now: 3600) == nil,
          "suppression survives background recovery and relaunch")

    // After a genuine quiet break, a later historical vehicle span is a new journey.
    let newJourney = [MotionMark(at: 3400, kind: "vehicle", confident: true),
                      MotionMark(at: 3600, kind: "stationary", confident: true),
                      MotionMark(at: 3800, kind: "vehicle", confident: true),
                      MotionMark(at: 3900, kind: "stationary", confident: true)]
    guard case .autoPause(let later)? = recovered.observe(history: newJourney, from: 3600, to: 3950, now: 3950) else {
        fatalError("a genuinely new historical vehicle journey must remain detectable")
    }
    check(later.suspectedEndAt == 3800 && later.episodeKey != paused.episodeKey,
          "new historical journey uses its own start and identity")
}

do {
    // Explicit resume during a continuing drive: suspension and the recorder
    // timer can run before the asynchronous historical query completes.
    var suspended = WorkoutProtectionEngine(configuration: protectionConfig("Gym", indoor: true, start: 1000))
    suspended.setRecording(true, at: 1000)
    _ = suspended.observe(motion: protectionMotion(["Driving"], "high", at: 2000, startedAt: 1990), now: 2000)
    guard case .autoPause(let paused)? = suspended.observe(motion: protectionMotion(["Driving"], "high", at: 2040, startedAt: 1990), now: 2040) else {
        fatalError("initial sustained vehicle episode must pause")
    }
    suspended.setRecording(true, at: 3000)
    check(suspended.tick(now: 3400) == nil && suspended.isRecording &&
          suspended.record.suppressedEpisodes.contains(paused.episodeKey),
          "a timer firing before historical recovery completes cannot expire suppression")
    let delayedHistory = [MotionMark(at: 3000, kind: "vehicle", confident: true),
                          MotionMark(at: 3600, kind: "stationary", confident: true)]
    check(suspended.observe(history: delayedHistory, from: 3000, to: 3600, now: 3600) == nil &&
          suspended.isRecording,
          "delayed historical vehicle evidence after resume stays suppressed")
    check(suspended.record.autoPause?.resolvedAt == 3000 && suspended.record.suppressedEpisodes.contains(paused.episodeKey),
          "the explicit resume remains in effect after delayed history")

    // A failed history response delivers no marks; an empty response delivers
    // no evidence. Neither can be treated as confirmed departure from a vehicle.
    check(suspended.observe(history: [], from: 3000, to: 4600, now: 4600) == nil &&
          suspended.isRecording && suspended.record.suppressedEpisodes.contains(paused.episodeKey),
          "an empty historical response does not clear vehicle suppression")
    check(suspended.tick(now: 5000) == nil && suspended.isRecording &&
          suspended.record.suppressedEpisodes.contains(paused.episodeKey),
          "a failed historical response leaves suppression intact across later timers")
    check(suspended.observe(motion: protectionMotion(["Driving"], "high", at: 5050, startedAt: 4990), now: 5050) == nil &&
          suspended.observe(motion: protectionMotion(["Driving"], "high", at: 5095, startedAt: 4990), now: 5095) == nil &&
          suspended.isRecording,
          "a live callback after missing callbacks cannot expire the same suppressed journey")

    // A verified quiet interval followed by a new vehicle episode is still protected.
    check(suspended.observe(motion: protectionMotion(["Stationary"], "high", at: 5200), now: 5200) == nil &&
          suspended.isRecording, "stationary evidence starts a reliable quiet interval")
    check(suspended.observe(motion: protectionMotion(["Driving"], "high", at: 5320, startedAt: 5290), now: 5320) == nil,
          "a new journey still observes its normal confirmation window")
    guard case .autoPause(let fresh)? = suspended.observe(motion: protectionMotion(["Driving"], "high", at: 5335, startedAt: 5290), now: 5335) else {
        fatalError("a new journey after a verified quiet interval must auto-pause")
    }
    check(fresh.suspectedEndAt == 5290 && fresh.episodeKey != paused.episodeKey,
          "a genuinely new live journey has its own start and identity")
}

do {
    // Relaunch rebuilds the engine from the persisted resolved pause. The history
    // query covers the suspended period, so the resume baseline must survive too.
    var original = WorkoutProtectionEngine(configuration: protectionConfig("Gym", indoor: true, start: 1000))
    original.setRecording(true, at: 1000)
    _ = original.observe(motion: protectionMotion(["Driving"], "high", at: 2000, startedAt: 1990), now: 2000)
    guard case .autoPause(let paused)? = original.observe(motion: protectionMotion(["Driving"], "high", at: 2040, startedAt: 1990), now: 2040) else {
        fatalError("initial sustained vehicle episode must pause")
    }
    original.setRecording(true, at: 3000)
    let saved = original.record
    var restarted = WorkoutProtectionEngine(configuration: WorkoutProtectionConfiguration(
        sessionID: "session-Gym", activity: "Gym", indoor: true, startedAt: 1000,
        motionMonitoring: true, restored: saved))
    restarted.setRecording(true, at: 9000)
    check(restarted.isRecording && restarted.tick(now: 9400) == nil &&
          restarted.record.suppressedEpisodes.contains(paused.episodeKey),
          "a restarted engine preserves suppression while recovery is pending")
    check(restarted.observe(history: [MotionMark(at: 3000, kind: "vehicle", confident: true)],
                            from: 3000, to: 9400, now: 9400) == nil && restarted.isRecording,
          "historical vehicle evidence across suspension cannot pause after restart")
    var recoveredNew = WorkoutProtectionEngine(configuration: WorkoutProtectionConfiguration(
        sessionID: "session-Gym", activity: "Gym", indoor: true, startedAt: 1000,
        motionMonitoring: true, restored: saved))
    recoveredNew.setRecording(true, at: 9100)
    let newJourney = [MotionMark(at: 3000, kind: "vehicle", confident: true),
                      MotionMark(at: 3600, kind: "stationary", confident: true),
                      MotionMark(at: 9000, kind: "vehicle", confident: true),
                      MotionMark(at: 9100, kind: "stationary", confident: true)]
    guard case .autoPause(let afterRestart)? = recoveredNew.observe(history: newJourney, from: 3000, to: 9100, now: 9100) else {
        fatalError("a genuinely new journey after restart must still auto-pause")
    }
    check(afterRestart.suspectedEndAt == 9000 && afterRestart.episodeKey != paused.episodeKey,
          "a new journey after restart uses its own start and identity")
}


do {
    // Notification actions apply only to the currently presented reminder.
    let initial = protectionFix(0, 1000, speed: 0, accuracy: 5)
    var engine = WorkoutProtectionEngine(configuration: protectionConfig("Gym", indoor: true, start: 1000, initial: initial))
    engine.setRecording(true, at: 1000)
    guard case .reminder(let departure)? = engine.observe(location: protectionFix(210, 1100, speed: 1, accuracy: 5), now: 1100) else {
        fatalError("confirmed departure must remind")
    }
    let key = departure.episodeKey
    check(engine.acceptsNotificationAction(WorkoutProtectionPolicy.endAction, reason: .leftIndoorLocation, episodeKey: key),
          "a current reminder can end the workout")
    check(engine.acceptsNotificationAction(WorkoutProtectionPolicy.keepAction, reason: .leftIndoorLocation, episodeKey: key),
          "a current reminder can keep recording")
    check(!engine.acceptsNotificationAction(WorkoutProtectionPolicy.resumeAction, reason: .leftIndoorLocation, episodeKey: key),
          "a reminder has no resume action")
    check(!engine.acceptsNotificationAction(WorkoutProtectionPolicy.endAction, reason: .leftIndoorLocation, episodeKey: "stale"),
          "a stale reminder episode cannot finish the workout")
    engine.acknowledge(reason: .leftIndoorLocation, episodeKey: key)
    check(!engine.acceptsNotificationAction(WorkoutProtectionPolicy.endAction, reason: .leftIndoorLocation, episodeKey: key),
          "an acknowledged reminder cannot finish the workout later")
    check(!engine.acceptsNotificationAction(WorkoutProtectionPolicy.keepAction, reason: .leftIndoorLocation, episodeKey: key),
          "repeated Keep Recording is harmless")

    _ = engine.observe(location: protectionFix(0, 1200, speed: 1, accuracy: 5), now: 1200)
    guard case .reminder(let second)? = engine.observe(location: protectionFix(230, 1300, speed: 1, accuracy: 5), now: 1300) else {
        fatalError("a new departure after returning must remind")
    }
    check(engine.acceptsNotificationAction(WorkoutProtectionPolicy.endAction, reason: .leftIndoorLocation, episodeKey: second.episodeKey),
          "a newer reminder replaces the acknowledged episode")
    engine.setRecording(false, at: 1350)
    engine.setRecording(true, at: 1400)
    check(!engine.acceptsNotificationAction(WorkoutProtectionPolicy.endAction, reason: .leftIndoorLocation, episodeKey: second.episodeKey),
          "a reminder from before pause and resume cannot finish the workout")

    // The active reminder is persisted, so a legitimate action after relaunch works.
    var reminderEngine = WorkoutProtectionEngine(configuration: protectionConfig("Gym", indoor: true, start: 1000, initial: initial))
    reminderEngine.setRecording(true, at: 1000)
    guard case .reminder(let active)? = reminderEngine.observe(location: protectionFix(210, 1100, speed: 1, accuracy: 5), now: 1100) else {
        fatalError("departure before relaunch must remind")
    }
    let data = try! JSONEncoder().encode(reminderEngine.record)
    let restoredRecord = try! JSONDecoder().decode(WorkoutProtectionRecord.self, from: data)
    var reloaded = WorkoutProtectionEngine(configuration: WorkoutProtectionConfiguration(
        sessionID: "session-Gym", activity: "Gym", indoor: true, startedAt: 1000,
        initialLocation: initial, motionMonitoring: true, restored: restoredRecord))
    reloaded.setRecording(true, at: 1200)
    check(reloaded.acceptsNotificationAction(WorkoutProtectionPolicy.endAction, reason: .leftIndoorLocation, episodeKey: active.episodeKey),
          "the active reminder remains actionable after relaunch")

    let longRunningKey = "letm3go.forgotten-recording.session-gym.0"
    reminderEngine.acknowledgeReminder(episodeKey: longRunningKey)
    check(reminderEngine.record.suppressedEpisodes.contains(longRunningKey),
          "Keep Recording suppresses an acknowledged long-running reminder")
    let longRunningRecord = try! JSONDecoder().decode(
        WorkoutProtectionRecord.self, from: try! JSONEncoder().encode(reminderEngine.record))
    check(longRunningRecord.suppressedEpisodes.contains(longRunningKey),
          "acknowledged long-running reminder suppression survives persistence")
}


do {
    // Inactivity reminders also become obsolete when genuine movement resumes.
    var rest = WorkoutProtectionEngine(configuration: protectionConfig("Running", indoor: false, start: 1000, monitoring: false))
    rest.setRecording(true, at: 1000)
    _ = rest.observe(location: protectionFix(0, 1100, speed: 0, accuracy: 5), now: 1100)
    guard case .reminder(let inactive)? = rest.tick(now: 2300) else {
        fatalError("sustained inactivity must remind")
    }
    check(rest.acceptsNotificationAction(WorkoutProtectionPolicy.endAction, reason: .inactivity, episodeKey: inactive.episodeKey),
          "a current inactivity reminder can end the workout")
    _ = rest.observe(location: protectionFix(10, 2400, speed: 2, accuracy: 5), now: 2400)
    check(!rest.acceptsNotificationAction(WorkoutProtectionPolicy.endAction, reason: .inactivity, episodeKey: inactive.episodeKey),
          "movement makes an inactivity reminder obsolete")

    // Vehicle auto-pause actions are limited to its unresolved episode.
    var vehicle = WorkoutProtectionEngine(configuration: protectionConfig("MTB", indoor: false, start: 1000))
    vehicle.setRecording(true, at: 1000)
    _ = vehicle.observe(motion: protectionMotion(["Driving"], "high", at: 2000, startedAt: 1990), now: 2000)
    guard case .autoPause(let auto)? = vehicle.observe(motion: protectionMotion(["Driving"], "high", at: 2040, startedAt: 1990), now: 2040) else {
        fatalError("sustained driving must auto-pause")
    }
    check(vehicle.acceptsNotificationAction(WorkoutProtectionPolicy.endAction, reason: .vehicle, episodeKey: auto.episodeKey),
          "an unresolved automatic pause can end the workout")
    check(vehicle.acceptsNotificationAction(WorkoutProtectionPolicy.resumeAction, reason: .vehicle, episodeKey: auto.episodeKey),
          "an unresolved automatic pause can resume the workout")
    check(!vehicle.acceptsNotificationAction(WorkoutProtectionPolicy.keepAction, reason: .vehicle, episodeKey: auto.episodeKey),
          "an automatic pause has no Keep Recording action")
    check(!vehicle.acceptsNotificationAction(WorkoutProtectionPolicy.endAction, reason: .vehicle, episodeKey: "stale"),
          "a stale automatic-pause episode cannot end the workout")
    vehicle.setRecording(true, at: 3000)
    check(!vehicle.acceptsNotificationAction(WorkoutProtectionPolicy.endAction, reason: .vehicle, episodeKey: auto.episodeKey),
          "a delayed End after Resume is harmless")
    check(!vehicle.acceptsNotificationAction(WorkoutProtectionPolicy.resumeAction, reason: .vehicle, episodeKey: auto.episodeKey),
          "a repeated Resume is harmless")
}

}
