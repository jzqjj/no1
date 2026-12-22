// 같은 실행 안에서 수집 프로그램끼리 받은 목록을 넘겨주는 임시 보관함 (.cache 폴더).
// 온통청년, 정부24, 복지로 수집이 받은 전체 목록을 여기에 남기면, 원작자 정책 자동 확인(scripts/check-seeds.mjs)이
// API를 다시 부르지 않고 같은 목록으로 확인합니다. .cache 폴더는 저장소에 올리지 않습니다.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '.cache');

export function saveCache(name, rows) {
  try {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(join(DIR, name), JSON.stringify({ savedAt: new Date().toISOString(), rows }));
  } catch (e) {
    console.warn(`임시 목록(${name})을 남기지 못했어요: ${e.message}`);
  }
}

// 없거나 읽을 수 없으면 null (그 출처는 오늘 확인하지 못한 것으로 봄)
export function loadCache(name) {
  try {
    const p = join(DIR, name);
    if (!existsSync(p)) return null;
    const d = JSON.parse(readFileSync(p, 'utf8'));
    return Array.isArray(d.rows) ? d.rows : null;
  } catch {
    return null;
  }
}
