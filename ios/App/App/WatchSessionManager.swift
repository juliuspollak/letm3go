import Foundation
import WatchConnectivity
import UserNotifications

// Receives finished Apple Watch rides and hands them to the open account.
//
// The inbox lives outside the account directory: a watch can finish a ride while
// the phone is locked, suspended or signed out, and the ride must survive until an
// account can accept it. Every payload is persisted, then validated by
// WatchActivityImport before it touches the encrypted journal, and the watch is
// acknowledged only once both the journal and the inbox have saved the outcome. A
// ride recorded on a different account is parked with its payload, so switching
// back to that account imports it without another transfer.
final class WatchSessionManager: NSObject, WCSessionDelegate {
    static let shared = WatchSessionManager()

    private let store = WatchInboxStore(directory: WatchPaths.inboxDirectory)
    private var state = WatchInboxState()
    private var loaded = false
    private var flushing = false
    private var ownerID: String?
    private var lastPresence: RecordingPresence?
    private var conflictLogged = false
    private var sentHistory: Data?
    private var segmentOwner:String?
    private var segmentCatalogue:WatchSegmentCatalogue?
    private var segmentData:Data?
    private var deliveredSegmentRevision=""
    func setSegmentCatalogue(_ data:Data){
        guard let value=WatchSegmentCatalogue.decode(data,owner:ownerID) else {return}
        segmentOwner=ownerID;segmentCatalogue=value;segmentData=data
        sendOwnerContext()
    }
    private func loadSegmentCatalogue(){
        let r=LocationRecorder.shared
        guard r.storeOpened,r.ownerID==ownerID else {return}
        if segmentOwner != ownerID {
            segmentOwner=ownerID;segmentCatalogue=nil;segmentData=nil;deliveredSegmentRevision=""
            if let data=try? r.storage?.readData(name:"watch-segments.data"),let value=WatchSegmentCatalogue.decode(data,owner:ownerID){segmentCatalogue=value;segmentData=data}
        }
    }
    private func transferSegmentCatalogue(){
        guard let owner=ownerID,segmentOwner==owner,let value=segmentCatalogue,let data=segmentData,
              value.revision != deliveredSegmentRevision else {return}
        let session=WCSession.default
        guard session.isPaired,session.isWatchAppInstalled else {return}
        let pending=session.outstandingFileTransfers.filter {$0.file.metadata?["kind"] as? String == "segments"}
        if pending.contains(where:{$0.file.metadata?["revision"] as? String == value.revision}){return}
        for item in pending {item.cancel()}
        let url=FileManager.default.temporaryDirectory.appendingPathComponent("watch-segments-\(owner)-\(value.revision).json")
        do {try data.write(to:url,options:.atomic);try FileManager.default.setAttributes([.protectionKey:FileProtectionType.completeUntilFirstUserAuthentication],ofItemAtPath:url.path)
            session.transferFile(url,metadata:["kind":"segments","revision":value.revision,"ownerID":owner])
        } catch {LocationRecorder.shared.recordDiagnostic("watch","Segment cache transfer is waiting")}
    }

    // The Watch's manual recording, as last heard. Stale presence stops counting on
    // its own (CrossDeviceRecording), so nothing here needs clearing.
    private var heardWatchRecording: RecordingPresence?
    // A suspended app misses the delegate call, so the delivered context is read too.
    var watchRecording: RecordingPresence? {
        loadInbox()
        if WCSession.isSupported(), WCSession.default.activationState == .activated,
           var delivered = RecordingPresence(dictionary: WCSession.default.receivedApplicationContext["recording"]), delivered.device == RecordingPresence.watch {
            delivered.heardAt = Date().timeIntervalSince1970
            let merged = CrossDeviceRecording.merged(heardWatchRecording, delivered)
            // The context stays delivered, so a failed commit is retried on the next read.
            if heardWatchRecording != merged { commit(merged) }
        }
        // Heals a phone that was already holding on to a session whose ride it has saved.
        if let ended = CrossDeviceRecording.endedByReceipt(heardWatchRecording, receiptIDs: savedRideIDs), commit(ended) {
            LocationRecorder.shared.recordDiagnostic("watch", "A saved ride ended the Watch recording it belongs to")
        }
        if let held = CrossDeviceRecording.confirmingExpiry(heardWatchRecording, now: Date().timeIntervalSince1970) {
            heardWatchRecording = held; state.recording = held
            persistInbox()
        }
        return heardWatchRecording
    }

    func start() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        if session.delegate == nil { session.delegate = self }
        if session.activationState == .notActivated { session.activate() }
        loadInbox()
    }

    // The phone tells the watch which account owns the next ride. A watch that has
    // not heard from the phone sends no owner, and the ride is accepted by whichever
    // account is open when it arrives.
    func updateOwner(_ id: String?) {
        ownerID = WatchOwnership.normalize(id)
        start()
        if let ownerID {
            // Rides parked while another account was open become importable again.
            var next = state
            next.unparkOwner(ownerID, now: Date().timeIntervalSince1970)
            if next != state {
                state = next
                persistInbox()
            }
        }
        sendOwnerContext()
        flush()
    }

    private func sendOwnerContext() {
        let session = WCSession.default
        guard WCSession.isSupported(), session.activationState == .activated else { return }
        // The open account's bicycles and e-bikes (id, name, kind only), so the
        // watch can offer them; another account's Collection is never sent.
        let recorder = LocationRecorder.shared
        let equipment = ownerID != nil && recorder.ownerID == ownerID ? WatchEquipmentCatalog.encode(recorder.watchEquipment) : []
        var context: [String: Any] = ["ownerID": ownerID ?? "", "version": 5, "equipment": equipment,
                                      "recording": currentPresence().dictionary, "acknowledgements": (state.acknowledgements ?? []).map(\.dictionary)]
        let deletedDiagnosticOwners = KiteDiagnosticInbox.shared.deletedOwners
        if !deletedDiagnosticOwners.isEmpty { context["deletedDiagnosticOwners"] = deletedDiagnosticOwners }
        // Left out while the journal is closed: the Watch keeps what it has, and
        // never mistakes a locked account for one with no activities.
        loadSegmentCatalogue()
        if segmentOwner==ownerID,let catalogue=segmentCatalogue {context["segmentRevision"]=catalogue.revision}
        let history = openHistory
        if let history { context["history"] = history }
        do {
            try session.updateApplicationContext(context)
            if let history { sentHistory = history }
            transferSegmentCatalogue()
        } catch {}
    }

    private var openHistory: Data? {
        let recorder = LocationRecorder.shared
        guard ownerID != nil, recorder.ownerID == ownerID, recorder.storeOpened else { return nil }
        return WatchHistory.encode(WatchHistory.synced(recorder.trips, equipment: recorder.watchEquipment))
    }

    // An activity was imported, changed or deleted.
    func noteHistoryChanged() {
        // Activation first: this also runs while the recorder is still initialising,
        // when reading LocationRecorder.shared would deadlock on itself.
        guard WCSession.isSupported(), WCSession.default.activationState == .activated,
              let history = openHistory, history != sentHistory else { return }
        sendOwnerContext()
    }

    private func currentPresence(now: Double = Date().timeIntervalSince1970) -> RecordingPresence {
        let recorder = LocationRecorder.shared
        guard let trip = recorder.active, recorder.ownerID == ownerID else { return .idle(device: RecordingPresence.iPhone, ownerID: ownerID, now: now) }
        return RecordingPresence(device: RecordingPresence.iPhone, ownerID: ownerID, sessionID: trip.id, activity: trip.activity,
                                 state: trip.state == "recording" ? "recording" : "paused", startedAt: trip.startedAt, updatedAt: now)
    }

    // Called when a recording changes and from the recorder's 30-second timer. Sends
    // only for a real change or the heartbeat that keeps the Watch's view fresh.
    func noteRecorderChanged(force: Bool = false) {
        guard WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
        let now = Date().timeIntervalSince1970
        let presence = currentPresence(now: now)
        let previous = lastPresence
        let changed = previous?.state != presence.state || previous?.sessionID != presence.sessionID
        guard force || changed || (presence.isActive && now - (previous?.updatedAt ?? 0) >= CrossDeviceRecording.heartbeat) else { return }
        lastPresence = presence
        sendOwnerContext()
        if WCSession.default.isReachable { WCSession.default.sendMessage(["recording": presence.dictionary], replyHandler: nil, errorHandler: nil) }
        checkConflict(now: now)
    }

    private func checkConflict(now: Double) {
        let conflict = CrossDeviceRecording.conflict(localSession: LocationRecorder.shared.active?.id, remote: watchRecording, ownerID: ownerID, now: now)
        if conflict, !conflictLogged { LocationRecorder.shared.recordDiagnostic("watch", "Recording on both iPhone and Apple Watch: both kept") }
        conflictLogged = conflict
    }

    // A finish that is not on disk has not happened: if it were acted on here, the
    // relaunch would read the old presence and own the iPhone again.
    @discardableResult
    private func commit(_ next: RecordingPresence) -> Bool {
        let durable = CrossDeviceRecording.needsDurableCommit(from: heardWatchRecording, to: next)
        let previous = state
        state.recording = next
        guard persistInbox() || !durable else { state = previous; return false }
        heardWatchRecording = next
        return true
    }

    // Rides this iPhone has saved or already had (the inbox keeps the latest hundred receipts).
    private var savedRideIDs: Set<String> {
        Set((state.acknowledgements ?? []).filter { $0.status == "saved" || $0.status == "duplicate" }.map { $0.id.lowercased() })
    }

    private func receive(presence value: Any?) {
        guard var presence = RecordingPresence(dictionary: value), presence.device == RecordingPresence.watch else { return }
        loadInbox()
        presence.heardAt = Date().timeIntervalSince1970
        let previous = heardWatchRecording
        var merged = CrossDeviceRecording.merged(previous, presence)
        // A heartbeat for a ride already saved never owns the iPhone.
        if let ended = CrossDeviceRecording.endedByReceipt(merged, receiptIDs: savedRideIDs) { merged = ended }
        if previous != merged, !commit(merged) { return }
        LocationRecorder.shared.reconcileManualExclusion()
        LocationRecorder.shared.confirmHouseholdLocation()
        // A recording that runs for hours is reminded about (see ForgottenRecording); an ended one cancels its reminders.
        ForgottenRecordingReminders.shared.update(merged)
        guard previous?.state != merged.state || previous?.activity != merged.activity else { return }
        LocationRecorder.shared.recordDiagnostic("watch", "Apple Watch recording state changed", details: ["watchRecording": merged.state])
        checkConflict(now: Date().timeIntervalSince1970)
        LocationRecorder.shared.notifyJourneyChange()
    }

    private func receive(diagnostics value: Any?) {
        guard let data = value as? Data, let events = try? JSONDecoder().decode([WatchDiagnosticEvent].self, from: data) else { return }
        for event in events.prefix(WatchDiagnosticBuffer.limit) {
            var details = event.details ?? [:]
            details["watchAt"] = String(event.at)
            LocationRecorder.shared.recordDiagnostic(event.kind == "error" ? "error" : "watch", "Watch: " + event.message, details: details)
        }
    }
    // The Collection changed: refresh what the watch offers.
    func updateEquipment() {
        sendOwnerContext()
    }

    // A sign-out, account switch or account deletion must not leave another person's
    // rides in a device-wide inbox. Nothing is acknowledged: the watch keeps its own
    // copy and re-offers it when an account is open again.
    func clearPending() {
        // Which recording is open on the Watch is not a ride. Forgetting it would let
        // a relaunch start automatic recording beside it.
        state = WatchInboxState()
        state.recording = heardWatchRecording
        persistInbox()
    }

    private func loadInbox() {
        guard !loaded, !store.unreadable else { return }
        loaded = true
        state = store.load()
        // Anything heard while the inbox was still unreadable is newer than the file.
        heardWatchRecording = heardWatchRecording.map { CrossDeviceRecording.merged(state.recording, $0) } ?? state.recording
        state.recording = heardWatchRecording
    }

    // Returns false when the inbox could not be written; callers must not
    // acknowledge a ride whose outcome is not durable.
    @discardableResult
    private func persistInbox() -> Bool {
        do {
            try store.save(state)
            return true
        } catch {
            LocationRecorder.shared.recordDiagnostic("watch", "Could not save the watch inbox", details: ["reason": error.localizedDescription])
            return false
        }
    }

    // Delivers every ride the open account can accept. A ride that cannot be
    // imported yet stays in the inbox, unacknowledged, so the watch retries it.
    func flush() {
        loadInbox()
        guard !flushing else { return }
        flushing = true
        defer { flushing = false }
        let now = Date().timeIntervalSince1970
        var next = state
        var acks: [(status: String, ids: [String])] = []
        for entry in state.entries where !entry.isParked && entry.nextAttemptAt <= now {
            let id = entry.transfer.id
            let outcome: WatchImportOutcome
            if entry.transfer.isEnergyEnrichment {
                // Energy-only payloads are validated by their own path, before the
                // normal ride import (which would reject a route-less schema 4).
                outcome = LocationRecorder.shared.importEnergyEnrichment(entry.transfer, claimedBy: entry.claimedBy)
            } else {
                outcome = LocationRecorder.shared.importWatchActivity(entry.transfer, claimedBy: entry.claimedBy)
            }
            switch outcome {
            case .imported:
                next.drop(id)
                acks.append(("saved", [id]))
            case .duplicate:
                next.drop(id)
                acks.append(("duplicate", [id]))
            case .rejected(let reason):
                LocationRecorder.shared.recordDiagnostic("watch", "Rejected an Apple Watch activity", details: ["reason": reason])
                next.drop(id)
                acks.append(("rejected", [id]))
            case .foreignAccount:
                // Keep the payload: the rider can switch back to the account that
                // recorded it, and the ride is imported then.
                next.park(id, reason: "owner-mismatch")
                acks.append(("parked", [id]))
            case .unclaimed, .deferred:
                // Not a failure: the account is still opening or the journal is
                // mid-write. Back off gently and retry with the payload intact.
                next.noteAttempt(id, error: nil, now: now)
            }
        }
        next.acknowledge(acks, at: now)
        guard next != state else {
            send(acks)
            return
        }
        let previous = state
        state = next
        guard persistInbox() else {
            // The inbox could not record the outcome, so nothing is acknowledged: the
            // watch re-sends and the re-import is a no-op.
            state = previous
            return
        }
        if !acks.isEmpty {
            LocationRecorder.shared.recordDiagnostic("watch", "Watch import acknowledgement saved", details: ["retainedCount": String(acks.reduce(0) { $0 + $1.ids.count })])
        }
        send(acks)
    }

    // Acknowledgements are batched per status. Losing one is safe: the watch retries
    // and a repeated import answers "duplicate".
    private func send(_ acks: [(status: String, ids: [String])]) {
        guard !acks.isEmpty else { return }
        let session = WCSession.default
        guard WCSession.isSupported(), session.activationState == .activated else { return }
        let at = Date().timeIntervalSince1970
        // Context survives an unreachable Watch; a reachable Watch hears the
        // durable outcome immediately, without waiting for queued userInfo.
        sendOwnerContext()
        if session.isReachable {
            session.sendMessage(["acknowledgements": (state.acknowledgements ?? []).map(\.dictionary)], replyHandler: nil, errorHandler: nil)
        }
        for group in acks {
            session.transferUserInfo(["acks": group.ids, "status": group.status, "at": at])
        }
    }

    private func enqueue(_ transfer: WatchActivityTransfer) {
        loadInbox()
        // A newer Watch build than this iPhone: unacknowledged, so the ride stays on
        // the Watch and arrives once this app has been updated.
        if WatchActivityImport.isFromNewerBuild(transfer) {
            LocationRecorder.shared.recordDiagnostic("watch", "Apple Watch activity waits for an iPhone update", details: ["reason": "unsupported-schema"])
            return
        }
        // Energy-only payloads skip the ride-shape validation and enter the inbox so
        // the energy import path can defer them until their base ride arrives.
        if transfer.isEnergyEnrichment {
            if let issue = WatchEnergyImport.structuralIssue(transfer) {
                LocationRecorder.shared.recordDiagnostic("watch", "Rejected an Apple Watch energy update", details: ["reason": issue])
                let previous = state
                state.acknowledge([("rejected", [transfer.id])], at: Date().timeIntervalSince1970)
                guard persistInbox() else { state = previous; return }
                send([("rejected", [transfer.id])])
                return
            }
            var next = state
            next.receive(transfer, now: Date().timeIntervalSince1970)
            let previous = state
            state = next
            guard persistInbox() else { state = previous; return }
            flush()
            return
        }
        // A corrupt payload is refused before it reaches the inbox: storing it would
        // only make the watch retry a ride that can never be imported.
        if let issue = WatchActivityImport.issue(with: transfer) {
            LocationRecorder.shared.recordDiagnostic("watch", "Rejected an Apple Watch activity", details: ["reason": issue])
            let previous = state
            state.acknowledge([("rejected", [transfer.id])], at: Date().timeIntervalSince1970)
            guard persistInbox() else { state = previous; return }
            send([("rejected", [transfer.id])])
            return
        }
        var next = state
        next.receive(transfer, now: Date().timeIntervalSince1970)
        // The ride can arrive first, and it can be what wakes a locked iPhone. It and the
        // finish it proves are one write: the ride is unacknowledged until then, so a
        // failure leaves the session owned and the Watch sends the ride again.
        let ended = CrossDeviceRecording.finished(heardWatchRecording, sessionID: transfer.id, startedAt: transfer.startedAt, endedAt: transfer.endedAt)
        if let ended { next.recording = ended }
        let previous = state
        state = next
        guard persistInbox() else {
            state = previous
            return
        }
        if let ended {
            heardWatchRecording = ended
            LocationRecorder.shared.recordDiagnostic("watch", "Finished ride confirmed the Watch recording ended")
            LocationRecorder.shared.reconcileManualExclusion()
        }
        flush()
    }

    // MARK: - WCSessionDelegate

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        #if DEBUG
        if session.activationState == .activated {
            print("Watch connectivity: paired=\(session.isPaired) installed=\(session.isWatchAppInstalled)")
        }
        #endif
        let context = session.receivedApplicationContext["recording"]
        DispatchQueue.main.async {
            self.loadInbox()
            self.receive(presence: context)
            self.sendOwnerContext()
            self.flush()
        }
    }

    #if os(iOS)
    func sessionDidBecomeInactive(_ session: WCSession) {}

    func sessionDidDeactivate(_ session: WCSession) {
        // The watch switched pairing. Re-activate so the new watch can deliver.
        session.activate()
    }

    // A reinstalled Watch app starts with nothing until it hears from this iPhone.
    func sessionWatchStateDidChange(_ session: WCSession) {
        #if DEBUG
        if session.activationState == .activated {
            print("Watch connectivity: paired=\(session.isPaired) installed=\(session.isWatchAppInstalled)")
        }
        #endif
        DispatchQueue.main.async { self.sendOwnerContext() }
    }
    #endif

    func session(_ session: WCSession, didReceive file: WCSessionFile) {
        if file.metadata?["kind"] as? String == "kiteDiagnostic" { KiteDiagnosticInbox.shared.receive(file); return }
        // Read inside the callback: iOS deletes the received file as soon as this
        // method returns, so the payload must be in memory before any hop.
        guard let data = try? Data(contentsOf: file.fileURL),
              let transfer = try? JSONDecoder().decode(WatchActivityTransfer.self, from: data) else {
            DispatchQueue.main.async {
                LocationRecorder.shared.recordDiagnostic("error", "Apple Watch activity could not be read", details: ["reason": "undecodable"])
            }
            return
        }
        DispatchQueue.main.async { self.enqueue(transfer) }
    }

    func sessionReachabilityDidChange(_ session: WCSession) {
        DispatchQueue.main.async { if session.isReachable { self.noteRecorderChanged(force: true); self.sendOwnerContext(); self.flush() } }
    }

    func session(_ session:WCSession,didFinish fileTransfer:WCSessionFileTransfer,error:Error?){
        guard fileTransfer.file.metadata?["kind"] as? String == "segments" else {return}
        let revision=fileTransfer.file.metadata?["revision"] as? String
        let owner=fileTransfer.file.metadata?["ownerID"] as? String
        DispatchQueue.main.async {
            if error==nil,self.ownerID==owner,self.segmentCatalogue?.revision==revision {self.deliveredSegmentRevision=revision ?? ""}
            let url=fileTransfer.file.fileURL
            if url.lastPathComponent.hasPrefix("watch-segments-"){try? FileManager.default.removeItem(at:url)}
        }
    }
    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        let value = applicationContext["recording"]
        DispatchQueue.main.async { self.receive(presence: value) }
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        let value = message["recording"], needsHistory = message["needsHistory"] != nil
        DispatchQueue.main.async {
            self.receive(presence: value)
            if message["needsSegments"] as? Bool == true, message["segmentRevision"] as? String != self.segmentCatalogue?.revision {self.deliveredSegmentRevision=""}
            if needsHistory || message["needsSegments"] as? Bool == true { self.sendOwnerContext() }
        }
    }

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any]) {
        let value = userInfo["diagnostics"], presence = userInfo["recording"]
        DispatchQueue.main.async {
            self.receive(presence: presence)
            self.receive(diagnostics: value)
        }
    }
}

// Schedules the "still recording?" reminders as local notifications. They are handed to iOS, so they fire even if the app is not
// running, and they are replaced or cancelled whenever the Watch reports something new. Only when notifications are already
// allowed: nothing here asks for permission.
final class ForgottenRecordingReminders {
    static let shared = ForgottenRecordingReminders()
    private let center = UNUserNotificationCenter.current()
    private let remindedKey = "letm3go.forgotten-recording.reminded"
    func update(_ presence: RecordingPresence?, now: Double = Date().timeIntervalSince1970) {
        let due = ForgottenRecording.reminders(for: presence, now: now)
        center.getNotificationSettings { [weak self] settings in
            guard let self, [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus) else { return }
            self.center.getPendingNotificationRequests { pending in
                let ours = pending.map(\.identifier).filter { $0.hasPrefix(ForgottenRecording.prefix) }
                let wanted = Set(due.map(\.id))
                let stale = ours.filter { !wanted.contains($0) }
                if !stale.isEmpty { self.center.removePendingNotificationRequests(withIdentifiers: stale) }
                var reminded = Set(UserDefaults.standard.stringArray(forKey: self.remindedKey) ?? [])
                guard let presence else { return }
                for reminder in due where !ours.contains(reminder.id) && !reminded.contains(reminder.id) {
                    let text = ForgottenRecording.message(activity: presence.activity, state: presence.state, startedAt: presence.startedAt) {
                        DateFormatter.localizedString(from: Date(timeIntervalSince1970: $0), dateStyle: .none, timeStyle: .short)
                    }
                    let content = UNMutableNotificationContent()
                    content.title = text.title; content.body = text.body; content.sound = .default
                    content.userInfo = ["route": ["screen": "record"]]
                    let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(5, reminder.at - now), repeats: false)
                    self.center.add(UNNotificationRequest(identifier: reminder.id, content: content, trigger: trigger))
                    reminded.insert(reminder.id)
                }
                // Keep the record of reminders bounded.
                UserDefaults.standard.set(Array(reminded.sorted().suffix(40)), forKey: self.remindedKey)
            }
        }
    }
}
