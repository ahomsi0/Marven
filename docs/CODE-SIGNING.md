# Code signing

Marven releases are unsigned until the secrets below are added to the GitHub repository (Settings → Secrets and variables → Actions). After that, the next tagged release is signed, and on macOS also notarized, with nothing else to change. Unsigned builds keep working in the meantime.

Signing fixes:

- **macOS:** Gatekeeper's "can't be opened" warning on first launch, the "Marven Safe Storage" keychain prompt after updates, and notifications, which macOS only delivers for signed apps.
- **Windows:** the SmartScreen "Windows protected your PC" warning.
- **Auto-update:** electron-updater also checks the publisher signature, not only the SHA-512.

## macOS: Developer ID + notarization

You need an Apple Developer Program membership.

1. In Xcode → Settings → Accounts → Manage Certificates, create a **Developer ID Application** certificate. Then export it from Keychain Access as a `.p12` file with a password.
2. Make an app-specific password at [account.apple.com](https://account.apple.com) → Sign-In and Security → App-Specific Passwords.
3. Find your Team ID at [developer.apple.com/account](https://developer.apple.com/account) → Membership details.
4. Add these secrets:

| Secret | Value |
|---|---|
| `MAC_CSC_LINK` | the `.p12` file, base64-encoded: `base64 -i cert.p12 \| pbcopy` |
| `MAC_CSC_KEY_PASSWORD` | the `.p12` password |
| `APPLE_ID` | your Apple ID email |
| `APPLE_APP_SPECIFIC_PASSWORD` | the app-specific password from step 2 |
| `APPLE_TEAM_ID` | the 10-character Team ID |

The release check fails a tagged macOS build that has a certificate but no notarization secrets. Without notarization, Gatekeeper still blocks the app.

## Windows: code-signing certificate

Get an OV or EV code-signing certificate from a CA (DigiCert, Sectigo, SSL.com, …) as a `.pfx` file.

| Secret | Value |
|---|---|
| `WIN_CSC_LINK` | the `.pfx` file, base64-encoded |
| `WIN_CSC_KEY_PASSWORD` | the `.pfx` password |

Certificates issued since mid-2023 usually live on a hardware token or in a cloud HSM, and can't be exported as a `.pfx`. If yours is like that, Azure Trusted Signing is the simplest route. electron-builder supports it through `win.azureSignOptions`, which needs a small change to `apps/desktop/package.json` and the workflow.

## How the workflow uses them

- The secrets reach only the "Build Electron app" step, and each platform gets only its own. The dependency-install and build steps never see them.
- The "Verify release configuration" step is told only whether each secret exists, not what it is.
- Linux AppImages aren't signed.

## Checking a signed build

```bash
codesign --verify --deep --strict --verbose=2 /Applications/Marven.app
spctl --assess --type execute --verbose /Applications/Marven.app   # "source=Notarized Developer ID"
```

On Windows, open the installer's Properties → Digital Signatures.
