# Signing the Mac and Windows versions

The repository is public, so never commit a certificate, a key or a password.

## Mac

A signed and notarized app opens on any Mac without the **Open Anyway** step. It needs a paid Apple Developer Program membership.

### Once: make the credentials

1. **Certificate.** In Xcode, open **Settings**, **Accounts**, your team, **Manage Certificates**, and add a **Developer ID Application** certificate. Only the account holder can make one. The *Apple Development* and *Apple Distribution* certificates used for the App Store do not work here.
2. **Certificate file.** In **Keychain Access**, under **My Certificates**, right-click that certificate, choose **Export**, and save a `.p12` file with a strong password.
3. **Notarization key.** In [App Store Connect](https://appstoreconnect.apple.com/access/integrations/api), under **Users and Access**, **Integrations**, make a team key with the **Developer** role. Download the `.p8` file, which Apple offers only once, and note the key ID and the issuer ID.

### On GitHub

In the repository, open **Settings**, **Secrets and variables**, **Actions**, and add these repository secrets. GitHub encrypts them and never shows them again.

| Secret | Value |
| --- | --- |
| `MAC_CERTIFICATE` | The `.p12` file as text. `base64 -i certificate.p12 \| pbcopy` puts it on the clipboard. |
| `MAC_CERTIFICATE_PASSWORD` | The password of the `.p12` file |
| `APPLE_API_KEY_TEXT` | The whole content of the `.p8` file |
| `APPLE_API_KEY_ID` | The key ID |
| `APPLE_API_ISSUER` | The issuer ID |

Then open **Actions**, **Signed Mac version**, **Run workflow**. The signed disk images are attached to the finished run. Delete the `.p12` file afterwards.

### On your own Mac

The certificate stays in the keychain, so step 2 and the secrets are not needed. Build the page as the README describes, then:

```sh
xcrun notarytool store-credentials analogcompsim --key AuthKey.p8 --key-id KEY_ID --issuer ISSUER_ID   # once
SIGN_MAC=true APPLE_KEYCHAIN_PROFILE=analogcompsim npm run package
```

## Windows

Windows shows **Kintarla Pty Ltd** as the verified publisher of a signed installer. The signature comes from [Azure Artifact Signing](https://learn.microsoft.com/azure/artifact-signing/overview), which keeps the private key, so there is no certificate file. GitHub signs in to Azure with a proof of where the job runs, so there is no password either. Azure accepts that proof only from the `main` branch of this repository.

The account name, the certificate profile and the region are in `builder.mjs`. The endpoint must match the region of the account.

### Once: let GitHub sign

1. **Identity.** In the [Azure portal](https://portal.azure.com), open **Microsoft Entra ID**, **App registrations**, **New registration**. Name it `analogcompsim-github`, keep **Single tenant**, and choose **Register**. Note the **Application (client) ID** and the **Directory (tenant) ID**.
2. **Trust.** In that registration, open **Certificates & secrets**, **Federated credentials**, **Add credential**. Choose **Other issuer** and fill in:

   | Field | Value |
   | --- | --- |
   | Issuer | `https://token.actions.githubusercontent.com` |
   | Type | Explicit subject identifier |
   | Value | `repo:Reefwing-Software@103562126/AnalogCompSim@1513461934:ref:refs/heads/main` |
   | Name | `analogcompsim-main` |
   | Audience | `api://AzureADTokenExchange` (already filled in) |

   The numbers are GitHub's public IDs of the organization and the repository. Do not use the **GitHub Actions** scenario unless it gives exactly this value.
3. **Role.** Open the Artifact Signing account, **Access control (IAM)**, **Add role assignment**. Choose **Artifact Signing Certificate Profile Signer**, then under **Members** select `analogcompsim-github`. Search for it by name, as the list shows only people at first.
4. **GitHub.** In the repository, open **Settings**, **Secrets and variables**, **Actions**, and add two repository secrets: `AZURE_CLIENT_ID` and `AZURE_TENANT_ID`, with the two IDs from step 1.

### Build it

Open **Actions**, **Signed Windows version**, **Run workflow**, on `main`. The job signs the app, its libraries, the uninstaller and the installer, with SHA-256 and an RFC 3161 timestamp. It then installs the app and runs `desktop/test/signed.ps1`, which fails if any program or library lacks a valid signature, the right publisher or the timestamp. The installer is attached to the finished run.

SmartScreen can still warn about a signed installer until enough people have downloaded it. The warning then names Kintarla Pty Ltd instead of an unknown publisher.
