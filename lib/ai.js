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
const MODELS = () => [...new Set([process.env.GEMINI_MODEL, 'gemini-2.5-flash', 'gemini-flash-latest', 'gemini-flash-lite-latest'].filter(Boolean).map(m => String(m).trim()))];
const BUSY = st => st === 429 || st === 500 || st === 503 || st === 504;
async function gemini(system, text, files) {
  let last;
  for (const model of MODELS()) {
    let thinking = true;
    for (let tries = 0; tries < 4; tries++) {
      const body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text }].concat(files.map(f => ({ inline_data: { mime_type: f.mime, data: f.data } }))) }],
        generationConfig: Object.assign({ responseMimeType: 'application/json', temperature: 0.3 }, thinking ? { thinkingConfig: { thinkingBudget: 0 } } : {})
      };
      let r;
      try { r = await DEPS.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', { signal: AbortSignal.timeout(files.length ? 40e3 : 20e3), method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY }, body: JSON.stringify(body) }); }
      catch (x) { last = new Error('Gemini timed out (' + model + ')'); if (!files.length && process.env.GROQ_API_KEY) throw last; break; }   // too slow: Groq for text, next model for files
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        const out = (((j.candidates || [])[0] || {}).content || {}).parts || [];
        return JSON.parse(out.filter(p => !p.thought).map(p => p.text || '').join('').replace(/^```(json)?|```$/g, '').trim());
      }
      last = new Error('Gemini ' + r.status + ' (' + model + '): ' + JSON.stringify(j).slice(0, 200));
      if (r.status === 400 && thinking && /thinking|invalid argument/i.test(JSON.stringify(j))) { thinking = false; continue; }   // newer models refuse the thinking setting: ask again without it
      if (BUSY(r.status) && !files.length && process.env.GROQ_API_KEY) throw last;                          // busy: text goes straight to Groq
      if (BUSY(r.status) || r.status === 404 || (r.status === 400 && /model/i.test(JSON.stringify(j)))) break; // still busy, or the model is gone: try the next
      throw last;                                                                                              // a key or other problem: the same for every model
    }
  }
  throw last;
}

// Groq retires models too: try the chosen one, then the ones Martha uses
const GROQ_MODELS = () => [...new Set([process.env.GROQ_MODEL, 'openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant'].filter(Boolean).map(m => String(m).trim()))];
async function groq(system, text) {
  let last;
  for (const model of GROQ_MODELS()) {
    for (const json of [true, false]) {
      const body = { model, temperature: 0.3, messages: [{ role: 'system', content: system + (json ? '' : '\nAnswer with the JSON object only.') }, { role: 'user', content: text }] };
      if (json) body.response_format = { type: 'json_object' };
      const r = await DEPS.fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.GROQ_API_KEY }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({})), why = JSON.stringify(j).slice(0, 200);
      if (r.ok) { const c = String(((j.choices || [])[0] || {}).message?.content || ''); return JSON.parse(c.slice(c.indexOf('{'), c.lastIndexOf('}') + 1)); }
      last = new Error('Groq ' + r.status + ' (' + model + '): ' + why);
      if (r.status === 400 && json && /json|response_format/i.test(why)) continue;                    // try without JSON mode
      if (r.status === 404 || r.status === 429 || r.status >= 500 || /model/i.test(why)) break;        // gone or busy: next model
      throw last;
    }
  }
  throw last;
}
