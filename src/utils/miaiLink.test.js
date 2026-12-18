import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { parseMjaiTile, readMiaiLink, snapshotFromMjai } from './miaiLink';
// 実際に Miai からコピーしたリンクの中身（対局者名だけ伏せてある）
import discardData from './__fixtures__/miai-discard.json';
import callData from './__fixtures__/miai-call.json';

const toLink = data =>
  `https://riichi.miai.moe/e#d=${deflateRawSync(JSON.stringify(data)).toString('base64url')}`;

// 小さな局面を作る。自分は席0（親）で、最後の出来事に手牌を付ける
const HAND13 = ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '1p', '2p', '3p', 'E'];
function position(middle, last, { tehai, seat = 0, start = {} } = {}) {
  return {
    seat, east: false, mode: 'balanced', source: null,
    events: [
      { type: 'start_game', names: ['A', 'B', 'C', 'D'] },
      { type: 'start_kyoku', bakaze: 'S', kyoku: 1, honba: 0, kyotaku: 0, oya: 0,
        scores: [25000, 25000, 25000, 25000], dora_marker: '1m', tehais: [], ...start },
      ...middle,
      { ...last, tehai_seat: seat, tehai },
    ],
  };
}
const draw = { type: 'tsumo', actor: 0, pai: 'E' };
const cut = (actor, pai, tsumogiri = false) => ({ type: 'dahai', actor, pai, tsumogiri });

describe('parseMjaiTile', () => {
  it('数牌・赤5・字牌を牌コードにする', () => {
    expect(['1m', '9s', '5mr', '5pr', '5sr', 'E', 'S', 'W', 'N', 'P', 'F', 'C'].map(parseMjaiTile))
      .toEqual(['1m', '9s', '0m', '0p', '0s', '1z', '2z', '3z', '4z', '5z', '6z', '7z']);
  });
  it('分からない牌・不正な値は null', () => {
    expect(['?', '0m', '1z', '6mr', 'toString', null].map(parseMjaiTile)).toEqual(Array(6).fill(null));
  });
});

describe('実際のリンク', () => {
  it('打牌選択: 手牌・副露・状況・点数がそろう', async () => {
    const { ok, kind, problem } = await readMiaiLink(toLink(discardData));
    expect(ok).toBe(true);
    expect(kind).toBe('discard');
    expect(problem).toMatchObject({
      tiles: ['4m', '6m', '8m', '8m', '3s', '0s', '7s', '6z'],
      melds: [
        { type: 'pon', tiles: ['5z', '5z', '5z'], from: '対面' },
        { type: 'chi', tiles: ['3p', '4p', '5p'], from: '上家' },
      ],
      dora: '8m', kanDora: null,
      bakaze: '東', kyoku: 1, honba: 1, jikaze: '東', junme: 13,
      // 西家のリーチ棒が反映された、その時点の点数
      scores: { 東: 26000, 南: 26000, 西: 24000, 北: 22000, kyotaku: 2000 },
      discardedTile: null,
      drawnTile: '8m',
      title: '東1局 1本場 13巡目',
    });
  });

  it('打牌選択: 河・ツモ切り・リーチ宣言牌・他家の副露', async () => {
    const { problem } = await readMiaiLink(toLink(discardData));
    const river = Object.fromEntries(problem.otherDiscards.map(d => [d.player, d]));
    expect(river['西'].tiles[river['西'].riichiIndex]).toBe('9m');
    expect(river['西'].tiles.at(-1)).toBe('9m');
    expect(river['西'].riichiIndex).toBe(river['西'].tiles.length - 2);
    expect(river['南'].melds).toEqual([{ type: 'pon', tiles: ['1z', '1z', '1z'], from: '対面' }]);
    expect(river['東'].melds).toEqual([]);   // 自分の副露は problem.melds だけが持つ
    expect(river['北'].tiles.slice(0, 3)).toEqual(['1p', '1p', '5z']);
    expect(river['北'].tsumogiri.slice(0, 3)).toEqual([true, true, false]);
    for (const d of problem.otherDiscards) expect(d.tsumogiri).toHaveLength(d.tiles.length);
  });

  it('鳴き選択: 手牌13枚と、切られた牌が入る', async () => {
    const { ok, kind, problem } = await readMiaiLink(toLink(callData));
    expect(ok).toBe(true);
    expect(kind).toBe('call');
    expect(problem.tiles).toHaveLength(13);
    expect(problem.discardedTile).toBe('3z');
    expect(problem.drawnTile).toBeNull();   // 他家が切った直後はツモしていない
    expect(problem.problemType).toBe('naki-judgment');
    expect(problem.nakiChoices.at(-1)).toEqual({ call: 'no', tiles: [], from: '下家', correct: false });
    expect(problem.junme).toBe(4);
    expect(problem.otherDiscards.find(d => d.player === '南').tiles.at(-1)).toBe('3z');
  });

  it('対局者名を持ち込まない', async () => {
    const data = structuredClone(callData);
    data.events[0].names = ['ひみつの名前', 'B', 'C', 'D'];
    const { problem } = await readMiaiLink(toLink(data));
    expect(JSON.stringify(problem)).not.toContain('ひみつの名前');
  });
});

describe('副露とカンドラ', () => {
  const meldsOf = (data, wind) => snapshotFromMjai(data).snapshot.seats[wind].melds;

  it('鳴いた牌は横向きになる位置に置く（赤5）', () => {
    const tehai = HAND13.slice(0, 11);
    const pon = target => position(
      [cut(target, '5pr')],
      { type: 'pon', actor: 0, target, pai: '5pr', consumed: ['5p', '5p'] }, { tehai });
    expect(meldsOf(pon(3), '東')).toEqual([{ type: 'pon', tiles: ['0p', '5p', '5p'], from: '北' }]);
    expect(meldsOf(pon(2), '東')).toEqual([{ type: 'pon', tiles: ['5p', '0p', '5p'], from: '西' }]);
    expect(meldsOf(pon(1), '東')).toEqual([{ type: 'pon', tiles: ['5p', '5p', '0p'], from: '南' }]);
  });

  it('加槓は元のポンを置き換え、カンドラが増える', () => {
    const data = position([
      cut(1, '5s'),
      { type: 'pon', actor: 2, target: 1, pai: '5s', consumed: ['5s', '5s'] },
      cut(2, '1s'),
      { type: 'kakan', actor: 2, pai: '5sr', consumed: ['5s', '5s', '5s'] },
      { type: 'tsumo', actor: 2, pai: '?' },
      cut(2, '2s'),
      { type: 'dora', dora_marker: 'P' },
    ], draw, { tehai: [...HAND13, 'E'] });
    expect(meldsOf(data, '西')).toEqual([{ type: 'kakan', tiles: ['5s', '5s', '5s', '0s'], from: '南' }]);
    expect(snapshotFromMjai(data).snapshot).toMatchObject({ dora: '2m', kanDora: ['6z'] });
  });

  it('大明槓・暗槓', () => {
    const data = position([
      cut(1, '9p'),
      { type: 'daiminkan', actor: 3, target: 1, pai: '9p', consumed: ['9p', '9p', '9p'] },
      { type: 'ankan', actor: 2, consumed: ['5m', '5m', '5m', '5mr'] },
    ], draw, { tehai: [...HAND13, 'E'] });
    expect(meldsOf(data, '北')).toEqual([{ type: 'kan', tiles: ['9p', '9p', '9p', '9p'], from: '南' }]);
    const [ankan] = meldsOf(data, '西');
    expect(ankan).toMatchObject({ type: 'ankan', from: null });
    expect(ankan.tiles[1]).toBe('0m');   // 両端は裏向きなので、赤は見える位置に置く
  });

  it('親が席0以外でも風を正しく割り当てる', () => {
    const data = position([cut(2, '1s')], draw, { tehai: [...HAND13, 'E'], start: { oya: 2, kyoku: 3 } });
    const { snapshot } = snapshotFromMjai(data);
    expect(snapshot.jikaze).toBe('西');
    expect(snapshot.seats['東'].discards).toEqual(['1s']);
  });
});

describe('読み込めないもの', () => {
  const reasonOf = async v => {
    const r = await readMiaiLink(typeof v === 'string' ? v : toLink(v));
    expect(r.ok).toBe(false);
    return r.reason;
  };

  it('Miai のリンクではない文字列', async () => {
    for (const v of ['', 'https://example.com/e#d=abc', 'https://riichi.miai.moe/e']) {
      expect(await reasonOf(v)).toContain('ではないようです');
    }
    expect((await readMiaiLink(null)).ok).toBe(false);
  });
  it('途中で切れたリンク', async () => {
    expect(await reasonOf(toLink(discardData).slice(0, -200))).toContain('途中で切れて');
  });
  it('三人麻雀', async () => {
    const data = position([], draw, { tehai: [...HAND13, 'E'], start: { scores: [35000, 35000, 35000] } });
    expect(await reasonOf(data)).toContain('4人麻雀');
  });
  it('牌が決まっていない局面', async () => {
    expect(await reasonOf(position([], draw, { tehai: [...HAND13, '?'] }))).toContain('牌が決まっていない');
    expect(await reasonOf(position([cut(1, '?')], draw, { tehai: [...HAND13, 'E'] }))).toContain('牌が決まっていない');
  });
  it('手牌の枚数が合わない局面', async () => {
    expect(await reasonOf(position([], draw, { tehai: HAND13 }))).toContain('打牌の直前');
  });
});
