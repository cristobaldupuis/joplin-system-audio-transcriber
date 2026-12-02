import AVFoundation
import CoreGraphics
import CoreMedia
import ScreenCaptureKit

/// Captures all system audio output via ScreenCaptureKit (macOS 13+).
/// Requires the Screen Recording permission.
final class SystemAudioCapture: NSObject, SCStreamOutput, SCStreamDelegate {
    private let writer: TrackWriter
    private let queue = DispatchQueue(label: "sat-helper.system-audio")
    private var stream: SCStream?

    init(writer: TrackWriter) {
        self.writer = writer
    }

    func start() async throws {
        // Opens the WindowServer connection ScreenCaptureKit relies on; a
        // GUI-less process otherwise may not have one yet.
        _ = CGMainDisplayID()
        // Triggers the Screen Recording permission prompt on first use.
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = content.displays.first else {
            throw NSError(domain: "sat-helper", code: 1, userInfo: [NSLocalizedDescriptionKey: "No display available to attach the audio capture to."])
        }

        // Audio from every app on the display; video is unavoidable with
        // ScreenCaptureKit, so request the smallest, slowest stream possible.
        let filter = SCContentFilter(display: display, excludingApplications: [], exceptingWindows: [])
        let config = SCStreamConfiguration()
        config.capturesAudio = true
        config.excludesCurrentProcessAudio = true
        config.sampleRate = 48_000
        config.channelCount = 2
        config.width = 2
        config.height = 2
        config.minimumFrameInterval = CMTime(value: 1, timescale: 1)
        config.showsCursor = false

        let stream = SCStream(filter: filter, configuration: config, delegate: self)
        // A screen output is registered (and ignored) to avoid
        // "stream output NOT found" log spam for dropped video frames.
        try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: queue)
        try await stream.startCapture()
        self.stream = stream
    }

    func stop() async {
        guard let stream else { return }
        self.stream = nil
        do {
            try await stream.stopCapture()
        } catch {
            log("system audio: stopCapture failed: \(error.localizedDescription)")
        }
        // Drain any buffer already queued on our handler queue.
        queue.sync {}
    }

    // MARK: SCStreamOutput

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, let pcm = sampleBuffer.pcmBuffer() else { return }
        writer.append(pcm)
    }

    // MARK: SCStreamDelegate

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        log("system audio stream stopped: \(error.localizedDescription)")
    }
}

private extension CMSampleBuffer {
    /// Copies the audio in this sample buffer into an AVAudioPCMBuffer.
    func pcmBuffer() -> AVAudioPCMBuffer? {
        guard CMSampleBufferIsValid(self), CMSampleBufferDataIsReady(self),
              let description = CMSampleBufferGetFormatDescription(self) else { return nil }
        let format = AVAudioFormat(cmAudioFormatDescription: description)
        let frames = CMSampleBufferGetNumSamples(self)
        guard frames > 0,
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames)) else { return nil }
        buffer.frameLength = AVAudioFrameCount(frames)
        let status = CMSampleBufferCopyPCMDataIntoAudioBufferList(
            self, at: 0, frameCount: Int32(frames), into: buffer.mutableAudioBufferList
        )
        return status == noErr ? buffer : nil
    }
}
