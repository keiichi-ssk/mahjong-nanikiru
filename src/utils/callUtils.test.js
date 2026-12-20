import { describe, it, expect } from 'vitest';
import {
  buildCallChoices, callFromOf, callKey, asksDiscard, handAfterCall, calledMeld, isKuikae, discardOptions,
} from './callUtils';
import { judgeNakiJudgment } from './judgeUtils';
import { remapProblem } from './tileUtils';

const keys = (tiles, discardedTile, from = '上家') =>
  buildCallChoices({ tiles, discardedTile, from }).map(callKey);

describe('buildCallChoices', () => {
  it('ポンと、チーの形ごとの選択肢が並ぶ', () => {
    expect(keys(['3p', '4p', '5p', '5p', '6p', '7p', '5s', '1z'], '5p')).toEqual([
      'pon:5p5p', 'chi:3p4p', 'chi:4p6p', 'chi:6p7p', 'no:',
    ]);
  });

  it('チーは上家からだけ', () => {
    for (const from of ['対面', '下家']) {
      expect(keys(['3p', '4p', '5p', '5p'], '5p', from)).toEqual(['pon:5p5p', 'no:']);
    }
  });

  it('赤5を使う形と使わない形は別の選択肢', () => {
    expect(keys(['5m', '5m', '0m'], '5m')).toEqual(['pon:5m5m', 'pon:5m0m', 'kan:5m5m0m', 'no:']);
    expect(keys(['4s', '5s', '0s'], '3s')).toEqual(['chi:4s5s', 'chi:4s0s', 'no:']);
  });

  it('赤5が出ても5として鳴ける', () => {
    expect(keys(['5p', '5p', '4p', '6p'], '0p')).toEqual(['pon:5p5p', 'chi:4p6p', 'no:']);
  });

  it('端の牌で範囲外の形を作らない・字牌はチーできない', () => {
    expect(keys(['2m', '3m', '0m'], '1m')).toEqual(['chi:2m3m', 'no:']);
    expect(keys(['7m', '8m'], '9m')).toEqual(['chi:7m8m', 'no:']);
    expect(keys(['1z', '3z', '4z'], '2z')).toEqual(['no:']);
  });

  it('出た牌が無ければ空', () => {
    expect(keys(['1m', '1m'], null)).toEqual([]);
  });

  it('手牌を変えて成り立たなくなった正解は落ちる', () => {
    const make = tiles => buildCallChoices({
      tiles, discardedTile: '5p', from: '上家', correctKeys: ['pon:5p5p', 'no:'],
    }).filter(c => c.correct).map(callKey);
    expect(make(['5p', '5p'])).toEqual(['pon:5p5p', 'no:']);
    expect(make(['5p', '6p'])).toEqual(['no:']);
  });
});

describe('judgeNakiJudgment', () => {
  const choices = buildCallChoices({
    tiles: ['3p', '4p', '5p', '5p', '6p'], discardedTile: '5p', from: '上家', correctKeys: ['chi:3p4p', 'no:'],
  });
  it('種類と形の両方が合ったときだけ正解（複数正解はどれでもよい）', () => {
    expect(judgeNakiJudgment(choices, 'chi:3p4p')).toBe(true);
    expect(judgeNakiJudgment(choices, 'no:')).toBe(true);
    expect(judgeNakiJudgment(choices, 'chi:4p6p')).toBe(false);
    expect(judgeNakiJudgment(choices, 'pon:5p5p')).toBe(false);
    expect(judgeNakiJudgment(choices, null)).toBe(false);
    expect(judgeNakiJudgment(null, 'no:')).toBe(false);
  });
  it('スーツ置換しても選択肢と正誤が対応する', () => {
    const p = remapProblem({ nakiChoices: choices }, { m: 'p', p: 's', s: 'm' });
    expect(p.nakiChoices[1]).toEqual({ call: 'chi', tiles: ['3s', '4s'], from: '上家', correct: true });
    expect(judgeNakiJudgment(p.nakiChoices, 'chi:3s4s')).toBe(true);
  });
});

describe('callFromOf', () => {
  const p = { jikaze: '東', discardedTile: '5p', otherDiscards: [{ player: '西', tiles: ['1m', '5p'] }] };
  it('保存済みの値 → 河の最後の牌 → 上家 の順', () => {
    expect(callFromOf({ ...p, nakiChoices: [{ call: 'no', tiles: [], from: '下家' }] })).toBe('下家');
    expect(callFromOf(p)).toBe('対面');
    expect(callFromOf({})).toBe('上家');
  });
});

describe('鳴いた後の打牌（立体何切る）', () => {
  const tiles = ['2m', '3m', '4m', '6m', '7m', '9m', '9m', '1p', '2p', '3p', '1z', '1z', '1z'];
  const chi34 = { call: 'chi', tiles: ['3m', '4m'], from: '上家' };

  it('鳴いた後の手牌と副露', () => {
    expect(handAfterCall(tiles, chi34)).toEqual(['2m', '6m', '7m', '9m', '9m', '1p', '2p', '3p', '1z', '1z', '1z']);
    expect(calledMeld(chi34, '5m')).toEqual({ type: 'chi', tiles: ['5m', '3m', '4m'], from: '上家' });
    expect(calledMeld({ call: 'pon', tiles: ['9m', '9m'], from: '下家' }, '9m').tiles).toEqual(['9m', '9m', '9m']);
  });

  it('現物とスジの喰い替えは切れない', () => {
    // 34 で 5 をチー → 5 と 2 は切れない
    expect(isKuikae(chi34, '5m', '5m')).toBe(true);
    expect(isKuikae(chi34, '5m', '0m')).toBe(true);
    expect(isKuikae(chi34, '5m', '2m')).toBe(true);
    expect(isKuikae(chi34, '5m', '6m')).toBe(false);
    expect(isKuikae(chi34, '5m', '2p')).toBe(false);
    // 67 で 5 をチー → 8 は切れない / 46 で 5 をチー（嵌張）→ 5 だけ
    expect(isKuikae({ call: 'chi', tiles: ['6m', '7m'] }, '5m', '8m')).toBe(true);
    expect(isKuikae({ call: 'chi', tiles: ['4m', '6m'] }, '5m', '2m')).toBe(false);
    expect(isKuikae({ call: 'chi', tiles: ['4m', '6m'] }, '5m', '8m')).toBe(false);
    // ポンは同じ牌だけ
    expect(isKuikae({ call: 'pon', tiles: ['9m', '9m'] }, '9m', '9m')).toBe(true);
    expect(isKuikae({ call: 'pon', tiles: ['9m', '9m'] }, '9m', '6m')).toBe(false);
  });

  it('打牌の一覧は同じ牌を1つにまとめ、喰い替えの牌に印を付ける', () => {
    expect(discardOptions(['2m', '3m', '4m', '9m', '9m'], chi34, '5m')).toEqual([
      { tile: '2m', allowed: false }, { tile: '9m', allowed: true },
    ]);
  });

  it('打牌まで問う選択肢を作る: 正解のポン・チーだけが正解の打牌を持ち、切れない牌は落ちる', () => {
    const choices = buildCallChoices({
      tiles, discardedTile: '5m', from: '上家', correctKeys: ['chi:3m4m'],
      discards: { 'chi:3m4m': ['9m', '2m', '8s'], 'chi:4m6m': ['9m'] },
    });
    expect(asksDiscard(choices)).toBe(true);
    const byKey = Object.fromEntries(choices.map(c => [callKey(c), c]));
    expect(byKey['chi:3m4m'].discards).toEqual(['9m']);   // 2m は喰い替え・8s は手牌に無い
    expect(byKey['chi:4m6m'].discards).toEqual([]);        // 正解でない鳴き方は空
    expect(byKey['no:'].discards).toBeUndefined();
    expect(asksDiscard(buildCallChoices({ tiles, discardedTile: '5m', from: '上家' }))).toBe(false);
  });

  it('判定: 打牌まで問う問題は鳴き方と打牌の両方が合って正解', () => {
    const choices = buildCallChoices({
      tiles, discardedTile: '5m', from: '上家', correctKeys: ['chi:3m4m', 'no:'],
      discards: { 'chi:3m4m': ['9m', '1z'] },
    });
    expect(judgeNakiJudgment(choices, 'chi:3m4m', '9m')).toBe(true);
    expect(judgeNakiJudgment(choices, 'chi:3m4m', '1z')).toBe(true);
    expect(judgeNakiJudgment(choices, 'chi:3m4m', '6m')).toBe(false);
    expect(judgeNakiJudgment(choices, 'chi:3m4m', null)).toBe(false);
    expect(judgeNakiJudgment(choices, 'chi:4m6m', '9m')).toBe(false);
    expect(judgeNakiJudgment(choices, 'no:', null)).toBe(true);
  });

  it('スーツ置換で打牌の正解も入れ替わる', () => {
    const choices = buildCallChoices({
      tiles, discardedTile: '5m', from: '上家', correctKeys: ['chi:3m4m'], discards: { 'chi:3m4m': ['9m'] },
    });
    const p = remapProblem({ nakiChoices: choices }, { m: 's', p: 'm', s: 'p' });
    expect(p.nakiChoices.find(c => c.correct).discards).toEqual(['9s']);
  });
});
