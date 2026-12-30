# Setup Guide

The complete, step-by-step guide to taking this project from a fresh copy of the
code to **four installed, working apps** - Alpha's desktop + phone and Beta's
desktop + phone. It covers everything: installing tools, configuring the two
users, running in development, deploying the relay, and building the installable
apps.

It is written to be followed **top to bottom** the first time. If you just want the
bare commands, [commands.md](commands.md) has the same journey with only the
commands.

> **Conventions.** Every command is run in a terminal. "Repo root" means the
> `terminal-chat/` folder (the one with `package.json` and `Cargo.toml`). When a
> step must run somewhere else, it says so. Commands are shown for a shell; on
> Windows use PowerShell. The two users are **alpha** ("Alpha") and
> **beta** ("Beta").

---

## 0. What you will end up with

```bash
pnpm build:all
```

...produces four ready-to-install apps in `dist-apps/`, each with its owner's
identity and relay address already baked in - install and run, no configuration.
Everything before that command is a **one-time** setup of tools and credentials.

The order of this guide:

1. Get the code and open it
2. Install the prerequisites (Node, Rust, Tauri, Android tools; Fly for the cloud
   relay)
3. Generate the two users (configuration)
4. Run it in development (to try it locally)
5. Re-running in development after code changes
6. Deploy the relay to the cloud (always-on `wss://`)
7. Build the four installable apps
8. Install on the devices and verify

---

## 1. Get the code

Clone (or unzip) the project and open the folder in your terminal and editor.

```bash
git clone <your-private-repo-url> terminal-chat
cd terminal-chat
```

Open the same `terminal-chat/` folder in VS Code (`File → Open Folder`). Use the
integrated terminal (`` Ctrl+` ``) - it opens at the repo root, which is where most
commands run.

> The project is a monorepo: `desktop/` and `mobile/` are the two apps;
> `relay-server/`, `keytool/`, `provision/`, `proto/` are Rust; `shared/` is common TypeScript.
> See [architecture.md](architecture.md).

---

## 2. Install the prerequisites

Install these once per machine. You do **not** need the Android tools if you only
build the desktop app, and you do **not** need Fly if you only run locally - but
for the full "four apps" flow you need everything here.

### 2a. Node.js and pnpm (required for everything)

- Install **Node.js 22.18+** from <https://nodejs.org>.
- Enable **pnpm** (the package manager this repo uses):

  ```bash
  corepack enable
  corepack prepare pnpm@latest --activate
  ```

  Check it: `node -v` and `pnpm -v` should both print versions.

### 2b. Rust (required for the desktop app, relay, and keytool)

- Install **Rust (stable)** via <https://rustup.rs>. On Windows, run the installer
  and accept the MSVC toolchain.
- Check it: `cargo --version`.

### 2c. Tauri OS prerequisites (required to build the desktop app)

Follow <https://v2.tauri.app/start/prerequisites/> for your OS. In short:

- **Windows:** the **Microsoft C++ Build Tools** (Desktop development with C++) and
  the **WebView2 runtime** (already on Windows 11).
- **macOS:** Xcode Command Line Tools - `xcode-select --install`.
- **Linux:** `webkit2gtk-4.1`, `libayatana-appindicator3`, `librsvg2`, `patchelf`,
  `build-essential` (package names vary by distro).

### 2d. Android tools (required only to build the mobile APKs)

You do **not** need Android Studio, and none of this if you let GitHub build the app (see the
end of section 7). Install these and expose them to your shell:

- **JDK 17** (e.g. Eclipse Temurin 17). Set `JAVA_HOME` to it.
- The **Android SDK command-line tools**, then install these packages (the **NDK
  and CMake are required** because the mobile database compiles native C++):

  ```bash
  sdkmanager "platform-tools" "platforms;android-37" "build-tools;37.0.0" "ndk;27.1.12297006" "cmake;3.30.5"
  ```

- Set `ANDROID_HOME` to the SDK root and put `platform-tools` on your `PATH`.
- Have a **physical device** with USB debugging on, or an **emulator**.

On Windows PowerShell the one-time environment setup looks like:

```powershell
setx JAVA_HOME "C:\Program Files\Eclipse Adoptium\jdk-17.0.19.10-hotspot"
setx ANDROID_HOME "C:\Android"
# then add %JAVA_HOME%\bin and %ANDROID_HOME%\platform-tools to your PATH, and
# open a NEW terminal so the variables take effect.
```

Full reference: <https://reactnative.dev/docs/set-up-your-environment>.

### 2e. Fly.io CLI (required only to deploy the cloud relay)

- Install **flyctl** from <https://fly.io/docs/flyctl/install/> and sign in:

  ```bash
  fly auth login
  ```

---

## 3. Configure the two users

There is **no in-app registration** - all credentials are generated once by the
**keytool**. This step creates both users, their keys, and the relay's token list.

From the repo root:

```bash
pnpm setup:demo
```

It asks for a password for each user (at least 10 characters), then writes a
complete configuration under `config/`:

```
config/
├── alpha/{app.config.json, identity.json}
├── beta/{app.config.json, identity.json}
└── relay.config.json                            # bind address + token digests
```

- `config/<user>/` holds that user's secrets (relay token + password-encrypted
  private key). Treat it as private; it is git-ignored by default.
- If you plan to use a **cloud relay** (section 6), you can bake its URL in now so
  every built app points at it from the start:

  ```bash
  pnpm setup:demo -- --relay-url wss://<your-app-name>.fly.dev --relay-bind 0.0.0.0:8080
  ```

  You can also change the usernames and passwords here - see
  [commands.md](commands.md) for all keytool options. If you change usernames from
  `alpha`/`beta`, also update the two entries in `scripts/build-all.mjs`.

> The relay URL each app uses lives in `config/<user>/app.config.json` as
> `relayUrl`. The build in section 7 reads it from there, so whatever you set now
> is what the shipped apps will use. You can re-run `setup:demo` any time to
> regenerate.

---

## 4. Run it in development (try it locally)

Before building installers, it is worth running everything on one machine to see it
work. The fastest path is the one-command dev setup, which installs dependencies,
builds the Rust crates, ensures config exists, and provisions the mobile app for
local testing:

```bash
pnpm dev:setup
```

When it finishes it prints the run commands. Run these in **separate terminals**
from the repo root:

```bash
pnpm relay
```

```bash
pnpm dev:user-a
```

```bash
pnpm dev:user-b
```

- `pnpm relay` starts the local relay (from `config/relay.config.json`).
- `pnpm dev:user-a` runs the desktop app as **Alpha**; `dev:user-b` as **Beta**.
  Each sets `TERMINALCHAT_CONFIG_DIR` to the right `config/<user>/` folder and
  opens a Tauri dev window with hot reload. Start `dev:user-a` first and leave it
  running: `dev:user-b` uses its dev server.
- In each window: enter `chat`, then the password you
  chose in section 3 for that window's user. Send messages between the
  two windows.

### Running the mobile app in development

`pnpm dev:setup` already provisioned mobile as **alpha** against the emulator
relay address (`ws://10.0.2.2:9443`). With the relay running (`pnpm relay`) and an
emulator started:

```bash
pnpm -C mobile android
```

- It makes the Android project, builds, installs and launches the debug app, and starts the
  Metro bundler (leave it running). Later `pnpm -C mobile start` is enough, unless
  `app.json`, `plugins/` or `modules/` changed.
- On a **physical device over USB** instead of the emulator, provision with the
  device's relay address and forward the port so the phone can reach your PC's
  relay:

  ```bash
  pnpm provision:mobile alpha --relay-url ws://127.0.0.1:9443
  ```

  ```bash
  adb reverse tcp:9443 tcp:9443
  ```

- Enter `chat`, then the password.

> **Mobile pnpm note.** `mobile/pnpm-workspace.yaml` sets `nodeLinker: hoisted`.
> React Native's Gradle build needs a flat `node_modules`; do not switch back to
> pnpm's isolated linker or the build breaks. `mobile/android` is not in the repository and
> can be deleted at any time: every build makes it again.

### Doing it manually (without `dev:setup`)

If you prefer to run the individual steps once instead of `pnpm dev:setup`:

```bash
pnpm -C desktop install
pnpm -C mobile install
cargo build --release -p terminalchat-relay -p terminalchat-keytool
pnpm setup:demo            # if config/ does not exist yet
pnpm provision:mobile alpha --relay-url ws://10.0.2.2:9443
```

---

## 5. Re-running in development after code changes

After you change code - or after running `pnpm build:all`, which reinstalls
dependencies and re-provisions the mobile config for the *last* user built - you
often want a clean, runnable dev state again. One command does it:

```bash
pnpm dev:setup
```

It is safe to re-run: it reinstalls `node_modules` for desktop and mobile, rebuilds
the Rust crates (relay + keytool), leaves an existing `config/` untouched (or
generates it if missing), rebuilds the desktop frontend, and re-provisions mobile
for local dev. To also wipe build artifacts (`desktop/dist`, `dist-apps`, the
Android build output, staged installer config) before rebuilding:

```bash
pnpm dev:setup -- --clean
```

Then run the relay and the two desktop apps as in section 4. Common targeted
rebuilds, if you prefer them over the all-in-one:

```bash
pnpm -C desktop install      # desktop node_modules
pnpm -C mobile install       # mobile node_modules
pnpm -C desktop build        # type-check + rebuild the frontend bundle (dist)
pnpm -C mobile clean:android # wipe the native Android build if it misbehaves
cargo build --release        # rebuild all Rust crates
```

---

## 6. Deploy the relay to the cloud (always-on `wss://`)

Skip this if you only run locally. For the two people to message any time - even
when your PC is off - the relay must live on an always-on server reachable over a
secure `wss://` URL. The repo already includes the three files that make this work:
`Dockerfile`, `.dockerignore`, and `fly.toml` at the repo root. The recommended
host is **Fly.io** (free tier is plenty for two users; it terminates TLS for you,
which the relay itself does not do).

### Why these settings

- `fly.toml` keeps a started machine running (`auto_stop_machines = 'off'`) and
  leaves a stopped one stopped (`auto_start_machines = false`), so no visitor can
  start it, and its costs, by accident. Start it again with `fly machine start`.
  It forces HTTPS (`force_https = true`, i.e. `wss://` only) and sets
  `TERMINALCHAT_RELAY_BIND = "0.0.0.0:8080"` so the relay listens on the internal
  port Fly maps public `443` to.
- The `Dockerfile` builds only the relay crate and bakes in
  `config/relay.config.json` - which holds only token **digests**, so it is safe to
  ship. `.dockerignore` keeps the private files of both users out of the upload.

### Steps (from the repo root)

1. Make sure `config/relay.config.json` exists (section 3) - the deployed relay
   must use the *same* one your apps were provisioned against.
2. Create the app. Pick a globally unique name that nobody can guess, because it is a part of
   the relay's address. Write it in place of `NAME` here and below; `fly.toml` has only a
   placeholder, so that the name does not get into a public repository:

   ```bash
   fly apps create NAME
   ```

3. Deploy:

   ```bash
   fly deploy --remote-only --app NAME
   ```

4. Confirm it is up and note the URL:

   ```bash
   fly status --app NAME
   ```

   ```bash
   fly logs --app NAME
   ```

   You should see it listening on `0.0.0.0:8080`. Your relay is now at
   `wss://<your-app-name>.fly.dev` (no port - `wss` uses 443).

5. Point the apps at it. The simplest path is to regenerate config with the cloud
   URL and rebuild:

   ```bash
   pnpm setup:demo -- --relay-url wss://<your-app-name>.fly.dev --relay-bind 0.0.0.0:8080
   ```

   Then **redeploy** (step 3) so the image ships the matching
   `config/relay.config.json`, and continue to the build in section 7.

> **Updating the live relay later:** change code or `config/relay.config.json`,
> then `fly deploy --remote-only --app NAME` again. A redeploy restarts the process and clears
> the in-RAM queue; clients re-send anything unacknowledged, so no messages are
> lost. Do **not** add an HTTP health check - the relay is a raw WebSocket server
> and would be marked unhealthy. More detail in [relay-server.md](relay-server.md).

---

## 7. Build the four installable apps

This is the payoff. With `config/` generated (and pointing at your relay), one
command builds all four apps and collects them in `dist-apps/`:

```bash
pnpm build:all
```

What it does, per user:

- **Desktop:** stages that user's `config/<user>/*` into the installer as a bundled
  resource and builds a Tauri installer with a distinct name/identifier. The
  credentials and relay URL are **baked in**, so the installed app just works.
- **Mobile:** provisions that user's config (with its relay URL) into the app and
  builds a release APK.

Result:

```
dist-apps/
├── alpha-desktop/  alpha-desktop-setup.exe  (or .msi/.dmg/.deb/.AppImage)
├── alpha-mobile/   alpha-mobile-app-release.apk
├── beta-desktop/   beta-desktop-setup.exe
└── beta-mobile/    beta-mobile-app-release.apk
```

Useful variants:

```bash
pnpm build:all:desktop        # just the two desktop installers
pnpm build:all:mobile         # just the two APKs
pnpm build:all -- --user alpha # just Alpha's desktop + mobile
```

> **Platform note.** Desktop installers are built **for the OS you build on** -
> Tauri does not cross-compile. Build Windows installers on Windows, macOS on a
> Mac, etc. The Android APKs build on any OS with the Android tools from section
> 2d.

### The phone app without Android tools

GitHub builds the phone app after every push that changes it, **without any account inside**,
because this repository is public. Open the page **Actions** of the repository, then the newest
run of **Phone app**, and download `terminalchat.apk` at the bottom. After installing it, enter
`setup` in the app and choose the setup file of the person this phone belongs to.

To build the private phone apps yourself, or to make a release, first make the key they are
signed with (next section). An app with another signature cannot be installed over this one.

### A release for everyone

Everybody can try the app with the command `demo`, without an account. GitHub builds the Windows
installer and the phone app for that and puts them on the release page of the repository.

**Once, before the first release**, make the key that signs the phone app:

```bash
pnpm -C mobile signing-key
```

It writes `mobile/signing-key.json`, which is never committed. Copy the file to a safe place:
without it you can never update the installed apps. Then open the repository on GitHub,
**Settings → Secrets and variables → Actions → New repository secret**, enter the name
`ANDROID_SIGNING_KEY` and paste the whole content of the file.

**For every release:**

1. Set the new version in all files, commit and push it:

   ```bash
   pnpm version:set 1.1.0
   ```

2. Mark this state with a tag of the same number and push the tag:

   ```bash
   git tag v1.1.0
   ```

   ```bash
   git push origin v1.1.0
   ```

3. The run **Release** on the page **Actions** takes about an hour. After that the page
   **Releases** has a draft with both files. Only you can see it. Install and try them, add
   pictures if you like, and press **Publish release**. From then on the apps find it with
   **Look for updates**.

To see if everything still builds, start **Release** by hand on the page **Actions**. That makes
no draft; the files are at the bottom of the run.

---

## 8. Install on the devices and verify

1. **Give each person their two files** from `dist-apps/` over a secure channel:
   the `*-desktop` installer and the `*-mobile` APK. Alpha gets the `alpha-*` pair,
   Beta the `beta-*` pair.
2. **Desktop:** run the installer and open the app. No config to place.
3. **Mobile:** copy the APK to the phone and install it (allow "install from this
   source" if prompted). Open the app.
4. In each app: enter `chat`, then that user's password.
5. **Verify:** the top bar shows the other person **Online** once they are
   connected, and a sent message's ticks climb `✓ → ✓✓ → ✓✓✓`. Try having one
   person online on both their desktop and phone at once - both receive messages,
   and the other still sees them as a single "Online".

That's it - the two people can now message privately across all four devices.

---

## Troubleshooting

| Problem | What to try |
| --- | --- |
| `pnpm` not found | Run `corepack enable` (section 2a); open a new terminal. |
| Desktop build fails on Windows with a blocked file | Smart App Control can block freshly built exes; re-run the build (it succeeds once local reputation is established) or disable SAC on the dev box. |
| Desktop build fails on Linux about `webkit2gtk` | Install the `webkit2gtk-4.1` dev package (name varies by distro). |
| Mobile build fails about NDK/CMake or SQLite C++ | Install `ndk;27.1.12297006` and `cmake;3.30.5` via `sdkmanager` (section 2d). |
| Mobile Gradle can't find the RN plugin | Do not switch mobile off pnpm's `hoisted` linker; re-run `pnpm -C mobile install`. |
| `adb` can't find a device | Check `adb devices`; enable USB debugging or start an emulator. |
| The other person always shows **Offline** | Both apps must use the **same** `relayUrl`, and the relay must be running (`fly status --app NAME` for cloud). |
| "Authentication failed" from the relay | The deployed `relay.config.json` doesn't match the tokens the apps were built with. Redeploy the relay with the matching config. |
| App won't connect over `wss://` | The URL must start with `wss://` and have **no** port; `force_https` blocks plain `ws://`. |
| A red configuration error on the start screen | The app has no valid config. For a built app, rebuild it (section 7); for dev, check `TERMINALCHAT_CONFIG_DIR` / run `pnpm setup:demo`. |
| Forgot a password | There is no recovery by design - re-provision with the keytool and rebuild. |

For concepts behind any of this, see [architecture.md](architecture.md),
[security.md](security.md), and [relay-server.md](relay-server.md). For the bare
command list, see [commands.md](commands.md).
