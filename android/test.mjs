// Uses the test build on a running Android emulator: node android/test.mjs dist/Dewdrop-test.apk shots
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const [apk, shots] = process.argv.slice(2);
const APP = 'io.github.ibrahimali7777.dewdrop';
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 1e8 });
const wait = (ms) => new Promise((go) => setTimeout(go, ms));
let failed = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (${detail})`); if (!ok) failed++; };
const shot = (name) => writeFileSync(`${shots}/${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1e8 }));
mkdirSync(shots, { recursive: true });

// Runs a line of code in the page on the phone.
async function ask(code) {
  for (let i = 0; i < 40; i++) {
    try {
      const pid = adb('shell', 'pidof', APP).trim();
      adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
      const pages = await (await fetch('http://127.0.0.1:9333/json')).json();
      const page = pages.find((p) => p.url.includes('appassets') && !JSON.parse(p.description || '{}').detached) ?? pages[0];
      const socket = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((go, no) => { socket.onopen = go; socket.onerror = no; });
      const answer = await new Promise((go, no) => {
        setTimeout(() => no(new Error('no answer')), 8000);
        socket.onmessage = (m) => go(JSON.parse(m.data));
        socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: code, awaitPromise: true, returnByValue: true, userGesture: true } }));
      });
      socket.close();
      if (answer.result.exceptionDetails) throw new Error(JSON.stringify(answer.result.exceptionDetails));
      return answer.result.result.value;
    } catch (e) { if (i === 39) throw e; await wait(1000); }
  }
}
const front = () => /topResumedActivity=.*? (\S+)\//.exec(adb('shell', 'dumpsys', 'activity', 'activities'))?.[1];

adb('install', '-r', apk);
adb('logcat', '-c');
adb('shell', 'am', 'start', '-W', '-n', `${APP}/app.dewdrop.Main`);
await wait(6000);
const page = await ask(`({ glass: !document.documentElement.classList.contains('plain'), above: getComputedStyle(document.documentElement).getPropertyValue('--above'), island: document.querySelector('#island').getBoundingClientRect().top, welcome: !document.querySelector('#welcome').hidden, wide: innerWidth, high: innerHeight })`);
shot('android-1-welcome');
check('the page runs, with the welcome', page.welcome, JSON.stringify(page));
check('the island is below the clock', parseFloat(page.above) > 10 && page.island >= parseFloat(page.above), `${page.above}, island at ${page.island}`);
check('it draws liquid glass', page.glass, 'WebGL');

const reach = await ask(`Promise.all(['https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', 'https://example.com/'].map((u) => fetch(u, { mode: 'no-cors' }).then(() => 'open', () => 'closed')))`);
check('only Gemini can be reached', reach[0] === 'open' && reach[1] === 'closed', reach.join(', '));

await ask(`localStorage.setItem('dewdrop.met', 'true'); localStorage.setItem('dewdrop.theme', '"midnight"'); location.reload(); true`);
await wait(4000);
shot('android-2-midnight');
await ask(`DewdropApp.open('https://example.com/'); true`);
await wait(2500);
check('other pages are not opened', front() === APP, front());
await ask(`DewdropApp.open('https://claude.ai/new?q=test'); true`);
await wait(4000);
check('an AI is opened in its own app or the browser', front() !== APP, front());

adb('shell', 'am', 'force-stop', APP);
adb('shell', 'am', 'start', '-W', '-n', `${APP}/app.dewdrop.Selected`, '-a', 'android.intent.action.PROCESS_TEXT', '-t', 'text/plain', '--es', 'android.intent.extra.PROCESS_TEXT', 'gym-plan-3-days');
await wait(4000);
const selected = await ask(`({ text: document.querySelector('#text').value, replace: DewdropApp.canReplace() })`);
shot('android-3-selected');
check('selected text arrives, and can be replaced', selected.text === 'gym-plan-3-days' && selected.replace, JSON.stringify(selected));
await ask(`document.querySelector('#open-settings').click(); window.backs = 0; const real = window.dewdropBack; window.dewdropBack = () => { window.backs++; return real(); }; true`);
await wait(3000);
shot('android-4-settings');
adb('shell', 'input', 'keyevent', 'BACK');
let sheet;
for (let i = 0; i < 10; i++) { // the emulator draws slowly
  await wait(1000);
  sheet = await ask(`({ gone: document.querySelector('#sheet').hidden, backs: window.backs, at: document.activeElement.id })`);
  if (sheet.gone) break;
}
check('back closes the open page, not the app', sheet.gone && front() === APP, `${JSON.stringify(sheet)}, in front: ${front()}, keyboard: ${/mInputShown=\w+/.exec(adb('shell', 'dumpsys', 'input_method'))?.[0]}`);
// Everything that moves, on a real Android graphics system: many fresh starts, every theme.
for (let i = 0; i < 6; i++) {
  adb('shell', 'am', 'force-stop', APP);
  adb('shell', 'am', 'start', '-W', '-n', `${APP}/app.dewdrop.Main`);
  await ask(`document.querySelector('#say').textContent`);
  await wait(1500);
}
const themes = await ask(`(async () => {
  const wait = (ms) => new Promise((go) => setTimeout(go, ms));
  const all = [...document.querySelectorAll('#sheet .theme')];
  for (const b of all) { b.click(); await wait(350); }
  return all.length;
})()`);
await wait(2500);
shot('android-5-last-theme');
check('it starts again and again, and pours through every theme', themes === 16 && front() === APP && await ask(`!document.documentElement.classList.contains('plain')`), `${themes} themes`);
const crashes = adb('logcat', '-d', '-b', 'crash').trim();
check('no crash', !crashes.includes(APP), crashes.slice(0, 1500) || 'none');
process.exit(failed ? 1 : 0);
