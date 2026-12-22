// 복지로 중앙부처 복지서비스(한국사회보장정보원 중앙부처복지서비스 API) 1건을 대전핏 앱의 정책 형식으로 바꿉니다.
// 목록(NationalWelfarelistV001)과 상세(NationalWelfaredetailedV001) 응답을 합쳐서 씁니다.
// 전국 공통 서비스라서 대전 시민도 받을 수 있습니다. 글자 정리 규칙(가운뎃점은 쉼표로 등)은 다른 변환기와 같습니다.

import { tidy, text, blank, cut, lines, url, addFull, allLines } from './ontong-normalize.mjs';
import { amountText, methodText } from './gov24-normalize.mjs';
import { split, won, linkNote, category as themeCategory, CYCLE, VETERAN, names } from './bokjiro-normalize.mjs';
import { asList } from './xml-lite.mjs';

// 생애주기 코드 (목록 조회의 lifeArray)
export const LIFE = { '001': '영유아', '002': '아동', '003': '청소년', '004': '청년', '005': '중장년', '006': '노년', '007': '임신출산' };
// '청년, 중장년'처럼 이름으로 오거나 '004,005'처럼 코드로 와도 이름 목록으로
export const lifeNames = v => names(v).map(x => LIFE[x] || x.replace(/\s+/g, ''));

// 청년, 어르신 중 누구 서비스인지. 둘 다 아니면 null (복지로 지자체 서비스와 같은 규칙)
// 생애주기가 청년(청소년과 함께인 것까지)뿐이거나 노년(중장년과 함께인 것까지)뿐인 서비스만 고름.
// 아동부터 노년까지 모두 붙은 서비스는 누구나 받는 일반 서비스라서 뺌. 보훈 대상만 받는 서비스도 뺌
export function pickNational(r, life = [], households = []) {
  const name = tidy(r?.servNm);
  if (VETERAN.test(name) || households.includes('보훈대상자')) return null;
  const youth = life.includes('청년'), senior = life.includes('노년');
  if (youth && !senior && life.every(l => ['청소년', '청년'].includes(l))) return '청년';
  if (senior && !youth && life.every(l => ['중장년', '노년'].includes(l))) return '어르신';
  if (!life.length && /노인|어르신|경로|치매|장수|기초연금/.test(name)) return '어르신';
  if (!life.length && /청년/.test(name)) return '청년';
  return null;
}

// 응답 글에 섞여 오는 HTML 문자 표기(&#9312; 같은 번호, &rsquo; 같은 이름)를 실제 글자로 바꿈. 안전한 글자로 바꾸는 일은 그 뒤에 따로 함
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', middot: ',', divide: '÷', times: '×', hellip: '…', ndash: '-', mdash: '-', bull: '-', sim: '~', middle: ',', lowast: '*', prime: '′', rarr: '→', larr: '←' };
export function decodeEntities(s) {
  let out = String(s ?? '');
  for (let i = 0; i < 2 && /&(#\d+|#x[0-9a-f]+|[a-z]+);/i.test(out); i++) {
    out = out.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, v) => {
      if (v[0] === '#') { const n = v[1] === 'x' || v[1] === 'X' ? parseInt(v.slice(2), 16) : Number(v.slice(1)); return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
      return ENTITY[v.toLowerCase()] ?? m;
    });
  }
  return out;
}
const decodeDeep = v => (typeof v === 'string' ? decodeEntities(v) : Array.isArray(v) ? v.map(decodeDeep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decodeDeep(x)])) : v);

// 개인이 아니라 기관, 사업주, 단체, 대학 등을 지원하는 사업이거나, 섬, 벽지 주민만 받는 사업이면 그 까닭 (대전 시민이 신청하는 정책이 아니라서 뺌)
export function notForResidents(detail) {
  const target = tidy(decodeEntities(detail?.tgtrDtlCn ?? detail?.sprtTrgtCn));
  const first = target.split(/(?<=다)\.\s|\n/)[0] || target;
  if (/(사업주|사업장|기업|법인|단체|대학|기관|지방자치단체|지자체)(을|를)\s*(지원|대상으로)/.test(first)) return '기관, 사업주, 단체 대상';
  if (/도서\s*벽지|도서\s*지역|섬\s*지역/.test(target)) return '섬, 벽지 주민 대상';
  return null;
}

// 상세의 하위 목록(신청방법, 문의처, 관련 누리집) 한 줄: 이름과 내용(주소, 전화번호, 설명)
const rowsOf = v => asList(v).map(x => ({
  name: text(x?.servSeDetailNm ?? x?.wlfareInfoReldNm),
  value: tidy(x?.servSeDetailLink ?? x?.wlfareInfoReldCn)
})).filter(x => x.name || x.value);
const isUrl = s => /^https?:\/\//i.test(String(s ?? '').trim());
// 문장 끝에 바로 붙은 각주('…지급합니다.* 25일이 …')는 다음 줄로 나누고, 줄을 이을 때 문장 끝 마침표는 뗌 ('합니다., 단' 대신 '합니다, 단')
const notes = s => String(s ?? '').replace(/([.다)])\s*\*+\s*(?=\S)/g, '$1\n');
const join = ls => ls.map(l => l.replace(/[.。]\s*$/, '')).join(', ');

// 서비스 1건 변환. 서비스 ID나 이름이 이상하면 null
export function normalizeNational(r0, { detail = null, aud = '어르신', life = [], today = new Date(), verifiedOn } = {}) {
  const d = decodeDeep(detail || {}), r = decodeDeep(r0 || {});
  const id = String(r?.servId ?? d.servId ?? '').trim();
  const name = text(r?.servNm ?? d.servNm);
  if (!/^[0-9A-Za-z_-]{4,60}$/.test(id) || !name) return null;
  const pick = k => (blank(d[k]) ? r?.[k] : d[k]);

  const desc = text(pick('servDgst')) || text(lines(split(d.wlfareInfoOutlCn))[0]);
  const support = lines(split(notes(pick('alwServCn'))));
  const amount = won(amountText(support, desc) || desc);
  const targetText = pick('tgtrDtlCn') ?? pick('sprtTrgtCn');
  const target = lines(split(notes(targetText))).map(won);
  const cond = join(['전국 공통 (대전 시민 포함)', ...target]);

  // 나이: 지원 대상 글의 'OO세 이상', 'OO세~OO세'
  const all = tidy(targetText);
  let min = null, max = null;
  const range = all.match(/(?:만\s*)?(\d{2})\s*세?\s*[~∼〜-]\s*(?:만\s*)?(\d{2})\s*세/) || all.match(/(?:만\s*)?(\d{2})\s*세\s*이상\s*(?:만\s*)?(\d{2})\s*세\s*(?:이하|미만)/);
  if (range) { min = Number(range[1]); max = Number(range[2]); }
  else { const m = all.match(/(?:만\s*)?(\d{2,3})\s*세\s*이상/); if (m) min = Number(m[1]); }
  if (min != null && (min < 10 || min > 100)) min = null;
  if (max != null && (max < 15 || max > 100 || (min != null && max < min))) max = null;

  // 신청 방법: 상세의 신청방법 목록(applmetList) 중 '신청기관' 줄의 글. 조사, 결정 기관 줄은 신청 방법이 아니라서 뺌
  const applyRows = rowsOf(d.applmetList);
  const applyLine = applyRows.find(x => /신청/.test(x.name) && x.value && !isUrl(x.value)) || applyRows.find(x => !/조사|결정/.test(x.name) && x.value && !isUrl(x.value));
  const applyText = (applyLine ? applyLine.value : '') || tidy(d.aplyMtdCn, { keepLines: true });
  const how = methodText(split(applyText));
  const applyUrl = url(applyRows.map(x => x.value).find(isUrl) || (tidy(applyText).match(/https?:\/\/[^\s()<>"']+/) || [])[0]);
  // 전화번호 안의 빈칸('02- 718-1102')은 붙여서 번호가 끊기지 않게 함 (화면의 전화 연결이 번호를 제대로 찾도록)
  const phone = s => String(s ?? '').replace(/(\d)\s*-\s*(?=\d)/g, '$1-');
  const contactRows = rowsOf(d.inqplCtadrList).filter(x => !isUrl(x.value)).map(x => ({ ...x, value: phone(x.value) }));
  const contacts = contactRows.map(c => [c.name, c.value].filter(Boolean).join(' '));
  const rep = phone(text(pick('rprsCtadr')));
  if (!contacts.length && rep) contacts.push(rep);
  const homepage = url(rowsOf(d.inqplHmpgReldList).map(x => x.value).find(isUrl) || '');
  const link = url(r?.servDtlLink ?? d.servDtlLink);
  const source = /^https:\/\/([a-z0-9-]+\.)*bokjiro\.go\.kr\//i.test(link) ? link : 'https://www.bokjiro.go.kr/ssis-tbu/twataa/wlfareInfo/moveTWAT52011M.do?wlfareInfoId=' + id + '&wlfareInfoReldBztpCd=01';
  const online = tidy(pick('onapPsbltYn')).toUpperCase() === 'Y';
  const method = (how.text && linkNote(won(how.text), applyUrl && applyUrl !== source ? applyUrl : ''))
    || (online ? '복지로 온라인 신청 또는 담당 기관 문의' : '')
    || (contacts[0] ? contacts[0] + '에 문의' : '담당 기관에 문의');

  // 기간: 중앙부처 서비스에는 신청 기간이 따로 없어서, 신청 없이 주는 서비스, 수시 접수 서비스, 그 밖(신청 시기 확인)으로 나눔
  const cycle = tidy(pick('sprtCycNm'));
  let period, status = '';
  if (how.auto) { period = '신청 없이 대상자에게 지원'; status = '신청 불필요'; }
  else if (/수시|상시/.test(cycle)) { period = '연중 수시 신청'; status = '수시 접수'; }
  else { period = '신청 시기는 담당 기관 확인'; status = '일정 확인'; }

  const ministry = text(pick('jurMnofNm')), org = text(pick('jurOrgNm'));
  const extra = [];
  if (contacts.length) extra.push('문의: ' + cut(contacts.slice(0, 2).join(', '), 100));
  const kind = text(pick('srvPvsnNm')).replace(/\((서비스|바우처)\)/g, '').replace(/\s*\/\s*/g, ', ');
  const cyc = CYCLE[cycle] || text(cycle);
  if (kind || cyc) extra.push('지원 형태: ' + (kind ? kind + (cyc ? ' (' + cyc + ')' : '') : cyc));
  if (online) extra.push('복지로에서 온라인 신청 가능');
  const year = tidy(pick('crtrYr'));
  if (/^20\d\d$/.test(year)) extra.push(`복지로 기준 연도 ${year}`);

  const themes = names(pick('intrsThemaArray'));
  const p = {
    id: 'national-' + id,
    name,
    type: themeCategory({ servNm: name, intrsThemaNmArray: themes.join(', ') }),
    aud,
    min, max,
    amount: cut(amount || desc || '지원 내용은 복지로 원문 참고', 60),
    desc: cut(desc, 90),
    condition: cut(cond, 300),
    extra: cut(extra.join('. '), 400),
    docs: [],
    start: null, deadline: null, period,
    method: cut(method, 90),
    status,
    source,
    sourceLabel: '복지로 중앙부처',
    official: true,
    verifiedOn: verifiedOn || today.toISOString().slice(0, 10).replace(/-/g, '.'),
    deadlineTime: '',
    agencyRole: '담당: ' + ((org && !ministry.includes(org) ? [ministry, org] : [ministry]).filter(Boolean).join(' ') || '중앙부처'),
    sourceNote: '복지로(한국사회보장정보원 중앙부처 복지서비스)에서 자동으로 가져온 전국 공통 정책입니다.',
    api: { source: 'national', scope: 'national', serviceId: id, life, theme: themes, household: names(pick('trgterIndvdlArray')), ministry }
  };
  if (!blank(d.slctCritCn)) p.selectionRule = cut(won(join(lines(split(notes(d.slctCritCn))))), 120);
  const links = [[applyUrl, '신청 페이지'], [homepage, '관련 홈페이지']].filter(([u], i, a) => u && u !== p.source && a.findIndex(([v]) => v === u) === i);
  if (links[0]) { p.source2 = links[0][0]; p.source2Label = links[0][1]; }
  if (links[1]) { p.source3 = links[1][0]; p.source3Label = links[1][1]; }
  addFull(p, { amount: allLines(support.map(won), amount), condition: cond, extra: extra.join('. '), method });
  return p;
}
