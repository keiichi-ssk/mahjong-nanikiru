// 「鳴き判断」（naki-judgment）の選択肢を作る純粋関数。DB / DOM に依存しない。
//
// 他家が切った牌に対して、手牌からできる鳴き方（ポン・大明槓・チーの形ごと）と「鳴かない」を並べる。
// 選択肢は problem.nakiChoices に保存する（「鳴き選択」の {tile, correct} とは別の形）:
//   { call: 'pon'|'kan'|'chi'|'no', tiles: [手牌から出す牌], from: '上家'|'対面'|'下家', correct }
// from（誰が切ったか）は全要素が同じ値を持つ。'no' は必ず1つ入るので、from はいつでも読み出せる。
//
// api/ からも読み込まれる problemShare.js が使うので、import には拡張子を付ける
import { compareTiles } from './tileUtils.js';
import { MELD_FROMS, relativeWind } from './problemConstants.js';

export const CALL_LABELS = { pon: 'ポン', kan: 'カン', chi: 'チー', no: '鳴かない' };

// 手牌から出す枚数
export const CALL_TILE_COUNT = { pon: 2, kan: 3, chi: 2, no: 0 };

// 赤5（0m/0p/0s）を数字の5として読む
const numberOf = tile => (tile[0] === '0' ? 5 : Number(tile[0]));

// tiles から count 枚を選ぶ組み合わせ。牌の種類が同じ組は1つにまとめる
// （5・5・赤5 からの2枚なら「5と5」「5と赤5」の2通り）
function distinctSets(tiles, count) {
  const found = new Map();
  (function pick(start, chosen) {
    if (chosen.length === count) { found.set(chosen.join(), chosen); return; }
    for (let i = start; i < tiles.length; i++) pick(i + 1, [...chosen, tiles[i]]);
  })(0, []);
  return [...found.values()];
}

// 選択肢を見分けるキー。例 'chi:3p4p' / 'no:'
export function callKey(choice) {
  return `${choice.call}:${choice.tiles.join('')}`;
}

/**
 * その局面の選択肢。出た牌が無ければ空。
 * correctKeys に入っているものだけ correct になる（成り立たなくなったキーは自然に落ちる）
 */
export function buildCallChoices({ tiles, discardedTile, from, correctKeys = [] }) {
  if (!discardedTile) return [];
  const suit = discardedTile[1];
  const n = numberOf(discardedTile);
  const hand = (tiles ?? []).filter(t => t[1] === suit).sort(compareTiles);
  const ofNumber = k => [...new Set(hand.filter(t => numberOf(t) === k))];
  const same = hand.filter(t => numberOf(t) === n);

  const calls = [
    ...distinctSets(same, CALL_TILE_COUNT.pon).map(set => ({ call: 'pon', tiles: set })),
    ...distinctSets(same, CALL_TILE_COUNT.kan).map(set => ({ call: 'kan', tiles: set })),
  ];
  // チーは上家からだけ。字牌に順子は無い
  if (from === '上家' && suit !== 'z') {
    for (const [a, b] of [[n - 2, n - 1], [n - 1, n + 1], [n + 1, n + 2]]) {
      for (const x of ofNumber(a)) for (const y of ofNumber(b)) calls.push({ call: 'chi', tiles: [x, y] });
    }
  }
  calls.push({ call: 'no', tiles: [] });
  return calls.map(c => ({ ...c, from, correct: correctKeys.includes(callKey(c)) }));
}

/**
 * 出た牌を誰が切ったか。
 * 保存済みの選択肢 → 河の最後の牌が出た牌と同じ家 → 上家 の順で決める
 */
export function callFromOf(problem) {
  const saved = (problem.nakiChoices ?? []).find(c => c.call)?.from;
  if (saved) return saved;
  const last = (problem.otherDiscards ?? [])
    .filter(od => problem.discardedTile && od.tiles?.at(-1) === problem.discardedTile)
    .map(od => relativeWind(problem.jikaze, od.player));
  return MELD_FROMS.find(f => last.includes(f)) ?? '上家';
}
