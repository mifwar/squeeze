// Records one window (by owning PID) with ScreenCaptureKit, the same recorder macOS screen recordings use.
// usage: swift record-window.swift <pid> <seconds> <topInsetPt> <out.mov>
import ScreenCaptureKit
import AVFoundation
import CoreGraphics
import AppKit

final class Delegate: NSObject, SCRecordingOutputDelegate {
  let done = DispatchSemaphore(value: 0)
  func recordingOutputDidStartRecording(_ r: SCRecordingOutput) { print("RECORDING"); fflush(stdout) }
  func recordingOutputDidFinishRecording(_ r: SCRecordingOutput) { done.signal() }
  func recordingOutput(_ r: SCRecordingOutput, didFailWithError e: Error) { print("FAIL \(e)"); exit(1) }
}

_ = NSApplication.shared
let a = CommandLine.arguments
let pid = pid_t(a[1])!, seconds = Double(a[2])!, inset = Double(a[3])!, out = URL(fileURLWithPath: a[4]).standardizedFileURL
Task {
  do {
    let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
    guard let w = content.windows.filter({ $0.owningApplication?.processID == pid && $0.frame.height > 300 }).first
    else { print("FAIL no window"); exit(1) }
    print("window \(w.frame)")
    let cfg = SCStreamConfiguration()
    cfg.sourceRect = CGRect(x: 0, y: inset, width: w.frame.width, height: w.frame.height - inset)
    cfg.width = Int(w.frame.width * 2); cfg.height = Int((w.frame.height - inset) * 2)
    cfg.minimumFrameInterval = CMTime(value: 1, timescale: 60)
    cfg.showsCursor = false
    let stream = SCStream(filter: SCContentFilter(desktopIndependentWindow: w), configuration: cfg, delegate: nil)
    let rc = SCRecordingOutputConfiguration()
    rc.outputURL = out; rc.videoCodecType = .h264; rc.outputFileType = .mov
    let d = Delegate()
    let rec = SCRecordingOutput(configuration: rc, delegate: d)
    try stream.addRecordingOutput(rec)
    try await stream.startCapture()
    try await Task.sleep(nanoseconds: UInt64(seconds * 1e9))
    print("stopping"); fflush(stdout)
    try stream.removeRecordingOutput(rec) // finalizes the file
    DispatchQueue.global().async {
      if d.done.wait(timeout: .now() + 20) == .timedOut { print("FAIL finalize timeout") }
      withExtendedLifetime((stream, rec, d)) { exit(0) }
    }
  } catch { print("FAIL \(error)"); exit(1) }
}
RunLoop.main.run()
