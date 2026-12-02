import Foundation

/// Exit codes understood by the Joplin plugin (src/recorder.ts).
enum ExitCode: Int32 {
    case ok = 0
    case systemAudioFailed = 3
    case micDenied = 4
    case writeFailed = 5
    case micFailed = 6
    case usage = 64
}

func log(_ message: String) {
    FileHandle.standardError.write(Data("[sat-helper] \(message)\n".utf8))
}

/// Machine-readable status lines go to stdout, one per line.
func emit(_ line: String) {
    print(line)
    fflush(stdout)
}

func fail(_ code: ExitCode, _ message: String) -> Never {
    log(message)
    exit(code.rawValue)
}
