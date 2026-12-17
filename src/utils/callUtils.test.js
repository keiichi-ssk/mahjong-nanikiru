import { describe, it, expect } from 'vitest';
import { buildCallChoices, callFromOf, callKey } from './callUtils';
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
