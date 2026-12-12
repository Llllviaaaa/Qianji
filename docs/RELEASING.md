# Release process

Qianji is a Windows desktop application with security-sensitive local capabilities. A release should be reproducible from a clean checkout and should not rely on an already-running development build.

## Preconditions

- The worktree is clean and the release commit is pushed.
- A project license is present in `LICENSE` and package metadata matches it.
- `CHANGELOG.md` describes the release.
- CI, secret scanning, dependency review, and Rust advisory scanning pass.
- Any bundled visual or media asset has documented redistribution rights.
- `THIRD_PARTY_NOTICES.md` matches what the installer redistributes (the Harness Host executable compiled with the pinned Bun).

## Version consistency

Use the same version across these files.

- `package.json` and the root package in `package-lock.json`.
- `src-tauri/Cargo.toml` and the `qianji` package in `src-tauri/Cargo.lock`.
- `src-tauri/tauri.conf.json`.
- bundled MCP client metadata (`clientInfo`) in `packages/mcp/src/client-base.ts`.

Do not replace an existing release while keeping the same version number.

## Verification

```powershell
npm ci
npm run scan:secrets
npm audit --audit-level=high
npm run test:unit
node --test scripts/test-updater-release.mjs
npm run build
npm run prepare:harness-host

Set-Location src-tauri
cargo fmt --all -- --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked
cargo audit --file Cargo.lock
Set-Location ..

npm run tauri -- build
```

Verify the executable product version and calculate SHA-256 hashes for the executable, MSI, and NSIS installer. Publish hashes with the release notes.

Extract or administratively expand one installer and check `harness/build-manifest.json` against the commit being released, then start the desktop with a sanitized `PATH`. It must reach the bundled Harness Host (`harness/qianji-harness.exe`) without Node.js or Bun on the machine.

## Signing

Public Windows binaries should be Authenticode-signed with a protected signing identity. Sign both `qianji.exe` and the generated `harness/qianji-harness.exe` before producing the signed installer. Keep signing credentials outside the repository and CI logs. Configure CI signing only through encrypted repository or environment secrets with restricted release permissions.

Unsigned development builds may be shared for testing only when clearly labeled as unsigned.

## Windows x64 in-app updates

Users must install a build with the updater once. The local 0.4.0 build with the updater can receive 0.4.1. Some earlier 0.4.0 builds lack the update menu and need one manual installation. Older installations without an updater cannot discover it automatically. A 0.4.0 client receives an update only after a **higher** version is published as the latest stable GitHub Release.

The desktop reads [latest.json](https://github.com/Llllviaaaa/Qianji/releases/latest/download/latest.json). The `windows-x86_64` entry points to `https://github.com/Llllviaaaa/Qianji/releases/download/v{version}/Qianji_{version}_x64-setup.exe`. Keep the asset name unchanged. The [Tauri 2 updater](https://v2.tauri.app/plugin/updater/) verifies the NSIS installer with the public key embedded in the installed client. Windows Authenticode signing is a separate step.

### One-time signing setup

1. Securely back up the matching Tauri updater private key outside the repository. The public half belongs in `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`. Retain the same key pair for updates to installed clients. If the private key is lost, existing clients need a manually installed build that trusts a new public key.
2. In **Settings → Secrets and variables → Actions**, add a repository secret named `TAURI_SIGNING_PRIVATE_KEY` containing the complete encoded private key file. Use `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` only if the key is password-protected. Leave it absent for a key without a password. Keep key material out of logs, command-line arguments, Git and release assets.
3. Restrict `v*` tags and review changes to the release workflow and build scripts. Only the tag's bundling step receives signing secrets.

### Local signing and verification

Use a clean checkout with the desired version, a matching `docs/RELEASE_<version>.md` and an existing NSIS build from `npm run tauri -- build`. The default build requires no signing secret. Keep the local private key at `$HOME\.tauri\qianji-updater.key` with access restricted to the release owner. If protected, supply its password through the process environment variable `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

Run these commands from the project root. The first signs the existing installer via the pinned Tauri CLI with `--app-version`. The second can run on another machine with only the public key, installer and signature.

```powershell
node scripts/updater-release.mjs sign
node scripts/updater-release.mjs verify
```

Each command verifies the installer, trusted filename and version, and writes `latest.json` beside `Qianji_<version>_x64-setup.exe` and `Qianji_<version>_x64-setup.exe.sig` under `src-tauri/target/release/bundle/nsis/`. The manifest contains the actual signature text. Stop on errors and discard stale output from earlier builds. These commands do not publish files.

For local publication, push the release commit to a dedicated branch. Create a GitHub draft targeting that exact commit and upload the six verified assets listed below. Let GitHub create the version tag when publishing the draft. The tag workflow checks for an existing release before building, so a local publication does not require a CI signing secret or a duplicate draft.

### Tag and publish

1. Update the version fields above and write `docs/RELEASE_<version>.md`. Put a short user-facing summary under the title, followed by another heading for installation details. The manifest uses up to 600 characters from the opening section. GitHub gets the complete file. See [the 0.4.1 notes](RELEASE_0.4.1.md).
2. A manual [release workflow](../.github/workflows/release.yml) run produces an unsigned test artifact. To prepare a real release, push the exact `v<version>` tag on the approved commit. The workflow compiles without credentials, then enables `bundle.createUpdaterArtifacts` only for the tag's `tauri bundle` step. A missing secret, mismatched key, bad signature or version mismatch stops the release.
3. Review the draft attachments. They must include the x64 NSIS installer, its `.exe.sig` file, `latest.json`, the MSI, `qianji.exe` and `SHA256SUMS.txt`. Check the version, signed URL and release notes. The draft does not reach installed clients.
4. Publish the verified draft as the latest stable release. Confirm the public endpoint returns that version, then check and install it from an older updater-enabled test client. A prerelease or draft does not advance this stable channel.

## Artifacts

Tauri writes artifacts under the active Cargo target directory. Publish only artifacts produced from the release commit. Do not commit `dist`, `src-tauri/target`, installers, local logs, session files, or credentials to the source repository.
