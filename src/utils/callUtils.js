// 「鳴き判断」（naki-judgment）の選択肢を作る純粋関数。DB / DOM に依存しない。
//
// 他家が切った牌に対して、手牌からできる鳴き方（ポン・大明槓・チーの形ごと）と「鳴かない」を並べる。
// 選択肢は problem.nakiChoices に保存する（「鳴き選択」の {tile, correct} とは別の形）:
//   { call: 'pon'|'kan'|'chi'|'no', tiles: [手牌から出す牌], from: '上家'|'対面'|'下家', correct }
// from（誰が切ったか）は全要素が同じ値を持つ。'no' は必ず1つ入るので、from はいつでも読み出せる。
//
// 「鳴いた後の打牌も問う」問題（立体何切る）では、ポンとチーの選択肢が discards（正解の打牌の配列）を持つ。
//   - 問うかどうかは「discards を持つ選択肢があるか」で決まる（asksDiscard）。正解でない鳴き方は []
//   - 大明槓は持たない（嶺上牌が分からないので打牌を決められない）。'no' も持たない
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
export function buildCallChoices({ tiles, discardedTile, from, correctKeys = [], discards = null }) {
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
  return calls.map(c => {
    const choice = { ...c, from, correct: correctKeys.includes(callKey(c)) };
    if (!discards || !asksDiscardFor(choice)) return choice;
    // 正解の鳴き方だけが打牌の正解を持つ。鳴いた後の手牌で切れない牌（手牌に無い・喰い替え）は落とす
    const legal = new Set(discardOptions(tiles, choice, discardedTile).filter(o => o.allowed).map(o => o.tile));
    const picked = choice.correct ? (discards[callKey(choice)] ?? []).filter(t => legal.has(t)) : [];
    return { ...choice, discards: [...new Set(picked)] };
  });
}

// 鳴いた後の打牌を問える鳴き方か（ポンとチーだけ）
export function asksDiscardFor(choice) {
  return choice?.call === 'pon' || choice?.call === 'chi';
}

// この問題が鳴いた後の打牌まで問うか
export function asksDiscard(choices) {
  return (choices ?? []).some(c => Array.isArray(c.discards));
}

// 鳴いた牌を、横向きに描かれる位置（problemConstants の getMeldTileRole と同じ）に置く。
// 赤5を鳴いた／赤5で鳴いたときに、どの牌が相手から来たかが正しく見えるようにするため
export function placeCalledTile(called, consumed, from) {
  const index = from === '下家' ? consumed.length : from === '対面' ? 1 : 0;
  return [...consumed.slice(0, index), called, ...consumed.slice(index)];
}

// 鳴いてできる副露（problem.melds と同じ形）
export function calledMeld(choice, discardedTile) {
  return { type: choice.call, tiles: placeCalledTile(discardedTile, choice.tiles, choice.from), from: choice.from };
}

// 鳴いた後の手牌（手牌から出す牌を1枚ずつ抜く）
export function handAfterCall(tiles, choice) {
  const rest = [...(tiles ?? [])];
  for (const t of choice.tiles) {
    const i = rest.indexOf(t);
    if (i >= 0) rest.splice(i, 1);
  }
  return rest.sort(compareTiles);
}

// 喰い替えにならないか（天鳳・雀魂と同じく、現物とスジの喰い替えを禁止する）。
//   現物 … 鳴いた牌と同じ牌（赤5も5として同じ）
//   スジ … 両面の形でチーしたときの反対側（3・4 で 5 をチー → 2 は切れない）
export function isKuikae(choice, discardedTile, tile) {
  if (tile[1] !== discardedTile[1]) return false;
  const n = numberOf(discardedTile);
  const t = numberOf(tile);
  if (t === n) return true;
  if (choice.call !== 'chi') return false;
  const [a, b] = choice.tiles.map(numberOf).sort((x, y) => x - y);
  if (a === n + 1 && b === n + 2) return t === n + 3;
  if (a === n - 2 && b === n - 1) return t === n - 3;
  return false;
}

// 鳴いた後に切れる牌の一覧（同じ牌は1つにまとめる）。allowed=false は喰い替えで切れない牌
export function discardOptions(tiles, choice, discardedTile) {
  return [...new Set(handAfterCall(tiles, choice))]
    .map(tile => ({ tile, allowed: !isKuikae(choice, discardedTile, tile) }));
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
