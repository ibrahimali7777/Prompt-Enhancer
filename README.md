# Dewdrop

Say it roughly, in any language. Dewdrop writes the clear prompt, gives it to the AI you
choose, asks "Is this okay?", and sends it only when you say yes.

<img src="docs/banner.jpg" alt="The glass island asking: Is this okay? It is in ChatGPT" width="820">

| | |
|---|---|
| <img src="docs/listening.jpg" alt="The island listening"> | <img src="docs/home.jpg" alt="The island's Home page"> |

| | How | Where it is |
|---|---|---|
| **Windows** | Inside a copy of the Dynamic Island. Say "Hey Dewdrop", or press **Alt+Shift+Space** | `windows/` |
| **Android** | An APK. Also in the menu when you select text in any app | `android/`, showing `web/app/` |
| **iPhone** | A web app: Safari, Share, **Add to Home Screen** | `web/app/` |
| **Website** | [rslimited.me/dewdrop](https://rslimited.me/dewdrop/) | `web/` |

The waves are our own drawing: the app's **Dusk** theme, and a [4K wallpaper](docs/wallpaper.jpg)
for your desktop. `web/test/pictures.mjs` draws all of these pictures.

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

## The website

It is live at [rslimited.me/dewdrop](https://rslimited.me/dewdrop/), from the `rslimited`
repository. Its workflow **Build Dewdrop** takes the website, the phone app and the Windows
installer from here, and builds the APK with the signing key kept there, so installed apps
can be updated.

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
