// Aval's extension in Safari: its native handler, inside Aval.app/Contents/PlugIns.
// Generated from the template of `xcrun safari-web-extension-converter`, then reduced to its one
// job: give the extension the pairing (bridge token, port, language) that Aval leaves in the
// App Group folder they share, so the extension talks to Aval without a pairing code.
// It reads that one file and nothing else, and never writes, logs or sends anything.

import Foundation
import SafariServices

private let appGroup = "85S9R3PNJT.com.aval.shared"
private let pairingFile = "bridge.json"

@objc(SafariWebExtensionHandler)
final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let message = item?.userInfo?[SFExtensionMessageKey] as? [String: Any]

        var answer: [String: Any] = ["type": "app", "running": false]
        if message?["type"] as? String == "hello", let pairing = Self.readPairing() {
            answer = pairing
        }

        let response = NSExtensionItem()
        response.userInfo = [SFExtensionMessageKey: answer]
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }

    /// The pairing Aval wrote, checked before it is passed on: a 64-character hex token and a port of the bridge.
    private static func readPairing() -> [String: Any]? {
        guard
            let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup),
            let data = try? Data(contentsOf: folder.appendingPathComponent(pairingFile)),
            let saved = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
            let token = saved["token"] as? String,
            token.count == 64, token.allSatisfy({ $0.isHexDigit }),
            let port = saved["port"] as? Int, (9090...9099).contains(port)
        else { return nil }
        let language = saved["language"] as? String == "fr" ? "fr" : "en"
        return ["type": "paired", "token": token, "port": port, "language": language]
    }
}
