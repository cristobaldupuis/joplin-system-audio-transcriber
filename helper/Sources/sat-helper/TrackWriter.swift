import AVFoundation
import Foundation

/// Target format for everything we write: what whisper.cpp expects.
let targetSampleRate: Double = 16_000

/// Converts one capture source (system audio or mic) to 16 kHz mono and
/// streams it to a raw little-endian Int16 file. Tracks are mixed into the
/// final WAV after recording stops (see Mixer.swift), which keeps memory flat
/// for long meetings.
///
/// Both tracks are aligned to a shared wall clock: if a source starts late or
/// stops delivering buffers (e.g. during silence), the gap is filled with zeros
/// so the two tracks stay in sync.
final class TrackWriter {
    let name: String
    let url: URL

    private let handle: FileHandle
    private let clockStart: TimeInterval
    private let lock = NSLock()
    private let outputFormat = AVAudioFormat(
        commonFormat: .pcmFormatFloat32, sampleRate: targetSampleRate, channels: 1, interleaved: false
    )!
    private var converter: AVAudioConverter?
    private var framesWritten: Int64 = 0
    private var closed = false
    private(set) var writeError: Error?

    /// Gaps shorter than this are treated as scheduling jitter, not silence.
    private let gapToleranceFrames = Int64(targetSampleRate / 2)

    init(name: String, url: URL, clockStart: TimeInterval) throws {
        self.name = name
        self.url = url
        self.clockStart = clockStart
        guard FileManager.default.createFile(atPath: url.path, contents: nil) else {
            throw CocoaError(.fileWriteUnknown, userInfo: [NSFilePathErrorKey: url.path])
        }
        handle = try FileHandle(forWritingTo: url)
    }

    /// Thread-safe. `buffer` is only read during this call.
    func append(_ buffer: AVAudioPCMBuffer) {
        let arrival = ProcessInfo.processInfo.systemUptime - clockStart
        lock.lock()
        defer { lock.unlock() }
        guard !closed, buffer.frameLength > 0, let converted = convert(buffer) else { return }

        let count = Int64(converted.frameLength)
        guard count > 0, let channel = converted.floatChannelData?[0] else { return }

        // Where this buffer should start on the shared timeline.
        let expectedStart = Int64(arrival * targetSampleRate) - count
        if expectedStart - framesWritten > gapToleranceFrames {
            write(silence: expectedStart - framesWritten)
        }

        var samples = [Int16](repeating: 0, count: Int(count))
        for i in 0..<Int(count) {
            let raw = channel[i]
            let v = raw.isFinite ? max(-1, min(1, raw)) : 0
            samples[i] = Int16(v * Float(Int16.max))
        }
        write(samples)
    }

    func close() {
        lock.lock()
        defer { lock.unlock() }
        guard !closed else { return }
        closed = true
        try? handle.close()
    }

    // MARK: - Private (call with lock held)

    private func convert(_ input: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        if converter == nil || converter!.inputFormat != input.format {
            guard let c = AVAudioConverter(from: input.format, to: outputFormat) else {
                log("\(name): cannot convert from \(input.format)")
                return nil
            }
            c.downmix = true
            converter = c
        }
        guard let converter else { return nil }

        let ratio = outputFormat.sampleRate / input.format.sampleRate
        let capacity = AVAudioFrameCount((Double(input.frameLength) * ratio).rounded(.up)) + 64
        guard let output = AVAudioPCMBuffer(pcmFormat: outputFormat, frameCapacity: capacity) else { return nil }

        var consumed = false
        var error: NSError?
        // .noDataNow (not .endOfStream) keeps the resampler's state between
        // buffers so there are no clicks at buffer boundaries.
        let status = converter.convert(to: output, error: &error) { _, inputStatus in
            if consumed {
                inputStatus.pointee = .noDataNow
                return nil
            }
            consumed = true
            inputStatus.pointee = .haveData
            return input
        }
        if status == .error {
            log("\(name): conversion error: \(error?.localizedDescription ?? "unknown")")
            return nil
        }
        return output
    }

    private func write(silence frames: Int64) {
        let chunk = 16_000
        var remaining = frames
        while remaining > 0 {
            let n = Int(min(remaining, Int64(chunk)))
            write([Int16](repeating: 0, count: n))
            remaining -= Int64(n)
        }
    }

    private func write(_ samples: [Int16]) {
        let data = samples.withUnsafeBufferPointer { Data(buffer: $0) } // host is little-endian
        do {
            try handle.write(contentsOf: data)
            framesWritten += Int64(samples.count)
        } catch {
            if writeError == nil { log("\(name): write failed: \(error)") }
            writeError = error
        }
    }
}
