// 감상 점수(시안) — AI가 아니라 프로그램이 프로파일에서 규칙으로 계산한다.
// 네 서랍(지각·이해·해석·평가)마다 25점: 열지 않음 0 / 보조로만 10 / 주 문장 1개 20 / 주 문장 2개 이상 25.
// 향유·참여는 서랍장 밖이라 점수에 넣지 않는다. 배점과 수준 구분점은 실제 학생 자료로 맞추기 전의 시안이다.
import { LAYERS, type DimensionKey } from './ontology';
import type { Profile } from './profile';

export const SCORE_RULE = [
  { label: '열지 않음', points: 0 },
  { label: '보조 차원으로만 열음', points: 10 },
  { label: '주 차원 문장 1개', points: 20 },
  { label: '주 차원 문장 2개 이상', points: 25 },
] as const;

export interface Score {
  total: number;
  /** 1~5수준 (20점 간격) */
  level: 1 | 2 | 3 | 4 | 5;
  perLayer: { key: DimensionKey; points: number; why: string }[];
}

export function layerPoints(primary: number, secondary: number): { points: number; why: string } {
  if (primary >= 2) return { points: 25, why: `주 ${primary}문장` };
  if (primary === 1) return { points: 20, why: '주 1문장' };
  if (secondary >= 1) return { points: 10, why: '보조로만' };
  return { points: 0, why: '열지 않음' };
}

export const levelOf = (total: number): Score['level'] => (total >= 80 ? 5 : total >= 60 ? 4 : total >= 40 ? 3 : total >= 20 ? 2 : 1);

export function scoreOf(profile: Profile): Score {
  const perLayer = LAYERS.map((key) => ({ key, ...layerPoints(profile.dims[key].primary, profile.dims[key].secondary) }));
  const total = perLayer.reduce((a, x) => a + x.points, 0);
  return { total, level: levelOf(total), perLayer };
}
