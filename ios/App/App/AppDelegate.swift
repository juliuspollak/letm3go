import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Own local workout notifications and forward everything else to Capacitor.
        WorkoutNotificationCenter.shared.install()
        // Restore monitoring on location-triggered launches, before any web view is created.
        LocationRecorder.shared.recordDiagnostic("lifecycle",launchOptions?[.location] != nil ? "iOS launched the app for a location event" : "Application process launched")
        // WatchConnectivity must be activated before iOS can deliver a ride the
        // watch finished while this app was not running.
        WatchSessionManager.shared.start()
        #if DEBUG
        if RecorderHarness.enabled { RecorderHarness.run() }
        #endif
        return true
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
    // Forward APNs registration to the Capacitor plugin. No registration runs at launch.
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    // The server's silent check-in: a resting phone cannot wake itself on a timer,
    // so it is woken every 15 minutes to publish one fresh position while sharing.
    // Anything else is left to the notification plugin.
    func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
                     fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
        guard (userInfo["kind"] as? String) == "location_checkin" else { completionHandler(.noData); return }
        LocationRecorder.shared.handleLocationCheckin(requested: userInfo["requested"] as? Bool == true, completion: completionHandler)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

}
