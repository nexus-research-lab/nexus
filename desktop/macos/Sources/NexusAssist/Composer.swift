// INPUT: keyboard and input-method text for the local draft.
// OUTPUT: committed draft text, standard editing shortcuts and an explicit submit.
// POS: AppKit owns composition, so the placeholder yields to text that is not committed yet.
import AppKit
import SwiftUI

/// The assistant has no menu bar, which is where macOS normally binds these shortcuts.
class EditingPanel: NSPanel {
  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    if let action = Self.action(for: event), firstResponder?.tryToPerform(action, with: nil) == true { return true }
    return super.performKeyEquivalent(with: event)
  }

  private static func action(for event: NSEvent) -> Selector? {
    let flags = event.modifierFlags.intersection([.command, .shift, .option, .control])
    switch (event.characters?.lowercased(), flags) {
    case ("v", .command): return #selector(NSText.paste(_:))
    case ("c", .command): return #selector(NSText.copy(_:))
    case ("x", .command): return #selector(NSText.cut(_:))
    case ("a", .command): return #selector(NSResponder.selectAll(_:))
    case ("z", .command): return Selector(("undo:"))
    case ("z", [.command, .shift]): return Selector(("redo:"))
    default: return nil
    }
  }
}

final class ComposerTextView: NSTextView {
  var placeholder = "" {
    didSet {
      guard placeholder != oldValue else { return }
      setAccessibilityPlaceholderValue(placeholder)
      needsDisplay = true
    }
  }

  // The text storage includes marked text, which SwiftUI's committed draft does not.
  var showsPlaceholder: Bool { string.isEmpty }

  override func setMarkedText(_ string: Any, selectedRange: NSRange, replacementRange: NSRange) {
    super.setMarkedText(string, selectedRange: selectedRange, replacementRange: replacementRange)
    needsDisplay = true
  }

  override func unmarkText() {
    super.unmarkText()
    needsDisplay = true
  }

  override func didChangeText() {
    super.didChangeText()
    needsDisplay = true
  }

  override func draw(_ dirtyRect: NSRect) {
    super.draw(dirtyRect)
    guard showsPlaceholder else { return }
    (placeholder as NSString).draw(
      in: bounds.insetBy(dx: textContainerInset.width, dy: textContainerInset.height),
      withAttributes: [.font: font ?? .systemFont(ofSize: 15), .foregroundColor: NSColor.secondaryLabelColor])
  }
}

struct DraftEditor: NSViewRepresentable {
  @Binding var text: String
  let placeholder: String
  let focus: Int
  let submit: () -> Void
  func makeCoordinator() -> Coordinator { Coordinator(self) }

  func makeNSView(context: Context) -> NSScrollView {
    let scroll = NSScrollView()
    scroll.hasVerticalScroller = true
    scroll.autohidesScrollers = true
    let editor = ComposerTextView()
    editor.isVerticallyResizable = true
    editor.autoresizingMask = .width
    editor.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)
    editor.textContainer?.widthTracksTextView = true
    editor.allowsUndo = true
    editor.placeholder = placeholder
    scroll.documentView = editor
    editor.isRichText = false
    editor.isAutomaticQuoteSubstitutionEnabled = false
    editor.drawsBackground = false
    editor.font = .systemFont(ofSize: 15)
    editor.setAccessibilityLabel("给 Nexus 发消息")
    editor.textContainerInset = NSSize(width: 0, height: 1)
    editor.textContainer?.lineFragmentPadding = 0
    editor.delegate = context.coordinator
    scroll.drawsBackground = false
    DispatchQueue.main.async { editor.window?.makeFirstResponder(editor) }
    return scroll
  }

  func updateNSView(_ view: NSScrollView, context: Context) {
    guard let editor = view.documentView as? ComposerTextView else { return }
    editor.placeholder = placeholder
    guard !editor.hasMarkedText() else { return }
    if editor.string != text { editor.string = text }
    if context.coordinator.owner.focus != focus {
      editor.window?.makeFirstResponder(editor)
      editor.setSelectedRange(NSRange(location: text.utf16.count, length: 0))
    }
    context.coordinator.owner = self
  }

  final class Coordinator: NSObject, NSTextViewDelegate {
    var owner: DraftEditor
    init(_ owner: DraftEditor) { self.owner = owner }
    func textDidChange(_ notification: Notification) {
      if let editor = notification.object as? NSTextView { owner.text = editor.string }
    }
    func textView(_ textView: NSTextView, doCommandBy selector: Selector) -> Bool {
      guard selector == #selector(NSResponder.insertNewline(_:)), !textView.hasMarkedText(),
            NSApp.currentEvent?.modifierFlags.contains(.shift) != true else { return false }
      owner.submit()
      return true
    }
  }
}
