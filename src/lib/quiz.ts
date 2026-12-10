// 질문지(발문형) 채점 — 서랍마다 문항 하나, 답을 0/1/2점으로 채점한다.
// 자유 감상문 점수의 약점(안 쓴 것과 못 하는 것을 가르지 못함, 넓이에 점수를 줌)을 보완하려는 시안.
// 문항과 채점 기준은 온톨로지(fam:QuizItem)에서 읽는다.
import { z } from 'zod';
import { LAYERS, type DimensionKey, type Film, type QuizItem } from './ontology';
import { checkQuote, type QuoteStatus } from './quote';

export const MAX_ANSWER_CHARS = 600;

export const QuizScore = z.object({
  id: z.string(),
  score: z.number().int().min(0).max(2),
  quote: z.string(),
  reason: z.string(),
  /** 영화 내용과 맞는지 교사가 확인해야 하면 true */
  check: z.boolean(),
});
export const QuizResult = z.object({ items: z.array(QuizScore) });
export type QuizScore = z.infer<typeof QuizScore>;
export type QuizResult = z.infer<typeof QuizResult>;

export const SheetReading = z.object({
  answers: z.array(z.object({ number: z.number().int(), text: z.string() })),
  note: z.string(),
});
export type SheetReading = z.infer<typeof SheetReading>;

export interface QuizRecord {
  id: string;
  createdAt: string;
  filmId: string;
  label: string;
  /** 답을 어떻게 넣었나 */
  source: 'typed' | 'sheet';
  /** 문항 id → 답 */
  answers: Record<string, string>;
  ai?: { items: QuizScore[]; model: string; at: string };
  /** 교사가 고친 점수(문항 id → 0/1/2). 없으면 AI 점수를 쓴다 */
  teacher?: Record<string, number>;
}

export const scoredItems = (film: Film) => film.quiz.filter((q) => q.rubric);

export function buildQuizPrompt(film: Film, answers: Record<string, string>): string {
  const items = scoredItems(film);
  const block = (q: QuizItem) =>
    [`■ ${q.id} (${q.targets} 서랍) 문항: ${q.text}`, ...[2, 1, 0].map((n) => `  ${n}점: ${q.rubric![n].rule}${q.rubric![n].example ? ` 예) "${q.rubric![n].example}"` : ''}`)].join('\n');
  return `[질문지 채점] 당신은 고등학생이 영화를 보고 쓴 질문지 답을 채점하는 평정자입니다. 아래 [채점 기준]만 따릅니다.

[감상한 영화] <${film.title}>(${film.director}, ${film.year})
${film.synopsis ? `줄거리 요약: ${film.synopsis}` : ''}

[채점 기준]
${items.map(block).join('\n\n')}

[반드시 지킬 규칙]
1. [답]의 모든 문항마다 items를 정확히 하나씩, 같은 id로 쓴다.
2. score는 0, 1, 2 가운데 하나다. 그 문항의 기준에만 비추어 정한다. 예시 답과 똑같을 필요는 없다.
3. 글솜씨, 맞춤법, 분량으로 점수를 올리거나 내리지 않는다. 짧아도 기준을 채우면 그 점수를 준다.
4. 다른 문항의 답에 쓴 내용으로 점수를 주지 않는다. 그 문항의 답만 본다.
5. 답이 비었거나 "모르겠다"뿐이면 0점이고 quote는 빈 문자열이다.
6. 영화 내용과 맞는지는 줄거리 요약에 비추어 분명히 어긋날 때만 문제 삼는다. 요약에 없는 장면을 말한 답은 틀렸다고 하지 않고 check를 true로 둔다(교사가 확인한다). 그 밖에는 check가 false다.
7. quote에는 그 답에서 점수의 근거가 된 부분을 띄어쓰기까지 그대로 옮긴다(2~60자). 고쳐 쓰거나 요약하지 않는다.
8. reason에는 왜 그 점수인지 기준에 비추어 한 문장으로 쓴다. 2점이 아니면 무엇이 빠졌는지 쓴다. 학생을 평가하는 말(잘했다, 부족하다)은 쓰지 않는다.
9. 답에 이름 같은 개인정보가 있어도 결과에 옮기지 않는다.

[출력] 지정된 JSON 스키마만 출력한다.

[답]
${items
  .map(
    (q) =>
      `${q.id}: ${
        (answers[q.id] ?? '')
          .trim()
          .slice(0, MAX_ANSWER_CHARS)
          .replace(/\s*\n+\s*/g, ' ') || '(답 없음)'
      }`,
  )
  .join('\n')}`;
}

/** 정리: 문항 순서대로 하나씩. 빠진 문항은 0점으로 채우고 표시. 빈 답은 언제나 0점 */
export function tidyQuiz(r: QuizResult, film: Film, answers: Record<string, string>): { items: QuizScore[]; missing: string[] } {
  const byId = new Map<string, QuizScore>();
  for (const x of r.items) if (!byId.has(x.id)) byId.set(x.id, x);
  const missing: string[] = [];
  const items = scoredItems(film).map((q) => {
    const empty = !(answers[q.id] ?? '').trim();
    const x = byId.get(q.id);
    if (empty) return { id: q.id, score: 0, quote: '', reason: '답이 없음', check: false };
    if (!x) {
      missing.push(q.id);
      return { id: q.id, score: 0, quote: '', reason: '(AI가 이 문항을 채점하지 않음. 교사가 채점하세요)', check: true };
    }
    return { ...x, quote: x.quote.trim(), reason: x.reason.trim() };
  });
  return { items, missing };
}

export const finalScore = (rec: QuizRecord, id: string): number | null => {
  const t = rec.teacher?.[id];
  if (t === 0 || t === 1 || t === 2) return t;
  return rec.ai?.items.find((x) => x.id === id)?.score ?? null;
};

export interface QuizTotal {
  perLayer: { key: DimensionKey; points: number | null }[];
  total: number;
  max: number;
  /** 교사가 고친 문항 수 */
  overridden: number;
}
export function quizTotal(rec: QuizRecord, film: Film): QuizTotal {
  const items = scoredItems(film);
  const perLayer = LAYERS.map((key) => {
    const q = items.find((x) => x.targets === key);
    return { key: key as DimensionKey, points: q ? finalScore(rec, q.id) : null };
  });
  return {
    perLayer,
    total: perLayer.reduce((s, x) => s + (x.points ?? 0), 0),
    max: items.length * 2,
    overridden: items.filter((q) => rec.teacher?.[q.id] !== undefined && rec.teacher[q.id] !== rec.ai?.items.find((x) => x.id === q.id)?.score).length,
  };
}

export const quoteStatusOf = (rec: QuizRecord, id: string): QuoteStatus | null => {
  const x = rec.ai?.items.find((i) => i.id === id);
  return x && x.quote ? checkQuote(x.quote, rec.answers[id] ?? '') : null;
};

export function buildSheetPrompt(film: Film): string {
  return `[활동지 읽기] 사진은 학생이 손으로 쓴 영화 <${film.title}> 감상 질문지입니다. 손글씨를 읽어 문항 번호별로 답을 옮깁니다.

[문항]
1: 영화를 보고 떠오르는 대로 자유롭게 감상을 써 보세요.
${film.quiz.map((q) => `${q.number}: ${q.text}`).join('\n')}

[반드시 지킬 규칙]
1. 학생이 쓴 글자를 그대로 옮긴다. 맞춤법을 고치거나, 문장을 다듬거나, 내용을 보태지 않는다.
2. 읽을 수 없는 글자는 □로 적는다. 짐작해서 채우지 않는다.
3. 인쇄된 문항 글과 안내문은 옮기지 않는다. 학생이 쓴 답만 옮긴다.
4. 사진에 보이는 문항만 answers에 넣는다. 답을 쓰지 않은 문항은 text를 빈 문자열로 둔다.
5. 별점 문항은 색칠하거나 표시한 별의 수를 "별 n개."로 답 앞에 적는다. 알 수 없으면 적지 않는다.
6. 이름, 학년·반·번호는 옮기지 않는다.
7. 사진 위쪽은 이름을 가리려고 검게 칠해져 있다. 그 때문에 문항 글이 가려져 번호가 안 보이는 답은, 바로 아래에 보이는 문항보다 하나 앞 번호의 답으로 본다(예: 가려진 곳 바로 밑에 답이 있고 그다음에 3번 문항이 보이면 그 답은 2번이다).
8. note에는 읽기 어려웠던 곳이나 번호를 짐작한 곳을 한 문장으로 쓴다. 없으면 빈 문자열이다.

[출력] 지정된 JSON 스키마만 출력한다.`;
}

/** 읽은 답을 문항 id에 맞춘다. 1번(자유 감상문)은 따로 돌려준다 */
export function placeReading(r: SheetReading, film: Film): { answers: Record<string, string>; essay: string } {
  const answers: Record<string, string> = {};
  let essay = '';
  for (const a of r.answers) {
    const t = a.text.trim();
    if (!t) continue;
    if (a.number === 1) essay = essay ? `${essay}\n${t}` : t;
    const q = film.quiz.find((x) => x.number === a.number);
    if (q) answers[q.id] = answers[q.id] ? `${answers[q.id]} ${t}` : t;
  }
  return { answers, essay };
}

const KEY = 'film-appreciation-meter:quiz';
export function loadQuiz(): QuizRecord[] {
  try {
    const xs = JSON.parse(localStorage.getItem(KEY) ?? '[]') as QuizRecord[];
    return Array.isArray(xs) ? xs.filter((x) => x && typeof x.id === 'string' && x.answers && typeof x.answers === 'object') : [];
  } catch {
    return [];
  }
}
export function saveQuiz(xs: QuizRecord[]): string | null {
  try {
    localStorage.setItem(KEY, JSON.stringify(xs));
    return null;
  } catch {
    return '브라우저 저장 공간에 저장하지 못했습니다.';
  }
}

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
/** 문항 하나에 한 줄 */
export function quizCsv(xs: QuizRecord[], films: Film[]): string {
  const rows = [['학생 표시', '영화', '문항', '서랍', '답', 'AI 점수', '교사 점수', '최종 점수', 'AI 근거 인용', 'AI 까닭']];
  for (const r of xs) {
    const film = films.find((f) => f.id === r.filmId);
    if (!film) continue;
    for (const q of film.quiz) {
      const a = r.ai?.items.find((x) => x.id === q.id);
      const t = r.teacher?.[q.id];
      rows.push([
        r.label,
        film.title,
        String(q.number),
        q.targets ?? '',
        r.answers[q.id] ?? '',
        a ? String(a.score) : '',
        t === undefined ? '' : String(t),
        q.rubric ? String(finalScore(r, q.id) ?? '') : '',
        a?.quote ?? '',
        a?.reason ?? '',
      ]);
    }
  }
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}
