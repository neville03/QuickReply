// The AI: Gemini (reads photos, screenshots and voice notes too), with Groq as a fallback for text.
// ask(task, { system, input, files }) -> a JSON object. task only names the call, for logs and tests.
import { DEPS } from './deps.js';

export async function ask(task, { system, input, files = [] }) {
  if (DEPS.ai) return DEPS.ai(task, input, files, system);
  const text = typeof input === 'string' ? input : JSON.stringify(input);
  let err;
  if (process.env.GEMINI_API_KEY) {
    try { return await gemini(system, text, files); } catch (x) { err = x; console.error('Gemini failed', task, x.message); }
  }
  if (process.env.GROQ_API_KEY && !files.length) return groq(system, text);
  throw err || new Error('No AI key set (GEMINI_API_KEY or GROQ_API_KEY)');
}

// Google retires models for new keys, so try the chosen one, then the current Flash. A model that turns down a setting is asked again without it.
const MODELS = () => [...new Set([process.env.GEMINI_MODEL, 'gemini-2.5-flash', 'gemini-flash-latest'].filter(Boolean).map(m => String(m).trim()))];
async function gemini(system, text, files) {
  let last;
  for (const model of MODELS()) {
    for (const thinking of [true, false]) {
      const body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text }].concat(files.map(f => ({ inline_data: { mime_type: f.mime, data: f.data } }))) }],
        generationConfig: Object.assign({ responseMimeType: 'application/json', temperature: 0.3 }, thinking ? { thinkingConfig: { thinkingBudget: 0 } } : {})
      };
      const r = await DEPS.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        const out = (((j.candidates || [])[0] || {}).content || {}).parts || [];
        return JSON.parse(out.filter(p => !p.thought).map(p => p.text || '').join('').replace(/^```(json)?|```$/g, '').trim());
      }
      last = new Error('Gemini ' + r.status + ' (' + model + '): ' + JSON.stringify(j).slice(0, 200));
      if (r.status === 400 && thinking && /thinking/i.test(JSON.stringify(j))) continue;   // ask again without the thinking setting
      if (r.status === 404 || (r.status === 400 && /model/i.test(JSON.stringify(j)))) break;   // this model is gone: try the next
      throw last;                                                                      // a key, quota or other problem: the same for every model
    }
  }
  throw last;
}

async function groq(system, text) {
  const r = await DEPS.fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.GROQ_API_KEY }, body: JSON.stringify({ model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile', temperature: 0.3, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: text }] }) });
  const j = await r.json(); if (!r.ok) throw new Error('Groq ' + r.status);
  return JSON.parse(j.choices[0].message.content);
}
