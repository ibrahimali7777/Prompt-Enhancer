// Asks Google Gemini, straight from this device, with the person's own key.
import { base64 } from './voice.js';

const HOST = 'https://generativelanguage.googleapis.com/v1beta';
const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite']; // the next one if one is busy
export const TARGETS = {
  chatgpt: { name: 'ChatGPT', link: 'https://chatgpt.com/?q=' },
  claude: { name: 'Claude', link: 'https://claude.ai/new?q=' },
  gemini: { name: 'Gemini', page: 'https://gemini.google.com/app' },
  perplexity: { name: 'Perplexity', link: 'https://www.perplexity.ai/search?q=' },
  copilot: { name: 'Copilot', link: 'https://copilot.microsoft.com/?q=' },
  deepseek: { name: 'DeepSeek', page: 'https://chat.deepseek.com/' },
};
export const STYLES = { auto: 'Auto', short: 'Short', writing: 'Writing', code: 'Code', image: 'Image' };

const SHAPE = {
  type: 'OBJECT',
  properties: {
    heard: { type: 'STRING' },
    target: { type: 'STRING', enum: [...Object.keys(TARGETS), 'here'] },
    action: { type: 'STRING', enum: ['prompt', 'send', 'cancel', 'nothing'] },
    prompt: { type: 'STRING' },
  },
  required: ['heard', 'target', 'action', 'prompt'],
  propertyOrdering: ['heard', 'target', 'action', 'prompt'],
};

let rules;

export function request(rulesText, { text, sound, style, target, current }) {
  const about = [`Style: ${style}`, `Chosen AI: ${TARGETS[target]?.name ?? 'none'}`];
  if (current) about.push(`Current prompt:\n<current>\n${current}\n</current>`);
  about.push(sound ? 'What the person said is in the recording.' : `What the person typed:\n<typed>\n${text}\n</typed>`);
  const parts = [{ text: about.join('\n\n') }];
  if (sound) parts.push({ inlineData: { mimeType: 'audio/wav', data: base64(sound) } });
  return {
    systemInstruction: { parts: [{ text: rulesText }] },
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature: 0.4, responseMimeType: 'application/json', responseSchema: SHAPE },
  };
}

// Never trusts the answer to have the right form.
export function understand(answer, hasCurrent) {
  const raw = (answer?.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('');
  let said;
  try { said = JSON.parse(raw); } catch { throw new Error('The AI gave an unreadable answer. Try again.'); }
  const prompt = String(said.prompt ?? '').trim();
  let action = String(said.action);
  if (!['prompt', 'send', 'cancel', 'nothing'].includes(action)) action = 'prompt';
  if (!hasCurrent && (action === 'send' || action === 'cancel')) action = prompt ? 'prompt' : 'nothing';
  if (action === 'prompt' && !prompt) action = 'nothing';
  return { action, prompt, heard: String(said.heard ?? '').trim(), target: Object.hasOwn(TARGETS, said.target) ? said.target : null };
}

const explain = (status, body) => {
  const reason = JSON.stringify(body?.error ?? '');
  if (reason.includes('API_KEY_INVALID') || status === 401 || status === 403) return 'Google does not accept this key. Check it in Settings.';
  if (status === 429) return 'Your free Gemini limit is used up for now. Wait a minute and try again.';
  if (status >= 500) return 'Gemini is busy. Try again in a moment.';
  return 'Gemini could not do this. Try again.';
};

export async function enhance(input, key) {
  rules ??= await (await fetch('enhancer.txt')).text();
  const body = JSON.stringify(request(rules, input));
  let problem;
  for (const model of MODELS) {
    let reply;
    try {
      reply = await fetch(`${HOST}/models/${model}:generateContent`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body, signal: AbortSignal.timeout?.(45_000),
      });
    } catch (err) {
      throw new Error(err.name === 'TimeoutError' ? 'Gemini took too long. Try again.' : 'No connection to Gemini. Check your internet.');
    }
    const answer = await reply.json().catch(() => null);
    if (reply.ok) return understand(answer, Boolean(input.current));
    problem = explain(reply.status, answer);
    if (![404, 429, 500, 503].includes(reply.status)) break;
  }
  throw new Error(problem);
}

export async function checkKey(key) {
  let reply;
  try { reply = await fetch(`${HOST}/models?pageSize=1`, { headers: { 'x-goog-api-key': key } }); } catch { return 'No connection to Google. Check your internet.'; }
  return reply.ok ? '' : explain(reply.status, await reply.json().catch(() => null));
}

// The address that opens an AI with the prompt in its box, and whether it can do that.
export function handOver(target, prompt) {
  const t = TARGETS[target];
  if (!t) return null;
  const url = t.link && t.link + encodeURIComponent(prompt);
  // Very long addresses are refused, so those prompts are pasted by hand.
  return url && url.length < 7000 ? { url, filled: true } : { url: t.page ?? new URL(t.link).origin, filled: false };
}
