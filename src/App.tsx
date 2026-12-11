// 영화 감상 측정기 — 감상문 → 문장 나누기 → 온톨로지 지표로 AI 판정(근거 인용 대조) → 감상 프로파일 → 사람 판정과 일치도
import { useMemo, useRef, useState } from 'react';
import { AgreementView } from './components/AgreementView';
import { Cabinet } from './components/Cabinet';
import { DimChip } from './components/Chip';
import { QuizPanel } from './components/QuizPanel';
import { QuizResultView } from './components/QuizResultView';
import { CriteriaView } from './components/CriteriaView';
import { RatingTable } from './components/RatingTable';
import { SentenceTable } from './components/SentenceTable';
import { DEFAULT_MODEL, MODELS, runJudge, type GenerateFn, type ModelId } from './lib/ai/core';
import { mockGenerate } from './lib/ai/mock';
import { config } from './lib/config';
import { downloadBlob, safeName, svgString, svgToPng } from './lib/download';
import { ONTOLOGY } from './lib/ontology';
import { profileOf, promptsFor } from './lib/profile';
import { MAX_ESSAY_CHARS } from './lib/prompt';
import { loadQuiz, quizCsv, quizTotal, saveQuiz, type QuizRecord } from './lib/quiz';
import { checkQuote } from './lib/quote';
import { SAMPLE_ESSAYS } from './lib/samples';
import type { Rating } from './lib/schema';
import { splitSentences } from './lib/segment';
import { exportJson, importJson, loadEssays, raterNames, saveEssays, toCsv, type EssayRecord } from './lib/storage';

type Tab = 'profile' | 'sentences' | 'rate' | 'agreement' | 'criteria';
const TABS: { id: Tab; label: string; needsEssay: boolean }[] = [
  { id: 'profile', label: '감상 프로파일', needsEssay: true },
  { id: 'sentences', label: '문장별 판정', needsEssay: true },
  { id: 'rate', label: '사람 판정', needsEssay: true },
  { id: 'agreement', label: '일치도', needsEssay: true },
  { id: 'criteria', label: '판정 기준(온톨로지)', needsEssay: false },
];
const primary = 'rounded-full bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50';
const secondary = 'rounded-full border border-slate-300 bg-white px-4 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50';

async function generator(): Promise<GenerateFn> {
  if (config.aiMode !== 'gemini') return mockGenerate;
  try {
    return (await import('./lib/ai/gemini')).geminiGenerate;
  } catch {
    throw new Error('사이트가 새 버전으로 바뀌었습니다. 새로고침(F5)한 뒤 다시 눌러 주세요.');
  }
}

export default function App() {
  const [essays, setEssaysState] = useState<EssayRecord[]>(() => loadEssays());
  const [currentId, setCurrentId] = useState<string | null>(() => loadEssays()[0]?.id ?? null);
  const [filmId, setFilmId] = useState(ONTOLOGY.films[0]?.id ?? '');
  const [label, setLabel] = useState('');
  const [text, setText] = useState('');
  const [model, setModel] = useState<ModelId>(DEFAULT_MODEL);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('profile');
  const [rater, setRater] = useState(() => raterNames(loadEssays())[0] ?? '연구자');
  /** 재는 방법: 자유 감상문(스스로 연 서랍) / 질문에 답하기(물었을 때 할 수 있는가) */
  const [mode, setMode] = useState<'essay' | 'quiz'>('essay');
  const [quizzes, setQuizzesState] = useState<QuizRecord[]>(() => loadQuiz());
  const [quizId, setQuizId] = useState<string | null>(() => loadQuiz()[0]?.id ?? null);
  const cabinetRef = useRef<SVGSVGElement | null>(null);
  const importRef = useRef<HTMLInputElement | null>(null);

  const film = ONTOLOGY.films.find((f) => f.id === filmId) ?? ONTOLOGY.films[0];
  const current = essays.find((e) => e.id === currentId) ?? null;
  const preview = useMemo(() => splitSentences(text), [text]);
  const raters = raterNames(essays);
  const profile = useMemo(() => (current?.ai ? profileOf(current.ai.judgements) : null), [current]);
  const currentFilm = current ? (ONTOLOGY.films.find((f) => f.id === current.filmId) ?? film) : film;
  const quoteStats = useMemo(() => {
    const s = { exact: 0, partial: 0, missing: 0 };
    if (current?.ai) for (const j of current.ai.judgements) if (j.quote) s[checkQuote(j.quote, current.sentences.find((x) => x.id === j.id)?.text ?? '')]++;
    return s;
  }, [current]);

  /** 인용이 붙지 않은 문장 — 대개 어느 서랍도 열지 않은 '기타' */
  const noQuote = useMemo(() => {
    const js = current?.ai?.judgements ?? [];
    const none = js.filter((j) => !j.quote);
    return { total: none.length, etc: none.filter((j) => j.primary === '기타').length };
  }, [current]);

  const setEssays = (xs: EssayRecord[]) => {
    setEssaysState(xs);
    const err = saveEssays(xs);
    if (err) setError(err);
  };
  const setQuizzes = (xs: QuizRecord[]) => {
    setQuizzesState(xs);
    const err = saveQuiz(xs);
    if (err) setError(err);
  };
  const currentQuiz = quizzes.find((q) => q.id === quizId) ?? null;
  const quizFilm = currentQuiz ? (ONTOLOGY.films.find((f) => f.id === currentQuiz.filmId) ?? film) : film;
  const nextQuizLabel = () => {
    for (let i = quizzes.length + 1; ; i++) if (!quizzes.some((q) => q.label === `학생 ${i}`)) return `학생 ${i}`;
  };
  const nextLabel = () => {
    for (let i = essays.length + 1; ; i++) if (!essays.some((e) => e.label === `학생 ${i}`)) return `학생 ${i}`;
  };

  async function judge() {
    setError(null);
    setNotice(null);
    const sentences = splitSentences(text.slice(0, MAX_ESSAY_CHARS));
    if (!sentences.length) return;
    setBusy(`AI가 ${sentences.length}문장을 판정하는 중… (30초쯤 걸립니다)`);
    try {
      const r = await runJudge(await generator(), { film, sentences, model }, { onStatus: setBusy });
      const rec: EssayRecord = {
        id: String(Date.now()),
        createdAt: new Date().toISOString(),
        filmId: film.id,
        label: label.trim() || nextLabel(),
        text,
        sentences,
        ai: { judgements: r.result.judgements, summary: r.result.summary, model: config.aiMode === 'gemini' ? r.model : 'mock', at: new Date().toISOString(), missing: r.missing },
        ratings: {},
      };
      setEssays([rec, ...essays]);
      setCurrentId(rec.id);
      setTab('profile');
      setText('');
      setLabel('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  function rate(sid: string, r: Rating | null) {
    if (!current) return;
    const mine = { ...(current.ratings[rater] ?? {}) };
    if (r) mine[sid] = r;
    else delete mine[sid];
    setEssays(essays.map((e) => (e.id === current.id ? { ...e, ratings: { ...e.ratings, [rater]: mine } } : e)));
  }

  async function exportFig(kind: 'png' | 'svg') {
    const svg = cabinetRef.current;
    if (!svg || !current) return;
    const name = `${safeName(current.label)}_감상프로파일`;
    if (kind === 'svg') downloadBlob(`${name}.svg`, new Blob([svgString(svg)], { type: 'image/svg+xml' }));
    else downloadBlob(`${name}.png`, await svgToPng(svg));
  }

  function onImport(f: File) {
    setError(null);
    f.text()
      .then((t) => {
        const r = importJson(t, essays);
        setEssays(r.essays);
        setNotice(`가져오기: 새 감상문 ${r.added}편, 사람 판정을 합친 감상문 ${r.merged}편`);
        if (!currentId && r.essays[0]) setCurrentId(r.essays[0].id);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }

  const len = text.length;
  return (
    <div className="min-h-screen bg-stone-100 text-slate-900">
      <header className="bg-slate-950 text-white">
        <div className="perfs" aria-hidden="true" />
        <div className="mx-auto max-w-[100rem] px-4 py-6 sm:py-8">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">영화 감상 측정기</h1>
          <p className="mt-2 max-w-3xl text-sm text-slate-300 sm:text-base">
            학생이 영화를 어떻게 보았는지 감상문과 질문으로 살펴봅니다. 스스로 여는 서랍은 프로파일로, 물었을 때 할 수 있는 것은 점수로 보여 줍니다.
          </p>
          <ol className="mt-5 flex flex-wrap gap-2 text-sm" aria-label="쓰는 순서">
            {['영화 고르기', '감상문 넣기 또는 질문에 답하기', '프로파일과 점수 읽기', '사람 판정과 견주기'].map((t, n) => (
              <li key={t} className="flex items-center gap-2 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5">
                <span className="font-mono text-xs text-amber-300">S#{n + 1}</span>
                <span className="text-slate-100">{t}</span>
              </li>
            ))}
          </ol>
        </div>
        <div className="perfs" aria-hidden="true" />
        {config.aiMode === 'mock' && <p className="bg-amber-50 px-4 py-1.5 text-center text-xs text-amber-900">샘플 모드 — 실제 AI 대신 낱말 규칙으로 흉내 낸 판정을 보여 줍니다</p>}
      </header>

      <main className="mx-auto grid max-w-[100rem] gap-6 px-4 py-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <aside className="space-y-5">
          <section className="space-y-2 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-bold tracking-tight">1. 영화</h2>
            <select aria-label="영화" value={film.id} onChange={(e) => setFilmId(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm">
              {ONTOLOGY.films.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title} ({f.director}, {f.year})
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-500">
              {film.rating} · {film.runtimeMinutes}분 · 학생에게 줄 발문: “{film.prompts.find((p) => !p.targets)?.text}”
            </p>
          </section>

          <div className="grid grid-cols-2 gap-1 rounded-full border border-stone-200 bg-white p-1 text-sm shadow-sm" role="tablist" aria-label="재는 방법">
            {(
              [
                ['essay', '자유 감상문'],
                ['quiz', '질문에 답하기'],
              ] as const
            ).map(([id, name]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={mode === id}
                onClick={() => setMode(id)}
                className={`rounded-full px-2 py-2 ${mode === id ? 'bg-slate-900 font-semibold text-white' : 'text-slate-700 hover:bg-slate-100'}`}
              >
                {name}
              </button>
            ))}
          </div>
          <p className="-mt-3 px-1 text-xs text-slate-500">
            {mode === 'essay' ? '자유 감상문: 학생이 스스로 어느 서랍을 여는지 봅니다.' : '질문에 답하기: 서랍마다 질문을 주고, 물었을 때 할 수 있는지를 0·1·2점으로 봅니다.'}
          </p>

          {mode === 'quiz' && film.quiz.length > 0 && (
            <QuizPanel
              film={film}
              model={model}
              generator={generator}
              defaultLabel={nextQuizLabel()}
              onScored={(rec) => {
                setQuizzes([rec, ...quizzes]);
                setQuizId(rec.id);
              }}
              onEssay={(t, l) => {
                setText(t);
                setLabel(l);
                setMode('essay');
              }}
            />
          )}

          {mode === 'essay' && (
            <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold tracking-tight">2. 감상문</h2>
              <label className="block">
                <span className="text-sm text-slate-600">학생 표시 (이름 대신)</span>
                <input
                  aria-label="학생 표시"
                  value={label}
                  maxLength={20}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={nextLabel()}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </label>
              <label className="block">
                <span className="text-sm text-slate-600">감상문 파일 (TXT·MD)</span>
                <input
                  type="file"
                  aria-label="감상문 파일"
                  accept=".txt,.md,text/plain,text/markdown"
                  className="mt-1 block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (!f) return;
                    setError(null);
                    if (!/\.(txt|md)$/i.test(f.name)) {
                      setError('TXT·MD 파일만 읽을 수 있습니다. 한글·워드 파일은 본문을 복사해 붙여 넣으세요.');
                      return;
                    }
                    try {
                      const t = (await f.text())
                        .replace(/^\uFEFF/, '')
                        .replace(/\r\n?/g, '\n')
                        .trim();
                      if (!t) throw new Error('empty');
                      if (t.includes('\uFFFD')) setNotice('글자가 깨져 보이면 파일을 UTF-8로 다시 저장하거나 본문을 복사해 붙여 넣으세요.');
                      setText(t);
                    } catch {
                      setError('파일에서 글을 읽지 못했습니다. 본문을 복사해 붙여 넣으세요.');
                    }
                  }}
                />
              </label>
              <label className="block">
                <span className="text-sm text-slate-600">또는 감상문 붙여 넣기</span>
                <textarea
                  aria-label="감상문"
                  rows={9}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="학생이 쓴 감상문을 그대로 붙여 넣으세요"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </label>
              <p className="text-xs text-slate-500">
                {preview.length}문장으로 나뉩니다 · {len.toLocaleString()}자{len > MAX_ESSAY_CHARS && <span className="text-amber-700"> · 앞 {MAX_ESSAY_CHARS.toLocaleString()}자만 판정</span>}
              </p>
              <div className="flex flex-wrap gap-1.5 text-xs">
                <span className="text-slate-500">가상 감상문:</span>
                {SAMPLE_ESSAYS.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    title={s.note}
                    className="rounded border border-slate-300 px-1.5 py-0.5 hover:bg-slate-100"
                    onClick={() => {
                      setText(s.text);
                      setLabel(s.label);
                    }}
                  >
                    {s.label.replace('가상 감상문 ', '')}
                  </button>
                ))}
              </div>
              {config.aiMode === 'gemini' && (
                <label className="block">
                  <span className="text-sm text-slate-600">AI 모델</span>
                  <select
                    aria-label="AI 모델"
                    value={model}
                    onChange={(e) => setModel(e.target.value as ModelId)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {(Object.keys(MODELS) as ModelId[]).map((m) => (
                      <option key={m} value={m}>
                        {MODELS[m]}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button type="button" className={`${primary} w-full`} disabled={!!busy || preview.length === 0} onClick={judge}>
                {busy ? '판정 중…' : '판정하기'}
              </button>
              {busy && (
                <p role="status" className="text-sm text-indigo-800">
                  {busy}
                </p>
              )}
              {error && (
                <p role="alert" className="text-sm text-red-700">
                  {error}
                </p>
              )}
              <p className="text-xs text-slate-500">
                감상문은 AI(Google Gemini 무료 등급)로 보내지며 Google 제품 개선에 쓰일 수 있습니다. 학생 이름·학교 등 개인정보는 지우고 넣으세요. 가상 감상문은 설계용으로 새로 쓴 글입니다.
              </p>
            </section>
          )}

          {quizzes.length > 0 && (
            <section className="space-y-2 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold tracking-tight">
                저장된 질문지 ({quizzes.length}) <span className="text-xs font-normal text-slate-500">이 브라우저</span>
              </h2>
              <ul className="space-y-1.5 text-sm" aria-label="저장된 질문지">
                {quizzes.map((q) => {
                  const f = ONTOLOGY.films.find((x) => x.id === q.filmId);
                  const t = f ? quizTotal(q, f) : null;
                  return (
                    <li key={q.id} className={`flex items-center gap-2 rounded-md px-1.5 py-1 ${mode === 'quiz' && q.id === quizId ? 'bg-indigo-50' : ''}`}>
                      <button
                        type="button"
                        className="min-w-0 flex-1 truncate text-left hover:underline"
                        onClick={() => {
                          setQuizId(q.id);
                          setMode('quiz');
                        }}
                      >
                        {q.label}
                      </button>
                      {t && (
                        <span className="shrink-0 text-xs text-slate-500">
                          {t.total}/{t.max}
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label={`질문지 ${q.label} 지우기`}
                        className="shrink-0 text-xs text-slate-400 hover:text-red-700"
                        onClick={() => {
                          const rest = quizzes.filter((x) => x.id !== q.id);
                          setQuizzes(rest);
                          if (quizId === q.id) setQuizId(rest[0]?.id ?? null);
                        }}
                      >
                        지우기
                      </button>
                    </li>
                  );
                })}
              </ul>
              <button
                type="button"
                className={secondary}
                onClick={() => downloadBlob(`영화감상측정_질문지_${new Date().toISOString().slice(0, 10)}.csv`, new Blob([quizCsv(quizzes, ONTOLOGY.films)], { type: 'text/csv;charset=utf-8' }))}
              >
                질문지 CSV (엑셀)
              </button>
            </section>
          )}

          {essays.length > 0 && (
            <section className="space-y-2 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold tracking-tight">
                저장된 감상문 ({essays.length}) <span className="text-xs font-normal text-slate-500">이 브라우저</span>
              </h2>
              <ul className="space-y-1.5 text-sm" aria-label="저장된 감상문">
                {essays.map((e) => {
                  const p = e.ai ? profileOf(e.ai.judgements) : null;
                  return (
                    <li key={e.id} className={`flex items-center gap-2 rounded-md px-1.5 py-1 ${e.id === currentId ? 'bg-indigo-50' : ''}`}>
                      <button
                        type="button"
                        className="min-w-0 flex-1 truncate text-left hover:underline"
                        onClick={() => {
                          setCurrentId(e.id);
                          setMode('essay');
                        }}
                      >
                        {e.label}
                      </button>
                      <span className="flex shrink-0 gap-0.5">
                        {p?.openedLayers.map((k) => (
                          <span key={k} className="h-2.5 w-2.5 rounded-sm" style={{ background: ONTOLOGY.dimensions.find((d) => d.key === k)?.color }} title={k} />
                        ))}
                      </span>
                      <span className="shrink-0 text-xs text-slate-400" title="사람 평정자 수">
                        사람 {Object.keys(e.ratings).filter((r) => Object.keys(e.ratings[r]).length).length}
                      </span>
                      <button
                        type="button"
                        className="shrink-0 text-xs text-slate-400 hover:text-red-700"
                        aria-label={`${e.label} 지우기`}
                        onClick={() => {
                          const rest = essays.filter((x) => x.id !== e.id);
                          setEssays(rest);
                          if (currentId === e.id) setCurrentId(rest[0]?.id ?? null);
                        }}
                      >
                        지우기
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <section className="space-y-2 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-bold tracking-tight">연구 자료</h2>
            <p className="text-xs text-slate-500">다른 평정자에게 파일을 보내 판정을 받은 뒤 다시 가져오면, 사람 판정이 평정자별로 합쳐집니다.</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={secondary}
                disabled={!essays.length}
                onClick={() => downloadBlob(`영화감상측정_연구자료_${new Date().toISOString().slice(0, 10)}.json`, new Blob([exportJson(essays)], { type: 'application/json' }))}
              >
                JSON 내보내기
              </button>
              <button type="button" className={secondary} onClick={() => importRef.current?.click()}>
                JSON 가져오기
              </button>
              <button
                type="button"
                className={secondary}
                disabled={!essays.length}
                onClick={() => downloadBlob(`영화감상측정_문장별판정_${new Date().toISOString().slice(0, 10)}.csv`, new Blob([toCsv(essays)], { type: 'text/csv' }))}
              >
                CSV (엑셀)
              </button>
              <input
                ref={importRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                aria-label="연구 자료 가져오기"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onImport(f);
                  e.target.value = '';
                }}
              />
            </div>
            {notice && <p className="text-xs text-emerald-800">{notice}</p>}
          </section>
        </aside>

        <section className="min-w-0 space-y-4">
          {mode === 'quiz' ? (
            currentQuiz ? (
              <QuizResultView
                rec={currentQuiz}
                film={quizFilm}
                onTeacher={(id, sc) =>
                  setQuizzes(
                    quizzes.map((q) => {
                      if (q.id !== currentQuiz.id) return q;
                      const teacher = { ...(q.teacher ?? {}) };
                      if (sc === null) delete teacher[id];
                      else teacher[id] = sc;
                      return { ...q, teacher };
                    }),
                  )
                }
              />
            ) : (
              <div className="viewfinder rounded-2xl border border-stone-200 bg-white px-10 py-20 text-center text-slate-500 shadow-sm" data-testid="quiz-empty">
                <p>왼쪽에서 질문에 하나씩 답하거나, 손으로 쓴 활동지 사진을 올린 뒤 ‘채점하기’를 누르세요.</p>
                <p className="mt-1 text-sm">결과: 지각·이해·해석·평가 서랍마다 0·1·2점(합계 8점), 답에서 인용한 근거와 까닭. 채점 기준은 온톨로지에 적어 둔 시안입니다.</p>
              </div>
            )
          ) : (
            <>
              {current && (
                <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
                  <div className="slate-stripes" aria-hidden="true" />
                  <div className="p-5">
                    <h2 className="text-xl font-bold tracking-tight">{current.label}</h2>
                    <p className="text-xs text-slate-500">
                      &lt;{currentFilm.title}&gt; · 문장 {current.sentences.length}개 · {current.ai ? `판정 ${current.ai.model === 'mock' ? '샘플' : current.ai.model}` : '판정 없음'} ·{' '}
                      {new Date(current.createdAt).toLocaleString('ko-KR')}
                    </p>
                    {current.ai && (
                      <>
                        <p className="mt-2 text-slate-800">{current.ai.summary}</p>
                        <p className="mt-3 rounded-xl bg-stone-100 px-3 py-2 text-sm text-slate-700" data-testid="quote-stats">
                          근거 인용 대조 — 문장 {current.sentences.length}개 가운데 인용 {quoteStats.exact + quoteStats.partial + quoteStats.missing}개: 문장에 있음 {quoteStats.exact} · 부분 일치{' '}
                          {quoteStats.partial} · 문장에 없음 {quoteStats.missing}
                          {noQuote.total > 0 && (
                            <span>
                              {' '}
                              · 인용 없는 문장 {noQuote.total}개(어느 서랍도 열지 않은 ‘기타’ {noQuote.etc}개)
                            </span>
                          )}
                          {current.ai.missing.length > 0 && <span className="text-amber-700"> · AI가 판정하지 않아 ‘기타’로 둔 문장: {current.ai.missing.join(', ')}</span>}
                        </p>
                      </>
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1" role="tablist">
                  {TABS.filter((t) => current || !t.needsEssay).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={tab === t.id}
                      onClick={() => setTab(t.id)}
                      className={`rounded-full px-4 py-1.5 text-sm ${tab === t.id ? 'bg-slate-900 font-semibold text-white' : 'border border-slate-300 bg-white hover:bg-slate-100'}`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                {tab === 'profile' && current?.ai && (
                  <div className="flex gap-2">
                    <button type="button" className={secondary} onClick={() => exportFig('png')}>
                      PNG
                    </button>
                    <button type="button" className={secondary} onClick={() => exportFig('svg')}>
                      SVG
                    </button>
                  </div>
                )}
              </div>

              {!current && tab !== 'criteria' && (
                <div className="viewfinder rounded-2xl border border-stone-200 bg-white px-10 py-20 text-center text-slate-500 shadow-sm">
                  <p>왼쪽에 감상문을 넣고 ‘판정하기’를 누르세요. 가상 감상문 A~D로 바로 시험할 수 있습니다.</p>
                  <p className="mt-1 text-sm">
                    결과: 감상 프로파일(네 서랍과 향유·참여), 문장별 판정과 근거, 사람 판정과의 일치도(Cohen’s κ). 판정 기준은 ‘판정 기준(온톨로지)’ 탭에서 볼 수 있습니다.
                  </p>
                </div>
              )}

              {tab === 'profile' && current && profile && (
                <div className="space-y-4">
                  <p className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700" data-testid="profile-note">
                    자유 감상문은 학생이 <b>스스로 어느 서랍을 여는지</b>를 보여 줍니다. 쓰지 않은 서랍이 ‘못 하는 것’인지 ‘묻지 않아서 안 쓴 것’인지는 여기서 알 수 없으므로, 점수는 내지 않습니다.
                    점수는{' '}
                    <button type="button" className="font-semibold text-indigo-800 underline" onClick={() => setMode('quiz')}>
                      질문에 답하기
                    </button>
                    에서 서랍마다 따로 물어 냅니다.
                  </p>
                  <Cabinet
                    ref={cabinetRef}
                    profile={profile}
                    title={current.label}
                    subtitle={`<${currentFilm.title}>(${currentFilm.director}, ${currentFilm.year}) 감상문 · 온톨로지 v${ONTOLOGY.version}`}
                  />
                  {profile.closedLayers.length > 0 && (
                    <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm text-sm" data-testid="next-prompts">
                      <h3 className="font-semibold">열지 않은 서랍을 여는 발문</h3>
                      <p className="text-xs text-slate-500">온톨로지에 적어 둔 발문 가운데, 이 감상문이 열지 않은 서랍을 겨냥한 것입니다(AI가 만든 것이 아님).</p>
                      <ul className="mt-2 space-y-1.5">
                        {promptsFor(currentFilm, profile.closedLayers).map((p) => (
                          <li key={p.order} className="flex flex-wrap items-start gap-2">
                            {p.targets && <DimChip k={p.targets} />}
                            <span className="min-w-0 flex-1">{p.text}</span>
                            {p.source && <span className="text-xs text-slate-400">{p.source}</span>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
              {tab === 'sentences' && current?.ai && (
                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
                  <SentenceTable sentences={current.sentences} judgements={current.ai.judgements} />
                </div>
              )}
              {tab === 'rate' && current && (
                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
                  <RatingTable sentences={current.sentences} ai={current.ai?.judgements} raters={raters} rater={rater} onRater={setRater} ratings={current.ratings[rater] ?? {}} onRate={rate} />
                </div>
              )}
              {tab === 'agreement' && current && (
                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
                  <AgreementView essays={essays} current={current} />
                </div>
              )}
              {tab === 'criteria' && (
                <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
                  <CriteriaView film={currentFilm} />
                </div>
              )}
            </>
          )}
        </section>
      </main>

      <footer className="mx-auto max-w-[100rem] px-4 pb-8 text-xs text-slate-500">
        판정은 온톨로지의 판정 지표를 따른 AI 초안이며 교사가 확인합니다. 본보기: Purves & Rippere(1968), PISA 2018 읽기 채점 지침의 꼴. 판정 기준 근거: 「영화와 삶」·「영화 감상과 비평」(2022 개정).
        · 디지털도서관연구 기말 프로그램
      </footer>
    </div>
  );
}
