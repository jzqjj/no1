"""원작자의 대전핏 v29 파일에 공공 API 자동 연동(온통청년, 정부24, 복지로, 복지로 중앙부처)과 요청한 표시 기능을 붙입니다.

사용법: python3 -I tools/add_api.py 원본폴더 결과폴더

 - 원본폴더: 원작자가 준 index.html, pc.html, mobile.html, app.js, style.css, desktop.css, README.md 가 있는 폴더
 - 결과폴더: 연동을 붙인 파일을 쓸 폴더 (data, scripts, .github 폴더는 따로 복사)

바꾸는 것 (디자인, 문구, 다른 기능은 그대로 둠)
 1. HTML 3개: data/gov24-policies.js, data/bokjiro-policies.js, data/national-policies.js 등을 app.js 보다 먼저 읽게 추가.
    app.js 버전 표시만 v29 에서 v29-api 로 바꿔 브라우저가 옛 app.js를 쓰지 않게 함 (CSS는 그대로).
 2. app.js 안에 원래 있던 '온통청년 자동 연동' 부분을 온통청년, 정부24, 복지로, 복지로 중앙부처 네 곳을 읽도록 넓힘.
    - 같은 사업이 여러 곳에 있으면 한 번만 보임 (원본 정책, 온통청년, 정부24, 복지로, 복지로 중앙부처 순서로 먼저 있는 것)
    - 원본의 문구 방식('…에서 가져온 저장된 정보입니다')을 그대로 따름
 3. 정책 카드의 출처 이름과 검색어, '연동 정책 보기' 버튼이 출처마다 맞게 나오도록 세 곳을 고침.
 4. 예산 소진: data/policy-status.js 에 적힌 사업은 마감으로 보고 '지난 정책' 탭으로 옮김 (HTML이 이 파일도 읽음).
 5. 제출서류가 안내되지 않은 정책은 상세 화면의 신청 준비 체크리스트를 숨기고, 비교표, 서류 모아보기, 가족 안내 문구에서 뺌.
 6. 화면 글자의 가운뎃점을 쉼표로 바꿈 (목록 앞의 점은 '- '). 예전에 브라우저에 저장된 답변도 같은 모양으로 맞춤.
 7. 원작자 정책 자동 확인: data/seed-status.js(scripts/check-seeds.mjs가 매일 만듦)에 따라 원작자 정책의 날짜와 상태를 고치고,
    상세 화면 안내 앞에 '○○ 자동 확인' 문구를 붙임. 원작자 정책과 짝지은 연동 정책은 따로 보이지 않게 함.
원본 글자가 예상과 다르면 아무것도 쓰지 않고 멈춥니다.
"""
import re
import sys
from pathlib import Path

SRC, DST = Path(sys.argv[1]), Path(sys.argv[2])
OLD_VER, NEW_VER = 'v29', 'v29-api'
DOT = '\u00b7'


def undot_source(t):
    """가운뎃점을 쉼표로. 따옴표나 > 바로 뒤, 또는 문자열 속 줄바꿈 뒤에 오는 가운뎃점과 빈칸은 목록 표시라서 '- '로"""
    t, bullets1 = re.subn(r"(?<=['>])" + DOT + r"[ \t]", '- ', t)
    t, bullets2 = re.subn(r"(?<=\\n)" + DOT + r"[ \t]", '- ', t)
    t, commas = re.subn(r"[ \t]*" + DOT + r"[ \t]*", ', ', t)
    return t, bullets1 + bullets2, commas


def once(t, old, new, what):
    n = t.count(old)
    if n != 1:
        sys.exit(f'[멈춤] {what}: 바꿀 글자가 {n}번 보여요 (1번이어야 함)')
    return t.replace(old, new)


def between(t, start, end, new, what):
    """start 부터 end 바로 앞까지를 new 로 바꿈. 둘 다 한 번씩만 있어야 함"""
    if t.count(start) != 1 or t.count(end) != 1:
        sys.exit(f'[멈춤] {what}: 시작 {t.count(start)}번, 끝 {t.count(end)}번')
    a, b = t.index(start), t.index(end)
    if b <= a:
        sys.exit(f'[멈춤] {what}: 순서가 이상해요')
    return t[:a] + new + t[b:]


SOURCES = r"""// ===== 공공 API 자동 연동 시작 (scripts/collect-*.mjs -> data/ontong-policies.js, data/gov24-policies.js, data/bokjiro-policies.js, data/national-policies.js) =====
// 온통청년(청년정책), 정부24(어르신 정책), 복지로(대전 청년, 어르신 복지서비스), 복지로 중앙부처(전국 공통 청년, 어르신 복지서비스)에서 모은 정책을 아래 정책 목록 뒤에 더합니다.
// 네 파일은 GitHub Actions가 매일 아침 새로 만듭니다. 파일이 없거나 비어 있으면 기존 정책만 보입니다.
// q: '연동 정책 보기' 버튼을 눌렀을 때 넣을 검색어 (없으면 출처 이름)
const apiSources=(()=>{const out=[];try{for(const [key,label,kind,aud,home,ownLink,feed,q] of [['ontong','온통청년','청년정책','청년','https://www.youthcenter.go.kr/',true,window.DAEJEONFIT_API],['gov24','정부24','어르신 정책','어르신','https://www.gov.kr/',true,window.DAEJEONFIT_GOV24],['bokjiro','복지로','청년, 어르신 복지서비스','','https://www.bokjiro.go.kr/',false,window.DAEJEONFIT_BOKJIRO],['national','복지로 중앙부처','전국 공통 청년, 어르신 복지서비스','','https://www.bokjiro.go.kr/',false,window.DAEJEONFIT_NATIONAL,'중앙부처']])if(feed&&typeof feed==='object'&&Array.isArray(feed.policies))out.push({key,label,kind,aud,home,ownLink,feed,q:q||label})}catch(e){}return out})();"""

KEY = r"""// 비교용 이름: 괄호, 연도, 기호를 지우고, 앞의 지역 이름(대전, 구 이름)과 '노인, 어르신, 무료', 끝의 '지원, 사업, 지급, 서비스' 같은 말을 뗌
// (예: '대전시 장수축하금'과 '장수축하금 지급'이 같은 이름이 됨)
const ontongKey=s=>String(s??'').replace(/\([^)]*\)|20\d\d년?|[^가-힣A-Za-z0-9]/g,'').replace(/^(대전광역시|대전시|대전)/,'').replace(/^(동구|중구|서구|유성구|대덕구)/,'').replace(/노인|어르신|무료/g,'').replace(/(지원사업|사업|지원|운영|프로그램|지급|서비스|안내)+$/,'');
// 이름이 조금 달라도 같은 사업인지: 두 이름을 두 글자씩 끊은 조각이 서로 70% 이상 겹치면 같은 사업으로 봄
const ontongSame=(a,b)=>{if(a.length<4||b.length<4)return false;if(a===b)return true;const g=s=>new Set([...s].slice(1).map((c,i)=>s[i]+c)),x=g(a),y=g(b);let n=0;for(const v of x)if(y.has(v))n++;return 2*n/(x.size+y.size)>=0.7};"""

POLICIES = r"""// 이름이 같은 기존 정책이 있으면 기존 정책을 남기고, 기존 정책은 마감됐고 자동 연동 쪽에 새 접수 기간이 있으면 새 공고로 보고 함께 보여 줍니다.
// 자동 연동끼리 같은 사업이면 먼저 온 쪽(온통청년, 정부24, 복지로, 복지로 중앙부처 순)만 보여 줍니다.
function ontongPolicies(sources,seed){
 const ids=new Set(seed.map(p=>p.id)),out=[],seen=[],GU=['동구','중구','서구','유성구','대덕구'];
 // 구 이름이 서로 다른 사업(예: 동구 사업과 서구 사업)은 이름이 비슷해도 다른 사업으로 봄
 const guOf=(n,d)=>GU.includes(d)?d:((String(n??'').match(/(동구|중구|서구|유성구|대덕구)/)||[])[1]||'');
 // 대전, 구 이름으로 시작하는 원작자 정책은 대전 사업이라서, 전국 공통 사업(중앙부처 등)과 이름이 같아도 다른 사업으로 봄 (예: 대전 청년 월세 지원과 정부 청년월세 지원)
 const LOCAL=/^\s*(대전광역시|대전시|대전|동구|중구|서구|유성구|대덕구)/;
 const seedInfo=seed.map(p=>({k:ontongKey(p.name),aud:p.aud,gu:guOf(p.name,p.district),local:LOCAL.test(p.name),closed:Boolean((p.deadline&&remaining(p.deadline)<0)||/종료|마감/.test(p.status||''))})).filter(s=>s.k.length>=4);
 const day=v=>/^\d{4}-\d{2}-\d{2}$/.test(v??'')?v:null,age=v=>Number.isInteger(v)&&v>0&&v<120?v:null;
 for(const s of sources)for(const r of s.feed.policies){
  if(!r||typeof r!=='object'||!new RegExp('^'+s.key+'-[0-9A-Za-z_-]{4,60}$').test(String(r.id))||ids.has(r.id)||seedLinked.has(String(r.id)))continue;
  const name=ontongText(r.name),type=categories.includes(r.type)&&r.type!=='전체'?r.type:'',a=r.api&&typeof r.api==='object'?r.api:{};
  const aud=s.aud||(['청년','어르신'].includes(r.aud)?r.aud:'');   // 복지로처럼 청년, 어르신이 섞인 자료는 정책마다 대상이 있음
  if(!name||!type||!aud)continue;
  const key=ontongKey(name),scope=['local','nearby','national'].includes(a.scope)?a.scope:'',gu=guOf(name,r.district);
  const same=x=>x.aud===aud&&!(x.gu&&gu&&x.gu!==gu)&&(scope==='national'?x.k===key&&!x.local:ontongSame(key,x.k));
  const dup=seedInfo.find(same);
  // 새 공고로 보려면: 온통청년은 마감 전이면 되고, 접수 기간 정보가 없는 정부24, 복지로는 실제 마감일이 있어야 함
  const open=!(day(r.deadline)&&remaining(day(r.deadline))<0)&&!/마감/.test(r.status||'')&&(s.key==='ontong'||Boolean(day(r.deadline)));
  if(dup&&!(dup.closed&&open))continue;
  if(seen.some(same))continue;
  ids.add(r.id);seen.push({k:key,aud,gu,local:scope!=='national'});
  const p={id:r.id,name,type,aud,min:age(r.min),max:age(r.max),amount:ontongText(r.amount)||'공고문에서 지원 내용 확인',desc:ontongText(r.desc),condition:ontongText(r.condition)||'공고문에서 신청 자격 확인',extra:ontongText(r.extra),docs:(Array.isArray(r.docs)?r.docs:[]).map(ontongText).filter(Boolean).slice(0,8),start:day(r.start),deadline:day(r.deadline),period:ontongText(r.period)||'신청 일정 확인',method:ontongText(r.method)||'공고문에서 신청 방법 확인',status:ontongText(r.status),source:ontongUrl(r.source)||s.home,sourceLabel:s.label,official:true,verifiedOn:ontongText(r.verifiedOn||s.feed.updatedOn),deadlineTime:'',sourceNote:ontongText(r.sourceNote),
   api:{source:s.key,scope,nationwide:a.nationwide===true,zip:ontongCodes(a.zip,/^\d{5}$/),job:ontongCodes(a.job,/^\d{7}$/),school:ontongCodes(a.school,/^\d{7}$/),major:ontongCodes(a.major,/^\d{7}$/),sbiz:ontongCodes(a.sbiz,/^\d{7}$/),mrg:/^\d{7}$/.test(a.mrg??'')?a.mrg:'',earn:/^\d{7}$/.test(a.earn??'')?a.earn:''}};
  if(!p.docs.length)p.docs=['공고문에서 제출서류 확인'];
  if(p.start&&p.deadline&&p.deadline<p.start){p.start=p.deadline=null;p.status=p.status||'일정 확인'}
  for(const k of ['selectionRule','exclusionRule','agencyRole']){const t=ontongText(r[k]);if(t)p[k]=t}
  const s2=ontongUrl(r.source2),s3=ontongUrl(r.source3);
  if(s2){p.source2=s2;p.source2Label=ontongText(r.source2Label)||'신청 페이지'}
  if(s3){p.source3=s3;p.source3Label=ontongText(r.source3Label)||'참고 사이트'}
  if(s.key!=='ontong'&&GU.includes(r.district))p.district=r.district;
  out.push(p);
 }
 return out;
}
"""

GUIDE = r"""// 받침에 따라 '이/가'
const iga=w=>{const c=String(w).charCodeAt(String(w).length-1)-0xAC00;return c>=0&&c<11172&&c%28?'이':'가'};
// '공식 정책 정보' 칸에 출처마다 한 문단. 복지로는 원본에 이미 있는 복지로 링크 바로 아래에 오도록 먼저 쓰고 링크를 다시 붙이지 않음
function ontongGuide(){
 let html='';
 for(const s of [...apiSources].sort((a,b)=>Number(a.ownLink)-Number(b.ownLink))){
  const n=policies.filter(p=>p.api&&p.api.source===s.key).length,f=s.feed;
  html+=(s.ownLink?'<br><a class="source-link" href="'+s.home+'" target="_blank" rel="noopener">'+s.label+'</a>':'')+'<p class="small-empty">'+(n?'이 중 '+s.kind+' '+n+'개는 '+s.label+'에서 가져온 저장된 정보입니다.':f.updatedAt?s.label+' 마지막 수집 기록입니다. 현재 추가 수집된 '+(s.key==='national'?'':'대전 ')+s.kind+iga(s.kind)+' 없습니다.':s.label+' 추가 수집 기록이 아직 없습니다.')+(f.updatedOn?' (마지막 확인 '+esc(f.updatedOn)+')':'')+'</p>'+(n?'<button class="textbtn" data-ontong="'+s.key+'">'+s.label+' 연동 정책 보기</button>':'');
 }
 return html;
}
"""


FEATURES = r"""// 화면 글자의 가운뎃점을 쉼표로 바꾸면서, 예전에 이 브라우저에 저장된 답변도 같은 모양으로 맞춥니다.
const undot=v=>typeof v==='string'?v.replace(/[ \t]*\u00b7[ \t]*/g,', '):Array.isArray(v)?v.map(undot):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[undot(k),undot(x)])):v;
// 원작자 정책 자동 확인: data/seed-status.js(scripts/check-seeds.mjs가 매일 만듦)에 따라 원작자 정책의 날짜와 상태를 고치고,
// 상세 화면 안내 앞에 '○○ 자동 확인' 문구를 붙입니다. 예산 소진 파일(data/policy-status.js)이 이것보다 우선합니다.
const seedCheck=(()=>{try{const f=window.DAEJEONFIT_SEEDCHECK;return f&&typeof f==='object'&&f.items&&typeof f.items==='object'?f.items:{}}catch(e){return {}}})();
// 원작자 정책과 짝지은 연동 정책 번호 (같은 사업이 두 번 보이지 않게 연동 목록에서 뺌)
const seedLinked=new Set(Object.values(seedCheck).flatMap(c=>c&&Array.isArray(c.links)?c.links.map(String):[]));
function applySeedChecks(list){
 const day=v=>/^\d{4}-\d{2}-\d{2}$/.test(v??'')?v:null,names={ontong:'온통청년',gov24:'정부24',local:'복지로',national:'복지로'};
 for(const p of list){
  const c=seedCheck[p.id];if(!c||typeof c!=='object'||p.api)continue;
  const x=c.patch&&typeof c.patch==='object'?c.patch:null;
  if(x){
   if('start' in x)p.start=day(x.start);
   if('deadline' in x){p.deadline=day(x.deadline);p.deadlineTime=''}
   if(typeof x.period==='string'&&x.period)p.period=ontongText(x.period);
   if(typeof x.status==='string')p.status=ontongText(x.status);
  }
  const note=ontongText(c.note);if(note)p.sourceNote=note+(p.sourceNote?' '+p.sourceNote:'');
  const u=ontongUrl(c.sourceUrl);if(u&&!p.source3&&u!==p.source&&u!==p.source2){p.source3=u;p.source3Label=(names[c.source]||'공공 API')+'에서 보기'}
 }
 return list;
}
// 예산 소진, 조기 마감 표시: data/policy-status.js(운영자가 직접 적는 파일)에 적힌 사업은 상태를 바꾸고 soldOut 표시를 붙입니다.
// soldOut 사업은 마감으로 보고 정책 탐색의 '지난 정책' 탭으로 옮겨지며, 현재 정책, 홈 추천, AI 찾기 결과에서는 빠집니다.
// until 날짜가 지나면 표시를 풉니다(새해 예산으로 다시 여는 사업용).
function applyPolicyStatus(list){
 const feed=window.DAEJEONFIT_STATUS,items=feed&&Array.isArray(feed.closed)?feed.closed:[],now=dateKey(today);
 for(const s of items){
  if(!s||typeof s!=='object')continue;
  const until=/^\d{4}-\d{2}-\d{2}$/.test(String(s.until||''))?String(s.until):'';
  if(until&&now>until)continue;
  const id=String(s.id||'').trim(),key=ontongKey(s.name);
  const p=list.find(x=>id?x.id===id:key.length>=4&&ontongKey(x.name)===key);
  if(!p)continue;
  p.status=ontongText(s.status)||'예산 소진';p.soldOut=true;
  const note=ontongText(s.note);if(note)p.sourceNote=note+(p.sourceNote?' '+p.sourceNote:'');
 }
 return list;
}
// 실제 제출서류만 고르기: 서류 칸이 '공고문에서 제출서류 확인', '해당 없음' 같은 안내뿐이면 서류가 없는 것으로 봅니다.
// 서류가 없으면 상세 화면의 신청 준비 체크리스트를 숨기고, 비교표, 서류 모아보기, 가족 안내 문구에서도 뺍니다.
const NO_DOC=/^(공고문?(에서|을|를)?\s*(제출\s*)?서류\s*확인|공고문?\s*(확인|참고|참조)|해당\s*(사항\s*)?없음|없음|별도\s*(제출\s*)?서류\s*없음|제출\s*서류\s*없음|추후\s*공고)$/;
const realDocs=p=>(Array.isArray(p.docs)?p.docs:[]).filter(d=>!NO_DOC.test(String(d).trim()));
"""


def patch_features(t):
    t = once(t, '// ===== 공공 API 자동 연동 끝 =====', FEATURES + '// ===== 공공 API 자동 연동 끝 =====', '표시 기능 코드')
    # 외부 자료 글자에 가운뎃점이 오면 쉼표로
    t = once(t, "replace(/\"/g,'”').replace(/'/g,'’').trim();", "replace(/\"/g,'”').replace(/'/g,'’').replace(/[ \\t]*[\\u00b7\\u318d][ \\t]*/g,', ').trim();", '연동 글자 정리')
    t = once(t, "const policies=[...policySeed.map(p=>({...p,verifiedOn:p.verifiedOn||'2026.12.22'})),...ontongPolicies(apiSources,policySeed)], find=",
             "const policies=applyPolicyStatus(applySeedChecks([...policySeed.map(p=>({...p,verifiedOn:p.verifiedOn||'2026.12.22'})),...ontongPolicies(apiSources,policySeed)])), find=", '예산 소진 표시와 자동 확인 붙이기')
    t = once(t, "const isClosed=p=>Boolean((p.deadline&&remaining(p.deadline)<0)||", "const isClosed=p=>Boolean(p.soldOut||(p.deadline&&remaining(p.deadline)<0)||", '마감 판단에 예산 소진 더하기')
    t = once(t, "JSON.parse(localStorage.getItem('daejeonfitV1')||'{}')", "undot(JSON.parse(localStorage.getItem('daejeonfitV1')||'{}'))", '저장된 답변 불러오기')
    # 제출서류가 없으면 체크리스트와 서류 개수 문구를 숨김
    t = once(t, "+'<h3>신청 준비 체크리스트 \u00b7 발급 직행</h3>", "+(realDocs(p).length?'<h3>신청 준비 체크리스트 \u00b7 발급 직행</h3>", '체크리스트 시작')
    t = once(t, "준비 완료 '+checks.length+' / '+p.docs.length+'</p><h3>공식 정보 확인</h3>", "준비 완료 '+checks.length+' / '+p.docs.length+'</p>':'')+'<h3>공식 정보 확인</h3>", '체크리스트 끝')
    t = once(t, "' (서류 '+p.docs.length+'건 기준 최소 '+prep.prepDays+'일 전부터 준비 필요", "' ('+(realDocs(p).length?'서류 '+realDocs(p).length+'건 기준 ':'')+'최소 '+prep.prepDays+'일 전부터 준비 필요", '상세 화면 준비 기간 문구')
    t = once(t, "(서류 '+(p.docs?.length||1)+'건 기준 '+r.prepDays+'일)", "('+(realDocs(p).length?'서류 '+realDocs(p).length+'건 기준 ':'')+r.prepDays+'일)", '캘린더 준비 기간 문구')
    t = once(t, "['필요 서류',p=>p.docs.join(' \u00b7 ')]", "['필요 서류',p=>realDocs(p).join(' \u00b7 ')||'안내된 제출서류 없음']", '비교표 필요 서류')
    t = once(t, "const uniqueDocs=[...new Set(list.flatMap(p=>p.docs||[]))];", "const uniqueDocs=[...new Set(list.flatMap(p=>realDocs(p)))];if(!uniqueDocs.length)return '';", '서류 모아보기')
    t = once(t, "+'\\n- 서류: '+p.docs.slice(0,3).join(', ')", "+(realDocs(p).length?'\\n- 서류: '+realDocs(p).slice(0,3).join(', '):'')", '가족 안내 문구 서류')
    # 가운뎃점을 쉼표로 (마지막에 한 번에)
    t, bullets, commas = undot_source(t)
    if DOT in t:
        sys.exit('[멈춤] 가운뎃점이 남았어요')
    return t, bullets, commas


def patch_app(t):
    t = once(t, "// ===== 온통청년 자동 연동 시작 (scripts/collect-ontong.mjs -> data/ontong-policies.js) =====\n"
                "const ontongFeed=(()=>{try{const f=window.DAEJEONFIT_API;return f&&typeof f==='object'&&Array.isArray(f.policies)?f:null}catch(e){return null}})();",
             SOURCES, '연동 시작과 자료 읽기')
    t = once(t, "const ontongKey=s=>String(s??'').replace(/\\([^)]*\\)|20\\d\\d년?|[^가-힣A-Za-z0-9]/g,'');", KEY, '비교용 이름')
    t = between(t, 'function ontongPolicies(feed,seed){', 'const jobsOf=', POLICIES, '연동 정책 만들기')
    t = once(t, 'function ontongMatch(p,x,condition,known,unknown,conflict,value,benefits){\n',
             "function ontongMatch(p,x,condition,known,unknown,conflict,value,benefits){\n"
             " if(p.api.source&&p.api.source!=='ontong')return;   // 정부24, 복지로 정책은 원본의 나이, 거주 비교만 씀\n",
             '온통청년 조건 비교')
    t = between(t, 'function ontongGuide(){', '// ===== 온통청년 자동 연동 끝 =====', GUIDE, '공식 정책 정보 안내')
    t = once(t, '// ===== 온통청년 자동 연동 끝 =====', '// ===== 공공 API 자동 연동 끝 =====', '연동 끝 표시')
    t = once(t, '...ontongPolicies(ontongFeed,policySeed)]', '...ontongPolicies(apiSources,policySeed)]', '정책 목록')
    t = once(t, "p.extra,p.api?'온통청년':''].join(' ')", "p.extra,p.api?p.sourceLabel:''].join(' ')", '검색어 (출처 이름)')
    t = once(t, "+' \u00b7 '+(p.api?'온통청년':'공식 안내')+'</span>", "+' \u00b7 '+(p.api?p.sourceLabel:'공식 안내')+'</span>", '정책 카드 출처 이름')
    t = once(t, "document.addEventListener('click',e=>{if(!e.target.closest('[data-ontong]'))return;stopVoice();page='explore';cat='전체';st.audience='청년';query='온통청년';",
             "document.addEventListener('click',e=>{const b=e.target.closest('[data-ontong]');if(!b)return;const s=apiSources.find(x=>x.key===b.dataset.ontong)||apiSources[0];if(!s)return;stopVoice();page='explore';cat='전체';st.audience=s.aud||'전체';query=s.q;",
             '연동 정책 보기 버튼')
    if 'ontongFeed' in t:
        sys.exit('[멈춤] ontongFeed 가 아직 남아 있어요')
    return t


def patch_html(t, name):
    t = once(t, f'<script src="data/ontong-policies.js"></script><script src="app.js?v={OLD_VER}"></script>',
             f'<script src="data/policy-status.js"></script><script src="data/ontong-policies.js"></script><script src="data/gov24-policies.js"></script>'
             f'<script src="data/bokjiro-policies.js"></script><script src="data/national-policies.js"></script><script src="data/seed-status.js"></script><script src="app.js?v={NEW_VER}"></script>',
             name + ' 데이터 파일 읽기')
    t, _, _ = undot_source(t)
    if DOT in t:
        sys.exit(f'[멈춤] {name}: 가운뎃점이 남았어요')
    return t


DST.mkdir(parents=True, exist_ok=True)
app, bullets, commas = patch_features(patch_app((SRC / 'app.js').read_text(encoding='utf-8')))
(DST / 'app.js').write_text(app, encoding='utf-8')
print(f'app.js: 가운뎃점 {commas}곳은 쉼표로, 목록 앞 점 {bullets}곳은 "- "로 바꿨어요.')
for name in ['index.html', 'pc.html', 'mobile.html']:
    (DST / name).write_text(patch_html((SRC / name).read_text(encoding='utf-8'), name), encoding='utf-8')
for name in ['style.css', 'desktop.css']:
    (DST / name).write_bytes((SRC / name).read_bytes())
print('app.js와 HTML 3개에 공공 API 연동과 표시 기능을 붙였어요. CSS 2개는 그대로 복사했어요.')
