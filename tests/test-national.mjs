// 복지로 중앙부처 변환 규칙 시험: 저장소 폴더에서 node tests/test-national.mjs
// tests/fixtures 의 목록, 상세는 실제 응답 모양을 줄여 둔 것입니다 (긴 글은 잘림)
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { pickNational, normalizeNational, lifeNames, notForResidents, decodeEntities } from '../scripts/national-normalize.mjs';

const list = JSON.parse(readFileSync(new URL('./fixtures/national-list.json', import.meta.url), 'utf8'));
const details = JSON.parse(readFileSync(new URL('./fixtures/national-details.json', import.meta.url), 'utf8'));
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const row = id => list.find(r => r.servId === id);

// 고르기
ok(JSON.stringify(lifeNames('청소년, 청년')) === '["청소년","청년"]' && JSON.stringify(lifeNames('004,006')) === '["청년","노년"]', '생애주기 이름');
ok(pickNational(row('WLF00001164'), ['노년']) === '어르신', '노년만: 어르신');
ok(pickNational(row('WLF00001175'), ['청소년', '청년']) === '청년', '청소년, 청년: 청년');
ok(pickNational({ servNm: '생계급여' }, ['영유아', '아동', '청소년', '청년', '중장년', '노년']) === null, '모든 나이: 뺌');
ok(pickNational({ servNm: '참전명예수당' }, ['노년']) === null, '보훈: 뺌');
ok(pickNational({ servNm: '노인 돌봄' }, ['노년'], ['보훈대상자']) === null, '보훈 대상: 뺌');
ok(pickNational({ servNm: '재외국민긴급지원비' }, []) === null, '생애주기 없고 이름도 아님: 뺌');

// 변환
const today = new Date('2026-12-23T00:00:00Z');
const p = normalizeNational(row('WLF00001164'), { detail: details.WLF00001164, aud: '어르신', life: ['노년'], today });
ok(p.id === 'national-WLF00001164' && p.sourceLabel === '복지로 중앙부처' && p.api.source === 'national' && p.api.scope === 'national', '번호와 출처');
ok(p.min === 65 && p.type === '생활비' && p.condition.startsWith('전국 공통 (대전 시민 포함), 만 65세 이상'), '나이, 분류, 자격: ' + p.condition.slice(0, 40));
ok(!/\.,/.test(p.condition) && !/\.,/.test(p.selectionRule), '마침표 뒤 쉼표 없음');
ok(p.amount.includes('349,700원') && !p.amount.includes('*'), '지원 내용: ' + p.amount);
ok(p.method.startsWith('거주지 읍/면/동 주민센터') && !/조사|결정/.test(p.method), '신청 방법은 신청기관 줄: ' + p.method);
ok(/문의: 국민연금공단 1355, 보건복지상담센터 129/.test(p.extra), '문의처: ' + p.extra);
ok(p.agencyRole === '담당: 보건복지부 기초연금과', '담당 기관 이름 겹치지 않음: ' + p.agencyRole);
ok(p.docs.length === 0 && p.period && p.status !== undefined, '서류 없음, 기간 글 있음');
ok(!JSON.stringify(p).includes('\u00b7'), '가운뎃점 없음');
const y = normalizeNational(row('WLF00001175'), { detail: details.WLF00001175, aud: '청년', life: ['청소년', '청년'], today });
ok(y.aud === '청년' && y.amount.includes('50만원') && y.source.startsWith('https://www.bokjiro.go.kr/'), '청년 서비스: ' + y.amount);
ok(normalizeNational({ servId: 'x', servNm: '' }, {}) === null, '이상한 자료는 null');

// 대전 시민이 신청하는 정책이 아닌 것
ok(notForResidents({ tgtrDtlCn: '60세 이상인 근로자의 수가 증가하는 사업주를 지원합니다' }) === '기관, 사업주, 단체 대상', '사업주 지원');
ok(notForResidents({ tgtrDtlCn: '보건복지부로부터 운영을 위탁받은 법인을 지원합니다' }) === '기관, 사업주, 단체 대상', '법인 지원');
ok(notForResidents({ tgtrDtlCn: '비영리민간단체 등 등록 단체를 대상으로합니다' }) === '기관, 사업주, 단체 대상', '단체 대상');
ok(notForResidents({ tgtrDtlCn: '도서벽지 등에 거주하는 55세 이상 배뇨장애 의심자' }) === '섬, 벽지 주민 대상', '섬, 벽지');
ok(notForResidents(details.WLF00001164) === null && notForResidents(details.WLF00001175) === null, '개인 대상은 남김 (시설 보호종료 청년 포함)');
// HTML 문자 표기
ok(decodeEntities('&#9312;수급자 &rsquo;확인서&lsquo; &divide; 12 &amp;#9313;') === '①수급자 ’확인서‘ ÷ 12 ②', '문자 표기 풀기');
const e = normalizeNational({ servId: 'WLF00000001', servNm: '시험 &middot; 서비스' }, { detail: { tgtrDtlCn: '65세 이상 &#9312;수급자, &#9313;차상위' }, aud: '어르신', today });
ok(e.condition.includes('①수급자, ②차상위') && !e.name.includes('&') && !JSON.stringify(e).includes('＆#'), '변환 뒤 문자 표기 없음: ' + e.condition);
const ph = normalizeNational({ servId: 'WLF00000002', servNm: '전화 시험' }, { detail: { inqplCtadrList: [{ servSeDetailNm: '한국실명예방재단', servSeDetailLink: '02- 718-1102' }] }, aud: '어르신', today });
ok(ph.extra.includes('한국실명예방재단 02-718-1102'), '전화번호 빈칸 붙이기: ' + ph.extra);
// 상세 화면용 전체 글: 카드에는 짧게, 상세에는 지원 내용 모든 줄과 자르지 않은 자격
const longSupport = '매월 본인 저축액 10만원 이상(매월 전월 23일부터 현월 22일까지 입금) 대비 정부지원금을 정액 매칭합니다.\r중위소득 50% 이하: 30만원 정액 매칭\r정책대상별 추가지원금 지급이 가능합니다.';
const f = normalizeNational({ servId: 'WLF00000003', servNm: '저축 시험' }, { detail: { alwServCn: longSupport, tgtrDtlCn: '만 19세 이상 34세 이하 청년. ' + '가'.repeat(400) }, aud: '청년', today });
ok(f.amount.length <= 60 && f.amount.endsWith('…'), '카드 지원 내용은 짧게: ' + f.amount);
ok(f.full && f.full.amount.split('\n').length === 3 && f.full.amount.includes('30만원 정액 매칭') && !f.full.amount.includes('…'), '상세 지원 내용은 모든 줄: ' + (f.full && f.full.amount));
ok(f.condition.endsWith('…') && f.full.condition.length > f.condition.length && !f.full.condition.endsWith('…'), '상세 자격은 자르지 않음');
const s = normalizeNational({ servId: 'WLF00000004', servNm: '짧은 시험' }, { detail: { alwServCn: '월 20만원 지원' }, aud: '청년', today });
ok(!s.full, '짧고 한 줄이면 full 없음');
console.log(`중앙부처 변환 규칙 시험 ${n}개 통과`);
