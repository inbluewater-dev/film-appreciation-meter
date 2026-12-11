// 질문에 답하기 — 두 가지 길: ① 하나씩 풀기(퀴즈처럼) ② 활동지 사진 올리기(손글씨를 AI가 읽고, 교사가 확인한 뒤 채점)
import { useState } from 'react';
import { runQuiz, runSheet, type GenerateFn, type ModelId } from '../lib/ai/core';
import { config } from '../lib/config';
import { prepareImage, toPart } from '../lib/image';
import type { Film } from '../lib/ontology';
import { MAX_ANSWER_CHARS, type QuizRecord } from '../lib/quiz';

const primary = 'rounded-full bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50';
const secondary = 'rounded-full border border-slate-300 bg-white px-4 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50';
const MAX_IMAGES = 4;

interface Props {
  film: Film;
  model: ModelId;
  generator: () => Promise<GenerateFn>;
  defaultLabel: string;
  onScored: (rec: QuizRecord) => void;
  /** 활동지 1번(자유 감상문)을 읽었을 때 감상문 칸으로 보낸다 */
  onEssay: (text: string, label: string) => void;
}

type Way = 'step' | 'sheet';
type Stage = 'input' | 'review';

export function QuizPanel({ film, model, generator, defaultLabel, onScored, onEssay }: Props) {
  const items = film.quiz;
  const [way, setWay] = useState<Way>('step');
  const [stage, setStage] = useState<Stage>('input');
  const [label, setLabel] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [i, setI] = useState(0);
  const [files, setFiles] = useState<File[]>([]);
  const [mask, setMask] = useState(15);
  const [previews, setPreviews] = useState<string[]>([]);
  const [masked, setMasked] = useState(false);
  const [readNote, setReadNote] = useState('');
  const [essay, setEssay] = useState('');
  const [source, setSource] = useState<'typed' | 'sheet'>('typed');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const set = (id: string, v: string) => setAnswers((a) => ({ ...a, [id]: v.slice(0, MAX_ANSWER_CHARS) }));
  const answered = items.filter((q) => (answers[q.id] ?? '').trim()).length;

  function reset() {
    setStage('input');
    setAnswers({});
    setI(0);
    setFiles([]);
    setPreviews([]);
    setMasked(false);
    setReadNote('');
    setEssay('');
    setLabel('');
    setError(null);
  }

  async function onFiles(fs: File[], percent = mask) {
    setError(null);
    setMasked(false);
    const imgs = fs.filter((f) => f.type.startsWith('image/')).slice(0, MAX_IMAGES);
    if (fs.length && !imgs.length) setError('사진 파일(JPG, PNG)만 올릴 수 있습니다. PDF로 스캔했다면 그림 파일로 다시 저장해 주세요.');
    setFiles(imgs);
    try {
      setPreviews(await Promise.all(imgs.map((f) => prepareImage(f, percent))));
    } catch (e) {
      setPreviews([]);
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function read() {
    setError(null);
    setBusy('AI가 활동지의 손글씨를 읽는 중… (30초쯤 걸립니다)');
    try {
      const r = await runSheet(await generator(), { film, images: previews.map(toPart), model }, { onStatus: setBusy });
      setAnswers(r.answers);
      setEssay(r.essay);
      setReadNote(r.note);
      setSource('sheet');
      setStage('review');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function score() {
    setError(null);
    setBusy('AI가 답을 채점하는 중… (20초쯤 걸립니다)');
    try {
      const r = await runQuiz(await generator(), { film, answers, model }, { onStatus: setBusy });
      onScored({
        id: `q${Date.now()}`,
        createdAt: new Date().toISOString(),
        filmId: film.id,
        label: label.trim() || defaultLabel,
        source,
        answers,
        ai: { items: r.items, model: config.aiMode === 'gemini' ? r.model : 'mock', at: new Date().toISOString() },
      });
      reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const q = items[i];
  return (
    <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm" data-testid="quiz-panel">
      <h2 className="text-base font-bold tracking-tight">2. 질문에 답하기</h2>
      <label className="block">
        <span className="text-sm text-slate-600">학생 표시 (이름 대신)</span>
        <input
          aria-label="학생 표시"
          value={label}
          maxLength={20}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={defaultLabel}
          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
      </label>

      {stage === 'input' && (
        <>
          <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1 text-sm" role="tablist" aria-label="답 넣는 방법">
            {(
              [
                ['step', '하나씩 풀기'],
                ['sheet', '활동지 사진 올리기'],
              ] as const
            ).map(([id, name]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={way === id}
                onClick={() => setWay(id)}
                className={`rounded px-2 py-1.5 ${way === id ? 'bg-white font-semibold shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
              >
                {name}
              </button>
            ))}
          </div>

          {way === 'step' && q && (
            <div className="space-y-2" data-testid="quiz-step">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>
                  질문 {i + 1} / {items.length}
                </span>
                <span className="flex gap-1" aria-hidden="true">
                  {items.map((x, n) => (
                    <span key={x.id} className={`h-1.5 w-6 rounded-full ${n === i ? 'bg-indigo-700' : (answers[x.id] ?? '').trim() ? 'bg-indigo-300' : 'bg-slate-200'}`} />
                  ))}
                </span>
              </div>
              <p className="text-sm font-medium text-slate-900">{q.text}</p>
              <textarea
                aria-label={`질문 ${i + 1}의 답`}
                rows={6}
                value={answers[q.id] ?? ''}
                onChange={(e) => set(q.id, e.target.value)}
                placeholder="여기에 답을 씁니다"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
              <div className="flex justify-between gap-2">
                <button type="button" className={secondary} disabled={i === 0} onClick={() => setI(i - 1)}>
                  이전
                </button>
                {i < items.length - 1 ? (
                  <button type="button" className={primary} onClick={() => setI(i + 1)}>
                    다음
                  </button>
                ) : (
                  <button
                    type="button"
                    className={primary}
                    disabled={answered === 0}
                    onClick={() => {
                      setSource('typed');
                      setStage('review');
                    }}
                  >
                    답 확인하기
                  </button>
                )}
              </div>
              <p className="text-xs text-slate-500">정답을 맞히는 시험이 아닙니다. 영화를 어떻게 보았는지 알아보는 질문입니다. 모르는 질문은 비워 두고 넘어가도 됩니다.</p>
            </div>
          )}

          {way === 'sheet' && (
            <div className="space-y-2" data-testid="quiz-sheet">
              <label className="block">
                <span className="text-sm text-slate-600">활동지 사진 (JPG·PNG, {MAX_IMAGES}장까지)</span>
                <input
                  type="file"
                  multiple
                  accept="image/*"
                  aria-label="활동지 사진"
                  className="mt-1 block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm"
                  onChange={(e) => {
                    void onFiles([...(e.target.files ?? [])]);
                    e.target.value = '';
                  }}
                />
              </label>
              {previews.length > 0 && (
                <>
                  <label className="block text-sm">
                    <span className="text-slate-600">위쪽 가리기 {mask}% (이름 칸이 검게 가려지게 맞추세요)</span>
                    <input
                      type="range"
                      min={0}
                      max={40}
                      value={mask}
                      aria-label="위쪽 가리기"
                      className="mt-1 block w-full"
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setMask(v);
                        void onFiles(files, v);
                      }}
                    />
                  </label>
                  <div className="flex gap-2 overflow-x-auto">
                    {previews.map((p, n) => (
                      <img key={n} src={p} alt={`활동지 ${n + 1}쪽 (가린 뒤)`} className="h-48 rounded border border-slate-300" />
                    ))}
                  </div>
                  <label className="flex items-start gap-2 text-sm text-slate-700">
                    <input type="checkbox" className="mt-1" checked={masked} onChange={() => setMasked(!masked)} />
                    <span>이름과 학번이 가려진 것을 확인했습니다. 가린 사진만 AI로 보냅니다.</span>
                  </label>
                  <button type="button" className={`${primary} w-full`} disabled={!!busy || !masked} onClick={read}>
                    {busy ? '읽는 중…' : '글자 읽기'}
                  </button>
                </>
              )}
              <p className="text-xs text-slate-500">휴대폰으로 찍거나 스캔한 사진을 올립니다. 손글씨는 AI가 잘못 읽을 수 있어, 읽은 글을 확인하고 고친 뒤에 채점합니다.</p>
            </div>
          )}
        </>
      )}

      {stage === 'review' && (
        <div className="space-y-3" data-testid="quiz-review">
          <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {source === 'sheet'
              ? '활동지에서 읽은 글입니다. 사진과 견주어 틀린 글자를 고치세요(□는 읽지 못한 글자). 학생이 쓴 그대로 두고, 내용을 다듬지 않습니다.'
              : '답을 확인하세요. 고칠 곳이 있으면 여기서 고칩니다.'}
            {readNote && <span className="mt-1 block">AI 메모: {readNote}</span>}
          </p>
          {essay && (
            <div className="rounded-md border border-slate-200 p-2 text-xs text-slate-700">
              <p>1번(자유 감상문)도 읽었습니다. 감상문 판정은 ‘자유 감상문’ 쪽에서 따로 합니다.</p>
              <button type="button" className={`${secondary} mt-1`} onClick={() => onEssay(essay, label.trim() || defaultLabel)}>
                감상문 칸에 넣기
              </button>
            </div>
          )}
          {items.map((x) => (
            <label key={x.id} className="block">
              <span className="text-xs text-slate-600">
                {x.number}. {x.text}
              </span>
              <textarea
                aria-label={`${x.number}번 답`}
                rows={3}
                value={answers[x.id] ?? ''}
                onChange={(e) => set(x.id, e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          ))}
          <div className="flex gap-2">
            <button type="button" className={secondary} disabled={!!busy} onClick={() => setStage('input')}>
              돌아가기
            </button>
            <button type="button" className={`${primary} flex-1`} disabled={!!busy || answered === 0} onClick={score}>
              {busy ? '채점 중…' : '채점하기'}
            </button>
          </div>
        </div>
      )}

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
      <p className="text-xs text-slate-500">답과 사진은 AI(Google Gemini 무료 등급)로 보내지며 Google 제품 개선에 쓰일 수 있습니다. 이름·학교 등 개인정보는 넣지 마세요.</p>
    </section>
  );
}
