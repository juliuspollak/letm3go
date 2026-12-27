import Foundation
import UserNotifications
import UIKit
import Capacitor

// One owner of local workout notifications on iPhone: the existing forgotten
// Watch reminder, the new long-running iPhone reminder, and the actionable
// protection notifications. It forwards every unrelated notification to
// Capacitor's notification router, so push notification behaviour is unchanged.
final class WorkoutNotificationCenter: NSObject, UNUserNotificationCenterDelegate {
    static let shared = WorkoutNotificationCenter()
    private let center = UNUserNotificationCenter.current()
    private let remindedKey = "letm3go.forgotten-recording.reminded"
    private var router: NotificationRouter?
    private var pendingForward: [(UNNotificationResponse, () -> Void)] = []
    private var generation = 0
    private var trackedSessions: Set<String> = []

    private override init() { super.init() }

    // Called from AppDelegate before the rest of the app starts. Capacitor is
    // configured not to replace this delegate (ios.handleApplicationNotifications=false);
    // our forward(to:) hands all non-workout events to its router once available.
    func install() {
        configureCategories()
        center.delegate = self
    }

    func forward(to router: NotificationRouter?) {
        self.router = router
        guard router != nil, !pendingForward.isEmpty else { return }
        let queued = pendingForward
        pendingForward.removeAll()
        for (response, completion) in queued {
            router?.userNotificationCenter(center, didReceive: response, withCompletionHandler: completion)
        }
    }

    func configureCategories() {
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
    }

    func requestAuthorizationIfNeeded() {
        center.getNotificationSettings { [weak self] settings in
            guard settings.authorizationStatus == .notDetermined else { return }
            self?.center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
        }
    }
    // Called at manual workout start, transition, timer and Watch presence change.
    // Schedules only the existing 2 h / 6 h forgotten-recording reminders; the
    // intelligent detection notifications are delivered immediately by notify().
    func refresh(iphone: RecordingPresence?, watch: RecordingPresence?, now: Double = Date().timeIntervalSince1970) {
        generation += 1
        let currentGeneration = generation
        var presences = [iphone, watch].compactMap { $0 }.filter { $0.isActive && $0.endedAt == nil && !$0.sessionID.isEmpty }
        // A conflict can leave the same workout visible on both devices. Remind
        // once for it, preferring the iPhone without changing either recording.
        if presences.count == 2, let first = presences.first, let second = presences.last,
           first.activity == second.activity, abs(first.startedAt - second.startedAt) <= 300 {
            presences = [first.device == RecordingPresence.iPhone ? first : second]
        }
        let currentSessions = Set(presences.map { $0.sessionID.lowercased() })
        let ended = trackedSessions.subtracting(currentSessions)
        trackedSessions = currentSessions
        for id in ended { cancel(sessionID: id) }
        var dueByID: [String: (presence: RecordingPresence, reminder: ForgottenRecording.Reminder)] = [:]
        for presence in presences {
            for reminder in ForgottenRecording.reminders(for: presence, now: now) where dueByID[reminder.id] == nil {
                dueByID[reminder.id] = (presence, reminder)
            }
        }
        let due = dueByID.values.sorted { $0.reminder.at < $1.reminder.at }
        center.getNotificationSettings { [weak self] settings in
            guard let self, [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus) else { return }
            self.center.getPendingNotificationRequests { pending in
                DispatchQueue.main.async {
                    guard self.generation == currentGeneration else { return }
                    let ours = pending.map(\.identifier).filter { $0.hasPrefix(ForgottenRecording.prefix) }
                    let wanted = Set(due.map { $0.reminder.id })
                    let stale = ours.filter { !wanted.contains($0) }
                    if !stale.isEmpty { self.center.removePendingNotificationRequests(withIdentifiers: stale) }
                    var reminded = Set(UserDefaults.standard.stringArray(forKey: self.remindedKey) ?? [])
                    for item in due where !ours.contains(item.reminder.id) && !reminded.contains(item.reminder.id) {
                        let presence = item.presence
                        let text = ForgottenRecording.message(activity: presence.activity, state: presence.state,
                                                              startedAt: presence.startedAt, deviceName: presence.deviceName) {
                            DateFormatter.localizedString(from: Date(timeIntervalSince1970: $0), dateStyle: .none, timeStyle: .short)
                        }
                        let content = UNMutableNotificationContent()
                        content.title = text.title
                        content.body = text.body
                        content.sound = .default
                        content.categoryIdentifier = WorkoutProtectionPolicy.categoryReminder
                        content.userInfo = self.userInfo(sessionID: presence.sessionID, reason: "longRunning",
                                                         episodeKey: item.reminder.id, device: presence.device)
                        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(5, item.reminder.at - now), repeats: false)
                        self.center.add(UNNotificationRequest(identifier: item.reminder.id, content: content, trigger: trigger))
                        reminded.insert(item.reminder.id)
                    }
                    UserDefaults.standard.set(Array(reminded.sorted().suffix(40)), forKey: self.remindedKey)
                }
            }
        }
    }
    func notify(event: WorkoutProtectionEvent, activity: String, sessionID: String, device: String) {
        let text = WorkoutProtectionMessage.text(for: event, activity: activity)
        let content = UNMutableNotificationContent()
        content.title = text.title
        content.body = text.body
        content.sound = .default
        content.categoryIdentifier = WorkoutProtectionPolicy.notificationCategory(for: event.reason)
        content.threadIdentifier = sessionID
        content.userInfo = userInfo(sessionID: sessionID, reason: event.reason.rawValue,
                                    episodeKey: event.episodeKey, device: device)
        let id = WorkoutProtectionPolicy.notificationIdentifier(sessionID: sessionID, event: event)
        center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
    }

    private func userInfo(sessionID: String, reason: String, episodeKey: String, device: String) -> [String: Any] {
        [
            "route": ["screen": "record"],
            WorkoutProtectionPolicy.sessionKey: sessionID,
            WorkoutProtectionPolicy.reasonKey: reason,
            WorkoutProtectionPolicy.episodeKey: episodeKey,
            WorkoutProtectionPolicy.deviceKey: device
        ]
    }

    func cancel(sessionID: String) {
        let id = sessionID.lowercased()
        trackedSessions.remove(id)
        let prefixes = [WorkoutProtectionPolicy.notificationPrefix + id + ".",
                        ForgottenRecording.prefix + id + "."]
        center.getPendingNotificationRequests { [weak self] requests in
            guard let self else { return }
            let ids = requests.map(\.identifier).filter { identifier in prefixes.contains { identifier.hasPrefix($0) } }
            if !ids.isEmpty { self.center.removePendingNotificationRequests(withIdentifiers: ids) }
        }
        center.getDeliveredNotifications { [weak self] notifications in
            guard let self else { return }
            let ids = notifications.map(\.request.identifier).filter { identifier in prefixes.contains { identifier.hasPrefix($0) } }
            if !ids.isEmpty { self.center.removeDeliveredNotifications(withIdentifiers: ids) }
        }
    }

    func cancelAllProtectionNotifications() {
        trackedSessions.removeAll()
        center.getPendingNotificationRequests { [weak self] requests in
            guard let self else { return }
            let ids = requests.map(\.identifier).filter {
                $0.hasPrefix(WorkoutProtectionPolicy.notificationPrefix) || $0.hasPrefix(ForgottenRecording.prefix)
            }
            if !ids.isEmpty { self.center.removePendingNotificationRequests(withIdentifiers: ids) }
        }
        center.getDeliveredNotifications { [weak self] notifications in
            guard let self else { return }
            let ids = notifications.map(\.request.identifier).filter {
                $0.hasPrefix(WorkoutProtectionPolicy.notificationPrefix) || $0.hasPrefix(ForgottenRecording.prefix)
            }
            if !ids.isEmpty { self.center.removeDeliveredNotifications(withIdentifiers: ids) }
        }
    }

    private func isProtection(_ notification: UNNotification) -> Bool {
        let id = notification.request.identifier
        return id.hasPrefix(WorkoutProtectionPolicy.notificationPrefix) || id.hasPrefix(ForgottenRecording.prefix)
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        if isProtection(notification) {
            completionHandler([.banner, .list, .sound])
            return
        }
        if let router {
            router.userNotificationCenter(center, willPresent: notification, withCompletionHandler: completionHandler)
        } else {
            completionHandler([])
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        if isProtection(response.notification) {
            handleProtectionResponse(response)
            completionHandler()
            return
        }
        if let router {
            router.userNotificationCenter(center, didReceive: response, withCompletionHandler: completionHandler)
            return
        }
        pendingForward.append((response, completionHandler))
    }

    private func handleProtectionResponse(_ response: UNNotificationResponse) {
        let action = response.actionIdentifier
        if action == UNNotificationDismissActionIdentifier { return }
        if action == UNNotificationDefaultActionIdentifier {
            DispatchQueue.main.async { LocationRecorder.shared.requestOpenActiveWorkout() }
            return
        }
        guard [WorkoutProtectionPolicy.endAction, WorkoutProtectionPolicy.resumeAction,
               WorkoutProtectionPolicy.keepAction].contains(action) else { return }
        let info = response.notification.request.content.userInfo
        let sessionID = info[WorkoutProtectionPolicy.sessionKey] as? String ?? ""
        let reason = info[WorkoutProtectionPolicy.reasonKey] as? String ?? ""
        let episode = info[WorkoutProtectionPolicy.episodeKey] as? String ?? ""
        let deliveredAt = response.notification.date.timeIntervalSince1970
        DispatchQueue.main.async {
            LocationRecorder.shared.handleWorkoutProtectionNotification(action: action, sessionID: sessionID,
                                                                        reason: reason, episodeKey: episode,
                                                                        deliveredAt: deliveredAt)
        }
    }


}
