import Foundation
import AVFoundation
import Observation

/// Optional read-aloud for prompts and passages, from recordings a church
/// adds to Resources/Audio: `prompt-<id>.m4a` / `passage-<id>.m4a` (see
/// Resources/Audio/README.md), played with AVAudioPlayer. None ship with the
/// template. There is no device text-to-speech: views check
/// `hasRecording(kind:id:)` and hide the listen control when there is no
/// file, so there is never a dead button. The audio session is `.playback` + `.spokenAudio` +
/// `.duckOthers` (heard with the ringer off) and deactivated when reading ends.
@Observable
@MainActor
final class SpeechService: NSObject {
    enum Kind: String, Sendable { case prompt, passage }

    /// True from speak() until reading finishes, is stopped, or fails.
    private(set) var isSpeaking = false
    /// Caller-supplied tag of what is being read (e.g. a prompt id).
    private(set) var speakingId: String?
    /// True while a recorded file is playing.
    private(set) var isPlayingRecording = false

    @ObservationIgnored private var player: AVAudioPlayer?
    @ObservationIgnored var bundle: Bundle = .main

    // MARK: Text

    /// The script of a prompt's recording: `PrayerPrompt.speechText`.
    static func spokenText(for prompt: PrayerPrompt) -> String { prompt.speechText }

    /// The script of a passage's recording: the raw bundled text.
    static func spokenText(forPassageId id: String) -> String? { ContentLibrary.passageText(for: id) }

    static func recordingFileName(kind: Kind, id: String) -> String { "\(kind.rawValue)-\(id).m4a" }

    func recordingURL(kind: Kind, id: String) -> URL? {
        bundle.url(forResource: "\(kind.rawValue)-\(id)", withExtension: "m4a")
            ?? bundle.url(forResource: "\(kind.rawValue)-\(id)", withExtension: "m4a", subdirectory: "Audio")
    }

    /// True when a recording is bundled for this prompt or passage.
    func hasRecording(kind: Kind, id: String) -> Bool { recordingURL(kind: kind, id: id) != nil }

    func hasRecording(prompt: PrayerPrompt) -> Bool { hasRecording(kind: .prompt, id: prompt.id) }

    func hasRecording(passageId: String) -> Bool { hasRecording(kind: .passage, id: passageId) }

    // MARK: Speaking

    func speak(prompt: PrayerPrompt) { speak(kind: .prompt, id: prompt.id) }

    func speak(passageId: String) { speak(kind: .passage, id: passageId) }

    /// Plays the bundled recording. Does nothing if there isn't one.
    func speak(kind: Kind, id: String) {
        stop()
        if let url = recordingURL(kind: kind, id: id) { _ = playRecording(url, id: id) }
    }

    /// Toggle for read-aloud buttons.
    func toggle(prompt: PrayerPrompt) {
        if isSpeaking && speakingId == prompt.id { stop() } else { speak(prompt: prompt) }
    }

    func toggle(passageId: String) {
        if isSpeaking && speakingId == passageId { stop() } else { speak(passageId: passageId) }
    }

    /// Call on filter change, page change, dismiss, tab switch and Back.
    func stop() {
        if let player {
            player.stop()
            self.player = nil
        }
        if isSpeaking || speakingId != nil { finish() }
    }

    private func playRecording(_ url: URL, id: String) -> Bool {
        guard let p = try? AVAudioPlayer(contentsOf: url) else { return false }
        activateSession()
        p.delegate = self
        guard p.play() else {
            deactivateSession()
            return false
        }
        player = p
        isSpeaking = true
        isPlayingRecording = true
        speakingId = id
        return true
    }

    private func finish() {
        isSpeaking = false
        isPlayingRecording = false
        speakingId = nil
        deactivateSession()
    }

    private func activateSession() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
        try? session.setActive(true)
    }

    private func deactivateSession() {
        try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    }

    fileprivate func playerEnded(_ p: AVAudioPlayer) {
        guard p === player else { return }
        player = nil
        finish()
    }
}

extension SpeechService: AVAudioPlayerDelegate {
    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in self.playerEnded(player) }
    }

    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        Task { @MainActor in self.playerEnded(player) }
    }
}
