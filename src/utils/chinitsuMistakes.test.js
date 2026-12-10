import { describe, it, expect } from 'vitest';
import {
  handToMistakeKey,
  rowsToMistakes,
  addMistakeToList,
  removeMistakeFromList,
} from './chinitsuMistakes';

const HAND_P = ['1p', '1p', '2p', '3p', '4p', '5p', '5p', '6p', '7p', '8p', '9p', '9p', '9p', '9p'];

describe('handToMistakeKey', () => {
  it('共有URLと同じ形式（14桁＋スーツ）にする', () => {
    expect(handToMistakeKey(HAND_P)).toBe('11234556789999p');
  });
});

describe('rowsToMistakes', () => {
  it('正しい行を { id, hand } にし、順序を保つ', () => {
    const rows = [
      { id: 'a', hand: '11234556789999p' },
      { id: 'b', hand: '11122233344455m' },
    ];
    const list = rowsToMistakes(rows);
    expect(list.map(m => m.id)).toEqual(['a', 'b']);
    expect(list[0].hand).toEqual(HAND_P);
    expect(list[1].hand[0]).toBe('1m');
  });

  it('不正な手牌の行・id の無い行は捨てる', () => {
    const rows = [
      { id: 'a', hand: '1123455678999' },     // スーツが無い
      { id: 'b', hand: '11111234567899p' },   // 1 が5枚
      { id: 'c', hand: '1123455678999z' },    // 字牌
      { hand: '11234556789999p' },            // id が無い
      null,
      { id: 'ok', hand: '11234556789999s' },
    ];
    expect(rowsToMistakes(rows).map(m => m.id)).toEqual(['ok']);
  });

  it('配列でなければ空', () => {
    expect(rowsToMistakes(null)).toEqual([]);
    expect(rowsToMistakes(undefined)).toEqual([]);
  });
});

describe('addMistakeToList / removeMistakeFromList', () => {
  const a = { id: 'a', hand: HAND_P };
  const b = { id: 'b', hand: ['1m', '1m', '1m', '2m', '2m', '2m', '3m', '3m', '3m', '4m', '4m', '4m', '5m', '5m'] };

  it('新しい手牌は先頭に足す', () => {
    expect(addMistakeToList([a], b).map(m => m.id)).toEqual(['b', 'a']);
  });

  it('同じ手牌がすでにあれば、取り除いてから先頭に置く（重複させない）', () => {
    const again = { id: 'a', hand: [...HAND_P] };
    expect(addMistakeToList([b, a], again).map(m => m.id)).toEqual(['a', 'b']);
  });

  it('スーツが違えば別の手牌として扱う', () => {
    const sameDigitsS = { id: 'c', hand: HAND_P.map(t => `${t[0]}s`) };
    expect(addMistakeToList([a], sameDigitsS).map(m => m.id)).toEqual(['c', 'a']);
  });

  it('id で取り除く', () => {
    expect(removeMistakeFromList([a, b], 'a').map(m => m.id)).toEqual(['b']);
  });
});
