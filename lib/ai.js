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

async function gemini(system, text, files) {
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text }].concat(files.map(f => ({ inline_data: { mime_type: f.mime, data: f.data } }))) }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.3, thinkingConfig: { thinkingBudget: 0 } }
  };
  const r = await DEPS.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY }, body: JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error('Gemini ' + r.status + ': ' + JSON.stringify(j).slice(0, 200));
  const out = (((j.candidates || [])[0] || {}).content || {}).parts || [];
  return JSON.parse(out.map(p => p.text || '').join('').replace(/^```(json)?|```$/g, '').trim());
}

async function groq(system, text) {
  const r = await DEPS.fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.GROQ_API_KEY }, body: JSON.stringify({ model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile', temperature: 0.3, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: text }] }) });
  const j = await r.json(); if (!r.ok) throw new Error('Groq ' + r.status);
  return JSON.parse(j.choices[0].message.content);
}
