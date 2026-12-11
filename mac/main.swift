import AppKit
import ServiceManagement
import Security

@MainActor
final class Launcher: NSObject, NSApplicationDelegate {
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private let resources = Bundle.main.resourceURL!
    private let defaults = UserDefaults.standard
    private var child: Process?
    private var instance = ""
    private var access = ""
    private var sharing = false
    private var restart = false
    private var ready = false
    private let origin = "http://127.0.0.1:4310/"
    private let support = URL.applicationSupportDirectory.appendingPathComponent("Parade")
    private var log: URL { support.appendingPathComponent("service.log") }
    private var keyQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "dev.openmuster.parade",
         kSecAttrAccount as String: "anthropic"]
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        item.button?.title = "Parade"
        menu()
        if defaults.string(forKey: "board") == nil { chooseBoard() }
        else { launch() }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openPage()
        return true
    }

    private func menu() {
        let menu = NSMenu()
        func add(_ label: String, _ action: Selector) -> NSMenuItem {
            let option = NSMenuItem(title: label, action: action, keyEquivalent: "")
            option.target = self
            menu.addItem(option)
            return option
        }
        let board = defaults.string(forKey: "board") ?? "Choose a board"
        menu.addItem(withTitle: board + (ready ? " · Online" : child == nil ? " · Offline" : " · Starting…"), action: nil, keyEquivalent: "")
        _ = add("Open Parade", #selector(openPage))
        _ = add("Choose board…", #selector(chooseBoard))
        _ = add("Claude API key…", #selector(editKey))
        _ = add("Restart service", #selector(relaunch))
        _ = add("Show service log", #selector(showLog))
        menu.addItem(.separator())
        add("Private network sharing", #selector(toggleSharing)).state = sharing ? .on : .off
        add("Open at login", #selector(toggleLogin)).state = SMAppService.mainApp.status == .enabled ? .on : .off
        menu.addItem(.separator())
        _ = add("Quit Parade", #selector(quit))
        item.menu = menu
    }

    private func dialog(_ title: String, _ detail: String, _ actions: [String], field: NSTextField? = nil) -> Int {
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = detail
        for action in actions { alert.addButton(withTitle: action) }
        alert.accessoryView = field
        if let field { alert.window.initialFirstResponder = field }
        return alert.runModal().rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
    }

    @objc private func chooseBoard() {
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 290, height: 24))
        field.stringValue = defaults.string(forKey: "board") ?? "parade"
        guard dialog("Choose a local Muster board", "Use parade for a new workspace, or enter an existing board name. The host can run approved work and respond to agent mentions on this board. Switching boards restarts the service.", ["Open board", "Cancel"], field: field) == 0 else { return }
        guard field.stringValue.range(of: "^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$", options: .regularExpression) != nil else {
            _ = dialog("Invalid board name", "Use letters, numbers, underscores or dashes.", ["OK"])
            return
        }
        defaults.set(field.stringValue, forKey: "board")
        relaunch()
    }

    @objc private func editKey() {
        let field = NSSecureTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
        let answer = dialog("Claude API key", "Save an Anthropic key in this Mac’s Keychain or remove it to use the local Claude sign-in. Changes restart the service.", ["Save", "Remove key", "Cancel"], field: field)
        guard answer == 0 || answer == 1 else { return }
        var result: OSStatus
        if answer == 1 {
            result = SecItemDelete(keyQuery as CFDictionary)
            if result == errSecItemNotFound { result = errSecSuccess }
        } else {
            let value = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !value.isEmpty else { return }
            let data = [kSecValueData as String: Data(value.utf8)]
            result = SecItemUpdate(keyQuery as CFDictionary, data as CFDictionary)
            if result == errSecItemNotFound {
                result = SecItemAdd(keyQuery.merging(data) { _, new in new } as CFDictionary, nil)
            }
        }
        if result == errSecSuccess { relaunch() }
        else { _ = dialog("Keychain unavailable", "The key was not changed.", ["OK"]) }
    }

    @objc private func toggleLogin() {
        do {
            if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() }
            else { try SMAppService.mainApp.register() }
            if SMAppService.mainApp.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
        } catch { _ = dialog("Could not change login settings", error.localizedDescription, ["OK"]) }
        menu()
    }

    @objc private func toggleSharing() {
        if !sharing && dialog("Share on a trusted network?", "Parade will listen on all network interfaces over HTTP. Anyone with the link can control agents and merge code. Only use this on a trusted private network. Copy the device link in Parade. Sharing ends when you quit.", ["Cancel", "Enable sharing"]) != 1 { return }
        sharing.toggle()
        relaunch()
    }

    @objc private func showLog() { NSWorkspace.shared.open(log) }
    @objc private func quit() { NSApp.terminate(nil) }

    @objc private func relaunch() {
        if let child, child.isRunning {
            restart = true
            ready = false
            menu()
            child.terminate()
        } else { launch() }
    }

    private func launch() {
        guard let board = defaults.string(forKey: "board") else { chooseBoard(); return }
        do {
            try FileManager.default.createDirectory(at: support, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            FileManager.default.createFile(atPath: log.path, contents: nil, attributes: [.posixPermissions: 0o600])
            let stream = try FileHandle(forWritingTo: log)
            let web = resources.appendingPathComponent("web")
            let paths = try String(contentsOf: resources.appendingPathComponent("paths"), encoding: .utf8).split(separator: "\n").joined(separator: ":")
            let state = support.appendingPathComponent(board)
            instance = UUID().uuidString
            access = UUID().uuidString + UUID().uuidString
            var env = [
                "HOME": NSHomeDirectory(), "USER": NSUserName(), "TMPDIR": NSTemporaryDirectory(),
                "PATH": resources.path + ":" + paths + ":/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
                "MUSTER_BOARD": board, "PARADE_STATE": state.path, "PARADE_DESKTOP": instance,
                "PARADE_WORK": state.appendingPathComponent("work").path,
                "PARADE_WORKTREES": state.appendingPathComponent("trees").path,
                "PARADE_KEY": access, "PARADE_LAN": sharing ? "1" : "0", "LANG": "en_US.UTF-8"
            ]
            var query = keyQuery
            query[kSecReturnData as String] = true
            var key: CFTypeRef?
            if SecItemCopyMatching(query as CFDictionary, &key) == errSecSuccess, let bytes = key as? Data {
                env["ANTHROPIC_API_KEY"] = String(data: bytes, encoding: .utf8)
            }
            let service = Process()
            service.executableURL = resources.appendingPathComponent("node")
            service.arguments = ["scripts/dev.ts", "--prod"]
            service.currentDirectoryURL = web
            service.environment = env
            service.standardOutput = stream
            service.standardError = stream
            service.terminationHandler = { [weak self] task in
                Task { @MainActor in
                    guard let self, self.child === task else { return }
                    self.child = nil
                    self.ready = false
                    self.menu()
                    if self.restart { self.restart = false; self.launch() }
                    else { _ = self.dialog("Parade stopped", "Check the service log in the Parade menu. Another instance may be using the same port.", ["OK"]) }
                }
            }
            try service.run()
            child = service
            menu()
            openPage()
        } catch { _ = dialog("Could not start Parade", error.localizedDescription, ["OK"]) }
    }

    @objc private func openPage() {
        guard let child else { launch(); return }
        let launchID = instance
        Task {
            for _ in 0..<90 {
                guard child.isRunning, launchID == instance, !restart else { return }
                let request = URLRequest(url: URL(string: origin + "api/ready")!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 1)
                if let (bytes, _) = try? await URLSession.shared.data(for: request),
                   String(data: bytes, encoding: .utf8) == launchID, launchID == instance, child.isRunning, !restart {
                    ready = true
                    menu()
                    let path = support.appendingPathComponent(defaults.string(forKey: "board") ?? "parade").appendingPathComponent("workspace.json")
                    let setup = FileManager.default.fileExists(atPath: path.path) ? "" : "?setup=1"
                    NSWorkspace.shared.open(URL(string: origin + setup + "#k=" + access)!)
                    return
                }
                try? await Task.sleep(for: .milliseconds(500))
            }
            _ = dialog("Still starting", "Use Open Parade again or check the service log.", ["OK"])
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        child?.terminationHandler = nil
        if let child, child.isRunning { child.terminate() }
    }
}

let app = NSApplication.shared
let launcher = Launcher()
app.delegate = launcher
app.run()
