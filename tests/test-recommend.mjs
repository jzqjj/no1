// AI 정책 추천 서버 함수(api/recommend.js) 시험: 저장소 폴더에서 node tests/test-recommend.mjs
// 실제 Gemini는 부르지 않고 응답을 흉내 냅니다.
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const handler = require('../api/recommend.js');
const T = handler._test;
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

const FAKE_KEY = 'TEST-KEY-not-real-123';
function call({ method = 'POST', body, origin = 'https://no-1-ten.vercel.app', host = 'no-1-ten.vercel.app', ip = '1.1.1.1' } = {}) {
  return new Promise(resolve => {
    const headers = { host, 'x-forwarded-for': ip };
    if (origin) headers.origin = origin;
    const req = { method, headers, body };
    const res = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(s) { resolve({ status: this.statusCode, json: JSON.parse(s), raw: s }); } };
    handler(req, res);
  });
}
const cands = [
  { id: 'official-y9', name: '대전 청년 월세 지원사업', aud: '청년', type: '주거', amount: '월 최대 20만 원', condition: '대전 거주 19~39세 무주택', min: 19, max: 39 },
  { id: 'national-WLF00009999', name: '청년월세 지원사업', aud: '청년', type: '주거', amount: '월 최대 20만 원', condition: '19~34세', min: 19, max: 34 },
  { id: 'official-s6', name: '기초연금', aud: '어르신', type: '생활비', amount: '월 최대 34만 원', condition: '65세 이상', min: 65, max: null },
  { id: '<script>', name: '이상한 번호', aud: '청년' }
];
let calls = [];
function mockFetch(responder) {
  calls = [];
  globalThis.fetch = async (url, opt) => { calls.push({ url: String(url), opt }); return responder(String(url), opt, calls.length); };
}
const reply = (status, obj) => ({ ok: status >= 200 && status < 300, status, json: async () => obj });
const geminiText = text => reply(200, { candidates: [{ content: { parts: [{ text }] } }] });
const logs = [];
const origError = console.error;
console.error = (...a) => logs.push(a.join(' '));

// 1. 키가 없으면 꺼져 있음
delete process.env.GEMINI_API_KEY;
let r = await call({ method: 'GET' });
ok(r.status === 200 && r.json.ready === false, '키 없음: ready false');
r = await call({ body: { text: '월세 사는 27살 청년', candidates: cands } });
ok(r.status === 503, '키 없음: 503');

// 2. 키가 있으면 켜짐, 다른 사이트에서 온 요청은 거절
process.env.GEMINI_API_KEY = FAKE_KEY;
r = await call({ method: 'GET' });
ok(r.json.ready === true, '키 있음: ready true');
r = await call({ body: { text: '월세 사는 27살 청년', candidates: cands }, origin: 'https://evil.example.com' });
ok(r.status === 403, '다른 사이트: 403');
r = await call({ body: { text: '월세 사는 27살 청년', candidates: cands }, origin: '' });
ok(r.status === 403, 'Origin 없음: 403');

// 3. 정상: 목록 안의 번호만, 개인정보는 지우고 보냄, 키는 헤더로만
T.reset();
mockFetch(() => geminiText(JSON.stringify({ summary: '서구 사는 27살 월세 청년', picks: [
  { id: 'national-WLF00009999', reason: '19~34세 월세 청년 대상이라 맞아요' },
  { id: 'official-y9', reason: '대전 거주 무주택 청년이면 확인 필요' },
  { id: 'made-up-1', reason: '목록에 없는 정책' },
  { id: 'official-y9', reason: '중복' }
] })));
r = await call({ body: { text: '서구 사는 27살이고 월세 살아요 010-1234-5678 hong@test.kr 900101-1234567', group: '청년', candidates: cands } });
ok(r.status === 200, '정상 응답: ' + r.status);
ok(JSON.stringify(r.json.picks.map(p => p.id)) === '["national-WLF00009999","official-y9"]', '목록 안의 번호만, 중복 없이: ' + JSON.stringify(r.json.picks));
ok(r.json.summary === '서구 사는 27살 월세 청년', '요약');
const sent = JSON.parse(calls[0].opt.body);
const userText = sent.contents[0].parts[0].text;
ok(!/010-1234-5678|hong@test\.kr|900101-1234567/.test(userText) && userText.includes('[지움]'), '개인정보 지움: ' + userText.slice(0, 80));
ok(!userText.includes('<script>') && userText.includes('national-WLF00009999'), '이상한 번호는 목록에서 뺌');
ok(calls[0].opt.headers['x-goog-api-key'] === FAKE_KEY && !calls[0].url.includes(FAKE_KEY), '키는 주소가 아니라 헤더로');
ok(/gemini-3\.5-flash-lite:generateContent$/.test(calls[0].url), '기본 모델: ' + calls[0].url);
ok(!r.raw.includes(FAKE_KEY), '응답에 키 없음');

// 4. 첫 모델이 없으면(404) 다음 모델로
T.reset();
mockFetch((url, opt, i) => (i === 1 ? reply(404, { error: { message: 'models/x is not found' } }) : geminiText('{"picks":[{"id":"official-s6","reason":"65세 이상"}]}')));
r = await call({ body: { text: '70세 어르신 생활비', group: '어르신', candidates: cands } });
ok(r.status === 200 && r.json.picks[0].id === 'official-s6' && /gemini-3\.1-flash-lite/.test(calls[1].url), '404면 다음 모델');

// 5. 응답 형식 지정이 안 되면(400) 형식 지정 없이 다시
T.reset();
mockFetch((url, opt, i) => (i === 1 ? reply(400, { error: { message: 'Invalid JSON payload: responseSchema' } }) : geminiText('```json\n{"picks":[{"id":"official-s6","reason":"맞아요"}]}\n```')));
r = await call({ body: { text: '70세 어르신', candidates: cands } });
ok(r.status === 200 && r.json.picks.length === 1 && !JSON.parse(calls[1].opt.body).generationConfig.responseSchema, '400이면 형식 지정 없이, 코드 울타리도 읽음');

// 6. 무료 한도(429)면 429, 다른 모델은 부르지 않음
T.reset();
mockFetch(() => reply(429, { error: { message: 'RESOURCE_EXHAUSTED' } }));
r = await call({ body: { text: '청년 일자리', candidates: cands } });
ok(r.status === 429 && calls.length === 1 && /무료 사용량/.test(r.json.error), '429: 한도 안내');

// 7. 한 사람이 1분에 6번째 요청하면 429 (Gemini는 부르지 않음)
T.reset();
mockFetch(() => geminiText('{"picks":[]}'));
for (let i = 0; i < 5; i++) await call({ body: { text: '청년 주거 지원', candidates: cands }, ip: '9.9.9.9' });
r = await call({ body: { text: '청년 주거 지원', candidates: cands }, ip: '9.9.9.9' });
ok(r.status === 429 && calls.length === 5, '1분에 5번까지');

// 8. 빈 문장, 빈 목록은 400
T.reset();
r = await call({ body: { text: ' ', candidates: cands } });
ok(r.status === 400, '빈 문장');
r = await call({ body: { text: '청년 월세', candidates: [] } });
ok(r.status === 400, '빈 목록');

// 9. 기록에 키가 남지 않음
ok(!logs.join('\n').includes(FAKE_KEY), '오류 기록에 키 없음');
console.error = origError;
console.log(`AI 정책 추천 서버 함수 시험 ${n}개 통과`);
