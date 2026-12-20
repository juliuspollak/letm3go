import Capacitor
import CoreLocation
import Photos
import PhotosUI
import UIKit
import MapKit

extension LocationRecorder {
    func savePlace(_ place: SavedPlace) throws {
        let minimumRadius: Double = place.kind == "home" ? 25 : 50
        guard UUID(uuidString:place.id) != nil, !place.name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,
              ["home","work","favourite"].contains(place.kind), abs(place.latitude) <= 90, abs(place.longitude) <= 180,
              place.radius >= minimumRadius, place.radius <= 2000 else { throw failure("Choose a name, valid coordinates and a radius from \(Int(minimumRadius))–2000 m.") }
        if let radius = place.homeRecognitionRadius,
           !SavedPlace.homeRadiusRange.contains(radius) { throw failure("Choose a Home recognition radius from 15–150 m.") }
        var updated = places.filter { $0.id != place.id && (place.kind == "favourite" || $0.kind != place.kind) }
        updated.append(place)
        guard updated.count <= 50 else { throw failure("Up to 50 saved places are supported.") }
        let data = try JSONEncoder().encode(updated)
        guard let storage = storage else { throw failure("Place storage is unavailable.") }
        try storage.writeData(data,name:"places.data"); places = updated
        if place.kind == "home" {
            homeRest.reset()
            if dwell?.placeKind == "home" { setDwell(nil, reason:"Home settings changed") }
        }
        if automaticAvailable { configurePlaceRegions(); reconcileAutomaticSampling() }
    }
    func updateActivity(id: String, title: String, activity: String, description: String, notes: String, tags: [String], collection: String, vehicle: String?, vehicleID: String? = nil) throws {
        guard let index = trips.firstIndex(where: { $0.id == id }), let storage = storage else { throw failure("Activity not found.") }
        var trip = trips[index]
        guard !title.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty, title.count <= 150,
              ActivityTypes.stored.contains(activity) else { throw failure("Enter a title and supported activity type.") }
        var metadata = trip.details ?? ActivityDetails()
        if trip.activity != activity { metadata.userCorrected = true }
        if trip.title != title { metadata.titleEdited = true; metadata.userCorrected = true }
        metadata.description = String(description.prefix(4000)); metadata.notes = String(notes.prefix(4000))
        metadata.tags = Array(tags.prefix(20)).map { String($0.prefix(60)) }; metadata.collection = String(collection.prefix(100))
        metadata.visibility = "private"
        if let assigned=collectionItem(id: vehicleID, name: vehicle) {
            trip.assignEquipment([EquipmentRef(id: assigned.id, name: assigned.name)])
        } else {
            // An unknown name keeps the historical label but cannot invent an id.
            trip.equipment = nil; trip.vehicleID = nil; trip.vehicle = vehicle
        }
        trip.title = title; trip.activity = activity; trip.details = metadata
        trip.updatedAt = Date().timeIntervalSince1970
        try storage.save(trip); trips[index] = trip
    }
    // The id wins over a name so renaming a Collection item never loses its link.
    func collectionItem(id: String?, name: String?) -> LocalVehicle? {
        if let id, let item=preferences.vehicles.first(where: { $0.id == id && $0.archived != true }) { return item }
        guard let name, !name.isEmpty else { return nil }
        let matches=preferences.vehicles.filter { $0.name == name && $0.archived != true }
        return matches.count == 1 ? matches[0] : nil
    }
    // Explicit assignment from the equipment sheet. Archived items are accepted
    // only while they remain assigned, so a trip never loses its history.
    func assignEquipment(id: String, ids: [String]) throws {
        guard let index = trips.firstIndex(where: { ActivityIdentity.matches($0.id, id) }), let storage = storage else { throw failure("Activity not found.") }
        var trip = trips[index]
        guard trip.recordingMode != "tesla" else { throw failure("Tesla journeys keep the vehicle recorded by the car itself.") }
        guard ids.count <= 8 else { throw failure("Choose up to eight items of equipment.") }
        let existing = Set(trip.equipment?.map(\.id) ?? [])
        var refs: [EquipmentRef] = []
        for identifier in ids {
            guard let item=preferences.vehicles.first(where: { $0.id == identifier && ($0.archived != true || existing.contains($0.id)) }) else {
                throw failure("That Collection item is no longer available.")
            }
            guard !refs.contains(where: { $0.id == item.id }) else { continue }
            refs.append(EquipmentRef(id: item.id, name: item.name))
        }
        trip.assignEquipment(refs)
        try storage.save(trip); trips[index] = trip
        notifyJourneyChange()
    }
    func setRouteDisplay(id: String, start: Int, end: Int) throws {
        guard let index=trips.firstIndex(where:{$0.id==id}), let storage=storage else { throw failure("Activity not found.") }
        var trip=trips[index]
        guard trip.state=="finished", trip.points.count>=2, start>=0, end<trip.points.count, start<end else { throw failure("Choose a valid visible route range.") }
        var details=trip.details ?? ActivityDetails()
        details.visibleRouteStart = start == 0 ? nil : start
        details.visibleRouteEnd = end == trip.points.count-1 ? nil : end
        trip.details=details
        trip.updatedAt=Date().timeIntervalSince1970
        try storage.save(trip);trips[index]=trip
    }
    // Named segments: references into the recording's own fixes. Saving one never
    // changes the fixes, the visible route window or a linked trail.
    static let segmentActivities: Set<String> = ["MTB", "Cycling", "Road cycling", "Hiking", "Walking", "Running"]
    func saveNamedSegment(id: String, segmentID: String, name: String, start: Int, end: Int) throws {
        guard let index = trips.firstIndex(where: { $0.id == id }), let storage = storage else { throw failure("Activity not found.") }
        var trip = trips[index]
        let mode = trip.recordingMode ?? "manual"
        guard trip.state == "finished", Self.segmentActivities.contains(WatchCatalog.activityCode(trip.activity)), mode != "tesla", mode != "historical" else {
            throw failure("Segments can be made on recorded walks, runs, hikes and rides.")
        }
        let existing = trip.details?.namedSegments ?? []
        let now = Date().timeIntervalSince1970
        switch NamedSegments.make(id: segmentID, name: name, start: start, end: end, points: trip.points,
                                  automatic: mode == "automatic", existing: existing, now: now) {
        case .failure(let problem): throw failure(problem.message)
        case .success(let segment):
            trip.updateDetails { $0.namedSegments = NamedSegments.upsert(segment, into: existing) }
            trip.updatedAt = now
            try storage.save(trip); trips[index] = trip
        }
    }
    func deleteNamedSegment(id: String, segmentID: String) throws {
        guard let index = trips.firstIndex(where: { $0.id == id }), let storage = storage else { throw failure("Activity not found.") }
        var trip = trips[index]
        guard let remaining = NamedSegments.removing(segmentID, from: trip.details?.namedSegments ?? []) else {
            throw failure(NamedSegments.Failure.notFound.message)
        }
        trip.updateDetails { $0.namedSegments = remaining.isEmpty ? nil : remaining }
        trip.updatedAt = Date().timeIntervalSince1970
        try storage.save(trip); trips[index] = trip
    }
    // Destructive: removes fixes. Segments it would delete are refused unless the
    // caller passes the confirmation the person gave after seeing their names.
    func trimActivity(id: String, start: Int, end: Int, confirmSegmentRemoval: Bool = false) throws {
        guard let index = trips.firstIndex(where: { $0.id == id }),
              let storage = storage else { throw failure("Activity not found.") }
        let cut = RouteTrimming.segmentsCut(trips[index], start: start, end: end)
        guard cut.isEmpty || confirmSegmentRemoval else {
            throw failure("Trimming here would delete " + (cut.count == 1 ? "the segment " : "these segments: ") + cut.map { "“" + $0.name + "”" }.joined(separator: ", ") + ". Keep them by choosing a wider range, or confirm to delete them.")
        }
        guard let trimmed = RouteTrimming.trimmed(trips[index],start:start,end:end) else {
            throw failure("Select at least two recorded route points on a finished activity.")
        }
        try storage.save(trimmed)
        trips[index] = trimmed
    }
    func deleteActivity(_ id: String) throws {
        guard let storage = storage else { throw failure("Activity storage is unavailable.") }
        if !trips.contains(where: { ActivityIdentity.matches($0.id,id) }) {
            if try storage.isDeleted(id) { return }
            throw failure("Activity not found.")
        }
        guard active.map({ActivityIdentity.matches($0.id,id)}) != true,
              automaticTrip.map({ActivityIdentity.matches($0.id,id)}) != true else { throw failure("Finish the recording before deleting it.") }
        guard let record = trips.first(where: { ActivityIdentity.matches($0.id,id) }), record.endedAt != nil, record.state != "recording",
              ["device", "watch", "simulator"].contains(record.source) else { throw failure("Finish your local recording before deleting it.") }
        let photos = trips.filter { ActivityIdentity.matches($0.id,id) }.flatMap { $0.details?.photos ?? [] }
        try storage.delete(id)
        PhotoSuggestionSkips.remove(ownerID: ownerID, activityID: id)
        trips.removeAll { ActivityIdentity.matches($0.id,id) }
        // A deleted stopped journey must not be continued or restored later.
        if settledTripID.map({ActivityIdentity.matches($0,id)}) == true { settleStateReset(); cleanupContinuationRegion(); departureEvidence.reset() }
        notifyJourneyChange()
        for photo in photos { try? FileManager.default.removeItem(at:storage.directory.appendingPathComponent("media").appendingPathComponent(photo.filename)) }
    }
    // Merges finished local recordings into one new activity, then removes the originals
    // (and any other copy of them). Photo files move with the merged activity.
    func mergeActivities(ids: [String], deleteIDs: [String]) throws {
        guard let storage else { throw failure("Activity storage is unavailable.") }
        var wanted: [String] = []
        for id in ids where !wanted.contains(where: { ActivityIdentity.matches($0, id) }) { wanted.append(id) }
        guard wanted.count >= 2, wanted.count <= ActivityMerging.maximumParts else { throw failure("Choose at least two activities to merge.") }
        func local(_ id: String) throws -> RecordedActivity {
            guard active.map({ ActivityIdentity.matches($0.id, id) }) != true, automaticTrip.map({ ActivityIdentity.matches($0.id, id) }) != true,
                  let trip = trips.first(where: { ActivityIdentity.matches($0.id, id) }), trip.endedAt != nil, trip.state != "recording",
                  ["device", "watch", "simulator"].contains(trip.source) else { throw failure("Only your completed local recordings can be merged.") }
            return trip
        }
        let parts = try wanted.map(local)
        if let problem = ActivityMerging.problem(parts) { throw failure(problem) }
        let removals = try Array(Set(wanted + deleteIDs.filter { id in trips.contains { ActivityIdentity.matches($0.id, id) } })).map(local)
        guard let merged = ActivityMerging.merged(parts) else { throw failure("These activities cannot be merged (up to 50 photos in total).") }
        try storage.save(merged)
        trips.append(merged); trips.sort { $0.startedAt > $1.startedAt }
        let kept = Set(merged.details?.photos.map { $0.filename } ?? [])
        var failed = false
        for trip in removals {
            do { try storage.delete(trip.id) } catch { failed = true; continue }
            PhotoSuggestionSkips.remove(ownerID: ownerID, activityID: trip.id)
            trips.removeAll { ActivityIdentity.matches($0.id, trip.id) }
            if settledTripID.map({ ActivityIdentity.matches($0, trip.id) }) == true { settleStateReset(); cleanupContinuationRegion(); departureEvidence.reset() }
            for photo in trip.details?.photos ?? [] where !kept.contains(photo.filename) {
                try? FileManager.default.removeItem(at: storage.directory.appendingPathComponent("media").appendingPathComponent(photo.filename))
            }
        }
        notifyJourneyChange()
        if failed { throw failure("The activities were merged, but an original could not be removed. Delete it yourself.") }
    }
    // Weather at the start of a finished activity, kept on the activity. Needs the WeatherKit
    // capability; without it (or offline) the lookup fails and the activity simply has none.
    func fetchWeather(id: String, done: @escaping (Result<Bool, Error>) -> Void) {
        guard let storage, let trip = trips.first(where: { ActivityIdentity.matches($0.id, id) }), trip.endedAt != nil,
              trip.details?.weather == nil, trip.requiresGPS,
              let fix = trip.points.first(where: { abs($0.latitude) <= 90 && abs($0.longitude) <= 180 && $0.accuracy >= 0 }) else { done(.success(false)); return }
        let when = Date(timeIntervalSince1970: (trip.startedAt + (trip.endedAt ?? trip.startedAt)) / 2)
        let location = CLLocation(latitude: fix.latitude, longitude: fix.longitude)
        ActivityWeatherLookup.lookup(location, at: when) { result in
            DispatchQueue.main.async {
                switch result {
                case .failure(let error): done(.failure(error))
                case .success(let weather):
                    guard let index = self.trips.firstIndex(where: { ActivityIdentity.matches($0.id, id) }) else { done(.success(false)); return }
                    var updated = self.trips[index]
                    var details = updated.details ?? ActivityDetails()
                    details.weather = weather
                    updated.details = details
                    do { try storage.save(updated); self.trips[index] = updated; self.notifyJourneyChange(); done(.success(true)) }
                    catch { done(.failure(error)) }
                }
            }
        }
    }
    func deleteActivities(_ ids: [String]) throws {
        guard let storage, !ids.isEmpty, ids.count <= 500 else { throw failure("Choose activities to delete.") }
        let deleted = try storage.deletedIDs()
        // Validate the whole request before any deletion; only this private
        // account's completed journal records can be removed.
        for id in Set(ids) where !deleted.contains(ActivityIdentity.canonical(id)) {
            guard active.map({ActivityIdentity.matches($0.id,id)}) != true,
                  automaticTrip.map({ActivityIdentity.matches($0.id,id)}) != true else { throw failure("Finish the recording before deleting it.") }
            guard let trip = trips.first(where: { ActivityIdentity.matches($0.id,id) }), trip.endedAt != nil, trip.state != "recording",
                  ["device", "watch", "simulator"].contains(trip.source) else { throw failure("Only your completed local recordings can be deleted.") }
        }
        for id in Set(ids) {
            do { try deleteActivity(id) }
            catch { throw failure("Some activities could not be deleted. Deleted activities stay deleted; retry to finish the remaining activities.") }
        }
    }
    func historical(title: String, activity: String, startedAt: Double, seconds: Double, meters: Double, vehicle: String?, vehicleID: String? = nil) throws {
        guard let storage = storage, startedAt.isFinite, seconds.isFinite, meters.isFinite,
              startedAt > 0, startedAt <= Date().timeIntervalSince1970, seconds >= 0, seconds <= 604800, meters >= 0, meters <= 2_000_000 else { throw failure("Enter a valid past date, duration and distance.") }
        var trip = RecordedActivity(activity:activity,vehicle:vehicle,startedAt:startedAt,resumedAt:nil,title:String(title.prefix(150)))
        #if targetEnvironment(simulator)
        trip.source = "simulator"
        #endif
        if let assigned=collectionItem(id: vehicleID, name: vehicle) {
            trip.assignEquipment([EquipmentRef(id: assigned.id, name: assigned.name)])
        } else { trip.vehicleID = nil; trip.vehicle = vehicle }
        trip.recordingMode = "historical"; trip.state = "finished"; trip.endedAt = startedAt+seconds
        trip.timezone = TimeZone.current.identifier
        trip.accumulatedSeconds = seconds; trip.distanceMeters = meters; trip.details = ActivityDetails(); trip.details?.userCorrected = true
        guard !trip.title.isEmpty else { throw failure("Enter an activity title.") }
        try storage.save(trip); trips.append(trip); trips.sort { $0.startedAt > $1.startedAt }
    }
    /// Returns false when the asset is already kept by this activity, so the
    /// caller can report "already added" instead of claiming a copy happened.
    @discardableResult
    func attachPhoto(tripID: String, image: UIImage, asset: PHAsset?, sourceAssetID: String? = nil) throws -> Bool {
        guard let storage = storage, let index = trips.firstIndex(where: { $0.id == tripID }) else { throw failure("Activity not found.") }
        var trip = trips[index]; var details = trip.details ?? ActivityDetails()
        // Both import entry points execute synchronously on the main queue.
        // Check before copying bytes, including at capacity and after a lost reply.
        let identity = sourceAssetID ?? asset?.localIdentifier
        if details.containsPhotoAsset(identity) { return false }
        guard details.photos.count < 50 else { throw failure("Up to 50 photos per activity are supported.") }
        // Journal-sized original: constrain pixel dimensions before any persistence or upload.
        let scale = min(1, 1920 / max(image.size.width,image.size.height))
        let format = UIGraphicsImageRendererFormat(); format.scale = 1
        let resized = UIGraphicsImageRenderer(size:CGSize(width:image.size.width*scale,height:image.size.height*scale),format:format).image { _ in image.draw(in:CGRect(x:0,y:0,width:image.size.width*scale,height:image.size.height*scale)) }
        // JPEG re-encoding removes camera EXIF and location metadata from the uploaded bytes.
        // Adapt quality rather than rejecting large but otherwise valid user photos.
        var compressed: Data? = nil
        for quality in [0.78,0.68,0.58,0.48,0.38] {
            guard let candidate = resized.jpegData(compressionQuality:quality) else { continue }
            compressed = candidate
            if candidate.count <= 550_000 { break }
        }
        guard let data = compressed, data.count <= 5_000_000 else { throw failure("Photo could not be compressed safely.") }
        let id = UUID().uuidString; let filename = "\(id).jpg"
        let media = storage.directory.appendingPathComponent("media",isDirectory:true)
        try FileManager.default.createDirectory(at:media,withIntermediateDirectories:true)
        let url = media.appendingPathComponent(filename)
        try storage.writeData(data,name:"media/\(filename)")
        let time = asset?.creationDate?.timeIntervalSince1970
        var lat = asset?.location?.coordinate.latitude, lon = asset?.location?.coordinate.longitude
        var locationSource = lat == nil ? "unlocated" : "gps"
        if lat == nil, let point = matchedPhotoPoint(captureTime:time,trip:trip) {
            lat = point.latitude; lon = point.longitude; locationSource = "inferred"
        }
        var photo = ActivityPhoto(id:id,filename:filename,caption:"",latitude:lat,longitude:lon,captureTime:time,locationSource:locationSource)
        photo.assetID = identity
        details.photos.append(photo)
        if details.coverPhotoID == nil { details.coverPhotoID = id }
        trip.details = details; trip.updatedAt = Date().timeIntervalSince1970
        do { try storage.save(trip); trips[index] = trip }
        catch { try? FileManager.default.removeItem(at:url); throw error }
        return true
    }
    // Links a finished ride to a trail (or clears the link) without touching its
    // recorded geometry. The JS layer uses this for "assign trail after the ride".
    func assignTrail(id: String, trailID: String?, trailName: String?, trailSegmentID: String?, trailDistanceMeters: Double?) throws {
        guard let index = trips.firstIndex(where: { $0.id == id }), let storage = storage else { throw failure("Activity not found.") }
        guard trips[index].state == "finished" else { throw failure("Finish the activity before linking a trail.") }
        guard trips[index].recordingMode != "automatic" else { throw failure("Automatic journeys cannot be linked to a trail.") }
        var trip = trips[index]
        try trip.assignTrail(trailID: trailID, name: trailName, segmentID: trailSegmentID, distanceMeters: trailDistanceMeters)
        try storage.save(trip)
        trips[index] = trip
        notifyJourneyChange()
    }
    func resolveHeartRate(id: String, accept: Bool) throws {
        guard let storage = storage, let index = trips.firstIndex(where: { $0.id == id }) else { throw failure("Activity not found.") }
        var trip = trips[index]
        guard trip.resolveUnverifiedHeartRate(accept: accept) else { return }
        trip.updatedAt = Date().timeIntervalSince1970
        try storage.save(trip)
        trips[index] = trip
        recordDiagnostic("watch", accept ? "Held heart rate accepted" : "Held heart rate removed")
        notifyJourneyChange()
    }
    // An Apple Watch ride is imported exactly once. `deferred` means the app is not
    // ready to write yet (no store open, an account change in progress), so the
    // phone inbox keeps it and the watch is not acknowledged. `foreignAccount` means
    // the payload belongs to a different account: it is parked, never imported.
    func importWatchActivity(_ transfer: WatchActivityTransfer, claimedBy: String? = nil) -> WatchImportOutcome {
        guard storage != nil, storeOpened, !accountSuspended, !accountDeleting, let ownerID = ownerID else { return .deferred }
        var heartRateVerified = true
        switch WatchOwnership.decision(transferOwner: transfer.ownerID, claimedBy: claimedBy, currentOwner: ownerID) {
        case .noAccountOpen:
            return .deferred
        case .foreignAccount:
            return .foreignAccount
        case .unclaimed:
            // Recorded before the Watch knew an account: the route imports as it always
            // has, and the person decides whether the readings are theirs.
            heartRateVerified = false
        case .importable:
            break
        }
        guard var activity = WatchActivityImport.activity(from: transfer, heartRateVerified: heartRateVerified) else { return .rejected("invalid-payload") }
        // The bike chosen on the watch, with its current Collection name when the
        // item is still here; otherwise the reference keeps the watch's name.
        if let ref = activity.equipment?.first, let item = collectionItem(id: ref.id, name: ref.name) {
            activity.assignEquipment([EquipmentRef(id: item.id, name: item.name)])
        }
        if trips.contains(where: { ActivityIdentity.matches($0.id,activity.id) }) { return .duplicate }
        // A deleted ride must not be resurrected by a late retry from the watch.
        if (try? storage!.isDeleted(activity.id)) == true { return .duplicate }
        let overlaps = CrossDeviceRecording.overlaps(startedAt: transfer.startedAt, endedAt: transfer.endedAt, id: activity.id,
                                                     trips: trips + [active, automaticTrip].compactMap { $0 }, now: Date().timeIntervalSince1970)
        do {
            try storage!.save(activity)
            trips.insert(activity, at: 0)
            trips.sort { $0.startedAt > $1.startedAt }
            lastError = ""
            // Time overlap does not establish route equivalence. Either device
            // may contain fixes the other missed, including private route tails.
            let covered = CrossDeviceRecording.automaticCovered(startedAt: transfer.startedAt, endedAt: transfer.endedAt, trips: trips)
            if !covered.isEmpty {
                recordDiagnostic("watch", "Preserved phone routes overlapping an Apple Watch workout", details: ["count": String(covered.count)])
            }
            recordDiagnostic("watch", "Imported an Apple Watch activity", details: [
                "points": String(activity.points.count),
                "trail": activity.details?.mtbTrailID == nil ? "none" : "linked",
                "workoutSaved": transfer.workoutSaved == true ? "yes" : "no",
                "heartRateSamples": String(activity.details?.heartRate?.summary.samples ?? activity.details?.unverifiedHeartRate?.summary.samples ?? 0),
                "heartRateHeld": String(activity.details?.unverifiedHeartRate != nil),
                "heartRateGaps": String(activity.details?.heartRate?.summary.gaps ?? 0),
                "overlaps": String(overlaps.count)
            ])
            notifyJourneyChange()
            return .imported
        } catch {
            lastError = error.localizedDescription
            return .deferred
        }
    }
    // Applies an energy-only enrichment (schema 4). It is recognised BEFORE normal
    // import validation, defers while the base ride has not arrived, honours target
    // tombstones, and updates ONLY energy metadata (never route/title/photos/equipment).
    func importEnergyEnrichment(_ transfer: WatchActivityTransfer, claimedBy: String? = nil) -> WatchImportOutcome {
        guard storage != nil, storeOpened, !accountSuspended, !accountDeleting, let ownerID = ownerID else { return .deferred }
        guard transfer.isEnergyEnrichment else { return .rejected("invalid-payload") }
        switch WatchOwnership.decision(transferOwner: transfer.ownerID, claimedBy: claimedBy, currentOwner: ownerID) {
        case .noAccountOpen:
            return .deferred
        case .foreignAccount:
            return .foreignAccount
        case .unclaimed, .importable:
            break
        }
        guard let targetID = transfer.energyTargetID else { return .rejected("invalid-payload") }
        // A deleted ride must not be resurrected by a late energy update.
        if (try? storage!.isDeleted(targetID)) == true { return .duplicate }
        guard let index = trips.firstIndex(where: { ActivityIdentity.matches($0.id, targetID) }) else {
            // Base ride not received yet: keep the payload and retry, never a phantom ride.
            return .deferred
        }
        let trip = trips[index]
        switch WatchEnergyImport.apply(transfer, to: trip, now: Date().timeIntervalSince1970) {
        case .applied(let updated):
            do {
                try storage!.save(updated)
                trips[index] = updated
                recordDiagnostic("watch", "Applied an Apple Watch energy update", details: [
                    "revision": String(transfer.energyRevision ?? 0),
                    "state": updated.details?.energy?.state ?? updated.details?.unverifiedEnergy?.state ?? "none"
                ])
                notifyJourneyChange()
                return .imported
            } catch {
                lastError = error.localizedDescription
                return .deferred
            }
        case .duplicate:
            return .duplicate
        case .rejected(let reason):
            recordDiagnostic("watch", "Rejected an Apple Watch energy update", details: ["reason": reason])
            return .rejected(reason)
        }
    }

    // The rider's dedicated accept/reject for held measured energy. Heart-rate
    // acceptance never calls this: only an explicit energy decision may move or
    // discard the quarantine, and rejection is persisted against late enrichment.
    func resolveEnergy(id: String, accept: Bool) throws {
        guard let storage = storage, let index = trips.firstIndex(where: { $0.id == id }) else { throw failure("Activity not found.") }
        var trip = trips[index]
        guard trip.resolveUnverifiedEnergy(accept: accept) else { return }
        trip.updatedAt = Date().timeIntervalSince1970
        try storage.save(trip)
        trips[index] = trip
        recordDiagnostic("watch", accept ? "Held measured energy accepted" : "Held measured energy removed")
        notifyJourneyChange()
    }

}

final class PositionRequest: NSObject, CLLocationManagerDelegate {
    static var activeRequests=Set<UUID>()
    let requestID=UUID()
    let manager = CLLocationManager()
    private var callers: [(call: CAPPluginCall, publisher: String?, maxAge: Double)] = []
    private var checkin: ((CLLocation?) -> Void)?
    let owner = LocationRecorder.shared.ownerID
    var finished = false

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
    }
    convenience init(call: CAPPluginCall, publisher: String?, maxAge: Double) {
        self.init()
        callers = [(call, publisher, maxAge)]
    }
    convenience init(checkin: @escaping (CLLocation?) -> Void) {
        self.init()
        self.checkin = checkin
    }
    var requesting = false
    func join(_ call: CAPPluginCall, publisher: String?, maxAge: Double) -> Bool {
        guard !finished, owner == LocationRecorder.shared.ownerID else { return false }
        callers.append((call, publisher, maxAge))
        return true
    }
    func begin() {
        if manager.authorizationStatus == .notDetermined { manager.requestWhenInUseAuthorization() }
        else { requestFix() }
    }
    private func end(error: String? = nil, location: CLLocation? = nil) {
        guard !finished else { return }
        finished = true
        Self.activeRequests.remove(requestID)
        let recorder = LocationRecorder.shared
        for (call, publisher, maxAge) in callers {
            if owner == recorder.ownerID, recorder.uiUnlocked, let location,
               publisher == nil || PublisherFixPolicy.usable(timestamp: location.timestamp.timeIntervalSince1970,
                   accuracy: location.horizontalAccuracy, now: Date().timeIntervalSince1970, maxAge: maxAge) {
                Self.deliver(location, to: call, publisher: publisher, reason: "new requested fix")
            } else {
                call.reject(error ?? "No suitable location fix for this request.")
            }
        }
        callers.removeAll()
        let completed = checkin
        checkin = nil
        completed?(owner == recorder.ownerID ? location : nil)
    }
    deinit { Self.activeRequests.remove(requestID) }
    func requestFix() {
        guard !finished, !requesting else { return }
        guard manager.authorizationStatus == .authorizedAlways || manager.authorizationStatus == .authorizedWhenInUse else {
            end(error: "Location permission was declined. Use address search, select the map, or enable access in iOS Settings.")
            return
        }
        requesting = true
        Self.activeRequests.insert(requestID)
        LocationRecorder.shared.recordDiagnostic("sampling","One-shot precise location requested",
            details:["component":"PositionRequest","reason":checkin == nil ? "No suitable cached fix for foreground request" : "A viewer requested a fresh shared location",
                     "publisher":callers.first?.publisher ?? (checkin == nil ? "interactive" : "checkin")])
        manager.requestLocation()
        DispatchQueue.main.asyncAfter(deadline: .now()+20) { self.end(error: "No recent location fix. Try outdoors or select a point on the map.") }
    }
    static func deliver(_ location: CLLocation, to call: CAPPluginCall, publisher: String?, reason: String) {
        let recorder = LocationRecorder.shared
        let captured = location.timestamp.timeIntervalSince1970
        recorder.rememberPublisherObservation([location])
        recorder.recordDiagnostic("sampling", "Foreground location delivered", details:[
            "reason":reason,"publisher":publisher ?? "interactive","lastObservedFixAt":String(captured),
            "lastObservedFixAgeSeconds":String(Date().timeIntervalSince1970-captured),
            "lastObservedAccuracyMeters":String(location.horizontalAccuracy)])
        let devicePublisherOwnsFix = publisher == "friend" && recorder.friendShareMode == "device" &&
            recorder.friendShareToken != nil && recorder.friendShareTokenExpiresAt > Date().timeIntervalSince1970 + 60
        if devicePublisherOwnsFix { recorder.publishFriendPosition(location) }
        call.resolve(["sharedActivity":recorder.sharedActivity as Any? ?? NSNull(),"latitude":location.coordinate.latitude,
            "longitude":location.coordinate.longitude,"accuracy":location.horizontalAccuracy,"devicePublisherOwnsFix":devicePublisherOwnsFix,
            "speed":location.speed >= 0 ? location.speed : NSNull(),"timestamp":captured])
    }
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus != .notDetermined { requestFix() }
    }
    func locationManager(_ manager: CLLocationManager,didUpdateLocations locations: [CLLocation]) {
        guard let location = locations.last, location.horizontalAccuracy >= 0, abs(location.timestamp.timeIntervalSinceNow) < 30 else { return }
        end(location: location)
    }
    func locationManager(_ manager: CLLocationManager,didFailWithError error: Error) {
        if owner == LocationRecorder.shared.ownerID {
            LocationRecorder.shared.recordDiagnostic("sampling","One-shot location request failed",details:["code":String((error as NSError).code)])
        }
        end(error: error.localizedDescription)
    }
}

extension ManualRecorderPlugin: PHPickerViewControllerDelegate {
    // Passive rest: release location and the background session while settled.
    @objc func setPassiveRest(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        do { try LocationRecorder.shared.setPassiveRest(call.getBool("enabled") ?? true); call.resolve(LocationRecorder.shared.snapshot()) } catch { call.reject(error.localizedDescription) }
    } }
    // Device test: let live sharing rest with the phone (SharingRest). Off by default.
    @objc func setSharingRest(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        do { try LocationRecorder.shared.setSharingRest(call.getBool("enabled") ?? false); call.resolve(LocationRecorder.shared.snapshot()) } catch { call.reject(error.localizedDescription) }
    } }
    // Home Wi-Fi: designate the connected network, or forget it. Only match
    // states are ever returned; never a network name or address.
    @objc func setAutomatic(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        do { try LocationRecorder.shared.setAutomatic(call.getBool("enabled") ?? false); call.resolve(LocationRecorder.shared.snapshot()) } catch { call.reject(error.localizedDescription) }
    } }
    @objc func setSocialRestPlaces(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        let recorder = LocationRecorder.shared
        guard let owner = call.getString("ownerID"), owner.lowercased() == recorder.ownerID?.lowercased(),
              let storage = recorder.storage, let rows = call.getArray("places",[String:Any].self) else {
            call.reject("Account storage unavailable."); return
        }
        var ids = Set<String>()
        let places = rows.compactMap { row -> SavedPlace? in
            guard let id = row["id"] as? String, UUID(uuidString:id) != nil,
                  let latitude = row["latitude"] as? Double, abs(latitude) <= 90,
                  let longitude = row["longitude"] as? Double, abs(longitude) <= 180,
                  let radius = row["radius"] as? Double, (15...500).contains(radius),
                  ids.insert(id).inserted else { return nil }
            return SavedPlace(id:id,name:"",kind:"social",latitude:latitude,longitude:longitude,radius:radius)
        }.sorted { $0.id < $1.id }
        guard places != recorder.socialRestPlaces else { call.resolve(); return }
        do {
            try storage.writeData(JSONEncoder().encode(places),name:"social-rest-places.data")
            recorder.socialRestPlaces = places
            recorder.clearRemovedSocialDwell()
            if recorder.automaticAvailable { recorder.reconcileAutomaticSampling() }
            call.resolve()
        } catch { call.reject(error.localizedDescription) }
    } }
    @objc func savePlace(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        let recorder = LocationRecorder.shared
        let id = call.getString("id") ?? UUID().uuidString
        let existing = recorder.places.first { $0.id == id }
        let kind = call.getString("kind") ?? "favourite"
        let place = SavedPlace(id:id, name:call.getString("name") ?? "", kind:kind,
            latitude:call.getDouble("latitude") ?? 999, longitude:call.getDouble("longitude") ?? 999,
            radius:call.getDouble("radius") ?? existing?.radius ?? 150,
            shareWithFriends:call.getBool("shareWithFriends") ?? existing?.shareWithFriends,
            homeRecognitionRadius:kind == "home" ? call.getDouble("homeRecognitionRadius") ?? existing?.homeRecognitionRadius : nil)
        do { try recorder.savePlace(place); call.resolve(recorder.snapshot()) }
        catch { call.reject(error.localizedDescription) }
    } }
    @objc func removePlace(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        let r = LocationRecorder.shared
        do { guard let storage = r.storage else { throw r.failure("Place storage unavailable.") }; let updated = r.places.filter { $0.id != call.getString("id") }; try storage.writeData(JSONEncoder().encode(updated),name:"places.data"); r.places = updated; if r.automaticAvailable { r.configurePlaceRegions() }; call.resolve(r.snapshot()) } catch { call.reject(error.localizedDescription) }
    } }
    @objc func currentPosition(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        let recorder = LocationRecorder.shared
        // Passive rest is confirmed stillness at a verified place: periodic
        // refreshes do not start precise GPS for it. Nothing is re-published as new.
        if call.getBool("allowStationary") == true, recorder.locationMode == .passive, recorder.restDecision.confirmed, let since = recorder.passiveSince {
            call.resolve(["stationary": true, "stationarySince": since, "source": "passiveRest"]); return
        }
        let publisher = call.getString("publisher").flatMap { ["household", "friend", "presence"].contains($0) ? $0 : nil }
        let maxAge = min(20, max(1, call.getDouble("maxAge") ?? 20))
        if let publisher, recorder.authorized, recorder.locationServicesAvailable,
           let fix = recorder.lastPublisherObservation,
           fix.timestamp.timeIntervalSince1970 >= recorder.passiveEndedAt,
           PublisherFixPolicy.usable(timestamp: fix.timestamp.timeIntervalSince1970, accuracy: fix.horizontalAccuracy,
                                     now: Date().timeIntervalSince1970, maxAge: maxAge) {
            PositionRequest.deliver(fix, to: call, publisher: publisher, reason: "reused recorder fix")
            return
        }
        if self.positionRequest?.join(call, publisher: publisher, maxAge: maxAge) == true { return }
        let request = PositionRequest(call: call, publisher: publisher, maxAge: maxAge)
        self.positionRequest = request
        request.begin()
    } }
    @objc func searchAddress(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        let text = call.getString("query") ?? ""
        guard text.count >= 3, text.count <= 200 else { call.reject("Enter an address (3–200 characters)."); return }
        self.geocoder.cancelGeocode()
        self.geocoder.geocodeAddressString(text) { results,error in
            if let error = error { call.reject(error.localizedDescription); return }
            call.resolve(["results":(results ?? []).prefix(6).compactMap { place -> [String:Any]? in
                guard let coordinate = place.location?.coordinate else { return nil }
                return ["name":[place.name,place.locality,place.administrativeArea].compactMap{$0}.joined(separator:", "),"latitude":coordinate.latitude,"longitude":coordinate.longitude]
            }])
        }
    } }
    @objc func nearbyPeoplePlace(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        guard let latitude = call.getDouble("latitude"), let longitude = call.getDouble("longitude"),
              latitude.isFinite, longitude.isFinite, abs(latitude) <= 90, abs(longitude) <= 180 else {
            call.reject("Invalid shared location.")
            return
        }
        let recorder = LocationRecorder.shared
        let owner = recorder.ownerID
        let moving = call.getBool("moving") == true
        let coarse = call.getBool("coarse") == true
        let geocoder = CLGeocoder()
        geocoder.reverseGeocodeLocation(CLLocation(latitude: latitude, longitude: longitude)) { results, error in
            _ = geocoder
            guard owner == recorder.ownerID, recorder.uiUnlocked else { call.reject("Account changed."); return }
            guard error == nil, let place = results?.first else { call.reject("Nearby place unavailable."); return }
            let suburb = place.subLocality ?? place.locality ?? place.administrativeArea
            // Use the geocoder's area at the fix. A nearest-POI search could pick a venue across the road.
            let area = moving || coarse ? nil : place.areasOfInterest?.first
            let street = coarse ? nil : place.thoroughfare
            let parts = [area ?? street, suburb]
                .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            let label = parts.first == parts.last ? parts.first ?? "" : parts.joined(separator: ", ")
            call.resolve(["label": String(label.prefix(120))])
        }
    } }
    @objc func recogniseTripPlace(_ call:CAPPluginCall){DispatchQueue.main.async {
        guard self.requireAccount(call) else {return}
        let r=LocationRecorder.shared,owner=r.ownerID
        let p:GPSPoint
        if let trip=r.trips.first(where:{$0.id==call.getString("id")}),let index=call.getInt("index"),trip.points.indices.contains(index) {p=trip.points[index]}
        else if call.getBool("cloud")==true,let lat=call.getDouble("latitude"),let lon=call.getDouble("longitude"),lat.isFinite,lon.isFinite,abs(lat)<=90,abs(lon)<=180 {
            // Public place lookup for an authenticated user's RLS-filtered cloud route.
            // This reads no private native recording and never starts GPS.
            p=GPSPoint(latitude:lat,longitude:lon,timestamp:0,accuracy:65,altitude:0,speed:0)
        }else{call.reject("Recorded place not found.");return}
        if let saved=r.places.naming(p) {call.resolve(["locality":saved.name,"nearbyName":"","possibleCharging":false,"source":"saved-place"]);return}
        let location=CLLocation(latitude:p.latitude,longitude:p.longitude),lookup=CLGeocoder()
        lookup.reverseGeocodeLocation(location){ results,error in
            _ = lookup // Keep this independent lookup alive until its callback.
            guard owner==r.ownerID,r.uiUnlocked else {call.reject("Account changed.");return}
            guard error==nil,let place=results?.first else {call.reject("Place recognition is unavailable offline. It will retry later.");return}
            let locality=place.locality ?? place.subLocality ?? place.administrativeArea ?? ""
            // Areas the stop lies within, from this same reverse geocode (no extra request).
            let areas=(place.areasOfInterest ?? []).prefix(5).map { String($0.prefix(100)) }
            PlaceSearch.search(at: location.coordinate, explore: call.getBool("explore") == true, areasOfInterest: areas) { candidates, partial, lookupErrors in
                guard owner==r.ownerID,r.uiUnlocked else {call.reject("Account changed.");return}
                call.resolve(["locality":locality,"region":place.administrativeArea ?? "",
                    "nearbyName":"","categories":[],"possibleCharging":false,"areasOfInterest":areas,
                    "candidates":candidates,"lookupVersion":PlaceSearch.version,"partial":partial,"lookupErrors":lookupErrors,
                    "source":"apple-geocoder-mapkit"])
            }
        }
    }}
    // Driving routes Apple Maps suggests between the two fixes either side of a GPS
    // gap. A public directions request with no account data; it never starts GPS.
    // No route is a complete answer (resolved empty); anything else rejects, so the
    // caller retries later instead of caching a failure as "no road".
    @objc func roadRoute(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        let owner = LocationRecorder.shared.ownerID
        func coordinate(_ prefix: String) -> CLLocationCoordinate2D? {
            guard let lat = call.getDouble(prefix + "Latitude"), let lon = call.getDouble(prefix + "Longitude"),
                  lat.isFinite, lon.isFinite, abs(lat) <= 90, abs(lon) <= 180 else { return nil }
            return CLLocationCoordinate2D(latitude: lat, longitude: lon)
        }
        guard let from = coordinate("from"), let to = coordinate("to") else { call.reject("Choose two route points."); return }
        let request = MKDirections.Request()
        request.source = MKMapItem(placemark: MKPlacemark(coordinate: from))
        request.destination = MKMapItem(placemark: MKPlacemark(coordinate: to))
        switch call.getString("transport") {
        case "walking": request.transportType = .walking
        case "cycling": request.transportType = .cycling
        default: request.transportType = .automobile
        }
        request.requestsAlternateRoutes = true
        let directions = MKDirections(request: request)
        directions.calculate { response, error in
            _ = directions
            guard owner == LocationRecorder.shared.ownerID, LocationRecorder.shared.uiUnlocked else { call.reject("Account changed."); return }
            if let error = error as NSError? {
                if error.domain == MKErrorDomain && error.code == Int(MKError.Code.directionsNotFound.rawValue) { call.resolve(["routes": []]); return }
                call.reject("Road routes are unavailable: \(error.domain):\(error.code)"); return
            }
            let routes = (response?.routes ?? []).prefix(4).map { route -> [String: Any] in
                let count = route.polyline.pointCount
                var points = [CLLocationCoordinate2D](repeating: kCLLocationCoordinate2DInvalid, count: count)
                route.polyline.getCoordinates(&points, range: NSRange(location: 0, length: count))
                let step = max(1, count / 1500)
                let kept = stride(from: 0, to: count, by: step).map { points[$0] } + (count > 1 && (count - 1) % step != 0 ? [points[count - 1]] : [])
                return ["distanceMeters": route.distance, "expectedSeconds": route.expectedTravelTime,
                        "points": kept.map { [$0.latitude, $0.longitude] }]
            }
            call.resolve(["routes": Array(routes)])
        }
    } }
    @objc func editActivity(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        do { try LocationRecorder.shared.updateActivity(id:call.getString("id") ?? "",title:call.getString("title") ?? "",activity:call.getString("activity") ?? "Unknown",description:call.getString("description") ?? "",notes:call.getString("notes") ?? "",tags:call.getArray("tags",String.self) ?? [],collection:call.getString("collection") ?? "",vehicle:call.getString("vehicle"),vehicleID:call.getString("vehicleID")); call.resolve(LocationRecorder.shared.snapshot()) } catch { call.reject(error.localizedDescription) }
    } }
    @objc func setWatchSegments(_ call:CAPPluginCall){DispatchQueue.main.async {
        guard self.requireAccount(call) else {return}
        let r=LocationRecorder.shared
        guard let text=call.getString("catalogue"),text.utf8.count<=WatchSegmentCatalogue.byteLimit,
              let data=text.data(using:.utf8),WatchSegmentCatalogue.decode(data,owner:r.ownerID) != nil else {call.reject("Invalid Watch segments.");return}
        guard let storage=r.storage else {call.reject("Account storage is not ready.");return}
        do {try storage.writeData(data,name:"watch-segments.data");WatchSessionManager.shared.setSegmentCatalogue(data);call.resolve()}
        catch {call.reject("Watch segments could not be saved.")}
    }}
    @objc func assignEquipment(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        guard let id=call.getString("id"), let ids=call.getArray("ids",String.self) else { call.reject("Choose equipment for this activity."); return }
        do {
            let r=LocationRecorder.shared
            let before=RecorderHistoryFingerprint.token(r.trips,owner:r.ownerID!)
            try r.assignEquipment(id:id,ids:ids)
            guard let trip=r.trips.first(where:{ActivityIdentity.matches($0.id,id)}) else {throw r.failure("Activity not found.")}
            let refs=(trip.equipment ?? []).map {["id":$0.id,"name":$0.name]}
            call.resolve(["ownerID":r.ownerID!,"baseHistoryToken":before,
                "historyToken":RecorderHistoryFingerprint.token(r.trips,owner:r.ownerID!),
                "equipmentUpdate":["id":trip.id,"equipment":refs,"vehicle":trip.vehicle as Any? ?? NSNull(),
                    "vehicleID":trip.vehicleID as Any? ?? NSNull(),"updatedAt":trip.updatedAt as Any? ?? NSNull()]])
        } catch { call.reject(error.localizedDescription) }
    } }
    @objc func assignTrail(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        guard let id=call.getString("id") else { call.reject("Choose an activity."); return }
        do {
            try LocationRecorder.shared.assignTrail(id:id,trailID:call.getString("trailID"),trailName:call.getString("trailName"),trailSegmentID:call.getString("trailSegmentID"),trailDistanceMeters:call.getDouble("trailDistanceMeters"))
            call.resolve(LocationRecorder.shared.snapshot())
        } catch { call.reject(error.localizedDescription) }
    } }
    @objc func setRouteDisplay(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        guard let start=call.getInt("start"), let end=call.getInt("end") else {call.reject("Choose valid route points.");return}
        do {try LocationRecorder.shared.setRouteDisplay(id:call.getString("id") ?? "",start:start,end:end);call.resolve(LocationRecorder.shared.snapshot())}
        catch {call.reject(error.localizedDescription)}
    } }
    @objc func saveNamedSegment(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        guard let start = call.getInt("start"), let end = call.getInt("end") else { call.reject("Choose valid route points."); return }
        do {
            try LocationRecorder.shared.saveNamedSegment(id: call.getString("id") ?? "", segmentID: call.getString("segmentID") ?? "",
                                                         name: call.getString("name") ?? "", start: start, end: end)
            call.resolve(LocationRecorder.shared.snapshot())
        } catch { call.reject(error.localizedDescription) }
    } }
    @objc func deleteNamedSegment(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        do {
            try LocationRecorder.shared.deleteNamedSegment(id: call.getString("id") ?? "", segmentID: call.getString("segmentID") ?? "")
            call.resolve(LocationRecorder.shared.snapshot())
        } catch { call.reject(error.localizedDescription) }
    } }
    @objc func trimActivity(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        guard let start = call.getInt("start"), let end = call.getInt("end") else {
            call.reject("Choose valid route trim points."); return
        }
        do {
            try LocationRecorder.shared.trimActivity(id:call.getString("id") ?? "",start:start,end:end,confirmSegmentRemoval:call.getBool("confirmSegmentRemoval") == true)
            call.resolve(LocationRecorder.shared.snapshot())
        } catch { call.reject(error.localizedDescription) }
    } }
    @objc func mergeActivities(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        guard let ids = call.getArray("ids", String.self) else { call.reject("Choose activities to merge."); return }
        do { try LocationRecorder.shared.mergeActivities(ids: ids, deleteIDs: call.getArray("deleteIDs", String.self) ?? ids); call.resolve(LocationRecorder.shared.snapshot()) }
        catch { call.reject(error.localizedDescription) }
    } }
    @objc func fetchWeather(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call), let id = call.getString("id") else { return }
        LocationRecorder.shared.fetchWeather(id: id) { result in
            switch result {
            case .success(let stored): call.resolve(["stored": stored])
            case .failure(let error): call.reject(error.localizedDescription)
            }
        }
    } }
    @objc func deleteActivities(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        guard call.getString("ownerID")?.lowercased() == LocationRecorder.shared.ownerID else { call.reject("Account changed. Nothing was deleted."); return }
        guard let ids = call.getArray("ids", String.self) else { call.reject("Choose activities to delete."); return }
        do { try LocationRecorder.shared.deleteActivities(ids); call.resolve(LocationRecorder.shared.snapshot()) }
        catch { call.reject(error.localizedDescription) }
    } }
    @objc func deleteActivity(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        if let owner = call.getString("ownerID"), owner.lowercased() != LocationRecorder.shared.ownerID { call.reject("Account changed. Nothing was deleted."); return }
        do { try LocationRecorder.shared.deleteActivity(call.getString("id") ?? ""); call.resolve(LocationRecorder.shared.snapshot()) } catch { call.reject(error.localizedDescription) }
    } }
    @objc func addHistorical(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        do { try LocationRecorder.shared.historical(title:call.getString("title") ?? "",activity:call.getString("activity") ?? "Other",startedAt:call.getDouble("startedAt") ?? 0,seconds:call.getDouble("seconds") ?? 0,meters:call.getDouble("meters") ?? 0,vehicle:call.getString("vehicle")); call.resolve(LocationRecorder.shared.snapshot()) } catch { call.reject(error.localizedDescription) }
    } }
    @objc func pickPhotos(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        guard self.photoCall == nil, let id = call.getString("id"), let trip = LocationRecorder.shared.trips.first(where:{$0.id == id}) else { call.reject("Activity unavailable or photo picker already open."); return }
        // The picker is limited to the slots this activity still has, so a person
        // cannot choose ten photos and discover only five fit after the copies run.
        let remaining = max(0, 50 - (trip.details?.photos.count ?? 0))
        guard remaining > 0 else { call.reject("Up to 50 photos per activity are supported."); return }
        self.photoCall = call; self.photoTripID = id; self.photoOwnerID = LocationRecorder.shared.ownerID
        var configuration = PHPickerConfiguration(photoLibrary:.shared()); configuration.filter = .images
        configuration.selectionLimit = min(20, remaining)
        let picker = PHPickerViewController(configuration:configuration); picker.delegate = self
        self.bridge?.viewController?.present(picker,animated:true)
    } }
    public func picker(_ picker: PHPickerViewController,didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated:true)
        guard let call = photoCall, let id = photoTripID else { return }
        LocationRecorder.shared.importPicked(results,tripID:id,owner:photoOwnerID) { outcome in
            self.photoCall = nil; self.photoTripID = nil; self.photoOwnerID = nil
            switch outcome {
            case .failure(let error): call.reject(error.localizedDescription)
            case .success(let summary):
                var payload = LocationRecorder.shared.snapshot()
                payload["photoResults"] = summary.dictionary
                call.resolve(payload)
            }
        }
    }
    @objc func editPhoto(_ call: CAPPluginCall) { DispatchQueue.main.async {
        guard self.requireAccount(call) else { return }
        do {
            try LocationRecorder.shared.editPhoto(id:call.getString("id") ?? "",photoID:call.getString("photoID") ?? "",caption:call.getString("caption"),cover:call.getBool("cover") == true,remove:call.getBool("remove") == true)
            call.resolve(LocationRecorder.shared.snapshot())
        } catch { call.reject(error.localizedDescription) }
    } }
}

import WeatherKit

enum ActivityWeatherLookup {
    struct Unavailable: LocalizedError { var errorDescription: String? { "Weather is unavailable on this device." } }
    static func lookup(_ location: CLLocation, at date: Date, done: @escaping (Result<ActivityWeather, Error>) -> Void) {
        guard #available(iOS 16.0, *) else { done(.failure(Unavailable())); return }
        Task {
            do {
                let hourly = try await WeatherService.shared.weather(for: location, including: .hourly(startDate: date.addingTimeInterval(-3600), endDate: date.addingTimeInterval(3600)))
                guard let hour = hourly.forecast.min(by: { abs($0.date.timeIntervalSince(date)) < abs($1.date.timeIntervalSince(date)) }) else { done(.failure(Unavailable())); return }
                done(.success(ActivityWeather(condition: hour.condition.description, symbol: hour.symbolName,
                                              temperatureC: hour.temperature.converted(to: .celsius).value,
                                              windKph: hour.wind.speed.converted(to: .kilometersPerHour).value,
                                              fetchedAt: Date().timeIntervalSince1970)))
            } catch { done(.failure(error)) }
        }
    }
}

extension LocationRecorder {
    // The credential the live position and live trail are published with: a household member's, else a friend share's.
    func liveSharingCredential(now: Double) -> (token: String, base: URL, apiKey: String)? {
        if liveShareMode == "device", let t = liveShareToken, let e = liveShareEndpoint, let k = liveShareApiKey, now < liveShareTokenExpiresAt - 60 { return (t, e, k) }
        if friendShareMode == "device", let t = friendShareToken, let e = friendShareEndpoint, let k = friendShareApiKey, now < friendShareTokenExpiresAt - 60 { return (t, e, k) }
        return nil
    }
    // Sends the oldest finished activity this phone has not yet sent (see FinishedUpload), then the next, with the credential the live
    // position and live trail are published with. Nothing here needs the web view, a signed-in session or the app on screen.
    func uploadFinishedActivities(force: Bool = false) {
        guard storeOpened, let owner = ownerID, !accountSuspended, !accountDeleting, !finishedUploadInFlight else { return }
        let now = Date().timeIntervalSince1970
        guard now >= finishedUploadBackoffUntil, force || now - finishedUploadCheckedAt >= 20 else { return }
        // The live trail asks every few seconds while sharing; looking through the history that often is for nothing.
        finishedUploadCheckedAt = now
        guard let credential = liveSharingCredential(now: now), let endpoint = FinishedUpload.endpoint(from: credential.base) else { return }
        // An activity the owner has just made private is not sent until the server has been told (that is what the live trail's own
        // "private" notice does), and never afterwards: what the server receives it shares.
        if liveTrailHiddenRef != nil && !liveTrailHideConfirmed { return }
        let ledgerKey = "letm3go.finishedUpload.v2." + owner
        let ledger = UserDefaults.standard.data(forKey: ledgerKey).flatMap { try? JSONDecoder().decode(FinishedUploadLedger.self, from: $0) } ?? FinishedUploadLedger()
        guard let trip = FinishedUpload.next(trips: trips, ledger: ledger, now: now, hiddenRef: liveTrailHiddenRef), let row = FinishedUpload.payload(trip),
              let body = try? JSONSerialization.data(withJSONObject: ["p_token": credential.token, "p_payload": row]) else { return }
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"; request.httpBody = body; request.timeoutInterval = 60
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(credential.apiKey, forHTTPHeaderField: "apikey")
        finishedUploadInFlight = true
        // The phone may be going back to sleep: ask iOS for the minute the reply needs.
        var background = UIBackgroundTaskIdentifier.invalid
        background = UIApplication.shared.beginBackgroundTask(withName: "letm3go.finished-upload") {
            UIApplication.shared.endBackgroundTask(background); background = .invalid
        }
        URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            DispatchQueue.main.async {
                defer { if background != .invalid { UIApplication.shared.endBackgroundTask(background); background = .invalid } }
                guard let self = self else { return }
                self.finishedUploadInFlight = false
                // Another account is signed in now: nothing here is theirs to record.
                guard self.ownerID == owner else { return }
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                let outcome = FinishedUploadOutcome.response(status: status, data: data, transportFailed: error != nil)
                let now = Date().timeIntervalSince1970
                var updated = ledger
                switch outcome {
                case .accepted:
                    updated.sent(trip)
                    self.recordDiagnostic("sharing", "Finished activity sent to the server", details: ["points": String(trip.points.count)])
                case .backupRequired:
                    updated.sent(trip)
                    self.recordDiagnostic("sharing", "Finished activity needs authenticated backup")
                case .deleted, .rejected:
                    updated.sent(trip)
                    self.recordDiagnostic("sharing", "Finished activity declined by the server", details: ["result": outcome.rawValue])
                case .retry:
                    updated.deferRetry(trip, now: now)
                    self.recordDiagnostic("sharing", "Finished activity upload will retry")
                case .credentialRequired, .unavailable:
                    self.finishedUploadBackoffUntil = now + 60
                }
                if updated != ledger, let data = try? JSONEncoder().encode(updated) { UserDefaults.standard.set(data, forKey: ledgerKey) }
                if outcome != .credentialRequired && outcome != .unavailable {
                    self.uploadFinishedActivities(force: true)
                }
            }
        }.resume()
    }
}
