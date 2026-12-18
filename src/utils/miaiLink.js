// Miai Riichi Viewer の「局面のリンク」→ BoardSnapshot（utils/importBoard.js の中間形式）。
// DB / DOM に依存しない純粋関数（判定や変換をコンポーネントに書き戻さないこと）。
//
//   https://riichi.miai.moe/e#d=<base64url(deflate-raw(JSON))>
//   JSON = { seat, east, mode, source, events }   events は mjai 形式の出来事の列
//
// ★ リンクの中身だけで完結する。Miai のサーバーやアプリへは通信しない。
// ★ 対局者名（start_game.names）も入っているが、problem には一切持ち込まない。
//
// 天鳳形式（tenhouPaifu.js）との違い:
//   - 局の途中（問いたい局面）で終わっている。最後の出来事が「いまの局面」
//   - 自分の手牌は最後の出来事に tehai として入っているので、再生して求めない
//   - 他家のツモと配牌は '?'（分からない）
//   - 点数と供託は reach_accepted で動くので、★その時点の値★になる
//     （tenhouPaifu.js は局の開始時の値のまま）

import { getDoraFromIndicator } from './tileUtils.js';
import { relativeWind } from './problemConstants.js';
import { makeBoardSnapshot, snapshotToProblem, WINDS } from './importBoard.js';
import { inflateBase64Url } from './problemShare.js';
import { buildCallChoices } from './callUtils.js';

// 貼り付けを受け付ける長さ。1局の終盤でも 3000 文字程度
export const MAX_MIAI_LINK_LENGTH = 20000;

const HONORS = { E: '1z', S: '2z', W: '3z', N: '4z', P: '5z', F: '6z', C: '7z' };
const BAKAZE = { E: '東', S: '南', W: '西', N: '北' };

// mjai の牌 → 牌コード。赤5は 5mr / 5pr / 5sr。分からない牌（'?'）や不正な値は null
export function parseMjaiTile(pai) {
  if (typeof pai !== 'string') return null;
  if (Object.hasOwn(HONORS, pai)) return HONORS[pai];
  if (/^5[mps]r$/.test(pai)) return `0${pai[1]}`;
  return /^[1-9][mps]$/.test(pai) ? pai : null;
}

// 画面にそのまま出せる理由を持つエラー。これ以外の例外は「壊れたリンク」として扱う
class MiaiLinkError extends Error {}

function tileOrThrow(pai) {
  const tile = parseMjaiTile(pai);
  if (!tile) throw new MiaiLinkError('まだ牌が決まっていない所がある局面は読み込めません');
  return tile;
}

// 鳴いた牌を、横向きに描かれる位置（problemConstants の getMeldTileRole と同じ）に置く。
// 赤5を鳴いた／赤5で鳴いたときに、どの牌が相手から来たかが正しく見えるようにするため
function placeCalledTile(called, consumed, from) {
  const index = from === '下家' ? consumed.length : from === '対面' ? 1 : 0;
  return [...consumed.slice(0, index), called, ...consumed.slice(index)];
}

/**
 * mjai の出来事の列 → { snapshot, kind }。
 *   kind 'discard' … 自分の打牌の直前（何切る）
 *   kind 'call'    … 他家が切った直後（鳴くかどうか）。切られた牌は snapshot.lastDiscard
 * 扱えない局面は MiaiLinkError を投げる
 */
export function snapshotFromMjai({ seat, events }) {
  const start = events[1];
  if (start.scores.length !== 4) throw new MiaiLinkError('4人麻雀の局面だけに対応しています');

  const windOf = p => WINDS[(p - start.oya + 4) % 4];
  const players = [0, 1, 2, 3].map(() => ({
    melds: [], discards: [], tsumogiri: [], riichiIndex: null, reaching: false,
  }));
  const indicators = [tileOrThrow(start.dora_marker)];
  let scores = start.scores;
  let kyotaku = start.kyotaku * 1000;   // mjai はリーチ棒の本数、アプリは点数
  let junme = 0;                        // 自分のツモ回数（tenhouPaifu.js と同じ数え方）

  for (const e of events.slice(2)) {
    const p = players[e.actor];
    switch (e.type) {
      case 'tsumo':
        if (e.actor === seat) junme++;
        break;
      case 'dahai':
        if (p.reaching) { p.riichiIndex = p.discards.length; p.reaching = false; }
        p.discards.push(tileOrThrow(e.pai));
        p.tsumogiri.push(e.tsumogiri === true);
        break;
      case 'reach':
        p.reaching = true;
        break;
      case 'reach_accepted':
        scores = e.scores ?? scores.map((v, i) => (i === e.actor ? v - 1000 : v));
        kyotaku += 1000;
        break;
      case 'chi':
      case 'pon':
      case 'daiminkan': {
        const from = windOf(e.target);
        p.melds.push({
          type: e.type === 'daiminkan' ? 'kan' : e.type,
          tiles: placeCalledTile(
            tileOrThrow(e.pai), e.consumed.map(tileOrThrow), relativeWind(windOf(e.actor), from),
          ),
          from,   // BoardSnapshot は絶対風で持つ
        });
        break;
      }
      case 'kakan': {
        // 赤5が混ざっていても同じ牌と分かるように 0 を 5 に寄せて元のポンを探す
        const plain = t => t.replace('0', '5');
        const tile = tileOrThrow(e.pai);
        const i = p.melds.findIndex(m => m.type === 'pon' && plain(m.tiles[0]) === plain(tile));
        if (i < 0) throw new Error('kakan without pon');
        p.melds[i] = { ...p.melds[i], type: 'kakan', tiles: [...p.melds[i].tiles, tile] };
        break;
      }
      case 'ankan': {
        // 両端は裏向きに描かれるので、赤5は表に見える2枚目に置く
        const tiles = e.consumed.map(tileOrThrow).sort();
        p.melds.push({ type: 'ankan', tiles: [tiles[1], tiles[0], tiles[2], tiles[3]], from: null });
        break;
      }
      case 'dora':
        indicators.push(tileOrThrow(e.dora_marker));
        break;
      default:
        throw new MiaiLinkError('対局の途中の局面だけを読み込めます');
    }
  }

  const last = events[events.length - 1];
  const hand = last.tehai.map(tileOrThrow);
  const total = hand.length + players[seat].melds.length * 3;
  let kind;
  if (last.actor === seat && last.type !== 'dahai' && total === 14) kind = 'discard';
  else if (last.actor !== seat && last.type === 'dahai' && total === 13) kind = 'call';
  else throw new MiaiLinkError('自分の打牌の直前か、他家が切った直後の局面だけを読み込めます');

  const doras = indicators.map(getDoraFromIndicator);
  const snapshot = makeBoardSnapshot({
    bakaze:  BAKAZE[start.bakaze] ?? null,
    kyoku:   start.kyoku,
    honba:   start.honba,
    junme,
    jikaze:  windOf(seat),
    dora:    doras[0],
    kanDora: doras.length > 1 ? doras.slice(1) : null,
    kyotaku,
    scores:  Object.fromEntries(scores.map((v, i) => [windOf(i), v])),
    seats: Object.fromEntries(players.map((p, i) => [windOf(i), {
      hand:        i === seat ? hand : [],
      melds:       p.melds,
      discards:    p.discards,
      tsumogiri:   p.tsumogiri,
      riichiIndex: p.riichiIndex,
    }])),
    lastDiscard: kind === 'call'
      ? { wind: windOf(last.actor), tile: tileOrThrow(last.pai) }
      : null,
    // 引いてきた牌。鳴いた直後の局面では null が入っている
    drawnTile: kind === 'discard' ? parseMjaiTile(last.tehai_drawn) : null,
  });
  return { snapshot, kind };
}

function hasPosition(data) {
  const events = data?.events;
  if (!Array.isArray(events) || events.length < 3) return false;
  const start = events[1];
  const last = events[events.length - 1];
  return start?.type === 'start_kyoku'
    && Array.isArray(start.scores)
    && Number.isInteger(data.seat) && data.seat >= 0 && data.seat < start.scores.length
    && Array.isArray(last?.tehai) && last.tehai_seat === data.seat;
}

function titleOf({ bakaze, kyoku, honba, junme }) {
  return `${bakaze}${kyoku}局${honba > 0 ? ` ${honba}本場` : ''}${junme > 0 ? ` ${junme}巡目` : ''}`;
}

/**
 * 貼り付けられたリンクを読む。
 * 返り値 { ok: true, problem, kind } または { ok: false, reason: '画面に出せる理由' }。
 * problem は盤面とタイトルだけ（正解・解説はリンクに無い）。kind 'call' は「鳴き判断」として返す
 */
export async function readMiaiLink(text) {
  const param = String(text ?? '').trim().match(/^https:\/\/riichi\.miai\.moe\/e\/?(?:\?[^#]*)?#d=([A-Za-z0-9_-]+)$/)?.[1];
  if (!param || param.length > MAX_MIAI_LINK_LENGTH) {
    return { ok: false, reason: 'Miai の「局面のリンク」ではないようです' };
  }
  try {
    const data = JSON.parse(await inflateBase64Url(param));
    if (!hasPosition(data)) return { ok: false, reason: 'リンクに局面が入っていません' };
    const { snapshot, kind } = snapshotFromMjai(data);
    const problem = { ...snapshotToProblem(snapshot), title: titleOf(snapshot) };
    // 他家が切った直後は「鳴くか・どう鳴くか」を問う局面。誰が切ったかはここでしか確実に
    // 分からないので、選択肢まで作っておく（正解は人が選ぶ）
    if (kind === 'call') {
      problem.problemType = 'naki-judgment';
      problem.nakiChoices = buildCallChoices({
        ...problem, from: relativeWind(snapshot.jikaze, snapshot.lastDiscard.wind),
      });
    }
    return { ok: true, kind, problem };
  } catch (e) {
    return {
      ok: false,
      reason: e instanceof MiaiLinkError ? e.message : 'リンクを読み取れませんでした。途中で切れていないか確認してください',
    };
  }
}
