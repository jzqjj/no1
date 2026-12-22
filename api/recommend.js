// AI 정책 추천 (Vercel 서버 함수): 이용자가 말하거나 쓴 한 문장과 앱의 정책 목록(번호, 이름, 대상, 조건 요약)을
// Google Gemini(무료 등급)에 보내, 목록 안에서만 최대 5개를 골라 이유와 함께 돌려줍니다.
//
// - 인증키는 Vercel 프로젝트 Settings > Environment Variables 의 GEMINI_API_KEY 에만 둡니다. 앱 파일에는 넣지 않습니다.
// - 키가 없거나 AI가 응답하지 않으면 앱은 지금처럼 기기 안 검색 결과만 보여 줍니다.
// - 무료 등급은 구글이 입력 내용을 서비스 개선에 쓰고 사람이 검토할 수 있어서, 전화번호, 주민등록번호, 이메일은 보내기 전에 지웁니다.
// - 같은 사이트에서 온 요청만 받고, 한 사람(IP)당 1분에 5번까지만 받습니다 (무료 한도 보호).
// 모델을 바꾸려면 GEMINI_MODEL 환경 변수에 쉼표로 적습니다 (앞의 것이 안 되면 다음 것을 씀).

const DEFAULT_MODELS = 'gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-2.5-flash-lite';
const API = 'https://generativelanguage.googleapis.com/v1beta/models/';
const PER_IP_PER_MIN = 5, ALL_PER_MIN = 40, TIMEOUT_MS = 8500;
const ID = /^[a-z0-9]{2,20}-[0-9A-Za-z_-]{1,60}$/;

const hits = new Map();
let allHits = [];
function allowed(ip, now = Date.now()) {
  allHits = allHits.filter(t => now - t < 60000);
  const mine = (hits.get(ip) || []).filter(t => now - t < 60000);
  if (mine.length >= PER_IP_PER_MIN || allHits.length >= ALL_PER_MIN) return false;
  mine.push(now); allHits.push(now); hits.set(ip, mine);
  if (hits.size > 5000) hits.clear();
  return true;
}

// 보내기 전에 지우는 개인정보 모양
function redact(s) {
  return String(s)
    .replace(/\d{6}\s*-?\s*[1-8]\d{6}/g, '[지움]')                       // 주민등록번호
    .replace(/(?:\+?82[-\s]?)?0\d{1,2}[-\s.]?\d{3,4}[-\s.]?\d{4}/g, '[지움]') // 전화번호
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[지움]');                      // 이메일
}
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

function cleanCandidates(list) {
  if (!Array.isArray(list)) return [];
  const out = [], seen = new Set();
  for (const c of list.slice(0, 120)) {
    if (!c || typeof c !== 'object' || !ID.test(String(c.id)) || seen.has(String(c.id))) continue;
    const name = clip(c.name, 80);
    if (!name) continue;
    seen.add(String(c.id));
    const age = n => (Number.isInteger(n) && n > 0 && n < 120 ? n : null);
    out.push({ id: String(c.id), name, aud: ['청년', '어르신'].includes(c.aud) ? c.aud : '', type: clip(c.type, 10),
      amount: clip(c.amount, 60), condition: clip(c.condition, 140), min: age(c.min), max: age(c.max) });
  }
  return out;
}

const SYSTEM = [
  '너는 대전 청년, 어르신 정책 안내 도우미야.',
  '이용자의 상황 문장과 정책 목록(JSON)을 받으면, 목록 안의 정책 중에서만 이 사람에게 맞을 가능성이 높은 것을 많아야 5개 골라.',
  '목록에 없는 정책을 만들거나 금액, 날짜, 자격을 지어내지 마. 맞는 것이 없으면 picks를 빈 배열로 둬.',
  '나이 조건(min, max)과 대상(청년, 어르신)이 문장과 맞지 않으면 고르지 마.',
  'reason은 이 사람에게 맞는 이유를 50자 안의 한 문장으로, 확실하지 않은 자격은 "확인 필요"라고 적어.',
  'summary는 이용자 상황을 40자 안으로 요약해. 이름, 연락처 같은 개인정보는 다시 적지 마.',
  '의료, 법률 판단이나 진단은 하지 마. 가운뎃점(·) 대신 쉼표를 써.',
  '반드시 {"summary": "...", "picks": [{"id": "목록의 id", "reason": "..."}]} 모양의 JSON만 답해.'
].join('\n');

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING' },
    picks: { type: 'ARRAY', items: { type: 'OBJECT', properties: { id: { type: 'STRING' }, reason: { type: 'STRING' } }, required: ['id', 'reason'] } }
  },
  required: ['picks']
};

function parseAnswer(text) {
  const s = String(text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try { return JSON.parse(s); } catch { /* 아래에서 다시 */ }
  const m = s.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch { /* 형식 오류 */ } }
  return null;
}

async function askGemini(key, model, userText, withSchema) {
  const body = {
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [{ role: 'user', parts: [{ text: userText }] }],
    generationConfig: { temperature: 0.2, maxOutputTokens: 2048, responseMimeType: 'application/json', ...(withSchema ? { responseSchema: SCHEMA } : {}) }
  };
  const res = await fetch(API + encodeURIComponent(model) + ':generateContent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error('Gemini ' + res.status);
    err.status = res.status;
    err.detail = String(data?.error?.message || '').slice(0, 200);
    throw err;
  }
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts.filter(p => typeof p.text === 'string' && !p.thought).map(p => p.text).join('');
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  if (typeof req.body === 'string') { try { return Promise.resolve(JSON.parse(req.body)); } catch { return Promise.resolve(null); } }
  return new Promise(resolve => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 200000) { raw = ''; req.destroy?.(); } });
    req.on('end', () => { try { resolve(JSON.parse(raw)); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

async function handler(req, res) {
  const key = String(process.env.GEMINI_API_KEY || '').trim();
  if (req.method === 'GET') return send(res, 200, { ready: Boolean(key) });
  if (req.method !== 'POST') return send(res, 405, { error: '지원하지 않는 요청이에요.' });
  if (!key) return send(res, 503, { error: 'AI 추천이 아직 켜져 있지 않아요.' });

  // 같은 사이트 화면에서 온 요청만 받음
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const origin = String(req.headers.origin || '');
  let originHost = '';
  try { originHost = new URL(origin).host; } catch { originHost = ''; }
  if (!host || originHost !== host) return send(res, 403, { error: '이 사이트에서만 쓸 수 있어요.' });

  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim() || 'unknown';
  if (!allowed(ip)) return send(res, 429, { error: '요청이 많아요. 잠시 뒤에 다시 해 주세요.' });

  const body = await readBody(req);
  const text = redact(clip(body?.text, 200));
  const group = ['청년', '어르신'].includes(body?.group) ? body.group : '';
  const candidates = cleanCandidates(body?.candidates);
  if (text.length < 2 || !candidates.length) return send(res, 400, { error: '문장이나 정책 목록이 비어 있어요.' });

  const userText = `이용자 문장: ${text}\n대상: ${group || '정하지 않음'}\n정책 목록(JSON):\n${JSON.stringify(candidates)}`;
  const models = String(process.env.GEMINI_MODEL || DEFAULT_MODELS).split(',').map(s => s.trim()).filter(Boolean).slice(0, 4);
  let answer = null, last = null;
  for (const model of models) {
    try {
      let out;
      try { out = await askGemini(key, model, userText, true); }
      catch (e) {
        // 응답 형식 지정이 안 되는 모델이면 형식 지정 없이 한 번 더
        if (e.status === 400 && !/model|not found/i.test(e.detail || '')) out = await askGemini(key, model, userText, false);
        else throw e;
      }
      answer = parseAnswer(out);
      if (answer) break;
      last = { status: 502 };
    } catch (e) {
      last = e;
      if (e.status === 429) break;                                   // 무료 한도: 다른 모델도 같은 프로젝트 한도라 그만둠
      if (e.status === 401 || e.status === 403) break;               // 키 문제
      if (e.name === 'TimeoutError' || e.name === 'AbortError') break; // 시간 초과: 기기 안 검색으로
      // 404(모델 없음), 400(모델 이름), 5xx 는 다음 모델로
    }
  }
  if (!answer) {
    const status = last?.status === 429 ? 429 : 502;
    console.error('AI 추천 실패:', last?.status || last?.name || 'unknown');   // 키나 이용자 문장은 남기지 않음
    return send(res, status, { error: status === 429 ? 'AI 무료 사용량을 다 써서 지금은 기기 안 검색만 보여 드려요.' : 'AI가 응답하지 않아 기기 안 검색만 보여 드려요.' });
  }
  const ids = new Set(candidates.map(c => c.id));
  const picks = [], used = new Set();
  for (const p of Array.isArray(answer.picks) ? answer.picks : []) {
    const id = String(p?.id || '');
    if (!ids.has(id) || used.has(id)) continue;
    used.add(id);
    picks.push({ id, reason: clip(String(p.reason || '').replace(/\u00b7/g, ', '), 80) });
    if (picks.length >= 5) break;
  }
  return send(res, 200, { summary: clip(String(answer.summary || '').replace(/\u00b7/g, ', '), 60), picks });
}

module.exports = handler;
module.exports._test = { redact, cleanCandidates, parseAnswer, allowed, reset: () => { hits.clear(); allHits = []; } };
