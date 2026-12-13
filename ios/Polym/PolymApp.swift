import SwiftUI

@main
struct PolymApp: App {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .tint(Theme.green)
                .preferredColorScheme(.dark)
                .task(id: phase) {
                    if phase == .active { await model.autoRefresh() }
                }
        }
    }
}

enum AppTab: String, CaseIterable, Identifiable {
    case now, history, paper
    var id: String { rawValue }
    var title: String {
        switch self {
        case .now: return "Now"
        case .history: return "History"
        case .paper: return "Paper"
        }
    }
    var icon: String {
        switch self {
        case .now: return "bolt.fill"
        case .history: return "clock.arrow.circlepath"
        case .paper: return "doc.text"
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model
    @State private var tab: AppTab = .now

    var body: some View {
        Group {
            if model.needsToken {
                SetupView()
            } else {
                Group {
                    switch tab {
                    case .now: NowView()
                    case .history: HistoryView()
                    case .paper: PaperView()
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .safeAreaInset(edge: .bottom, spacing: 0) { DockTabBar(selection: $tab) }
            }
        }
        .background(Theme.ground.ignoresSafeArea())
    }
}

struct DockTabBar: View {
    @Binding var selection: AppTab

    var body: some View {
        HStack(spacing: 0) {
            ForEach(AppTab.allCases) { tab in
                let on = tab == selection
                Button { selection = tab } label: {
                    VStack(spacing: 4) {
                        Image(systemName: tab.icon).font(.system(size: 20, weight: .semibold)).frame(height: 24)
                        Text(tab.title).font(.caption2.weight(on ? .semibold : .medium))
                    }
                    .foregroundStyle(on ? Theme.green : Theme.tabOff)
                    .frame(maxWidth: .infinity, minHeight: 52)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tab.title)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(.horizontal, 8)
        .padding(.top, 6)
        .background(Color(red: 0.020, green: 0.024, blue: 0.027).ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(Theme.hairline).frame(height: 1) }
    }
}

/// First launch: the read-only view token from your .polym-tokens file (POLYM_VIEW_TOKEN).
struct SetupView: View {
    @Environment(AppModel.self) private var model
    @State private var text = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            Text("Polym").font(.largeTitle.weight(.bold)).foregroundStyle(Theme.text)
            Text("Paste your view token (POLYM_VIEW_TOKEN from the .polym-tokens file). It can only read your bot's results. It cannot trade, and your Polymarket keys never go on this phone.")
                .font(.callout).foregroundStyle(Theme.muted)
            SecureField("View token", text: $text)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .font(.body.monospaced())
                .padding(.horizontal, 14)
                .frame(minHeight: Theme.touch)
                .background(Theme.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            HStack(spacing: 12) {
                Button {
                    if let s = UIPasteboard.general.string { text = s.trimmingCharacters(in: .whitespacesAndNewlines) }
                } label: {
                    Label("Paste", systemImage: "doc.on.clipboard")
                        .frame(maxWidth: .infinity, minHeight: Theme.touch)
                        .background(Theme.raised, in: Capsule())
                }
                Button {
                    Task { await model.setToken(text) }
                } label: {
                    Text("Connect").font(.headline).foregroundStyle(.black)
                        .frame(maxWidth: .infinity, minHeight: Theme.touch)
                        .background(Theme.green, in: Capsule())
                }
                .disabled(text.count < 20)
                .opacity(text.count < 20 ? 0.5 : 1)
            }
            .buttonStyle(.plain)
            if let p = model.problem { Banner(text: p, color: Theme.orange, fill: Theme.orangeFill) }
            Spacer()
        }
        .padding(24)
    }
}
