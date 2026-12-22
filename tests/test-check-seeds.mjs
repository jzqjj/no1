// 원작자 정책 자동 확인(scripts/check-seeds.mjs)의 판단 규칙 시험: 저장소 폴더에서 node tests/test-check-seeds.mjs
import assert from 'node:assert';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const repo = process.argv[2] || process.cwd();
const m = await import(pathToFileURL(join(repo, 'scripts', 'check-seeds.mjs')).href);
let n = 0;
const ok = (c, msg) => { assert.ok(c, msg); n++; };
const day = '2026-12-23';

// 날짜 읽기
ok(JSON.stringify(m.periodFromText('2026. 1. 27. ~ 2026. 12. 31. / 신청 접수 조기 마감')) === '{"start":"2026-01-27","end":"2026-12-31"}', '정부24 기간');
ok(JSON.stringify(m.periodFromText('2026.8.11~9.10')) === '{"start":"2026-08-11","end":"2026-09-10"}', '끝 날짜 연도 생략');
ok(JSON.stringify(m.periodFromText('2026. 10. 22.(목) ~ 백신 소진시까지')) === '{"start":"2026-10-22","end":null}', '시작만');
ok(JSON.stringify(m.periodFromText('상시신청')) === '{"start":null,"end":null}', '날짜 없음');

const lists = rows => Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v ? m.refsOf(k, v) : null]));
const gov = (id, 신청기한) => ({ 서비스ID: id, 서비스명: '시험 서비스', 소관기관명: '대전광역시', 신청기한, 수정일시: '20261201120000', 상세조회URL: 'https://www.gov.kr/x' });
const ont = (id, code, ymd) => ({ plcyNo: id, plcyNm: '시험 정책', aplyPrdSeCd: code, aplyYmd: ymd, lastMdfcnDt: '2026-12-01 10:00:00', scope: 'local' });

// 1. 원작자 마감일이 앞으로 있음: 날짜는 그대로, 안내만
let r = m.decide({ id: 'a', deadline: '2026-12-31', status: '' }, [{ src: 'gov24', id: 'G1' }], lists({ gov24: [gov('G1', '2026. 1. 1. ~ 2026. 12. 31.')] }), null, day);
ok(r.result === 'present' && !r.patch && /정부24 자동 확인 2026\.12\.23/.test(r.note), '마감일 있는 정책은 날짜를 안 바꿈: ' + JSON.stringify(r));
// 2. 마감일 없는 정책 + 앞으로의 기간: 날짜를 넣음
r = m.decide({ id: 'b', deadline: null, status: '일정 확인', period: '기관별 일정' }, [{ src: 'gov24', id: 'G2' }], lists({ gov24: [gov('G2', '2026. 1. 27. ~ 2026. 12. 31.')] }), null, day);
ok(r.result === 'dated' && r.patch.deadline === '2026-12-31' && r.patch.start === '2026-01-27' && /정부24 자동 확인\), 기관별 일정/.test(r.patch.period), '날짜 넣기: ' + JSON.stringify(r.patch));
ok(r.patch.status === '', '일정 확인 상태 글은 지움');
r = m.decide({ id: 'b2', deadline: null, status: '예산 확인', period: '' }, [{ src: 'gov24', id: 'G2' }], lists({ gov24: [gov('G2', '2026. 1. 27. ~ 2026. 12. 31.')] }), null, day);
ok(r.result === 'dated' && !('status' in r.patch), '다른 상태 글은 그대로');
// 3. 마감일 없는 정책 + 기간이 끝남: 접수 마감
r = m.decide({ id: 'c', deadline: null, status: '' }, [{ src: 'gov24', id: 'G3' }], lists({ gov24: [gov('G3', '2026.8.11~9.10')] }), null, day);
ok(r.result === 'closed' && r.patch.status === '접수 마감', '기간 끝남: ' + JSON.stringify(r.patch));
// 4. 온통청년이 마감이라고 함
r = m.decide({ id: 'd', deadline: null, status: '' }, [{ src: 'ontong', id: 'O1' }], lists({ ontong: [ont('O1', '0057003', '')] }), null, day);
ok(r.result === 'closed' && r.patch.status === '접수 마감', '온통청년 마감');
// 5. 원작자 정책이 끝났고 새 기간이 생김: 새 기간으로
r = m.decide({ id: 'e', deadline: '2026-09-10', status: '2026년 마감' }, [{ src: 'ontong', id: 'O2' }], lists({ ontong: [ont('O2', '0057001', '20270302 ~ 20270320')] }), null, day);
ok(r.result === 'renewed' && r.patch.deadline === '2027-03-20' && r.patch.status === '' && r.patch.period === '2027.03.02~03.20 (온통청년 자동 확인)', '새 기간: ' + JSON.stringify(r.patch));
// 6. renew: false 면 새 기간으로 안 바꿈
r = m.decide({ id: 'f', deadline: '2026-09-10', status: '2026년 마감' }, [{ src: 'ontong', id: 'O2', renew: false }], lists({ ontong: [ont('O2', '0057001', '20270302 ~ 20270320')] }), null, day);
ok(r.result === 'present' && !r.patch, 'renew false');
// 7. 오늘 처음 목록에서 사라짐: 하루 기다림
r = m.decide({ id: 'g', deadline: null, status: '' }, [{ src: 'gov24', id: 'G9' }], lists({ gov24: [gov('G1', '상시신청')] }), null, day);
ok(r.result === 'missing' && !r.patch && r.goneSince === day, '첫날은 기다림');
// 8. 전날에도 없었음: 공고 종료
r = m.decide({ id: 'g', deadline: null, status: '' }, [{ src: 'gov24', id: 'G9' }], lists({ gov24: [gov('G1', '상시신청')] }), { goneSince: '2026-12-22' }, day);
ok(r.result === 'gone' && r.patch.status === '공고 종료' && r.goneSince === '2026-12-22', '이틀째 공고 종료: ' + JSON.stringify(r));
// 9. 이미 끝난 원작자 정책은 사라져도 상태를 안 바꿈
r = m.decide({ id: 'h', deadline: '2026-09-10', status: '2026년 마감' }, [{ src: 'gov24', id: 'G9' }], lists({ gov24: [gov('G1', '상시신청')] }), { goneSince: '2026-12-01' }, day);
ok(r.result === 'gone' && !r.patch, '이미 끝난 정책');
// 10. 짝 하나는 없고 다른 출처 목록을 오늘 못 받음: 판단 안 함
r = m.decide({ id: 'i', deadline: null, status: '' }, [{ src: 'gov24', id: 'G9' }, { src: 'national', id: 'W1' }], lists({ gov24: [gov('G1', '상시신청')], national: null }), { goneSince: '2026-12-01' }, day);
ok(r.result === 'unknown' && !r.patch, '못 받은 목록이 있으면 판단 안 함');
// 11. 목록을 하나도 못 받음
r = m.decide({ id: 'j', deadline: null, status: '' }, [{ src: 'local', id: 'W2' }], lists({ local: null }), null, day);
ok(r.result === 'unknown' && !r.patch && r.note === '', '모두 못 받음');
// 12. 짝 번호를 앱의 연동 정책 번호로 (중복 숨기기용)
r = m.decide({ id: 'k', deadline: null, status: '' }, [{ src: 'gov24', id: 'G1' }, { src: 'local', id: 'W3' }], lists({ gov24: [gov('G1', '상시신청')], local: [{ servId: 'W3', servNm: '복지', lastModYmd: '20261201' }] }), null, day);
ok(JSON.stringify(r.links) === '["gov24-G1","bokjiro-W3"]' && r.result === 'present' && /신청 기간: 상시신청/.test(r.note), '연동 번호: ' + JSON.stringify(r.links));
r = m.decide({ id: 'k2', deadline: null, status: '' }, [{ src: 'national', id: 'W6' }], lists({ national: [{ servId: 'W6', servNm: '중앙 복지', sprtCycNm: '월' }] }), null, day);
ok(JSON.stringify(r.links) === '["national-W6"]' && r.result === 'present', '중앙부처 연동 번호: ' + JSON.stringify(r.links));
// 14. 원작자 마감일과 API 기간이 다르면 기간을 적지 않음 (다른 기수일 수 있음)
r = m.decide({ id: 'l', deadline: '2026-12-27', status: '' }, [{ src: 'ontong', id: 'O3' }], lists({ ontong: [ont('O3', '0057001', '20261101 ~ 20261130')] }), null, day);
ok(r.result === 'present' && !r.patch && r.note === '온통청년 자동 확인 2026.12.23, 공고 게시 중.', '기간 다름: ' + r.note);
// 15. 기간이 없는 복지로 짝이 남아 있으면 닫지 않음
r = m.decide({ id: 'n', deadline: null, status: '' }, [{ src: 'gov24', id: 'G3' }, { src: 'local', id: 'W4' }], lists({ gov24: [gov('G3', '2026.8.11~9.10')], local: [{ servId: 'W4', servNm: '복지', lastModYmd: '20261201' }] }), null, day);
ok(r.result === 'present' && !r.patch, '복지로 짝이 남아 있으면 안 닫음: ' + JSON.stringify(r));
// 16. 오늘 못 받은 목록이 있으면 닫지 않음
r = m.decide({ id: 'o', deadline: null, status: '' }, [{ src: 'gov24', id: 'G3' }, { src: 'national', id: 'W5' }], lists({ gov24: [gov('G3', '2026.8.11~9.10')], national: null }), null, day);
ok(r.result === 'present' && !r.patch, '못 받은 목록이 있으면 안 닫음');
// 17. 다른 짝은 목록에서 빠졌고 남은 짝이 마감이면 닫음
r = m.decide({ id: 'q', deadline: null, status: '' }, [{ src: 'gov24', id: 'G3' }, { src: 'local', id: 'W9' }], lists({ gov24: [gov('G3', '2026.8.11~9.10')], local: [{ servId: 'W4', servNm: '복지' }] }), null, day);
ok(r.result === 'closed' && r.patch.status === '접수 마감', '남은 짝이 모두 마감이면 닫음');
// 13. 원작자 정책 읽기
const seeds = m.loadSeeds("const x=1;const policySeed=[{\"id\":\"official-y1\",\"name\":\"가 [나]\"}];\nconst y=[1];");
ok(seeds.length === 1 && seeds[0].name === '가 [나]', '원작자 정책 읽기');
console.log(`원작자 정책 자동 확인 시험 ${n}개 통과`);
