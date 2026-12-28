// Gemini: a retired model or a turned-down setting falls through to one that works. Run: npm test
import { DEPS } from '../lib/deps.js';
import { ask } from '../lib/ai.js';
let n = 0, fails = 0; const check = (name, ok, got) => { n++; if (ok) console.log('ok  ', name); else { fails++; console.log('FAIL', name, '->', JSON.stringify(got).slice(0, 300)); } };
process.env.GEMINI_API_KEY = 'g'; delete process.env.GROQ_API_KEY;
const good = { candidates: [{ content: { parts: [{ text: '{"ok":1}' }] } }] };
let CALLS = [], rule;
DEPS.fetch = async (url, o) => { const model = decodeURIComponent(url.split('/models/')[1].split(':')[0]), b = JSON.parse(o.body); CALLS.push({ model, thinking: !!b.generationConfig.thinkingConfig }); const [st, j] = rule(model, b); return new Response(JSON.stringify(j), { status: st }); };

delete process.env.GEMINI_MODEL; CALLS = [];
rule = m => m === 'gemini-2.5-flash' ? [404, { error: { code: 404, message: 'This model models/gemini-2.5-flash is no longer available to new users.' } }] : [200, good];
check('a retired model falls through to gemini-flash-latest', (await ask('t', { system: 's', input: 'x' })).ok === 1 && CALLS.map(c => c.model).join() === 'gemini-2.5-flash,gemini-flash-latest', CALLS);

process.env.GEMINI_MODEL = 'gemini-flash-latest'; CALLS = [];
rule = (m, b) => b.generationConfig.thinkingConfig ? [400, { error: { code: 400, message: 'Thinking budget is not supported for this model.' } }] : [200, good];
check('a model that turns down the thinking setting is asked again without it', (await ask('t', { system: 's', input: 'x' })).ok === 1 && CALLS.length === 2 && !CALLS[1].thinking, CALLS);

CALLS = []; rule = () => [400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }];
let err = ''; try { await ask('t', { system: 's', input: 'x' }); } catch (x) { err = x.message; }
check('a bad key stops at once, with the reason in the log', CALLS.length === 1 && /API key not valid/.test(err), { CALLS, err });

console.log('\n' + (n - fails) + ' of ' + n + ' passed'); if (fails) process.exit(1);
