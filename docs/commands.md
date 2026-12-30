# Commands

Every command, in the same order as [setup.md](setup.md), with just enough labels
to find them. Run from the **repo root** unless a command says `-C desktop` /
`-C mobile` or notes another directory. On Windows use PowerShell. Full
explanations are in [setup.md](setup.md).

---

## 1. Get the code

```bash
git clone <your-private-repo-url> terminal-chat
cd terminal-chat
```

## 2. Prerequisites

```bash
# Node + pnpm
corepack enable
corepack prepare pnpm@latest --activate
node -v && pnpm -v

# Rust
cargo --version              # after installing from https://rustup.rs
```

Android tools (only for the mobile APKs):

```bash
sdkmanager "platform-tools" "platforms;android-37" "build-tools;37.0.0" "ndk;27.1.12297006" "cmake;3.30.5"
```

```powershell
# Windows env (open a NEW terminal afterwards)
setx JAVA_HOME "C:\Program Files\Eclipse Adoptium\jdk-17.0.19.10-hotspot"
setx ANDROID_HOME "C:\Android"
# add %JAVA_HOME%\bin and %ANDROID_HOME%\platform-tools to PATH
```

Fly.io CLI (only for the cloud relay):

```bash
fly auth login
```

## 3. Configure the two users

```bash
pnpm setup:demo
```

```bash
# variant: bake in a cloud relay URL
pnpm setup:demo -- --relay-url wss://<your-app-name>.fly.dev --relay-bind 0.0.0.0:8080
```

```bash
# all keytool options
pnpm keytool -- --help
```

## 4. Run in development

One-command dev prep (deps + Rust + config + mobile provisioning):

```bash
pnpm dev:setup
```

Run these in separate terminals:

```bash
pnpm relay
```

```bash
pnpm dev:user-a
```

```bash
pnpm dev:user-b
```

Mobile in dev (relay running, emulator started):

```bash
pnpm -C mobile android         # makes mobile/android, builds and installs the app
```

```bash
pnpm -C mobile start           # later, when only TypeScript changed
```

Mobile on a physical device over USB:

```bash
pnpm provision:mobile alpha --relay-url ws://127.0.0.1:9443
```

```bash
adb reverse tcp:9443 tcp:9443
```

Manual dev prep (instead of `pnpm dev:setup`):

```bash
pnpm -C desktop install
pnpm -C mobile install
cargo build --release -p terminalchat-relay -p terminalchat-keytool
pnpm setup:demo
pnpm provision:mobile alpha --relay-url ws://10.0.2.2:9443
```

## 5. Re-run in development after changes

```bash
pnpm dev:setup            # reinstall deps, rebuild crates, re-provision mobile
```

```bash
pnpm dev:setup -- --clean # also wipe dist / dist-apps / android build first
```

Targeted rebuilds:

```bash
pnpm -C desktop install      # desktop node_modules
pnpm -C mobile install       # mobile node_modules
pnpm -C desktop build        # type-check + rebuild frontend (dist)
pnpm -C mobile clean:android # wipe native Android build
cargo build --release        # rebuild all Rust crates
```

## 6. Deploy the relay (Fly.io)

`NAME` is the name you choose for your relay.

```bash
fly apps create NAME
```

```bash
fly deploy --remote-only --app NAME
```

```bash
fly status --app NAME
```

```bash
fly logs --app NAME
```

```bash
fly apps restart NAME
```

Point apps at the cloud relay, then redeploy:

```bash
pnpm setup:demo -- --relay-url wss://<your-app-name>.fly.dev --relay-bind 0.0.0.0:8080
fly deploy --remote-only --app NAME
```

## 7. Build the four installable apps

```bash
pnpm build:all
```

```bash
pnpm build:all:desktop         # just the two desktop installers
pnpm build:all:mobile          # just the two APKs
pnpm build:all -- --user alpha  # just Alpha's desktop + mobile
```

Output: `dist-apps/{alpha,beta}-{desktop,mobile}/`.

## 8. Other build commands

Generic single desktop installer (no baked user; asks for the setup on first start):

```bash
pnpm app:build
```

Mobile release artifacts directly (after `provision:mobile`):

```bash
pnpm -C mobile build:android   # APK  → mobile/android/app/build/outputs/apk/release/
pnpm -C mobile bundle:android  # AAB  → mobile/android/app/build/outputs/bundle/release/
```

The phone app without an account is built by GitHub after every push that changes it. Open the
page **Actions** of the repository, then the newest run of **Phone app**, and download
`terminalchat.apk` at the bottom.

## 9. A release for everyone

Once: make the key for the phone app, keep a copy, and save its content on GitHub as the secret
`ANDROID_SIGNING_KEY`.

```bash
pnpm -C mobile signing-key
```

Every time: set the version, commit and push it, then push a tag with the same number.

```bash
pnpm version:set 1.1.0
```

```bash
git tag v1.1.0
```

```bash
git push origin v1.1.0
```

GitHub builds both apps and prepares a draft on the page **Releases**.

## Tests & checks

```bash
cargo check --workspace
```

```bash
cargo test                     # includes relay fan-out + store-and-forward tests
```

```bash
cargo test -p terminalchat-relay
```

```bash
pnpm -C desktop build          # desktop type-check + build
```

```bash
pnpm -C mobile typecheck
```

```bash
pnpm -C mobile lint
```

```bash
pnpm -C mobile test            # the phone's core, on the computer
```

## Handy one-liners

```bash
pnpm icons                     # rebuild the desktop icons from desktop/src/assets/logo.svg
```

```bash
# relay listen address override (local)
TERMINALCHAT_RELAY_BIND=0.0.0.0:9443 pnpm relay
```

```bash
# make mobile/android again from app.json, plugins/ and modules/ (every build does this too)
pnpm -C mobile prebuild
```
