# Upstream software

Forge uses the unmodified official **code-server 4.145.2** Linux amd64 standalone distribution from https://github.com/coder/code-server/releases/tag/v4.145.2. Its MIT license and bundled dependency notices remain in `.runtime/code-server/`; the installer extracts the entire distribution without stripping notices.

code-server embeds the actual **Code - OSS** workbench. Microsoft VS Code source is MIT licensed: https://github.com/microsoft/vscode/blob/main/LICENSE.txt. This project does not redistribute Microsoft's branded Visual Studio Code binary, proprietary marketplace, or proprietary extensions. Included Code OSS licensing/third-party notices remain under `.runtime/code-server/lib/vscode/`.

The SHA256-pinned installer is `scripts/setup-ide.sh`. Runtime distributions and downloaded extensions are not checked into this source tree. Additional extensions retain their own licenses and may have separate service/payment requirements. The default gallery is Open VSX, not Microsoft's Marketplace.

Primary integration documentation: https://coder.com/docs/code-server/install and https://coder.com/docs/code-server/FAQ.
