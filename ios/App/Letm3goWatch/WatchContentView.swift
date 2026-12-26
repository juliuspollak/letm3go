import SwiftUI

// The watch is for starting, following and finishing an activity, and for a
// quick look at recent ones. Home has two actions (Resume first when a ride is
// open); starting is Activity → (subtype) → (bike) → Start, with the last setup
// one tap away. Recording, the outbox and acknowledgements are WatchRecorder's
// and WatchConnectivitySession's, unchanged.
enum WatchRoute: Hashable {
    case activities
    case family(String)
    case equipment(String)
    case ready(WatchStartConfig)
    case recording
    case summary
    case history
    case detail(String)
    case settings
}

struct WatchContentView: View {
    @ObservedObject var recorder: WatchRecorder
    @ObservedObject private var link = WatchConnectivitySession.shared
    @State private var path: [WatchRoute]
    @Environment(\.scenePhase) private var scenePhase

    init(recorder: WatchRecorder, initialPath: [WatchRoute] = []) {
        self.recorder = recorder
        _path = State(initialValue: initialPath)
    }

    var body: some View {
        NavigationStack(path: $path) {
            WatchHome(recorder: recorder, link: link, path: $path)
                .navigationDestination(for: WatchRoute.self) { route in
                    switch route {
                    case .activities: WatchActivityGrid(recorder: recorder, link: link, path: $path, family: nil)
                    case .family(let id): WatchActivityGrid(recorder: recorder, link: link, path: $path, family: id)
                    case .equipment(let activity): WatchEquipmentPicker(recorder: recorder, link: link, path: $path, activity: activity)
                    case .ready(let setup): WatchReadyView(recorder: recorder, path: $path, setup: setup)
                    case .recording: WatchRecordingView(recorder: recorder, path: $path)
                    case .summary: WatchSummaryView(recorder: recorder, link: link, path: $path)
                    case .history: WatchHistoryList(recorder: recorder, link: link, path: $path)
                    case .detail(let id): WatchHistoryDetail(recorder: recorder, link: link, path: $path, id: id)
                    case .settings: WatchSettingsView(recorder: recorder)
                    }
                }
        }
        .onAppear {
            recorder.refresh()
            if recorder.hasRide, recorder.openRecordingRequest > 0 { path = [.recording] }
        }
        .onChange(of: recorder.openRecordingRequest) { _ in
            if recorder.hasRide { path = [.recording] }
        }
        .onChange(of: scenePhase) { phase in
            if phase == .active { recorder.retryUnresolvedWorkoutRecovery(); recorder.refreshRecordingLock() }
            KiteDiagnosticRecorder.shared.scene(phase)
        }
        .onChange(of: recorder.recordingLock.state) { state in
            if state != .unlocked && path.last != .recording { path = [.recording] }
        }
        .onChange(of: link.ownerID) { _ in recorder.loadAccountData() }
    }
}

// MARK: - Shared pieces

// One look across the app: black, graphite cards, white type and a single accent, the
// Letm3go indigo lifted for a dark screen. Colour means something: red is heart rate
// and things that can't be undone, amber is a recording on hold.
enum WatchStyle {
    static let accent = Color(red: 0.55, green: 0.62, blue: 1)
    static let onAccent = Color(red: 0.05, green: 0.06, blue: 0.16)
    static let card = Color(white: 0.13)
    static let quiet = Color(white: 0.62)
    static let hold = Color(red: 1, green: 0.74, blue: 0.3)
    static let danger = Color(red: 1, green: 0.36, blue: 0.36)
    static let radius: CGFloat = 16
}

struct WatchCardStyle: ButtonStyle {
    var fill = WatchStyle.card
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(fill, in: RoundedRectangle(cornerRadius: WatchStyle.radius, style: .continuous))
            .opacity(!enabled ? 0.4 : configuration.isPressed ? 0.65 : 1)
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
    }
}

enum WatchFormat {
    static func clock(_ seconds: Double) -> String {
        let total = max(0, Int(seconds.rounded(.down)))
        let hours = total / 3600, minutes = (total % 3600) / 60, secs = total % 60
        return hours > 0 ? String(format: "%d:%02d:%02d", hours, minutes, secs) : String(format: "%d:%02d", minutes, secs)
    }
    static func distance(_ meters: Double) -> String {
        meters < 1000 ? "\(Int(meters.rounded())) m" : String(format: "%.2f km", meters / 1000)
    }
    // Pace for activities on foot, speed on a bike or board.
    static func pace(activity: String, meters: Double, seconds: Double) -> (value: String, label: String) {
        let onFoot = WatchCatalog.usesPace(activity)
        guard meters >= 20, seconds >= 10 else { return ("—", onFoot ? "PACE /KM" : "KM/H") }
        if onFoot {
            let perKm = seconds / (meters / 1000)
            return (perKm < 5999 ? String(format: "%d:%02d", Int(perKm) / 60, Int(perKm) % 60) : "—", "PACE /KM")
        }
        return (String(format: "%.1f", meters / seconds * 3.6), "KM/H")
    }
    // The last GPS speed, shown the same way as the average beside it.
    static func current(activity: String, metresPerSecond: Double?) -> String {
        guard let speed = metresPerSecond, speed >= 0.3 else { return "—" }
        if WatchCatalog.usesPace(activity) {
            let perKm = 1000 / speed
            return perKm < 5999 ? String(format: "%d:%02d", Int(perKm) / 60, Int(perKm) % 60) : "—"
        }
        return String(format: "%.1f", speed * 3.6)
    }
    static func bpm(_ value: Double?) -> String { value.map { String(Int($0.rounded())) } ?? "—" }
    static func date(_ seconds: Double) -> String {
        let date = Date(timeIntervalSince1970: seconds)
        if Calendar.current.isDateInToday(date) { return "Today " + date.formatted(date: .omitted, time: .shortened) }
        if Calendar.current.isDateInYesterday(date) { return "Yesterday" }
        return date.formatted(.dateTime.day().month(.abbreviated))
    }
}

struct WatchActivityIcon: View {
    let symbol: String
    var tint: Color = WatchStyle.accent
    var size: CGFloat = 26
    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: size, weight: .semibold))
            .foregroundStyle(tint)
            .frame(width: size * 1.5, height: size * 1.5)
            .accessibilityHidden(true)
    }
}

// A large, full-width action: icon, title and an optional line below.
struct WatchActionButton: View {
    let title: String
    var detail: String? = nil
    let symbol: String
    var tint: Color = .white
    var filled = false
    var height: CGFloat = 52
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: symbol).font(.body.weight(.semibold)).foregroundStyle(filled ? WatchStyle.onAccent : tint).frame(width: 26).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.body.weight(.semibold)).foregroundStyle(filled ? WatchStyle.onAccent : .white).lineLimit(1).minimumScaleFactor(0.7)
                    if let detail { Text(detail).font(.caption2).foregroundStyle(filled ? WatchStyle.onAccent.opacity(0.75) : WatchStyle.quiet).lineLimit(1) }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .frame(maxWidth: .infinity, minHeight: height, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(WatchCardStyle(fill: filled ? WatchStyle.accent : WatchStyle.card))
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Home

struct WatchHome: View {
    @ObservedObject var recorder: WatchRecorder
    @ObservedObject var link: WatchConnectivitySession
    @Binding var path: [WatchRoute]

    var body: some View {
        ScrollView {
            VStack(spacing: 5) {
                Button {
                    path = recorder.hasRide ? [.recording] : [.activities]
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: recorder.hasRide ? "waveform.path.ecg" : "play.fill")
                            .font(.title3.bold()).frame(width: 38, height: 38)
                            .background(.black.opacity(0.85), in: Circle()).foregroundStyle(.mint)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(recorder.hasRide ? "Resume Activity" : "Start Activity")
                                .font(.system(.headline, design: .rounded).bold()).lineLimit(2).minimumScaleFactor(0.75)
                            if recorder.hasRide { Text(resumeDetail).font(.caption2).monospacedDigit() }
                        }
                        Spacer(minLength: 0)
                    }
                    .foregroundStyle(.black).padding(.horizontal, 10)
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .background(LinearGradient(colors: [.mint, .cyan], startPoint: .topLeading, endPoint: .bottomTrailing))
                    .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                }.buttonStyle(.plain)
                if !recorder.hasRide, let phone = phoneRecording {
                    Label(phone.label, systemImage: "iphone").font(.caption2.weight(.semibold)).foregroundStyle(WatchStyle.hold)
                }
                // The last setup, one tap from Ready ("Mountain bike · Turbo Levo").
                if !recorder.hasRide, let last = recorder.memory.last {
                    WatchActionButton(title: "Start again", detail: last.detail ?? WatchCatalog.choice(last.activity)?.title,
                                      symbol: WatchCatalog.choice(last.activity)?.symbol ?? "arrow.clockwise", tint: WatchStyle.accent, height: 44) {
                        path = [.ready(last)]
                    }
                }
                HStack(spacing: 6) {
                    Button { path = [.history] } label: {
                        Label("History", systemImage: "clock.arrow.circlepath")
                            .font(.footnote.weight(.semibold)).foregroundStyle(.cyan)
                            .lineLimit(1).minimumScaleFactor(0.75)
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }.buttonStyle(WatchCardStyle())
                        .accessibilityLabel("Past Activities")
                    Button { path = [.settings] } label: {
                        Image(systemName: "gearshape.fill").font(.title3).frame(width: 48, height: 44)
                    }.buttonStyle(WatchCardStyle()).accessibilityLabel("Settings")
                }
                if let waitingDetail { Text(waitingDetail).font(.caption2).foregroundStyle(WatchStyle.hold) }
            }
        }
        .navigationTitle("Letm3go")
    }

    private var phoneRecording: RecordingPresence? {
        CrossDeviceRecording.active(link.remoteRecording, ownerID: link.ownerID, now: Date().timeIntervalSince1970)
    }

    private var resumeDetail: String {
        "\(recorder.config.title) · \(WatchFormat.clock(recorder.activeSeconds))"
    }
    private var waitingDetail: String? {
        if link.broken > 0 { return "\(link.broken) couldn't sync" }
        if link.pending > 0 { return "\(link.pending) waiting for iPhone" }
        return nil
    }
}

// MARK: - Choosing

struct WatchActivityGrid: View {
    @ObservedObject var recorder: WatchRecorder
    @ObservedObject var link: WatchConnectivitySession
    @Binding var path: [WatchRoute]
    let family: String?

    struct Tile: Identifiable { let id: String; let title: String; let symbol: String }
    private var selectedFamily: WatchActivityFamily? {
        WatchCatalog.families.first { $0.id == family }
    }
    private var items: [Tile] {
        if let group = selectedFamily {
            return group.choices.map { Tile(id: $0.activity, title: $0.title, symbol: $0.symbol) }
        }
        return WatchCatalog.families.map { Tile(id: $0.id, title: $0.title, symbol: $0.symbol) }
    }

    var body: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                    let palette: [Color] = [.mint, .orange, .cyan, .pink, .yellow, WatchStyle.accent]
                    let tint = palette[index % palette.count]
                    Button { choose(item.id) } label: {
                        VStack(spacing: 6) {
                            WatchActivityIcon(symbol: item.symbol, tint: tint, size: 24)
                                .padding(3).background(tint.opacity(0.15), in: Circle())
                            Text(item.title).font(.footnote.weight(.semibold)).foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.7)
                        }
                        .frame(maxWidth: .infinity, minHeight: 84)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(WatchCardStyle(fill: tint.opacity(0.13)))
                    .accessibilityLabel(item.title)
                }
            }
        }
        .navigationTitle(selectedFamily?.title ?? "Activity")
    }

    private func choose(_ id: String) {
        if family == nil, let group = WatchCatalog.families.first(where: { $0.id == id }), group.hasSubtypes {
            path.append(.family(id))
            return
        }
        let activity = family == nil ? (WatchCatalog.families.first { $0.id == id }?.choices.first?.activity ?? id) : id
        if !WatchEquipmentCatalog.compatible(link.equipment, activity: activity).isEmpty {
            path.append(.equipment(activity))
        } else {
            // No bikes from the Collection: start without one. A remembered bike is
            // never attached silently here (it may have left the Collection);
            // repeating the last setup is what Start again is for.
            path.append(.ready(WatchStartConfig(activity: activity)))
        }
    }
}

struct WatchEquipmentPicker: View {
    @ObservedObject var recorder: WatchRecorder
    @ObservedObject var link: WatchConnectivitySession
    @Binding var path: [WatchRoute]
    let activity: String

    private var bikes: [WatchEquipment] {
        let items = WatchEquipmentCatalog.compatible(link.equipment, activity: activity)
        guard let last = recorder.rememberedEquipment(for: activity), let index = items.firstIndex(where: { $0.id == last.id }) else { return items }
        var ordered = items; ordered.insert(ordered.remove(at: index), at: 0)
        return ordered
    }

    var body: some View {
        List {
            ForEach(bikes) { bike in
                Button { path.append(.ready(WatchStartConfig(activity: activity, equipment: bike))) } label: {
                    HStack(spacing: 10) {
                        Image(systemName: bike.isElectric ? "bolt.fill" : "bicycle").foregroundStyle(WatchStyle.accent).frame(width: 24)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(bike.name).font(.headline).lineLimit(2)
                            Text(bike.isElectric ? "E-bike" : "Bike").font(.caption2).foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 4)
                }
                .accessibilityLabel("\(bike.name), \(bike.isElectric ? "e-bike" : "bike")")
            }
            Button { path.append(.ready(WatchStartConfig(activity: activity))) } label: {
                Label("No bike", systemImage: "minus.circle").foregroundStyle(.secondary)
            }
        }
        .navigationTitle("Bike")
    }
}

struct WatchReadyView: View {
    @ObservedObject private var segmentLink=WatchConnectivitySession.shared
    @ObservedObject var recorder: WatchRecorder
    @Binding var path: [WatchRoute]
    let setup: WatchStartConfig
    @State private var indoor = false
    @State private var precision = RecordingPrecision.balanced

    private func begin(anyway: Bool) {
        var chosen = setup
        chosen.indoor = !ActivityCapabilities.of(setup.activity).gps || (indoor && WatchCatalog.supportsIndoor(setup.activity)) ? true : nil
        recorder.start(chosen, anyway: anyway)
        path = recorder.hasRide ? [.recording] : path
    }

    private var details: some View {
        ScrollView {
            VStack(spacing: 10) {
                HStack(spacing: 4) {
                    WatchActivityIcon(symbol: WatchCatalog.choice(setup.activity)?.symbol ?? "figure.walk", size: 16)
                    Text(WatchCatalog.choice(setup.activity)?.title ?? setup.title)
                        .font(.headline).lineLimit(2).minimumScaleFactor(0.75)
                }
                if let bike = setup.equipmentName {
                    Label(bike, systemImage: setup.equipmentKind == "ebike" ? "bolt.fill" : "bicycle")
                        .font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                }
                if !indoor,["MTB","Cycling","Road cycling","Walking","Hiking","Running"].contains(setup.activity) {
                    let count=segmentLink.segmentCatalogue?.definitions.filter {WatchLiveSegments.compatible($0.activity,setup.activity)}.count ?? 0
                    Text(count>0 ? "\(count) segments ready offline" : "No offline segments. Open the iPhone app online to sync.")
                        .font(.caption2).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    if count>0 && !recorder.segmentBackgroundAlerts {
                        Button("Enable screen-off segment alerts"){recorder.enableSegmentAlerts()}.font(.caption)
                    }
                }
                if WatchCatalog.supportsIndoor(setup.activity) {
                    Toggle("Indoor", isOn: $indoor).font(.footnote).tint(WatchStyle.accent)
                }
                if WatchCatalog.isRopeSkipping(setup.activity) {
                    Text("Jumps counted for you · Rests detected · Heart rate & calories · No GPS").font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                } else if !ActivityCapabilities.of(setup.activity).gps { Text("Indoor · Heart rate & active calories · No GPS").font(.footnote).foregroundStyle(.secondary) }
                if RecordingPrecision.offered(for: setup.activity), !indoor {
                    Button {
                        let all = RecordingPrecision.allCases
                        precision = all[((all.firstIndex(of: precision) ?? 0) + 1) % all.count]
                        recorder.setPrecision(precision, activity: setup.activity)
                    } label: {
                        VStack(alignment: .leading, spacing: 1) {
                            Text("GPS: \(precision.title)").font(.footnote.weight(.semibold)).foregroundStyle(.white)
                            Text(precision.detail).font(.caption2).foregroundStyle(WatchStyle.quiet).multilineTextAlignment(.leading)
                        }
                        .padding(.horizontal, 12).padding(.vertical, 9)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(WatchCardStyle())
                    .accessibilityLabel("GPS accuracy, \(precision.title). \(precision.detail)")
                    .accessibilityHint("Changes to the next option")
                }
                if recorder.permission == "denied" || recorder.permission == "restricted" {
                    Text("Location is off. Allow it in Settings › Privacy › Location.").font(.caption2).foregroundStyle(WatchStyle.hold).multilineTextAlignment(.center)
                } else if recorder.permission == "unknown", !recorder.hasRide, recorder.status.hasPrefix("Allow") {
                    Text(recorder.status).font(.caption2).foregroundStyle(WatchStyle.hold).multilineTextAlignment(.center)
                }
            }
        }
    }

    var body: some View {
        VStack(spacing: 3) {
            details
            VStack(spacing: 3) {
                if let other = recorder.startBlocked {
                    Label(other.label, systemImage: "iphone")
                        .font(.caption2.weight(.semibold)).foregroundStyle(WatchStyle.hold)
                        .lineLimit(2).minimumScaleFactor(0.75)
                    WatchActionButton(title: "Start Anyway", symbol: "play.fill", tint: WatchStyle.hold, height: 44) { begin(anyway: true) }
                } else {
                    if !recorder.hasRide, recorder.status.hasPrefix("Can't start") {
                        Text(recorder.status).font(.caption2).foregroundStyle(WatchStyle.danger)
                            .multilineTextAlignment(.center).lineLimit(3).minimumScaleFactor(0.75)
                    }
                    WatchActionButton(title: "Start", symbol: "play.fill", filled: true, height: 44) { begin(anyway: false) }
                        .disabled(recorder.hasRide)
                }
            }.background(Color.black)
        }
        .navigationTitle("Ready")
        .onAppear { indoor = setup.indoor == true; precision = recorder.precision(for: setup.activity) }
        .onDisappear { recorder.clearStartBlock() }
        // A start waiting for the location prompt opens the recording screen once it begins.
        .onChange(of: recorder.hasRide) { started in if started { path = [.recording] } }
    }
}

// MARK: - Recording

struct WatchRecordingView: View {
    @ObservedObject private var kiteDiagnostic = KiteDiagnosticRecorder.shared
    @ObservedObject var recorder: WatchRecorder
    @Binding var path: [WatchRoute]
    @State private var unlockPressed = false
    private let unlockHoldSeconds = 1.5
    #if DEBUG
    static var demoFinish = false
    @State private var confirming = WatchRecordingView.demoFinish
    #else
    @State private var confirming = false
    #endif
    #if DEBUG
    static var demoTab = 0
    @State private var tab = WatchRecordingView.demoTab
    #else
    @State private var tab = 0
    #endif

    private var activity: String { recorder.config.activity }
    private var indoor: Bool { recorder.config.indoor == true }
    private var isRope: Bool { WatchCatalog.isRopeSkipping(activity) }

    var body: some View {
        // Metrics first, controls one swipe away, as in Apple's Workout app. Under Water
        // Lock the numbers stay on screen, and on-screen lock leaves only the numbers.
        Group {
            if recorder.waterLockActive {
                VStack(spacing: 4) {
                    Label("Hold Crown to unlock", systemImage: "drop.fill")
                        .font(.footnote.bold()).foregroundStyle(.cyan).lineLimit(1).minimumScaleFactor(0.7)
                    metrics
                }
            } else if recorder.softLocked {
                // Keep the long press away from the curved bottom edge and
                // outside both the metrics scroll gesture and the page swipe.
                VStack(spacing: 4) {
                    if recorder.recordingLock.state == .awaitingWaterLock {
                        Text(recorder.recordingLock.fallbackAvailable ? "Water Lock off · Touch locked" : "Starting Water Lock…").font(.caption2).foregroundStyle(WatchStyle.hold)
                            .lineLimit(1).minimumScaleFactor(0.7)
                    }
                    if recorder.recordingLock.canUnlockOnScreen { softLock.padding(.horizontal, 4).layoutPriority(1) }
                    metrics
                }
            } else {
                TabView(selection: $tab) {
                    metrics.tag(0)
                    controls.tag(1)
                }
                .tabViewStyle(.page)
            }
        }
        .overlay {
            if recorder.config.activity == "Kitesurfing", let height = kiteDiagnostic.jumpBanner {
                VStack(spacing: 1) {
                    Text("EST. JUMP").font(.caption.bold()).foregroundStyle(.cyan)
                    Text(String(format: "%.1f m", height)).font(.system(size: 42, weight: .bold, design: .rounded))
                        .lineLimit(1).minimumScaleFactor(0.6).monospacedDigit()
                }
                .frame(maxWidth: .infinity).padding(.vertical, 6)
                .background(.black, in: RoundedRectangle(cornerRadius: 18))
                .frame(maxHeight: .infinity, alignment: recorder.softLocked ? .bottom : .center)
                .allowsHitTesting(false)
            }
        }
        .navigationTitle(recorder.config.activity == "MTB" ? "MTB" : WatchCatalog.choice(recorder.config.activity)?.title ?? recorder.config.activity)
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(recorder.hasRide)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                if recorder.hasRide && recorder.recordingLock.state == .unlocked { Button { path = [] } label: { Image(systemName: "house") }.accessibilityLabel("Home") }
            }
        }
        .sheet(isPresented: $confirming) {
            WatchFinishSheet(title: recorder.config.title, seconds: recorder.activeSeconds, meters: recorder.distanceMeters, jumps: isRope ? recorder.rope.jumps : nil) {
                confirming = false
                recorder.finish()
                path = [.summary]
            } discard: {
                confirming = false
                recorder.discard()
                path = []
            } keepRecording: {
                confirming = false
            }
        }
        .onChange(of: recorder.hasRide) { open in if !open && path.last == .recording { path = [] } }
        .onChange(of: recorder.recordingLock.state) { state in
            if state != .unlocked { confirming = false; tab = 0 }
        }
        .onChange(of: recorder.isRecording) { _ in tab = 0 }
    }

    @ViewBuilder private var heartRate: some View {
        switch recorder.heartRate {
        case .live(let bpm):
            Label("\(Int(bpm.rounded())) BPM", systemImage: "heart.fill")
                .font(.title3.weight(.semibold)).monospacedDigit().foregroundStyle(WatchStyle.danger)
                .accessibilityLabel("Heart rate \(Int(bpm.rounded())) beats per minute")
        case .waiting, .unavailable, .authorizing, .collectionFailed, .sessionFailed:
            Label(recorder.heartRate.label, systemImage: "heart").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
        case .paused, .off:
            EmptyView()
        }
    }

    // While the screen is locked in the app there is nothing to press by accident:
    // Water Lock itself blocks touch, and the on-screen lock takes a long press.
    private var controls: some View {
        VStack(spacing: 6) {
            if recorder.isRecording {
                WatchActionButton(title: "Pause", symbol: "pause.fill", tint: WatchStyle.hold, height: 44) { recorder.pause() }
            } else {
                WatchActionButton(title: "Resume", symbol: "play.fill", filled: true, height: 44) { recorder.resume() }
            }
            HStack(spacing: 6) {
                control("Lock", recorder.screenLockMode == .waterLock ? "drop.fill" : "lock.fill", .cyan) {
                    tab = 0
                    recorder.lockScreen()
                }
                control("Finish", "stop.fill", WatchStyle.danger) { confirming = true }
            }
        }
        .padding(.bottom, 16)
        .dynamicTypeSize(...DynamicTypeSize.large)
    }

    private func control(_ title: String, _ symbol: String, _ color: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 2) {
                Image(systemName: symbol).foregroundStyle(color).accessibilityHidden(true)
                Text(title).font(.caption.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.75)
            }
            .frame(maxWidth: .infinity, minHeight: 48)
            .contentShape(Rectangle())
        }.buttonStyle(WatchCardStyle(fill: color.opacity(0.16)))
    }

    private var softLock: some View {
        Label(unlockPressed ? "Keep holding…" : "Hold to Unlock", systemImage: "lock.fill")
            .font(.footnote.weight(.semibold))
            .lineLimit(1).minimumScaleFactor(0.65)
            .frame(maxWidth: .infinity, minHeight: 50)
            .foregroundStyle(.white)
            .background {
                Capsule().fill(WatchStyle.accent.opacity(0.28))
                    .overlay {
                        Capsule().fill(WatchStyle.accent.opacity(0.4))
                            .scaleEffect(x: unlockPressed ? 1 : 0, y: 1, anchor: .leading)
                            .animation(unlockPressed ? .linear(duration: unlockHoldSeconds) : nil, value: unlockPressed)
                    }
                    .clipShape(Capsule())
            }
            .overlay {
                Capsule().strokeBorder(WatchStyle.accent.opacity(unlockPressed ? 1 : 0.55), lineWidth: 1)
            }
            .contentShape(Capsule())
            .onLongPressGesture(minimumDuration: unlockHoldSeconds, maximumDistance: 18, perform: recorder.softUnlock) {
                unlockPressed = $0
            }
            .onDisappear { unlockPressed = false }
            .accessibilityLabel("Hold to Unlock")
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { recorder.softUnlock() }
    }

    private var metrics: some View {
        TimelineView(.periodic(from: .now, by: 5)) { context in
            ScrollView {
                VStack(spacing: recorder.softLocked ? 1 : 4) {
                    if isRope { ropeStatus } else { status(now: context.date.timeIntervalSince1970) }
                    if let warning = recorder.storageWarning {
                        Label(warning, systemImage: "exclamationmark.triangle.fill").font(.caption2.weight(.semibold)).foregroundStyle(WatchStyle.danger)
                    }
                    if recorder.activity == "Kitesurfing", let warning = kiteDiagnostic.captureWarning {
                        Label(warning, systemImage: "exclamationmark.triangle.fill").font(.caption2).foregroundStyle(WatchStyle.hold)
                    }
                    if let other = recorder.otherRecording {
                        Label("Also \(other.label)", systemImage: "iphone").font(.caption2.weight(.semibold)).foregroundStyle(WatchStyle.hold)
                    }
                    if isRope { ropeHero } else {
                    Text(WatchFormat.clock(recorder.activeSeconds))
                        .font(.system(size: recorder.softLocked ? 32 : 42, weight: .bold, design: .rounded)).monospacedDigit()
                        .minimumScaleFactor(0.6).lineLimit(1)
                        .foregroundStyle(recorder.isRecording ? Color.mint : WatchStyle.hold)
                        .accessibilityLabel("Elapsed \(WatchFormat.clock(recorder.activeSeconds))")
                    }
                    if recorder.config.activity == "Kitesurfing" {
                        HStack {
                            metric(kiteDiagnostic.lastJump.map { String(format: "%.1f m", $0) } ?? "—", "LAST EST.")
                            metric(kiteDiagnostic.bestJump.map { String(format: "%.1f m", $0) } ?? "—", "BEST EST.")
                        }
                    }
                    if let feedback=recorder.segmentFeedback {
                        VStack(spacing:3) {
                            Text(feedback.finished ? "Segment complete" : "Riding segment").font(.caption2).foregroundStyle(.secondary)
                            Text(feedback.name).font(.headline).lineLimit(2)
                            Text(WatchFormat.clock(feedback.elapsedSeconds)).font(.title2.bold()).monospacedDigit()
                            if feedback.interrupted {Text("Incomplete GPS timing \u{00b7} no PR comparison").font(.caption2)}
                            else if let pr=feedback.bestSeconds {
                                if feedback.finished {
                                    let delta=Int((feedback.elapsedSeconds-pr).rounded())
                                    Text(feedback.newRecord ? "New PR! \(abs(delta))s faster" : delta==0 ? "Matched your PR" : "\(abs(delta))s slower than PR")
                                        .font(.caption.weight(.semibold)).foregroundStyle(feedback.newRecord ? .green : WatchStyle.accent)
                                } else {Text("PR \(WatchFormat.clock(pr))").font(.caption)}
                            } else {Text(feedback.finished ? "First recorded attempt" : "No recorded PR yet").font(.caption)}
                        }.frame(maxWidth:.infinity).padding(8).background(WatchStyle.card,in:RoundedRectangle(cornerRadius:10))
                    }
                    heartRate
                    if !indoor {
                        HStack(alignment: .top) {
                            metric(WatchFormat.distance(recorder.distanceMeters), "DISTANCE")
                            let pace = WatchFormat.pace(activity: activity, meters: recorder.distanceMeters, seconds: recorder.activeSeconds)
                            metric(pace.value, "AVG " + pace.label)
                        }
                        HStack(alignment: .top) {
                            metric(WatchFormat.current(activity: activity, metresPerSecond: recorder.currentSpeed), WatchCatalog.usesPace(activity) ? "NOW /KM" : "NOW KM/H")
                            if WatchCatalog.showsElevation(activity) { metric("\(Int(recorder.elevationGain.rounded())) m", "CLIMB") }
                        }
                    }
                    if let average = recorder.heartRateSummary?.average {
                        HStack(alignment: .top) {
                            metric(WatchFormat.bpm(average), "AVG BPM")
                            metric(WatchFormat.bpm(recorder.heartRateSummary?.maximum), "MAX BPM")
                        }
                    }
                }
            }
        }
    }

    // Active, Resting or Paused: a manual pause always wins over what the sensor sees.
    private var ropeStatus: some View {
        let (text, symbol, color): (String, String, Color) = !recorder.isRecording ? ("Paused", "pause.fill", WatchStyle.hold)
            : !recorder.rope.sensorAvailable ? ("Motion unavailable", "exclamationmark.triangle.fill", WatchStyle.danger)
            : recorder.rope.phase == .active ? ("Active", "figure.jumprope", WatchStyle.accent) : ("Resting", "zzz", WatchStyle.hold)
        return Label(text, systemImage: symbol).font(.caption2.weight(.semibold)).foregroundStyle(color)
    }

    // The jump count is the number to read from across a room; time and speed sit under it.
    private var ropeHero: some View {
        VStack(spacing: 2) {
            Text("\(recorder.rope.jumps)")
                .font(.system(size: 56, weight: .bold, design: .rounded)).monospacedDigit()
                .minimumScaleFactor(0.5).lineLimit(1)
                .accessibilityLabel("\(recorder.rope.jumps) jumps")
            Text("JUMPS").font(.system(size: 10, weight: .semibold)).foregroundStyle(WatchStyle.quiet)
            HStack(alignment: .top) {
                metric(WatchFormat.clock(recorder.activeSeconds), "TIME")
                metric(recorder.rope.cadence > 0 ? String(Int(recorder.rope.cadence.rounded())) : "—", "PER MIN")
            }
        }
    }

    private func status(now: Double) -> some View {
        let fresh = recorder.lastFixAt.map { now - $0 < 20 } ?? false
        let (text, color): (String, Color) = !recorder.isRecording ? ("Paused", WatchStyle.hold) : indoor ? ("Indoor · Recording", WatchStyle.accent) : fresh ? ("GPS · Recording", WatchStyle.accent) : ("Finding GPS…", WatchStyle.hold)
        return Label(text, systemImage: recorder.isRecording ? (indoor ? "house.fill" : "location.fill") : "pause.fill")
            .font(.caption2.weight(.semibold)).foregroundStyle(color)
    }

    private func metric(_ value: String, _ label: String) -> some View {
        VStack(spacing: 0) {
            Text(value).font(.title3.weight(.semibold)).monospacedDigit().minimumScaleFactor(0.6).lineLimit(1)
            Text(label).font(.system(size: 10, weight: .bold)).foregroundStyle(WatchStyle.accent)
        }
        .padding(.vertical, 7)
        .frame(maxWidth: .infinity)
        .background(WatchStyle.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

// Save comes first, with Keep Recording between it and Discard. Throwing a ride away
// always asks again, so a sweaty finger can't lose one with a single tap.
struct WatchFinishSheet: View {
    let title: String
    let seconds: Double
    let meters: Double
    var jumps: Int? = nil
    let save: () -> Void
    let discard: () -> Void
    let keepRecording: () -> Void
    @State private var confirmingDiscard = false

    var body: some View {
        VStack(spacing: 5) {
            Text("\(WatchFormat.clock(seconds)) · \(jumps.map { "\($0) jumps" } ?? WatchFormat.distance(meters))")
                .font(.footnote.weight(.semibold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
                .accessibilityLabel("\(title), \(WatchFormat.clock(seconds))")
            WatchActionButton(title: "Save", symbol: "checkmark", filled: true, height: 44, action: save)
            HStack(spacing: 6) {
                Button(action: keepRecording) {
                    Text("Go back").font(.footnote.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.7)
                        .frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
                }.buttonStyle(WatchCardStyle()).accessibilityLabel("Keep Recording")
                Button { confirmingDiscard = true } label: {
                    Image(systemName: "trash").foregroundStyle(WatchStyle.danger)
                        .frame(width: 46, height: 44).contentShape(Rectangle())
                }.buttonStyle(WatchCardStyle()).accessibilityLabel("Discard activity")
            }
        }
        .padding(.horizontal, 4)
        .confirmationDialog("Discard this activity? It can't be recovered.", isPresented: $confirmingDiscard, titleVisibility: .visible) {
            Button("Discard", role: .destructive, action: discard)
            Button("Keep", role: .cancel) {}
        }
    }
}

struct WatchSettingsView: View {
    @ObservedObject var recorder: WatchRecorder
    var body: some View {
        List {
            Label("Water activities", systemImage: "drop.fill").foregroundStyle(.cyan)
            Text("Hold the Digital Crown to release Water Lock. If unavailable, use Hold to Unlock on screen.")
                .font(.caption2).foregroundStyle(.secondary)
            Label("Other activities", systemImage: "lock.fill")
            Text("Hold the on-screen button to unlock. Recording locks automatically on start and resume.")
                .font(.caption2).foregroundStyle(.secondary)
            NavigationLink("Kite Diagnostic") { KiteDiagnosticView() }
        }
        .navigationTitle("Settings")
    }
}

struct WatchSummaryView: View {
    @ObservedObject var recorder: WatchRecorder
    @ObservedObject var link: WatchConnectivitySession
    @Binding var path: [WatchRoute]

    private var details: some View {
        ScrollView {
            VStack(spacing: 8) {
                if let ride = recorder.lastFinished {
                    Label(WatchCatalog.choice(ride.activity)?.title ?? ride.config.title, systemImage: "checkmark.circle.fill")
                        .font(.footnote.weight(.semibold)).foregroundStyle(.mint)
                        .lineLimit(1).minimumScaleFactor(0.7)
                    HStack {
                        if ride.config.indoor != true { summaryMetric(WatchFormat.distance(ride.distanceMeters), "DISTANCE") }
                        summaryMetric(WatchFormat.clock(ride.activeSeconds), "TIME")
                    }
                    if let bike = ride.equipmentName { Text(bike).font(.footnote).foregroundStyle(.secondary) }
                    if ride.activity == "Kitesurfing", let best = recorder.finishedKiteHeights.max() {
                        HStack {
                            summaryMetric(String(recorder.finishedKiteHeights.count), "JUMPS")
                            summaryMetric(String(format: "%.1f m", best), "EST. BEST")
                        }
                    }
                    if let rope = recorder.ropeSummary, WatchCatalog.isRopeSkipping(ride.activity) {
                        HStack {
                            summaryMetric(String(rope.jumps), "JUMPS")
                            summaryMetric(rope.averageCadence > 0 ? String(Int(rope.averageCadence.rounded())) : "—", "AVG /MIN")
                        }
                        HStack {
                            summaryMetric(WatchFormat.clock(rope.activeSeconds), "SKIPPING")
                            summaryMetric(String(rope.intervalCount), "ROUNDS")
                        }
                    }
                    if ride.averageHeartRate != nil {
                        HStack {
                            summaryMetric(WatchFormat.bpm(ride.averageHeartRate), "AVG BPM")
                            summaryMetric(WatchFormat.bpm(ride.maximumHeartRate), "MAX BPM")
                        }
                    }
                    WatchSyncBadge(status: WatchHistory.status(ride, outbox: link.outboxEntries()))
                } else {
                    // Finished without enough GPS to keep (the recorder said why).
                    Image(systemName: "exclamationmark.circle").font(.system(size: 30)).foregroundStyle(WatchStyle.hold)
                    Text(recorder.status).font(.footnote).multilineTextAlignment(.center)
                }
            }
        }
    }

    var body: some View {
        VStack(spacing: 3) {
            details
            WatchActionButton(title: "Done", symbol: "checkmark", filled: true, height: 44) { path = [] }
                .background(Color.black)
        }
        .navigationBarBackButtonHidden(true)
        .navigationTitle("Saved")
    }

    private func summaryMetric(_ value: String, _ label: String) -> some View {
        VStack(spacing: 0) {
            Text(value).font(.title3.weight(.semibold)).monospacedDigit().minimumScaleFactor(0.6).lineLimit(1)
            Text(label).font(.system(size: 10, weight: .bold)).foregroundStyle(WatchStyle.accent)
        }
        .padding(.vertical, 7)
        .frame(maxWidth: .infinity)
        .background(WatchStyle.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

// MARK: - Past activities

struct WatchSyncBadge: View {
    let status: WatchSyncStatus
    var body: some View {
        let (symbol, color): (String, Color) = {
            switch status {
            case .onIPhone: return ("iphone", WatchStyle.quiet)
            case .waiting: return ("arrow.triangle.2.circlepath", WatchStyle.hold)
            case .otherAccount: return ("person.crop.circle.badge.exclamationmark", WatchStyle.quiet)
            case .failed: return ("exclamationmark.triangle.fill", WatchStyle.danger)
            case .notSent: return ("minus.circle", WatchStyle.quiet)
            }
        }()
        return Label(status.label, systemImage: symbol).font(.caption2.weight(.semibold)).foregroundStyle(color)
    }
}

struct WatchHistoryList: View {
    @ObservedObject var recorder: WatchRecorder
    @ObservedObject var link: WatchConnectivitySession
    @Binding var path: [WatchRoute]

    var body: some View {
        let outbox = link.outboxEntries()
        List {
            if recorder.history.isEmpty {
                Text("Activities you record on this Watch appear here.").font(.footnote).foregroundStyle(.secondary)
            }
            ForEach(recorder.history) { ride in
                Button { path.append(.detail(ride.id)) } label: {
                    HStack(spacing: 8) {
                        WatchActivityIcon(symbol: WatchCatalog.choice(ride.activity)?.symbol ?? "figure.walk", size: 14)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(WatchCatalog.choice(ride.activity)?.title ?? ride.activity).font(.headline).lineLimit(1).minimumScaleFactor(0.8)
                            Text(ride.config.indoor == true ? "\(WatchFormat.date(ride.startedAt)) · \(WatchFormat.clock(ride.activeSeconds))" : "\(WatchFormat.date(ride.startedAt)) · \(WatchFormat.distance(ride.distanceMeters)) · \(WatchFormat.clock(ride.activeSeconds))")
                                .font(.caption2).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.8)
                            WatchSyncBadge(status: WatchHistory.status(ride, outbox: outbox))
                        }
                    }
                }
                .swipeActions(edge: .leading) {
                    if !recorder.hasRide {
                        Button { path = [.ready(ride.config)] } label: { Label("Start Again", systemImage: "arrow.clockwise") }.tint(WatchStyle.accent)
                    }
                }
            }
            if link.broken > 0 {
                Button(role: .destructive) { link.clearUnreadableRides() } label: {
                    Label("Clear \(link.broken) that can't sync", systemImage: "xmark")
                }
                .font(.caption2)
            }
        }
        .navigationTitle("Past")
    }
}

struct WatchHistoryDetail: View {
    @ObservedObject var recorder: WatchRecorder
    @ObservedObject var link: WatchConnectivitySession
    @Binding var path: [WatchRoute]
    let id: String

    var body: some View {
        ScrollView {
            if let ride = recorder.history.first(where: { $0.id == id }) {
                VStack(spacing: 8) {
                    WatchActivityIcon(symbol: WatchCatalog.choice(ride.activity)?.symbol ?? "figure.walk", size: 22)
                    Text(ride.config.title).font(.headline).multilineTextAlignment(.center)
                    if let bike = ride.equipmentName { Text(bike).font(.footnote).foregroundStyle(.secondary) }
                    Text(WatchFormat.date(ride.startedAt)).font(.footnote).foregroundStyle(.secondary)
                    HStack {
                        if ride.config.indoor != true { VStack { Text(WatchFormat.distance(ride.distanceMeters)).font(.title3.weight(.semibold)); Text("DISTANCE").font(.system(size: 10)).foregroundStyle(.secondary) }.frame(maxWidth: .infinity) }
                        VStack { Text(WatchFormat.clock(ride.activeSeconds)).font(.title3.weight(.semibold)).monospacedDigit(); Text("TIME").font(.system(size: 10)).foregroundStyle(.secondary) }.frame(maxWidth: .infinity)
                    }
                    if ride.averageHeartRate != nil {
                        Text("\(WatchFormat.bpm(ride.averageHeartRate)) avg · \(WatchFormat.bpm(ride.maximumHeartRate)) max BPM").font(.footnote).foregroundStyle(.secondary)
                    }
                    WatchSyncBadge(status: WatchHistory.status(ride, outbox: link.outboxEntries()))
                    WatchActionButton(title: "Start Again", symbol: "arrow.clockwise", filled: true) { path = [.ready(ride.config)] }
                        .disabled(recorder.hasRide)
                }
            } else {
                Text("This activity is no longer on the Watch.").font(.footnote)
            }
        }
        .navigationTitle("Activity")
    }
}
