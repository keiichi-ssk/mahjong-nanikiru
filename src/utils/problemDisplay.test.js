import { describe, it, expect } from 'vitest';
import { usesBoardView, usesSuitRemap, showsSituation, drawnTileOf, splitHand, calledDiscardSpot } from './problemDisplay';

describe('usesBoardView', () => {
  it('自作問題は盤面で出す', () => {
    expect(usesBoardView({ isUserProblem: true })).toBe(true);
  });

  it('公式問題は board_view を立てた問題だけ盤面で出す', () => {
    expect(usesBoardView({ id: 1 })).toBe(false);
    expect(usesBoardView({ id: 1, boardView: true })).toBe(true);
    expect(usesBoardView({ id: 1, boardView: false })).toBe(false);
  });

  // 列を追加する前のデータ（boardView が undefined）でも従来表示のままであること
  it('boardView が無い旧データは従来表示', () => {
    expect(usesBoardView({ id: 1, boardView: undefined })).toBe(false);
    expect(usesBoardView({ id: 1, boardView: null })).toBe(false);
  });

  // 画像が局面を示しているので、盤面を並べると同じ情報が二重に出る
  it('問題画像がある問題は盤面を出さない（自作・公式とも）', () => {
    expect(usesBoardView({ isUserProblem: true, questionImageUrl: 'u-abc.png' })).toBe(false);
    expect(usesBoardView({ id: 1, boardView: true, questionImageUrl: '12.png' })).toBe(false);
    // 画像が無ければ従来どおり
    expect(usesBoardView({ isUserProblem: true, questionImageUrl: null })).toBe(true);
  });

  it('problem が無くても落ちない', () => {
    expect(usesBoardView(null)).toBe(false);
    expect(usesBoardView(undefined)).toBe(false);
  });
});

// 画像に卓がそのまま写っているので、状況（局・巡目・ドラ・点数）を並べても二重になる
describe('showsSituation', () => {
  it('問題画像がある問題では状況・ドラ・点数を出さない', () => {
    expect(showsSituation({ id: 1, questionImageUrl: '12.png' })).toBe(false);
    expect(showsSituation({ isUserProblem: true, questionImageUrl: 'u-abc.webp' })).toBe(false);
  });

  it('画像が無ければ従来どおり出す', () => {
    expect(showsSituation({ id: 1 })).toBe(true);
    expect(showsSituation({ id: 1, questionImageUrl: null })).toBe(true);
    expect(showsSituation({ isUserProblem: true })).toBe(true);
  });

  it('problem が無くても落ちない', () => {
    expect(showsSituation(null)).toBe(false);
    expect(showsSituation(undefined)).toBe(false);
  });
});

describe('usesSuitRemap', () => {
  // 実戦の局面を切り取って議論するためのものなので、元の牌姿からずらさない。
  // 出題画面だけでなく X への共有・共有ページも同じ牌姿になる
  it('自作問題は置換しない', () => {
    expect(usesSuitRemap({ isUserProblem: true })).toBe(false);
    expect(usesSuitRemap({ isUserProblem: true, boardView: true })).toBe(false);
  });

  it('公式問題は置換する（暗記防止）', () => {
    expect(usesSuitRemap({ id: 1 })).toBe(true);
    expect(usesSuitRemap({ id: 1, problemType: 'default' })).toBe(true);
    // 盤面で出す公式問題も従来どおり置換する
    expect(usesSuitRemap({ id: 1, boardView: true })).toBe(true);
  });

  it('問題画像付きは置換しない（画像の中の牌と食い違うため）', () => {
    expect(usesSuitRemap({ id: 1, questionImageUrl: '12.png' })).toBe(false);
  });

  it('旧 image-quiz は置換しない', () => {
    expect(usesSuitRemap({ id: 1, problemType: 'image-quiz' })).toBe(false);
  });

  it('problem が無くても落ちない', () => {
    expect(usesSuitRemap(null)).toBe(false);
    expect(usesSuitRemap(undefined)).toBe(false);
  });
});

describe('drawnTileOf（ツモ牌を離して見せるか）', () => {
  const hand14 = ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '1z', '1z', '5z', '5z', '9m'];
  it('手牌から選ぶ問題で、手牌にあり枚数がツモ直後のときだけ', () => {
    for (const problemType of [undefined, 'default', 'riichi-judgment', 'betaori']) {
      expect(drawnTileOf({ tiles: hand14, drawnTile: '9m', problemType })).toBe('9m');
    }
    // 鳴き系は他家の打牌に対する問題なので出さない
    for (const problemType of ['naki-judgment', 'naki-timing', 'naki-choice']) {
      expect(drawnTileOf({ tiles: hand14, drawnTile: '9m', problemType })).toBeNull();
    }
    expect(drawnTileOf({ tiles: hand14, drawnTile: '8m' })).toBeNull();          // 手牌に無い
    expect(drawnTileOf({ tiles: hand14.slice(0, 13), drawnTile: '1m' })).toBeNull(); // 13枚
    expect(drawnTileOf({ tiles: hand14.slice(0, 11), drawnTile: '1m' })).toBe('1m'); // 副露1つ
    expect(drawnTileOf({ tiles: hand14 })).toBeNull();
    expect(drawnTileOf(null)).toBeNull();
  });
});

describe('splitHand', () => {
  it('ツモ牌（同じ牌が複数なら最後の1枚）を分け、元の位置を保つ', () => {
    expect(splitHand(['1z', '5z', '5z'], '5z')).toEqual({
      hand: [{ tile: '1z', index: 0 }, { tile: '5z', index: 1 }],
      drawn: { tile: '5z', index: 2 },
    });
  });
  it('ツモ牌が無ければ全部が手牌', () => {
    expect(splitHand(['1z', '5z'], null)).toEqual({
      hand: [{ tile: '1z', index: 0 }, { tile: '5z', index: 1 }],
      drawn: null,
    });
    expect(splitHand(['1z'], '9m').drawn).toBeNull();
  });
});

describe('calledDiscardSpot（鳴き問題で河のどの牌を強調するか）', () => {
  const base = {
    problemType: 'naki-judgment', jikaze: '南', discardedTile: '5m',
    otherDiscards: [{ player: '東', tiles: ['1z', '5m'] }, { player: '北', tiles: ['5m'] }],
  };
  it('切った人（上家）の河の最後が出た牌なら、その位置', () => {
    expect(calledDiscardSpot(base)).toEqual({ player: '東', index: 1 });
    expect(calledDiscardSpot({ ...base, problemType: 'naki-timing' })).toEqual({ player: '東', index: 1 });
  });
  it('保存済みの「切った人」に従う', () => {
    const p = { ...base, nakiChoices: [{ call: 'no', tiles: [], from: '対面' }] };
    expect(calledDiscardSpot(p)).toEqual({ player: '北', index: 0 });
  });
  it('河の最後と一致しない・河が無い・対象外のタイプは null', () => {
    expect(calledDiscardSpot({ ...base, discardedTile: '9p' })).toBeNull();
    expect(calledDiscardSpot({ ...base, otherDiscards: null })).toBeNull();
    expect(calledDiscardSpot({ ...base, problemType: 'default' })).toBeNull();
    expect(calledDiscardSpot({ ...base, jikaze: null })).toBeNull();
  });
});
