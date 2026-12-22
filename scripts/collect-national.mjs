// 복지로 중앙부처 복지서비스(한국사회보장정보원 중앙부처복지서비스 API)에서 청년, 어르신 대상 서비스를 골라
// data/national-policies.js, data/national-policies.json 을 만듭니다. GitHub Actions가 매일 실행합니다.
//
// 이 API는 개발계정 하루 호출 한도가 100회라서 호출을 아낍니다.
//  - 전체 목록 1회 (원작자 정책 자동 확인도 이 목록을 같이 씀)
//  - 목록에 생애주기가 없으면 생애주기별 목록 7회
//  - 상세는 data/national-details.json 에 저장해 두고, 처음 보는 서비스와 오래된 것부터 하루 최대 NATIONAL_MAX_DETAIL(기본 60)회만 새로 받음
//    (상세를 아직 못 받은 서비스는 다음 날 받아서 넣음)
//
// 실행: DATA_GO_KR_KEY=인증키 node scripts/collect-national.mjs
// 점검: NATIONAL_DEBUG=1 을 붙이면 응답 모양만 실행 기록에 남기고 정책 파일은 쓰지 않음 (인증키는 남기지 않음)
// 시험: node scripts/collect-national.mjs --from-dir 폴더 --out 폴더   (폴더의 list.json, life.json, details.json 으로, 인터넷 없이)
// 다시 만들기: node scripts/collect-national.mjs --rebuild   (API를 부르지 않고 저장해 둔 목록, 상세로 정책 파일만 새로 만듦. 고르는 규칙을 바꿨을 때)

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseXml, asList } from './xml-lite.mjs';
import { LIFE, lifeNames, pickNational, normalizeNational, notForResidents } from './national-normalize.mjs';
import { names } from './bokjiro-normalize.mjs';
import { saveCache } from './seed-cache.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://apis.data.go.kr/B554287/NationalWelfareInformationsV001/';
const MAX_DETAIL = Math.max(0, Math.min(80, Number(process.env.NATIONAL_MAX_DETAIL || 60)));
const REFRESH_DAYS = 14;   // 상세를 받은 지 이만큼 지나면 다시 받음 (하루 한도 안에서 오래된 것부터)

const args = process.argv.slice(2);
const fromDir = args.includes('--from-dir') ? resolve(args[args.indexOf('--from-dir') + 1]) : null;
const REBUILD = args.includes('--rebuild');
const OUT = args.includes('--out') ? resolve(args[args.indexOf('--out') + 1]) : join(ROOT, 'data');
const DEBUG = process.env.NATIONAL_DEBUG === '1';
const now = new Date();
const kst = args.includes('--today') ? args[args.indexOf('--today') + 1] : new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
// 다시 만들기(--rebuild)는 API를 확인하지 않으므로, 마지막 확인 날짜와 받은 목록 수는 지난번 값을 그대로 씀
const prevPayload = (() => { try { return JSON.parse(readFileSync(join(OUT, 'national-policies.json'), 'utf8')); } catch { return null; } })();
const verifiedOn = args.includes('--rebuild') && prevPayload?.updatedOn ? prevPayload.updatedOn : kst.replace(/-/g, '.');
const today = new Date(kst + 'T00:00:00Z');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let calls = 0;

function keyFromEnv() {
  let k = (process.env.DATA_GO_KR_KEY || '').trim();
  if (/%[0-9A-Fa-f]{2}/.test(k)) { try { k = decodeURIComponent(k); } catch { /* 그대로 씀 */ } }
  return k;
}
function hide(msg, key) {
  let s = String(msg);
  for (const v of [key, encodeURIComponent(key)]) if (v) s = s.split(v).join('***');
  return s;
}

// API 한 번 부르기. 공공데이터포털 오류와 API 결과 코드 오류를 알기 쉬운 말로 바꿈. 호출 한도 오류는 다시 하지 않음
async function call(key, op, params) {
  const u = new URL(BASE + op);
  u.search = new URLSearchParams({ ...params, serviceKey: key }).toString();
  let last = '';
  const waits = [5000, 20000];
  for (let attempt = 1; attempt <= 3; attempt++) {
    calls++;
    try {
      const res = await fetch(u, { headers: { Accept: 'application/xml' } });
      const body = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status} ${body.slice(0, 200)}`);
      const doc = parseXml(body);
      const gw = doc.OpenAPI_ServiceResponse?.cmmMsgHeader;
      if (gw) throw new Error(`공공데이터포털 오류 ${gw.returnReasonCode || ''} ${gw.returnAuthMsg || gw.errMsg || ''}`.trim());
      const top = Object.values(doc).find(v => v && typeof v === 'object');
      if (!top) throw new Error('응답 형식이 예상과 달라요: ' + body.slice(0, 200));
      if (top.resultCode && !/^0+$/.test(String(top.resultCode))) throw new Error(`결과 코드 ${top.resultCode} ${top.resultMessage || ''}`.trim());
      return top;
    } catch (e) {
      const cause = e?.cause ? ` (원인: ${[e.cause.code, e.cause.message].filter(Boolean).join(' ')})` : '';
      last = hide((e.message || e) + cause, key);
      if (/SERVICE_KEY|등록되지|LIMITED_NUMBER|ACCESS_DENIED/.test(last)) break;
      if (attempt < 3) await sleep(waits[attempt - 1]);
    }
  }
  const err = new Error(`${op} 호출 실패: ${last}`);
  err.connect = /fetch failed|ECONN|ETIMEDOUT|UND_ERR_CONNECT|ENOTFOUND|EAI_AGAIN/.test(last);
  err.limit = /LIMITED_NUMBER/.test(last);
  throw err;
}

// 목록 전체 (한 쪽에 500건씩). 다 왔는지 complete 로 알려 줌
async function listAll(key, extra = {}) {
  const rows = [];
  let total = Infinity;
  for (let page = 1; page <= 5 && rows.length < total; page++) {
    const d = await call(key, 'NationalWelfarelistV001', { callTp: 'L', pageNo: String(page), numOfRows: '500', srchKeyCode: '003', ...extra });
    total = Number(d.totalCount ?? 0);
    const list = asList(d.servList);
    rows.push(...list);
    if (!list.length) break;
  }
  rows.total = total;
  rows.complete = rows.length >= total;
  return rows;
}

// 상세에서 남길 것: 담당자 개인 이름 칸(…Pic…)과 결과 코드는 빼고, 긴 글은 잘라서 저장
function trimDetail(d) {
  const out = {};
  for (const [k, v] of Object.entries(d || {})) {
    if (/pic/i.test(k) || /^result(Code|Message)$/.test(k)) continue;
    if (typeof v === 'string') out[k] = v.length > 4000 ? v.slice(0, 4000) : v;
    else if (Array.isArray(v) || (v && typeof v === 'object')) out[k] = asList(v).slice(0, 20).map(x => (x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([kk]) => !/pic/i.test(kk)).map(([kk, vv]) => [kk, typeof vv === 'string' ? vv.slice(0, 1000) : vv])) : x));
  }
  return out;
}
// 목록에서 남길 것 (다시 만들기용)
const ROW_KEYS = ['servId', 'servNm', 'servDgst', 'servDtlLink', 'jurMnofNm', 'jurOrgNm', 'lifeArray', 'trgterIndvdlArray', 'intrsThemaArray', 'onapPsbltYn', 'sprtCycNm', 'srvPvsnNm', 'rprsCtadr', 'svcfrstRegTs'];
const trimRow = r => Object.fromEntries(ROW_KEYS.filter(k => r?.[k] != null && typeof r[k] !== 'object').map(k => [k, String(r[k]).slice(0, 1000)]));
const short = v => (typeof v === 'string' ? (v.length > 300 ? v.slice(0, 300) + '…' : v) : Array.isArray(v) ? v.slice(0, 3).map(short) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, short(x)])) : v);
const daysSince = d => (today - new Date(String(d) + 'T00:00:00Z')) / 86400000;

async function main() {
  const key = keyFromEnv();
  const detailsPath = join(OUT, 'national-details.json');
  let rows, lifeMap = null;
  const cache = (() => { try { return existsSync(detailsPath) ? JSON.parse(readFileSync(detailsPath, 'utf8')).items || {} : {}; } catch { return {}; } })();

  if (REBUILD) {
    rows = Object.values(cache).map(c => c.row).filter(r => r && r.servId); rows.complete = true;
    console.log(`저장해 둔 목록 ${rows.length}건으로 다시 만들어요 (API 호출 없음).`);
  } else if (fromDir) {
    const read = f => (existsSync(join(fromDir, f)) ? JSON.parse(readFileSync(join(fromDir, f), 'utf8')) : null);
    rows = asList(read('list.json')); rows.complete = true;
    const life = read('life.json');
    if (life) lifeMap = new Map(Object.entries(life).map(([id, v]) => [id, lifeNames(v)]));
    for (const [id, d] of Object.entries(read('details.json') || {})) if (!cache[id]) cache[id] = { fetchedOn: kst, detail: trimDetail(d) };
  } else {
    if (!key) { console.log('DATA_GO_KR_KEY 가 없어서 중앙부처 복지서비스 수집은 건너뛰어요. 기존 데이터는 그대로 둡니다.'); return; }
    rows = await listAll(key);
    console.log(`중앙부처 복지서비스 목록: ${rows.length}건 (전체 ${rows.total}건)`);
    if (rows.complete) saveCache('bokjiro-national.json', rows);   // 원작자 정책 자동 확인이 같은 목록을 씀
  }
  if (!rows.length) { console.error('중앙부처 복지서비스를 하나도 받지 못했어요. 기존 데이터는 그대로 둡니다.'); process.exit(2); }
  const byId = new Map(rows.map(r => [String(r.servId), r]));

  // 점검 모드: 목록 항목 이름, 생애주기 코드가 맞는지, 상세 3건의 모양을 남기고 끝냄
  if (DEBUG && !fromDir) {
    const keys = {};
    for (const r of rows) for (const k of Object.keys(r)) keys[k] = (keys[k] || 0) + 1;
    console.log('NATKEYS\t' + JSON.stringify(keys));
    console.log('NATROW\t' + JSON.stringify(short(rows[0])));
    console.log('NATROW\t' + JSON.stringify(short(rows.find(r => /노인|어르신/.test(r.servNm)) || rows[1])));
    if (!rows.some(r => r.lifeArray)) {
      for (const code of ['004', '006']) {
        const part = await listAll(key, { lifeArray: code });
        console.log(`NATLIFE\t${code} ${LIFE[code]}\t${part.length}건 (전체 ${part.total})\t` + part.slice(0, 12).map(r => r.servNm).join(' / '));
      }
    }
    const samples = [rows.find(r => /기초연금|노인|어르신/.test(r.servNm)), rows.find(r => /청년/.test(r.servNm)), rows[0]].filter(Boolean);
    for (const r of samples.slice(0, 3)) {
      const d = await call(key, 'NationalWelfaredetailedV001', { callTp: 'D', servId: String(r.servId) });
      console.log('NATDETAIL\t' + JSON.stringify(short(d)));
      await sleep(300);
    }
    console.log(`점검 모드라서 정책 파일은 쓰지 않았어요. API 호출 ${calls}회.`);
    return;
  }

  // 생애주기: 목록에 있으면 그대로, 없으면 생애주기별 목록 7회로 알아냄
  if (!lifeMap) {
    if (rows.some(r => r.lifeArray)) lifeMap = new Map(rows.map(r => [String(r.servId), lifeNames(r.lifeArray)]));
    else {
      lifeMap = new Map();
      for (const [code, nm] of Object.entries(LIFE)) {
        const part = await listAll(key, { lifeArray: code });
        if (!part.complete) throw new Error(`생애주기(${nm}) 목록이 다 오지 않았어요. 기존 데이터는 그대로 둡니다.`);
        if (part.length >= rows.length && rows.length > 50) throw new Error(`생애주기(${nm})로 골라도 전체 목록이 와서, 생애주기 코드가 맞지 않는 것 같아요. 기존 데이터는 그대로 둡니다.`);
        for (const r of part) { const id = String(r.servId); if (!lifeMap.has(id)) lifeMap.set(id, []); lifeMap.get(id).push(nm); }
        await sleep(200);
      }
    }
  }
  const stageCount = {};
  for (const r of rows) for (const l of (lifeMap.get(String(r.servId)) || ['(없음)'])) stageCount[l] = (stageCount[l] || 0) + 1;
  console.log('생애주기: ' + Object.entries(stageCount).map(([k, v]) => `${k} ${v}`).join(', '));

  const pickedAll = rows.map(r => {
    const id = String(r.servId), life = lifeMap.get(id) || [];
    return { id, r, life, aud: pickNational(r, life, names(r.trgterIndvdlArray)) };
  }).filter(x => x.aud && /^[0-9A-Za-z_-]{4,60}$/.test(x.id));
  console.log(`그중 청년 ${pickedAll.filter(x => x.aud === '청년').length}건, 어르신 ${pickedAll.filter(x => x.aud === '어르신').length}건을 골랐어요.`);
  if (!fromDir && rows.length >= 100 && !pickedAll.length) {
    console.error('청년, 어르신 서비스가 0건이에요. 응답 형식이 바뀌었는지 확인해 주세요. 기존 데이터는 그대로 둡니다.');
    process.exit(2);
  }

  // 상세 받기: 처음 보는 서비스 먼저, 그다음 오래된 것. 하루 한도를 넘지 않게 MAX_DETAIL 회까지
  if (!fromDir && !REBUILD) {
    const fresh = pickedAll.filter(x => !cache[x.id]);
    const stale = pickedAll.filter(x => cache[x.id] && daysSince(cache[x.id].fetchedOn) >= REFRESH_DAYS).sort((a, b) => String(cache[a.id].fetchedOn).localeCompare(String(cache[b.id].fetchedOn)));
    let got = 0, failed = 0;
    for (const x of [...fresh, ...stale]) {
      if (got + failed >= MAX_DETAIL) break;
      try {
        const d = await call(key, 'NationalWelfaredetailedV001', { callTp: 'D', servId: x.id });
        cache[x.id] = { fetchedOn: kst, detail: trimDetail(d) };
        got++;
      } catch (e) {
        failed++;
        if (e.limit) { console.log('::warning::중앙부처 복지서비스 하루 호출 한도에 닿아서 나머지 상세는 다음 수집 때 받아요.'); break; }
        if (e.connect) { console.log('::warning::복지로 서버에 연결하지 못해 나머지 상세는 다음 수집 때 받아요.'); break; }
        console.warn(`상세를 못 받았어요: ${x.id} (${String(e.message || e).slice(0, 120)})`);
      }
      await sleep(200);
    }
    console.log(`상세: 새로 ${got}건 받음, 실패 ${failed}건 (처음 보는 서비스 ${fresh.length}건, 다시 받을 때가 된 서비스 ${stale.length}건)`);
  }

  // 변환: 상세가 있는 서비스만 넣음. 상세의 가구 상황에 보훈 대상만 있으면 빼고,
  // 기관, 사업주, 단체를 지원하는 사업이나 섬, 벽지 주민만 받는 사업도 뺌 (대전 시민이 신청하는 정책이 아님)
  const policies = [], skipped = {};
  let waiting = 0, broken = 0;
  for (const x of pickedAll) {
    const c = cache[x.id];
    if (!c) { waiting++; continue; }
    c.row = trimRow(x.r);
    if (!pickNational(x.r, x.life, names(c.detail?.trgterIndvdlArray ?? x.r.trgterIndvdlArray))) { skipped['보훈 대상'] = (skipped['보훈 대상'] || 0) + 1; continue; }
    const why = notForResidents(c.detail);
    if (why) { skipped[why] = (skipped[why] || 0) + 1; continue; }
    const p = normalizeNational(x.r, { detail: c.detail, aud: x.aud, life: x.life, today, verifiedOn });
    if (!p) { broken++; continue; }
    policies.push(p);
  }
  policies.sort((a, b) => a.aud.localeCompare(b.aud, 'ko') || a.name.localeCompare(b.name, 'ko'));

  // 저장된 상세는 지금 고른 서비스 것만 남김
  const keepIds = new Set(pickedAll.map(x => x.id));
  const items = Object.fromEntries(Object.entries(cache).filter(([id]) => keepIds.has(id)).sort(([a], [b]) => a.localeCompare(b)));
  const keepOld = REBUILD && prevPayload;
  const payload = { updatedAt: keepOld ? prevPayload.updatedAt : now.toISOString(), updatedOn: verifiedOn, source: '복지로 중앙부처 복지서비스', fetched: keepOld ? prevPayload.fetched : rows.length, picked: pickedAll.length, waiting, skipped, count: policies.length, policies };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'national-policies.json'), JSON.stringify(payload, null, 1) + '\n');
  writeFileSync(join(OUT, 'national-policies.js'),
    '/* 자동으로 만든 파일입니다. 직접 고치지 마세요. scripts/collect-national.mjs 가 매일 새로 만듭니다. */\n' +
    'window.DAEJEONFIT_NATIONAL=' + JSON.stringify(payload) + ';\n');
  if (!REBUILD) writeFileSync(detailsPath, JSON.stringify({ 설명: '중앙부처 복지서비스 상세 응답을 저장해 둔 것입니다. 하루 호출 한도 때문에 scripts/collect-national.mjs 가 다시 쓰고, 오래된 것부터 새로 받습니다.', updatedAt: now.toISOString(), items }, null, 1) + '\n');
  const skipText = Object.entries(skipped).map(([k, v]) => `${k} ${v}건`).join(', ');
  console.log(`중앙부처 복지서비스 ${rows.length}건 중 ${pickedAll.length}건을 골라 ${policies.length}건을 저장했어요. (뺀 것: ${skipText || '없음'}, 상세를 기다리는 서비스 ${waiting}건, 형식 오류 ${broken}건, API 호출 ${calls}회)`);
  for (const p of policies.slice(0, 30)) console.log(`  - [${p.aud}] ${p.name} | ${p.type} | ${p.period}`);
}

main().catch(e => {
  const msg = hide(e.message || e, keyFromEnv());
  if (e && (e.connect || e.limit)) { console.log(`::warning::중앙부처 복지서비스를 받지 못했어요. 기존 데이터는 그대로 두고 다음 수집 때 다시 시도해요. (${msg.slice(0, 160)})`); process.exit(0); }
  console.error(msg); process.exit(1);
});
