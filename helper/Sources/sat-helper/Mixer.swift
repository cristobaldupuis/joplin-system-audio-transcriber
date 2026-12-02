import Foundation

/// Sums the raw Int16 tracks (padding shorter ones with silence) into a
/// 16 kHz mono 16-bit PCM WAV.
func mixTracks(_ tracks: [URL], into output: URL) throws {
    let fm = FileManager.default
    let sizes = tracks.map { url -> Int in
        ((try? fm.attributesOfItem(atPath: url.path)[.size]) as? NSNumber)?.intValue ?? 0
    }
    let totalFrames = (sizes.max() ?? 0) / 2

    guard fm.createFile(atPath: output.path, contents: wavHeader(dataBytes: totalFrames * 2)) else {
        throw CocoaError(.fileWriteUnknown, userInfo: [NSFilePathErrorKey: output.path])
    }
    let out = try FileHandle(forWritingTo: output)
    defer { try? out.close() }
    try out.seekToEnd()

    let readers = try tracks.map { try FileHandle(forReadingFrom: $0) }
    defer { readers.forEach { try? $0.close() } }

    let chunkFrames = 64 * 1024
    var done = 0
    while done < totalFrames {
        let n = min(chunkFrames, totalFrames - done)
        var acc = [Int32](repeating: 0, count: n)
        for reader in readers {
            guard let data = try reader.read(upToCount: n * 2), !data.isEmpty else { continue }
            data.withUnsafeBytes { raw in
                for i in 0..<(raw.count / 2) {
                    acc[i] += Int32(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: i * 2, as: Int16.self)))
                }
            }
        }
        let mixed = acc.map { Int16(clamping: $0) }
        try out.write(contentsOf: mixed.withUnsafeBufferPointer { Data(buffer: $0) })
        done += n
    }
}

func wavHeader(dataBytes: Int, sampleRate: UInt32 = UInt32(targetSampleRate)) -> Data {
    var d = Data()
    func ascii(_ s: String) { d.append(contentsOf: Array(s.utf8)) }
    func u32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
    func u16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }

    let channels: UInt16 = 1
    let bitsPerSample: UInt16 = 16
    let blockAlign = channels * bitsPerSample / 8

    ascii("RIFF"); u32(UInt32(36 + dataBytes)); ascii("WAVE")
    ascii("fmt "); u32(16); u16(1 /* PCM */); u16(channels)
    u32(sampleRate); u32(sampleRate * UInt32(blockAlign)); u16(blockAlign); u16(bitsPerSample)
    ascii("data"); u32(UInt32(dataBytes))
    return d
}
