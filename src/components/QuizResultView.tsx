// 질문지 채점 결과 — 서랍마다 0/1/2점, 답에서 인용한 근거와 까닭, 교사가 고칠 수 있는 점수
import type { Film } from '../lib/ontology';
import { finalScore, quizTotal, quoteStatusOf, type QuizRecord } from '../lib/quiz';
import { QUOTE_LABEL } from '../lib/quote';
import { DimChip } from './Chip';

function Marked({ text, quote }: { text: string; quote: string }) {
  const s = quote ? text.indexOf(quote) : -1;
  if (s < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, s)}
      <mark className="rounded bg-yellow-200 px-0.5">{quote}</mark>
      {text.slice(s + quote.length)}
    </>
  );
}

const SCORE_STYLE = ['bg-slate-200 text-slate-700', 'bg-amber-200 text-amber-900', 'bg-emerald-200 text-emerald-900'];

export function QuizResultView({ rec, film, onTeacher }: { rec: QuizRecord; film: Film; onTeacher: (id: string, score: number | null) => void }) {
  const t = quizTotal(rec, film);
  return (
    <div className="space-y-4" data-testid="quiz-result">
      <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
        <div className="slate-stripes" aria-hidden="true" />
        <div className="p-5">
          <h2 className="text-xl font-bold tracking-tight">{rec.label}</h2>
          <p className="text-xs text-slate-500">
            &lt;{film.title}&gt; · 질문지 {rec.source === 'sheet' ? '(활동지 사진에서 읽음)' : '(직접 입력)'} · {rec.ai ? `채점 ${rec.ai.model === 'mock' ? '샘플' : rec.ai.model}` : '채점 없음'} ·{' '}
            {new Date(rec.createdAt).toLocaleString('ko-KR')}
          </p>
          <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <p className="text-sm text-slate-600">질문지 점수 (시안)</p>
            <p className="text-3xl font-bold text-slate-900" data-testid="quiz-total">
              {t.total}
              <span className="text-base font-normal text-slate-500"> / {t.max}점</span>
            </p>
            <p className="flex flex-wrap gap-2 text-sm">
              {t.perLayer.map((x) => (
                <span key={x.key} className="inline-flex items-center gap-1">
                  <DimChip k={x.key} />
                  <span className="font-semibold">{x.points ?? '-'}</span>
                </span>
              ))}
            </p>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            서랍마다 문항 하나를 0·1·2점으로 채점합니다(채점 기준은 온톨로지에 적어 둔 것). 점수는 AI의 초안이며 교사가 고칠 수 있습니다{t.overridden ? ` · 교사가 고친 문항 ${t.overridden}개` : ''}.
            향유·참여 문항은 채점하지 않습니다. 문항이 서랍마다 하나뿐이고 기준을 검증하지 않은 시안입니다.
          </p>
        </div>
      </div>

      {film.quiz.map((q) => {
        const a = rec.ai?.items.find((x) => x.id === q.id);
        const ans = rec.answers[q.id] ?? '';
        const fs = q.rubric ? finalScore(rec, q.id) : null;
        const qs = quoteStatusOf(rec, q.id);
        const teacher = rec.teacher?.[q.id];
        return (
          <article key={q.id} className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm text-sm" data-testid={`quiz-item-${q.number}`}>
            <div className="flex flex-wrap items-start gap-2">
              {q.targets && <DimChip k={q.targets} />}
              <h3 className="min-w-0 flex-1 font-semibold">
                {q.number}. {q.text}
              </h3>
              {q.rubric ? (
                <span className={`rounded px-2 py-0.5 text-sm font-bold ${SCORE_STYLE[fs ?? 0]}`} data-testid={`quiz-score-${q.number}`}>
                  {fs ?? '-'}점
                </span>
              ) : (
                <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">채점하지 않음</span>
              )}
            </div>
            <p className="mt-2 whitespace-pre-wrap rounded-md bg-slate-50 px-3 py-2 text-slate-900">
              {ans.trim() ? <Marked text={ans} quote={a?.quote ?? ''} /> : <span className="text-slate-400">(답 없음)</span>}
            </p>
            {q.rubric && a && (
              <>
                <p className="mt-2 text-slate-700">
                  <span className="text-xs text-slate-500">AI {a.score}점 · 까닭: </span>
                  {a.reason}
                </p>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                  {qs && (
                    <span className={qs === 'exact' ? 'text-emerald-700' : qs === 'partial' ? 'text-amber-700' : 'text-red-700'}>근거 인용: 답에 {qs === 'exact' ? '있음' : QUOTE_LABEL[qs]}</span>
                  )}
                  {a.check && <span className="text-amber-700">영화 내용과 맞는지 교사 확인 필요</span>}
                  <label className="ml-auto flex items-center gap-1">
                    교사 점수
                    <select
                      aria-label={`${q.number}번 교사 점수`}
                      value={teacher ?? ''}
                      onChange={(e) => onTeacher(q.id, e.target.value === '' ? null : Number(e.target.value))}
                      className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-sm text-slate-900"
                    >
                      <option value="">AI 점수 그대로</option>
                      <option value="0">0점</option>
                      <option value="1">1점</option>
                      <option value="2">2점</option>
                    </select>
                  </label>
                </p>
                <details className="mt-2 text-xs text-slate-600">
                  <summary className="cursor-pointer text-slate-500">채점 기준 보기</summary>
                  <ul className="mt-1 space-y-1">
                    {[2, 1, 0].map((n) => (
                      <li key={n}>
                        <span className="font-semibold">{n}점</span> {q.rubric![n].rule}
                        {q.rubric![n].example && <span className="text-slate-400"> 예) “{q.rubric![n].example}”</span>}
                      </li>
                    ))}
                  </ul>
                  {q.source && <p className="mt-1 text-slate-400">문항 출처: {q.source}</p>}
                </details>
              </>
            )}
            {!q.rubric && q.note && <p className="mt-1 text-xs text-slate-500">{q.note}</p>}
          </article>
        );
      })}
    </div>
  );
}
