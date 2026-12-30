import test from 'node:test';
import assert from 'node:assert/strict';
import { wav, base64 } from '../app/voice.js';
import { request, understand, handOver } from '../app/engine.js';

const answer = (o) => ({ candidates: [{ content: { parts: [{ text: 'hm', thought: true }, { text: JSON.stringify(o) }] } }] });

test('a recording becomes a 16 kHz WAV of the same length', () => {
  const second = Float32Array.from({ length: 48000 }, (_, i) => Math.sin((i / 48000) * 2 * Math.PI * 440));
  const file = wav([second.slice(0, 20000), second.slice(20000)], 48000);
  const v = new DataView(file.buffer);
  assert.equal(file.length, 44 + 16000 * 2);
  assert.equal(v.getUint32(24, true), 16000);
  assert.ok(Math.abs(v.getInt16(44 + 2 * 9, true) - Math.sin((9.33 / 16000) * 2 * Math.PI * 440) * 32767) < 900);
  assert.equal(atob(base64(file)).length, file.length);
});

test('yes and no only count when there is a prompt to say yes or no to', () => {
  assert.equal(understand(answer({ heard: 'yes', target: 'here', action: 'send', prompt: '' }), true).action, 'send');
  assert.equal(understand(answer({ heard: 'yes', target: 'here', action: 'send', prompt: '' }), false).action, 'nothing');
  assert.equal(understand(answer({ heard: 'no', target: 'here', action: 'cancel', prompt: 'Buy' }), false).action, 'prompt');
  assert.equal(understand(answer({ action: 'delete files', prompt: 'x', target: 'evil' }), true).action, 'prompt');
  assert.equal(understand(answer({ action: 'prompt', prompt: 'x', target: 'constructor' }), true).target, null);
  assert.equal(understand(answer({ action: 'prompt', prompt: ' ', target: 'claude' }), true).action, 'nothing');
  assert.throws(() => understand({}, false), /unreadable/);
});

test('the wish and the current prompt are both sent', () => {
  const typed = JSON.stringify(request('RULES', { text: 'shorter', style: 'code', target: 'claude', current: 'Old one' }));
  for (const part of ['RULES', 'shorter', 'Style: code', 'Chosen AI: Claude', 'Old one']) assert.ok(typed.includes(part), part);
  const spoken = request('RULES', { sound: new Uint8Array([1, 2]), style: 'auto', target: 'chatgpt', current: '' });
  assert.equal(spoken.contents[0].parts[1].inlineData.data, 'AQI=');
});

test('every AI opens, with the prompt in its box when it can take it', () => {
  assert.deepEqual(handOver('chatgpt', 'a & b?\nc'), { url: 'https://chatgpt.com/?q=a%20%26%20b%3F%0Ac', filled: true });
  assert.deepEqual(handOver('chatgpt', 'x'.repeat(9000)), { url: 'https://chatgpt.com', filled: false });
  assert.equal(handOver('gemini', 'a').filled, false);
  assert.equal(handOver('nobody', 'a'), null);
});
