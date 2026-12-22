// 복지로 중앙부처 변환 규칙 시험: 저장소 폴더에서 node tests/test-national.mjs
// tests/fixtures 의 목록, 상세는 실제 응답 모양을 줄여 둔 것입니다 (긴 글은 잘림)
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { pickNational, normalizeNational, lifeNames } from '../scripts/national-normalize.mjs';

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
console.log(`중앙부처 변환 규칙 시험 ${n}개 통과`);
