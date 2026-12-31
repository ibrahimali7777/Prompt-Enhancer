# Dewdrop: the plan

You say something roughly. Dewdrop turns it into a clear prompt, puts it in the AI you
named, asks "Is this okay?", and sends it only when you say so.

## Name

| Name | Say | Why |
|---|---|---|
| **Dewdrop** (used now) | "Hey Dewdrop" | A small clear drop of liquid glass. Easy to say, and ordinary words are easy to recognise offline |
| Pebble | "Hey Pebble" | Smooth and pill-shaped, but known from the watch |
| Klara | "Hey Klara" | Means "clear", but sounds like a person |

## The one permission

Dewdrop can do three things to other apps, and there is no code for anything else:

1. Paste the prompt it wrote.
2. Press Enter, only after you say or click Enter, and only while the same window is in front.
3. Undo its own paste, when you say cancel.

It cannot click, read other windows, open files or run commands.

## Windows

Built from a copy of the Dynamic Island. The original repository is not changed.

1. Say "Hey Dewdrop", or press Alt+Shift+Space. (Ctrl+Alt+Space is already used by the Claude app.)
2. The pill opens and shows your voice. Say: "Tell ChatGPT to make me a gym plan, three days, no machines."
3. It writes the prompt, goes to ChatGPT and pastes it.
4. The pill asks "Is this okay?" Say **enter**, **cancel**, or what to change.

"Hey Dewdrop" is recognised on the PC itself and is off until you turn it on. Sound goes
to Google Gemini only after you call it.

## Phones

One app for both, made with web technology:

- **Android:** an APK from your website. It also adds **Dewdrop** to the menu that appears when you select text in other apps.
- **iPhone:** open the website, then Share, **Add to Home Screen**. Free, and no Apple account.

What an iPhone web app cannot do: use Apple's own Dynamic Island, listen while it is
closed, or type in other apps. Those need a paid Apple account. So the app has **its own
island** at the top, just under Apple's, and hands the prompt over by opening the AI.

## Look

Everything is one liquid. Glass shapes bend the wallpaper behind them, and flow together
when they come close, as drops do. The same drop is the logo, the microphone and the island.

| Theme | From | Feeling |
|---|---|---|
| **NextChair** (first choice) | NextChair, light | Steel-blue sky that turns white |
| **Pearl** | Rally | Pale blue with coral and violet light |
| **Sakura** | Rally | Soft pink |
| **Snow** | Rally | Nearly white |
| **Grey** | NextChair, grey | Quiet silver |
| **Frost** | New | White and icy blue folds |
| **Midnight** | New | Black with the orange of the Dynamic Island |
| **Dusk** | A picture you sent, in the style of the island's demo | Dark violet waves, each with a thin line of light |

One rule everywhere: a calm background, near-black words, and only the drop has a strong colour.

## Corners

Apple's corners are not parts of circles. A normal rounded corner joins a straight line to a
circle, and the eye feels the spot where it suddenly turns. Every big shape here has a
**squircle** instead: the curve starts 1.6 times earlier (60% corner smoothing in Figma) and
gets stronger little by little. The liquid draws it itself (`web/app/liquid.js`), so it is
also there on iPhones; other shapes use `corner-shape: squircle` where the browser knows it.
Pills and round buttons stay truly round, and a shape that grows from a pill into a card
changes from one to the other without a jump.

## Movement

| Moment | What happens |
|---|---|
| First start | A drop falls from the island, wobbles, and grows into the welcome glass |
| Listening | The drop swells with your voice |
| Thinking | The drop stirs |
| Ready | The answer pours out of the drop into a card |
| Opening a page | It pours out of the button you pressed, and flows back into it |
| Any tap | The glass gives way like jelly, and the picture on it moves once |

## Sign-in

No accounts and no passwords. The "sign-in" is one step: connect your own free Gemini key.
It stays on the device. Accounts would need a server that you pay for; they can come later.

## Order

1. Phone app
2. Enhancer in the Windows island: typing, voice, paste, "Is this okay?"
3. APK and Windows installer, built by GitHub
4. Website with both downloads
