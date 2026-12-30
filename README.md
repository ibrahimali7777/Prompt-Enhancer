# Dewdrop

Say it roughly, in any language. Dewdrop writes the clear prompt, gives it to the AI you
choose, asks "Is this okay?", and sends it only when you say yes.

| | How | Where it is |
|---|---|---|
| **Windows** | Inside a copy of the Dynamic Island. Say "Hey Dewdrop", or press **Alt+Shift+Space** | `windows/` |
| **Android** | An APK. Also in the menu when you select text in any app | `android/`, showing `web/app/` |
| **iPhone** | A web app: Safari, Share, **Add to Home Screen** | `web/app/` |
| **Website** | One page with all three | `web/` |

[PLAN.md](PLAN.md) has the name, look, themes and movement.

## What it may do

On Windows it can paste its prompt, take that paste back, and press Enter **after your yes**,
in the same window. There is no code for anything else; all of it is in
[`windows/src/hands.rs`](windows/src/hands.rs). In a terminal the prompt becomes one line, so
pasting never runs anything.

What you say or type goes to Google Gemini with **your own free key**, and only after you
call Dewdrop. (Google may use what is sent with a free key to improve its products, so do not
say secrets.) The key stays on your device. "Hey Dewdrop" is recognised by Windows on the PC
itself, and is off until you turn it on. On Windows, typing also works without a key if Claude
Code is installed.

## Get the apps

GitHub builds both on every change: **Actions**, the newest **Windows** or **Android** run,
then **Artifacts**.

## Put the website online

1. **Settings**, **Pages**, **Source**: choose **GitHub Actions**.
2. **Actions**, **Website**, **Run workflow**.

### Before you share the APK

Android only updates an app that has the same signing key. Make one once, keep the file and
password safe, and never put them in this repository:

```bash
keytool -genkeypair -keystore dewdrop.keystore -alias dewdrop -keyalg RSA -keysize 4096 -validity 10000 -dname CN=Dewdrop
```

Then, in **Settings**, **Secrets and variables**, **Actions**, add `ANDROID_KEY` (the file as
base64) and `ANDROID_KEY_PASSWORD`. Without them each build has a new key, and people would
have to remove the old app first.

## Tests

```bash
NODE_PATH=$(npm root -g) node --test web/test/*.test.mjs windows/test/page.test.mjs
```

```bash
cd windows && cargo test --lib
```

GitHub also installs the Windows app on a real Windows desktop (`windows/test/*.ps1`) and the
Android app on an emulator (`android/test.mjs`).

Fonts and other people's work: [THIRD-PARTY.md](THIRD-PARTY.md).
