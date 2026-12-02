// sat-helper: records system audio (ScreenCaptureKit) + microphone
// (AVAudioEngine), mixes them, and writes a 16 kHz mono 16-bit WAV.
//
//   sat-helper <output.wav> [--no-mic] [--no-system] [--no-disclaim]
//
// Prints "READY" on stdout once capture is running. Send SIGINT (or SIGTERM)
// to stop; the WAV is finalised, "DONE" is printed, and the process exits 0.
// It also stops on its own if its parent process goes away.

import Foundation

struct Options {
    var outputPath = ""
    var captureMic = true
    var captureSystem = true
    var disclaim = true
}

func parseOptions() -> Options {
    var opts = Options()
    for arg in CommandLine.arguments.dropFirst() {
        switch arg {
        case "--no-mic": opts.captureMic = false
        case "--no-system": opts.captureSystem = false
        case "--no-disclaim": opts.disclaim = false
        case "-h", "--help":
            print("usage: sat-helper <output.wav> [--no-mic] [--no-system] [--no-disclaim]")
            exit(ExitCode.ok.rawValue)
        default:
            if arg.hasPrefix("-") || !opts.outputPath.isEmpty { fail(.usage, "unexpected argument: \(arg)") }
            opts.outputPath = arg
        }
    }
    if opts.outputPath.isEmpty { fail(.usage, "usage: sat-helper <output.wav> [--no-mic] [--no-system] [--no-disclaim]") }
    if !opts.captureMic && !opts.captureSystem { fail(.usage, "nothing to record: both --no-mic and --no-system given") }
    return opts
}

final class Recorder {
    private let output: URL
    private let writers: [TrackWriter]
    private let system: SystemAudioCapture?
    private let mic: MicCapture?
    private var startTask: Task<Void, Never>?
    private var stopping = false // main queue only

    init(options: Options) {
        output = URL(fileURLWithPath: options.outputPath)
        let clockStart = ProcessInfo.processInfo.systemUptime
        var writers: [TrackWriter] = []
        do {
            if options.captureSystem {
                let w = try TrackWriter(name: "system", url: output.appendingPathExtension("system.raw"), clockStart: clockStart)
                writers.append(w)
                system = SystemAudioCapture(writer: w)
            } else {
                system = nil
            }
            if options.captureMic {
                let w = try TrackWriter(name: "mic", url: output.appendingPathExtension("mic.raw"), clockStart: clockStart)
                writers.append(w)
                mic = MicCapture(writer: w)
            } else {
                mic = nil
            }
        } catch {
            fail(.writeFailed, "cannot create temp files next to \(output.path): \(error.localizedDescription)")
        }
        self.writers = writers
    }

    /// Call once, on the main queue.
    func start() {
        startTask = Task {
            if let mic {
                guard await MicCapture.requestAccess() else { fail(.micDenied, "microphone access denied") }
                do { try mic.start() } catch { fail(.micFailed, "microphone capture failed: \(error.localizedDescription)") }
            }
            if let system {
                do {
                    try await system.start()
                } catch {
                    fail(.systemAudioFailed, "system audio capture failed: \(error.localizedDescription)")
                }
            }
            DispatchQueue.main.async { [self] in
                if !stopping { emit("READY") }
            }
        }
    }

    /// Idempotent; call on the main queue.
    func stop(reason: String) {
        guard !stopping else { return }
        stopping = true
        log("stopping (\(reason))")

        Task { [self] in
            await startTask?.value // never tear down half-started captures
            await system?.stop()
            mic?.stop()
            writers.forEach { $0.close() }

            if let err = writers.compactMap(\.writeError).first {
                fail(.writeFailed, "write error: \(err.localizedDescription)")
            }
            do {
                try mixTracks(writers.map(\.url), into: output)
            } catch {
                fail(.writeFailed, "could not write \(output.path): \(error.localizedDescription)")
            }
            writers.forEach { try? FileManager.default.removeItem(at: $0.url) }
            emit("DONE")
            exit(ExitCode.ok.rawValue)
        }
    }
}

// MARK: - Entry point

let options = parseOptions()
if options.disclaim { relaunchDisclaimedIfNeeded() } // does not return in the wrapper process

signal(SIGINT, SIG_IGN)
signal(SIGTERM, SIG_IGN)

let recorder = Recorder(options: options)
var keepAlive: [DispatchSourceProtocol] = []

for sig in [SIGINT, SIGTERM] {
    let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
    source.setEventHandler { recorder.stop(reason: sig == SIGINT ? "SIGINT" : "SIGTERM") }
    source.resume()
    keepAlive.append(source)
}

// Don't keep recording if Joplin (or the wrapper) dies without signalling us.
let parent = getppid()
if parent > 1 {
    let source = DispatchSource.makeProcessSource(identifier: parent, eventMask: .exit, queue: .main)
    source.setEventHandler { recorder.stop(reason: "parent exited") }
    source.resume()
    keepAlive.append(source)
}

recorder.start()
dispatchMain()
