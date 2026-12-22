// 원작자가 손으로 넣은 정책(app.js의 policySeed)을 공공 API 속 같은 사업과 짝지어 매일 확인합니다.
// 짝은 data/seed-links.json 에 적어 둡니다 (정책 번호 → 출처와 그 출처의 번호).
// 확인 결과는 data/seed-status.js, data/seed-status.json 에 쓰고, 앱은 이것으로 원작자 정책의 날짜와 상태를 고칩니다.
//
// 실행:    DATA_GO_KR_KEY=인증키 node scripts/check-seeds.mjs   (온통청년, 정부24, 복지로 수집 다음에 실행. 그 목록을 .cache 에서 다시 씀)
// 짝 찾기: SEEDS_FIND=1 를 붙이면 정책마다 후보를 실행 기록에 남기기만 하고 파일은 쓰지 않음
// 시험:    node scripts/check-seeds.mjs --cache 폴더 --today 2026-12-23 --out 폴더   (인터넷 없이, 저장해 둔 목록으로)
//
// 안전 규칙
//  - 오늘 어느 출처의 목록을 못 받았으면 그 출처의 짝은 '확인 못 함'으로 두고 아무것도 바꾸지 않음
//  - 짝이 목록에서 사라져도 하루는 기다렸다가, 다음 날에도 없을 때만 '공고 종료'로 봄 (일시 오류 대비)
//  - 원작자가 적은 마감일이 있는 정책은 날짜를 덮어쓰지 않음. 원작자 정책이 이미 끝났고 API에 새 접수 기간이 있을 때만 새 기간으로 바꿈
//  - 마감일이 없는 정책(상시, 예산 소진 시까지 등)만 API의 '마감'으로 닫음

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseXml, asList } from './xml-lite.mjs';
import { loadCache } from './seed-cache.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NATIONAL = 'https://apis.data.go.kr/B554287/NationalWelfareInformationsV001/';
const LOCAL = 'https://apis.data.go.kr/B554287/LocalGovernmentWelfareInformations/';
const args = process.argv.slice(2);
const opt = n => (args.includes(n) ? args[args.indexOf(n) + 1] : null);
const CACHE_DIR = opt('--cache') ? resolve(opt('--cache')) : null;
const OUT = opt('--out') ? resolve(opt('--out')) : join(ROOT, 'data');
const FIND = process.env.SEEDS_FIND === '1';
const now = new Date();
const today = opt('--today') || new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const dotted = d => d.replace(/-/g, '.');
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const LABEL = { ontong: '온통청년', gov24: '정부24', local: '복지로', national: '복지로' };

// ---------- 원작자 정책 읽기 ----------
export function loadSeeds(appText) {
  const s = appText.indexOf('const policySeed');
  const a = appText.indexOf('[', s);
  let d = 0, i = a;
  for (; i < appText.length; i++) {
    if (appText[i] === '[') d++;
    else if (appText[i] === ']') { d--; if (!d) break; }
  }
  return JSON.parse(appText.slice(a, i + 1));
}

// ---------- 이름 비교 (앱의 ontongKey, ontongSame 과 같은 규칙) ----------
export const nameKey = s => String(s ?? '').replace(/\([^)]*\)|20\d\d년?|[^가-힣A-Za-z0-9]/g, '').replace(/^(대전광역시|대전시|대전)/, '')
  .replace(/^(동구|중구|서구|유성구|대덕구)/, '').replace(/노인|어르신|무료/g, '').replace(/(지원사업|사업|지원|운영|프로그램|지급|서비스|안내)+$/, '');
export function similar(a, b) {
  if (a.length < 2 || b.length < 2) return 0;
  if (a === b) return 1;
  const g = s => new Set([...s].slice(1).map((c, i) => s[i] + c)), x = g(a), y = g(b);
  let n = 0;
  for (const v of x) if (y.has(v)) n++;
  return 2 * n / (x.size + y.size);
}

// ---------- 날짜 읽기 ----------
const pad = n => String(n).padStart(2, '0');
const ymd8 = v => { const m = String(v ?? '').match(/(\d{4})(\d{2})(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };
const valid = d => d && !Number.isNaN(Date.parse(d + 'T00:00:00Z'));
// '2026.8.11~9.10', '2026. 10. 22.(목) ~ 백신 소진시까지', '2025.10.24~2025.11.7' 같은 글에서 기간 찾기
export function periodFromText(t) {
  const s = String(t ?? '');
  const full = /(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/g;
  const ms = [...s.matchAll(full)];
  if (!ms.length) return { start: null, end: null };
  const d0 = `${ms[0][1]}-${pad(ms[0][2])}-${pad(ms[0][3])}`;
  let end = null;
  if (ms[1]) end = `${ms[1][1]}-${pad(ms[1][2])}-${pad(ms[1][3])}`;
  else {
    const rest = s.slice(ms[0].index + ms[0][0].length);
    const m = rest.match(/^[^~∼〜]*[~∼〜]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);
    if (m) end = `${ms[0][1]}-${pad(m[1])}-${pad(m[2])}`;
  }
  return { start: valid(d0) ? d0 : null, end: valid(end) ? end : null };
}

// ---------- 출처별 목록을 같은 모양으로 ----------
export function refsOf(src, rows) {
  const out = new Map();
  for (const r of rows || []) {
    let ref = null;
    if (src === 'ontong') {
      const id = String(r.plcyNo ?? '').trim();
      if (!id) continue;
      const [a, b] = String(r.aplyYmd ?? '').split('~').map(ymd8);
      const code = String(r.aplyPrdSeCd ?? '');
      ref = { src, id, name: r.plcyNm, agency: [r.rgtrHghrkInstCdNm, r.rgtrUpInstCdNm, r.sprvsnInstCdNm].filter(Boolean).join(' '), scope: r.scope || '',
        url: 'https://www.youthcenter.go.kr/youthPolicy/ythPlcyTotalSearch/ythPlcyDetail/' + id, lastMod: String(r.lastMdfcnDt ?? '').slice(0, 10),
        start: code === '0057001' ? a : null, end: code === '0057001' ? b : null,
        kind: code === '0057002' ? 'always' : code === '0057003' ? 'closed' : code === '0057001' ? 'period' : 'unknown',
        periodText: code === '0057002' ? '상시' : code === '0057003' ? '마감' : (a && b ? `${dotted(a)}~${dotted(b)}` : '') };
    } else if (src === 'gov24') {
      const id = String(r.서비스ID ?? '').trim();
      if (!id) continue;
      const t = String(r.신청기한 ?? '').trim(), p = periodFromText(t);
      ref = { src, id, name: r.서비스명, agency: [r.소관기관명, r.부서명].filter(Boolean).join(' '), url: r.상세조회URL || '', lastMod: ymd8(r.수정일시) || '',
        start: p.start, end: p.end, kind: p.end ? 'period' : p.start ? 'from' : /상시/.test(t) ? 'always' : 'text', periodText: t };
    } else {
      const id = String(r.servId ?? '').trim();
      if (!id) continue;
      ref = { src, id, name: r.servNm, agency: [r.ctpvNm, r.sggNm, r.bizChrDeptNm, r.jurMnofNm, r.jurOrgNm].filter(Boolean).join(' '), url: r.servDtlLink || '',
        lastMod: ymd8(r.lastModYmd) || ymd8(r.svcfrstRegTs) || '', start: null, end: null, kind: 'unknown', periodText: r.sprtCycNm || '' };
    }
    out.set(ref.id, ref);
  }
  return out;
}

// ---------- 복지로 (XML) ----------
function keyFromEnv() {
  let k = (process.env.DATA_GO_KR_KEY || '').trim();
  if (/%[0-9A-Fa-f]{2}/.test(k)) { try { k = decodeURIComponent(k); } catch { /* 그대로 */ } }
  return k;
}
const hide = (msg, key) => { let s = String(msg); for (const v of [key, encodeURIComponent(key)]) if (v) s = s.split(v).join('***'); return s; };
async function callXml(key, base, op, params) {
  const u = new URL(base + op);
  u.search = new URLSearchParams({ ...params, serviceKey: key }).toString();
  let last = '';
  for (const wait of [5000, 20000, 0]) {
    try {
      const res = await fetch(u, { headers: { Accept: 'application/xml' } });
      const body = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status} ${body.slice(0, 150)}`);
      const doc = parseXml(body);
      const gw = doc.OpenAPI_ServiceResponse?.cmmMsgHeader;
      if (gw) throw new Error(`공공데이터포털 오류 ${gw.returnReasonCode || ''} ${gw.returnAuthMsg || gw.errMsg || ''}`.trim());
      const top = Object.values(doc).find(v => v && typeof v === 'object');
      if (!top) throw new Error('응답 형식이 예상과 달라요: ' + body.slice(0, 150));
      if (top.resultCode && !/^0+$/.test(String(top.resultCode))) throw new Error(`결과 코드 ${top.resultCode} ${top.resultMessage || ''}`.trim());
      return top;
    } catch (e) {
      const cause = e?.cause ? ` (원인: ${[e.cause.code, e.cause.message].filter(Boolean).join(' ')})` : '';
      last = hide((e.message || e) + cause, key);
      if (/SERVICE_KEY|등록되지|LIMITED_NUMBER|ACCESS_DENIED/.test(last)) break;
      if (wait) await sleep(wait);
    }
  }
  throw new Error(`${op} 호출 실패: ${last}`);
}
async function nationalList(key) {
  const rows = [];
  let total = Infinity;
  for (let page = 1; page <= 5 && rows.length < total; page++) {
    const d = await callXml(key, NATIONAL, 'NationalWelfarelistV001', { callTp: 'L', pageNo: String(page), numOfRows: '500', srchKeyCode: '003' });
    total = Number(d.totalCount ?? 0);
    const list = asList(d.servList);
    rows.push(...list);
    console.log(`중앙부처 복지서비스 목록 ${page}쪽: ${list.length}건 (전체 ${total}건)`);
    if (!list.length) break;
  }
  if (rows.length < total) throw new Error(`전체 ${total}건 중 ${rows.length}건만 받았어요`);
  return rows;
}

// ---------- 짝 하나 확인 ----------
// 결과: { state: 'present' | 'missing' | 'unknown', ref }
function lookup(link, lists) {
  const list = lists[link.src];
  if (!list) return { state: 'unknown' };
  const ref = list.get(String(link.id));
  return ref ? { state: 'present', ref } : { state: 'missing' };
}

const seedClosed = (p, day) => Boolean((p.deadline && p.deadline < day) || /종료|마감/.test(p.status || ''));
const short = (a, b) => (a && b && a.slice(0, 4) === b.slice(0, 4) ? `${dotted(a)}~${dotted(b).slice(5)}` : [a && dotted(a), b && dotted(b)].filter(Boolean).join('~'));

// 원작자 정책 하나에 대한 오늘의 판단. 앱은 patch 의 값으로 원작자 정책을 고치고 note 를 상세 화면 안내 앞에 붙임
export function decide(seed, links, lists, prev, day) {
  const checks = links.map(l => ({ link: l, ...lookup(l, lists) }));
  const present = checks.filter(c => c.state === 'present');
  const known = checks.filter(c => c.state !== 'unknown');
  // 앱 안의 연동 정책 번호: 온통청년 ontong-, 정부24 gov24-, 복지로 지자체 bokjiro-, 복지로 중앙부처 national-
  const out = { links: links.map(l => (l.src === 'local' ? 'bokjiro' : l.src) + '-' + l.id), checkedOn: dotted(day) };
  // 짝을 하나도 못 찾았는데 오늘 못 받은 목록이 있으면 판단하지 않음
  if (!present.length && known.length < checks.length) return { ...out, result: 'unknown', note: '', goneSince: prev?.goneSince || null };
  // 짝이 모두 목록에서 사라짐: 전날에도 없었으면 공고 종료
  if (!present.length) {
    const goneSince = prev?.goneSince && prev.goneSince < day ? prev.goneSince : prev?.goneSince || day;
    const confirmed = goneSince < day;
    const label = LABEL[known[0].link.src];
    if (!confirmed) return { ...out, result: 'missing', goneSince, note: '' };
    return { ...out, result: 'gone', goneSince, note: `${label} 목록에서 내려감 (${dotted(goneSince)}부터, 자동 확인).`,
      patch: seedClosed(seed, day) ? undefined : { status: '공고 종료' } };
  }
  // 기간이 적힌 짝을 먼저 봄 (온통청년, 정부24 순)
  const order = { ontong: 0, gov24: 1, national: 2, local: 3 };
  const best = present.map(c => c.ref).sort((a, b) => (a.end ? 0 : 1) - (b.end ? 0 : 1) || order[a.src] - order[b.src])[0];
  const label = LABEL[best.src];
  const pt = String(best.periodText || '').replace(/\s+/g, ' ').trim();
  // 원작자가 적은 마감일과 API 기간이 다르면 (다른 기수의 기간일 수 있음) 헷갈리지 않게 기간은 적지 않음
  const conflict = Boolean(seed.deadline && best.end && best.end !== seed.deadline);
  const note = `${label} 자동 확인 ${dotted(day)}, ${pt && !conflict ? '신청 기간: ' + (pt.length > 60 ? pt.slice(0, 59) + '…' : pt) : '공고 게시 중'}.`;
  const res = { ...out, result: 'present', source: best.src, sourceId: best.id, sourceUrl: best.url, lastMod: best.lastMod, goneSince: null, note };
  const closedNow = seedClosed(seed, day);
  // 1) 원작자 정책은 끝났는데 API에 앞으로의 새 접수 기간이 있음: 새 기간으로 바꿈
  //    (연도가 이름에 붙은 정책처럼 새 기간으로 바꾸면 안 되는 것은 짝 목록에 renew: false 로 적음)
  const noRenew = links.some(l => l.renew === false);
  if (!noRenew && closedNow && best.start && best.end && best.end >= day && (!seed.deadline || best.start > seed.deadline)) {
    return { ...res, result: 'renewed', patch: { start: best.start, deadline: best.end, period: `${short(best.start, best.end)} (${label} 자동 확인)`, status: '' },
      note: `${label} 자동 확인 ${dotted(day)}, 새 접수 기간 반영.` };
  }
  // 2) 마감일이 없는 정책: API가 마감이라고 하면 닫고, 앞으로의 접수 기간이 있으면 날짜를 넣음
  //    닫는 것은 오늘 모든 목록을 받았고, 목록에 있는 짝이 모두 마감을 가리킬 때만 (복지로처럼 기간이 없는 짝이 남아 있으면 닫지 않음)
  if (!seed.deadline && !closedNow) {
    const ended = r => r.kind === 'closed' || Boolean(r.end && r.end < day);
    if (known.length === checks.length && present.every(c => ended(c.ref))) return { ...res, result: 'closed', patch: { status: '접수 마감' } };
    if (best.start && best.end && best.end >= day)
      return { ...res, result: 'dated', patch: { start: best.start, deadline: best.end, period: `${short(best.start, best.end)} (${label} 자동 확인)${seed.period ? ', ' + seed.period : ''}`,
        // '일정 확인'처럼 날짜를 몰라서 붙인 상태 글은 날짜가 생기면 지워서 마감까지 남은 날(D-n)이 보이게 함
        ...(/^(일정 확인|접수 일정 확인|모집 일정 확인|일정 문의)$/.test(String(seed.status || '').trim()) ? { status: '' } : {}) } };
  }
  return res;
}

async function main() {
  const seeds = loadSeeds(readFileSync(join(ROOT, 'app.js'), 'utf8'));
  const fromCache = n => (CACHE_DIR ? (existsSync(join(CACHE_DIR, n)) ? JSON.parse(readFileSync(join(CACHE_DIR, n), 'utf8')).rows : null) : loadCache(n));
  const raw = { ontong: fromCache('ontong.json'), gov24: fromCache('gov24.json'), local: fromCache('bokjiro-local.json'), national: fromCache('bokjiro-national.json') };
  const key = keyFromEnv();
  // 중앙부처 목록은 보통 중앙부처 수집(collect-national.mjs)이 남긴 것을 씀. 없을 때만 직접 받음 (하루 호출 한도 때문)
  if (!CACHE_DIR && key && !raw.national) {
    try { raw.national = await nationalList(key); }
    catch (e) { console.warn(`중앙부처 복지서비스 목록을 받지 못해 오늘은 그 짝을 확인하지 않아요: ${String(e.message || e).slice(0, 160)}`); }
  }
  const lists = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v ? refsOf(k, v) : null]));
  console.log('받은 목록: ' + Object.entries(lists).map(([k, v]) => `${k} ${v ? v.size + '건' : '없음'}`).join(', '));

  if (FIND) {
    if (raw.national?.[0]) console.log('SEEDKEYS\tnational\t' + Object.keys(raw.national[0]).join(','));
    for (const s of seeds) {
      const k = nameKey(s.name), words = s.name.replace(/\([^)]*\)/g, ' ').split(/[^가-힣A-Za-z0-9]+/).filter(w => w.length >= 2 && !/^(대전|대전시|대전광역시|지원|사업|지원사업|청년|어르신|서비스|이상|만|무료|정부|안내|건강보험|유성구|국가)$/.test(w));
      for (const [src, list] of Object.entries(lists)) {
        if (!list) continue;
        const scored = [];
        for (const r of list.values()) {
          const rk = nameKey(r.name);
          let sc = similar(k, rk);
          if (k.length >= 3 && rk.length >= 3 && (rk.includes(k) || k.includes(rk))) sc = Math.max(sc, 0.75);
          const hit = words.filter(w => String(r.name).includes(w)).length;
          if (words.length) sc = Math.max(sc, 0.4 + 0.5 * hit / words.length - (hit ? 0 : 1));
          if (sc >= 0.5) scored.push([sc, r]);
        }
        scored.sort((a, b) => b[0] - a[0]);
        for (const [sc, r] of scored.slice(0, 4))
          console.log(['SEEDFIND', s.id, s.name, src, sc.toFixed(2), r.id, r.name, r.agency, r.scope || '', r.periodText, r.lastMod].map(v => String(v ?? '').replace(/[\t\n]+/g, ' ')).join('\t'));
      }
    }
    return;
  }

  const linksPath = join(ROOT, 'data', 'seed-links.json');
  const links = existsSync(linksPath) ? JSON.parse(readFileSync(linksPath, 'utf8')).links || {} : {};
  const prevPath = join(OUT, 'seed-status.json');
  const prev = existsSync(prevPath) ? JSON.parse(readFileSync(prevPath, 'utf8')).items || {} : {};
  const items = {};
  const count = {};
  for (const s of seeds) {
    const ls = (links[s.id] || []).filter(l => l && LABEL[l.src] && l.id);
    if (!ls.length) continue;
    const r = decide(s, ls, lists, prev[s.id], today);
    items[s.id] = r;
    count[r.result] = (count[r.result] || 0) + 1;
    if (r.result !== 'present' && r.result !== 'unknown') console.log(`  - ${s.name}: ${r.result} ${r.patch ? JSON.stringify(r.patch) : ''}`);
  }
  const payload = { updatedAt: now.toISOString(), updatedOn: dotted(today), counts: count, items };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'seed-status.json'), JSON.stringify(payload, null, 1) + '\n');
  writeFileSync(join(OUT, 'seed-status.js'), '/* 자동으로 만든 파일입니다. 직접 고치지 마세요. scripts/check-seeds.mjs 가 매일 새로 만듭니다. */\nwindow.DAEJEONFIT_SEEDCHECK=' + JSON.stringify(payload) + ';\n');
  console.log(`원작자 정책 ${Object.keys(items).length}개를 확인했어요: ` + Object.entries(count).map(([k, v]) => `${k} ${v}`).join(', '));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => { console.error(String(e.message || e)); process.exit(1); });
