import Darwin
import Foundation

// When Joplin spawns this helper, macOS treats Joplin as the "responsible
// process" for privacy (TCC) checks. Joplin's Info.plist has no
// NSMicrophoneUsageDescription, so microphone access would be refused (or the
// process killed). We re-launch ourselves with responsibility disclaimed so the
// helper is judged on its own embedded Info.plist and gets its own entries
// under Screen Recording and Microphone. This is the same private-but-stable
// SPI that Chromium and LLDB use.

private let disclaimedEnvKey = "SAT_HELPER_DISCLAIMED"
private typealias SetDisclaimFn = @convention(c) (UnsafeMutablePointer<posix_spawnattr_t?>?, Int32) -> Int32

/// If we are not yet disclaimed, spawn a disclaimed copy of ourselves, forward
/// SIGINT/SIGTERM to it, and exit with its status. Returns only in the child (or
/// if disclaiming is unavailable, in which case we just run in-process).
func relaunchDisclaimedIfNeeded() {
    if ProcessInfo.processInfo.environment[disclaimedEnvKey] != nil { return }

    let rtldDefault = UnsafeMutableRawPointer(bitPattern: -2)
    guard let sym = dlsym(rtldDefault, "responsibility_spawnattrs_setdisclaim") else {
        log("responsibility disclaim unavailable; running in-process")
        return
    }
    let setDisclaim = unsafeBitCast(sym, to: SetDisclaimFn.self)

    var attr: posix_spawnattr_t?
    posix_spawnattr_init(&attr)
    defer { posix_spawnattr_destroy(&attr) }
    guard setDisclaim(&attr, 1) == 0 else {
        log("responsibility disclaim failed; running in-process")
        return
    }

    let exe = Bundle.main.executablePath ?? CommandLine.arguments[0]
    var env = ProcessInfo.processInfo.environment
    env[disclaimedEnvKey] = "1"

    let argv: [UnsafeMutablePointer<CChar>?] = ([exe] + CommandLine.arguments.dropFirst()).map { strdup($0) } + [nil]
    let envp: [UnsafeMutablePointer<CChar>?] = env.map { strdup("\($0.key)=\($0.value)") } + [nil]
    defer {
        argv.forEach { free($0) }
        envp.forEach { free($0) }
    }

    // Ignore the default handlers before spawning so a signal can't kill us
    // between spawn and installing the forwarders.
    signal(SIGINT, SIG_IGN)
    signal(SIGTERM, SIG_IGN)

    var pid: pid_t = 0
    let rc = posix_spawn(&pid, exe, nil, &attr, argv, envp)
    guard rc == 0 else {
        log("posix_spawn failed (\(rc)); running in-process")
        signal(SIGINT, SIG_DFL)
        signal(SIGTERM, SIG_DFL)
        return
    }

    let childPid = pid
    var sources: [DispatchSourceSignal] = []
    for sig in [SIGINT, SIGTERM] {
        let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
        source.setEventHandler { kill(childPid, sig) }
        source.resume()
        sources.append(source)
    }

    DispatchQueue.global().async {
        var status: Int32 = 0
        while waitpid(childPid, &status, 0) == -1 && errno == EINTR {}
        let termSignal = status & 0x7f
        let code = termSignal == 0 ? (status >> 8) & 0xff : 128 + termSignal
        _ = sources // keep forwarders alive until the child exits
        exit(code)
    }
    dispatchMain()
}
