import { describe, it, expect } from 'vitest';
import { generateChinitsuHand, analyzeDiscard, computeBestDiscards, judgeChinitsu, isWinningHand, evaluateAnswer } from './chinitsuUtils';

describe('generateChinitsuHand', () => {
  it('筒子1p〜9pのみ・14枚・各牌4枚以内で生成される', () => {
    for (let i = 0; i < 20; i++) {
      const hand = generateChinitsuHand();
      expect(hand).toHaveLength(14);
      expect(hand.every(t => /^[1-9]p$/.test(t))).toBe(true);
      const counts = {};
      hand.forEach(t => { counts[t] = (counts[t] ?? 0) + 1; });
      expect(Object.values(counts).every(c => c <= 4)).toBe(true);
    }
  });
});

describe('analyzeDiscard', () => {
  it('両面待ち（4p/7p）を正しく算出する', () => {
    // 1p1p(頭予備) 2p2p2p 5p6p(リャンメン) 8p8p8p 9p9p9p + 捨て牌3p
    const hand14 = ['1p', '1p', '2p', '2p', '2p', '3p', '5p', '6p', '8p', '8p', '8p', '9p', '9p', '9p'];
    const result = analyzeDiscard(hand14, '3p');
    expect(result.isTenpai).toBe(true);
    expect(result.waits).toEqual(['4p', '7p']);
    expect(result.ukeire).toBe(8); // 4p:4枚 + 7p:4枚（手牌に0枚のため満数）
    expect(result.value).toBe(2); // 刻子が2p・8p・9pの3組(三暗刻)で、順子は1組のみのためピンフは付かない
  });

  it('シャンポン待ちを正しく算出する', () => {
    // 1p1p1p 3p3p3p 5p5p5p 7p7p7p 9p9p（4面子+1対子=完成形）から1pを1枚切る
    const hand14 = ['1p', '1p', '1p', '3p', '3p', '3p', '5p', '5p', '5p', '7p', '7p', '7p', '9p', '9p'];
    const result = analyzeDiscard(hand14, '1p');
    expect(result.isTenpai).toBe(true);
    expect(result.waits).toEqual(['1p', '9p']);
    expect(result.ukeire).toBe(4); // 1p:残り2枚 + 9p:残り2枚
  });

  it('暗刻+2つ先の孤立牌が作る隠れた複合待ちを正しく算出する', () => {
    // 同じ手牌から9pを1枚切ると 1p1p1p 3p3p3p 5p5p5p 7p7p7p 9p(単騎に見える)。
    // 一見9p単騎だが、7p7p7pの2枚を頭に回し7p8p9pの順子を作る手順があるため
    // 実際は8p/9pの2種待ち（単騎読みは見落としがちな典型パターン）
    const hand14 = ['1p', '1p', '1p', '3p', '3p', '3p', '5p', '5p', '5p', '7p', '7p', '7p', '9p', '9p'];
    const result = analyzeDiscard(hand14, '9p');
    expect(result.isTenpai).toBe(true);
    expect(result.waits).toEqual(['8p', '9p']);
    expect(result.ukeire).toBe(7); // 8p:手牌0枚→残り4枚 + 9p:手牌1枚→残り3枚
  });

  it('七対子（6対子+1枚）のテンパイを正しく算出する', () => {
    // 1p1p 2p2p 3p3p 5p5p 7p7p 9p9p（6対子）+ 4p単騎 + 捨て牌6p
    const hand14 = ['1p', '1p', '2p', '2p', '3p', '3p', '4p', '5p', '5p', '6p', '7p', '7p', '9p', '9p'];
    const result = analyzeDiscard(hand14, '6p');
    expect(result.isTenpai).toBe(true);
    expect(result.waits).toEqual(['4p']);
    expect(result.ukeire).toBe(3); // 4pは手牌に1枚残っているため残り3枚
  });

  it('どの牌が来ても完成しない手はノーテン', () => {
    // 1p1p 3p3p 5p5p 7p7p 9p9p（5対子）+ 2p 4p 6p（孤立した単独牌3枚）+ 捨て牌1p
    // 七対子には対子が1つ足りず、単独牌3枚も互いに離れていて面子化できない
    const hand14 = ['1p', '1p', '1p', '3p', '3p', '5p', '5p', '7p', '7p', '9p', '9p', '2p', '4p', '6p'];
    const result = analyzeDiscard(hand14, '1p');
    expect(result.isTenpai).toBe(false);
    expect(result.waits).toEqual([]);
    expect(result.ukeire).toBe(0);
  });
});

describe('isWinningHand', () => {
  it('4面子+1雀頭の完成形はアガリと判定する', () => {
    const hand14 = ['1p', '1p', '1p', '3p', '3p', '3p', '5p', '5p', '5p', '7p', '7p', '7p', '9p', '9p'];
    expect(isWinningHand(hand14)).toBe(true);
  });

  it('七対子（7組の対子）の完成形はアガリと判定する', () => {
    const hand14 = ['1p', '1p', '2p', '2p', '3p', '3p', '4p', '4p', '5p', '5p', '6p', '6p', '7p', '7p'];
    expect(isWinningHand(hand14)).toBe(true);
  });

  it('テンパイ止まりの手はアガリと判定しない', () => {
    const hand14 = ['1p', '1p', '2p', '2p', '2p', '3p', '5p', '6p', '8p', '8p', '8p', '9p', '9p', '9p'];
    expect(isWinningHand(hand14)).toBe(false);
  });
});

describe('computeBestDiscards', () => {
  it('受け入れ枚数が最大になる打牌を求める（シャンポンより広い隠れた待ちを優先する）', () => {
    // 1p1p1p 3p3p3p 5p5p5p 7p7p7p 9p9p（完成形）。
    // 1p/3p/5p/7pを切るとシャンポン(受け入れ4)、9pを切ると
    // 7p7p7pの1枚を順子に転用できる隠れた複合待ち8p/9p(受け入れ7)になり、9pが最善
    const hand14 = ['1p', '1p', '1p', '3p', '3p', '3p', '5p', '5p', '5p', '7p', '7p', '7p', '9p', '9p'];
    const { maxUkeire, bestTiles } = computeBestDiscards(hand14);
    expect(maxUkeire).toBe(7);
    expect(bestTiles).toEqual(['9p']);
  });

  it('一見ノーテンに見える打牌より、待ちが広い打牌が他にあればそちらが最善になる', () => {
    // 1p1p1p 2p2p2p 3p3p3p 5p5p5p5p 9p。
    // 5pを切ると9p単騎(受け入れ3)止まりだが、9pを切ると
    // 1p2p3pの並びと5p5p5p5pの余剰を使った隠れた4p待ち(受け入れ4)になり、こちらが最善
    const hand14b = ['1p', '1p', '1p', '2p', '2p', '2p', '3p', '3p', '3p', '5p', '5p', '5p', '5p', '9p'];
    const { maxUkeire, bestTiles } = computeBestDiscards(hand14b);
    expect(maxUkeire).toBe(4);
    expect(bestTiles).toEqual(['9p']);
  });

  it('受け入れ枚数が同点の場合、役が高い方の打牌に絞り込む', () => {
    // 5pを切っても7pを切っても受け入れ5枚でタイするが、
    // 7pを切った方が役の高い待ち（value2）になるため7pのみが正解になる
    const hand14c = ['1p', '2p', '3p', '3p', '4p', '5p', '5p', '7p', '7p', '7p', '8p', '8p', '9p', '9p'];
    const discard5p = analyzeDiscard(hand14c, '5p');
    const discard7p = analyzeDiscard(hand14c, '7p');
    expect(discard5p.ukeire).toBe(5);
    expect(discard7p.ukeire).toBe(5);
    expect(discard5p.value).toBeLessThan(discard7p.value);

    const { maxUkeire, bestTiles } = computeBestDiscards(hand14c);
    expect(maxUkeire).toBe(5);
    expect(bestTiles).toEqual(['7p']);
  });

  it('刻子が混ざっていても一盃口が付く（受け入れも役も同じ打牌はすべて正解）', () => {
    // 1s1s 2s2s2s 3s3s3s 4s4s 6s6s 8s8s（ユーザー報告 2026-12-11）。
    // 4s切り: 6s/8sのシャンポン → 123・123・234・666＋88 で一盃口
    // 1s切り: 6s/8sのシャンポン → 123・234・234・666＋88 で一盃口
    // 6s切り: 5sのカンチャン → 一盃口
    // 以前は「4面子すべてが順子」のときだけ一盃口を数えていたため、6s切りだけが正解になっていた
    const hand = '11222333446688'.split('').map(d => `${d}s`);
    const discard4s = analyzeDiscard(hand, '4s');
    expect(discard4s.waits).toEqual(['6s', '8s']);
    expect(discard4s.valueYaku).toEqual(['iipeikou']);

    const { maxUkeire, bestTiles } = computeBestDiscards(hand);
    expect(maxUkeire).toBe(4);
    expect([...bestTiles].sort()).toEqual(['1s', '4s', '6s']);
    expect(judgeChinitsu(hand, '4s', 'tenpai', ['6s', '8s'])).toBe(true);
  });

  it('刻子が混ざっていても一気通貫が付く', () => {
    // 1p切り → 1p2p3p3p3p3p4p5p5p5p6p7p8p。9pでアガると 123・456・789・333＋55 で一気通貫
    const hand = ['1p', '1p', '2p', '3p', '3p', '3p', '3p', '4p', '5p', '5p', '5p', '6p', '7p', '8p'];
    const discard1p = analyzeDiscard(hand, '1p');
    expect(discard1p.waits).toContain('9p');
    expect(discard1p.valueYaku).toContain('ittsuu');
  });
});

describe('スーツ指定（萬子・索子）', () => {
  it('generateChinitsuHand は指定スーツのみで生成される', () => {
    expect(generateChinitsuHand('m').every(t => /^[1-9]m$/.test(t))).toBe(true);
    expect(generateChinitsuHand('s').every(t => /^[1-9]s$/.test(t))).toBe(true);
    expect(generateChinitsuHand().every(t => /^[1-9]p$/.test(t))).toBe(true); // デフォルトは筒子
  });

  it('analyzeDiscard は手牌のスーツを自動判別し、待ちを同じスーツで返す', () => {
    // 筒子のテストケースと同形の萬子手牌。待ちも萬子で返ること
    const hand14 = ['1m', '1m', '2m', '2m', '2m', '3m', '5m', '6m', '8m', '8m', '8m', '9m', '9m', '9m'];
    const result = analyzeDiscard(hand14, '3m');
    expect(result.isTenpai).toBe(true);
    expect(result.waits).toEqual(['4m', '7m']);
    expect(result.ukeire).toBe(8);
  });

  it('judgeChinitsu は索子の手牌でも同様に判定する', () => {
    const hand14 = ['1s', '1s', '1s', '3s', '3s', '3s', '5s', '5s', '5s', '7s', '7s', '7s', '9s', '9s'];
    expect(judgeChinitsu(hand14, '9s', 'tenpai', ['8s', '9s'])).toBe(true);
    expect(judgeChinitsu(hand14, '1s', 'tenpai', ['1s', '9s'])).toBe(false);
  });
});

describe('judgeChinitsu', () => {
  const hand14 = ['1p', '1p', '1p', '3p', '3p', '3p', '5p', '5p', '5p', '7p', '7p', '7p', '9p', '9p'];

  it('最善の打牌＋待ちの過不足ない選択で正解', () => {
    expect(judgeChinitsu(hand14, '9p', 'tenpai', ['8p', '9p'])).toBe(true);
  });

  it('待ちの選択に過不足があれば不正解', () => {
    expect(judgeChinitsu(hand14, '9p', 'tenpai', ['9p'])).toBe(false); // 選び漏れ（8pが抜けている）
    expect(judgeChinitsu(hand14, '9p', 'tenpai', ['8p', '9p', '1p'])).toBe(false); // 選びすぎ
  });

  it('テンパイなのにノーテンと回答すれば不正解', () => {
    expect(judgeChinitsu(hand14, '9p', 'noten', [])).toBe(false);
  });

  it('打牌自体が最善でなければ、待ちの判断が合っていても不正解', () => {
    // 1pを切るとシャンポン(受け入れ4)にしかならず、9pを切る場合の複合待り(受け入れ7)より劣る
    expect(judgeChinitsu(hand14, '1p', 'tenpai', ['1p', '9p'])).toBe(false);
  });

  it('一見良さそうな打牌でも、より受け入れの広い打牌が他にあれば不正解', () => {
    const hand14b = ['1p', '1p', '1p', '2p', '2p', '2p', '3p', '3p', '3p', '5p', '5p', '5p', '5p', '9p'];
    // 5pを切る（9p単騎・受け入れ3）は一見自然だが、9pを切る（4p待ち・受け入れ4）の方が広い
    expect(judgeChinitsu(hand14b, '5p', 'tenpai', ['9p'])).toBe(false);
    expect(judgeChinitsu(hand14b, '9p', 'tenpai', ['4p'])).toBe(true);
  });
});

describe('evaluateAnswer', () => {
  // 5pを切っても7pを切っても受け入れ5枚でタイするが、7pの方が役が高く7pのみが最善
  const hand14c = ['1p', '2p', '3p', '3p', '4p', '5p', '5p', '7p', '7p', '7p', '8p', '8p', '9p', '9p'];

  it('打点で劣る打牌（受け入れは最大）は不正解になり isValueMiss と最善の役を返す', () => {
    const waits5p = analyzeDiscard(hand14c, '5p').waits;
    const res = evaluateAnswer(hand14c, 'tenpai', '5p', new Set(waits5p));
    expect(res.mode).toBe('discard');
    expect(res.isCorrect).toBe(false);
    expect(res.isValueMiss).toBe(true);
    expect(res.bestYaku.length).toBeGreaterThan(0);
    expect(res.bestYaku.every(y => typeof y === 'string')).toBe(true);
  });

  it('最善の打牌（7p）を正しい待ちで選べば正解・isValueMiss は false', () => {
    const waits7p = analyzeDiscard(hand14c, '7p').waits;
    const res = evaluateAnswer(hand14c, 'tenpai', '7p', new Set(waits7p));
    expect(res.isCorrect).toBe(true);
    expect(res.isValueMiss).toBe(false);
    expect(res.bestYaku).toEqual([]);
  });

  it('受け入れが最大に届かない打牌は打点ミスではない（isValueMiss は false）', () => {
    // 5pを切ると9p単騎(受け入れ3)で、9pを切る(4p待ち・受け入れ4)に受け入れで劣る
    const hand14b = ['1p', '1p', '1p', '2p', '2p', '2p', '3p', '3p', '3p', '5p', '5p', '5p', '5p', '9p'];
    const res = evaluateAnswer(hand14b, 'tenpai', '5p', new Set(['9p']));
    expect(res.isCorrect).toBe(false);
    expect(res.isValueMiss).toBe(false);
    expect(res.bestYaku).toEqual([]);
  });

  it('最善の打牌が複数あるとき、待ちは打牌ごとに対応づき合算されない', () => {
    // 1s1s 2s2s2s 3s3s3s 4s4s 6s6s 8s8s。1s切り・4s切りは6s/8s待ち、6s切りは5s待ちで、
    // どれも最善（受け入れ4・一盃口）。bestDiscards は打牌ごとに待ちを持ち、合算した集合（5s6s8s）にはならない。
    // ※ 以前の例（23334555667889p の 2p切り／8p切り）は、刻子混じりの一盃口を数えない不具合を前提にしていた。
    //   実際は9p切り（234・555・678・678＋33 の一盃口）だけが最善なので、2026-12-11 に差し替えた
    const hand = '11222333446688'.split('').map(d => `${d}s`);
    const res = evaluateAnswer(hand, 'tenpai', '6s', new Set(['5s']));

    res.bestDiscards.forEach(({ tile, waits }) => {
      expect(new Set(waits)).toEqual(new Set(analyzeDiscard(hand, tile).waits));
    });
    const byTile = Object.fromEntries(res.bestDiscards.map(d => [d.tile, d.waits]));
    expect(new Set(byTile['6s'])).toEqual(new Set(['5s']));
    expect(new Set(byTile['4s'])).toEqual(new Set(['6s', '8s']));
    expect(new Set(byTile['1s'])).toEqual(new Set(['6s', '8s']));
    // 合算した集合を全打牌に当てていない（少なくとも1つは待ちがより狭い）ことを確認
    const union = new Set(res.bestDiscards.flatMap(d => d.waits));
    expect(res.bestDiscards.some(d => d.waits.length < union.size)).toBe(true);
  });

  it('アガリの手はツモで正解、ノーテン/テンパイ回答はアガリ見逃しで不正解', () => {
    const winning = ['1p', '1p', '1p', '2p', '2p', '2p', '3p', '3p', '3p', '4p', '4p', '5p', '5p', '5p'];
    expect(evaluateAnswer(winning, 'tsumo').isCorrect).toBe(true);
    expect(evaluateAnswer(winning, 'tsumo').mode).toBe('agari');
    expect(evaluateAnswer(winning, 'noten').mode).toBe('missed-agari');
    expect(evaluateAnswer(winning, 'noten').isCorrect).toBe(false);
  });

  // 未完成だがテンパイが取れる手（3p切りで4p/7p待ち）。ツモ誤答・ノーテン誤答のどちらでも
  // 「正解の最善打牌とその待ち」を提示できるよう bestDiscards を返す（待ち表示の共通化のため）
  const hand14t = ['1p', '1p', '2p', '2p', '2p', '3p', '5p', '6p', '8p', '8p', '8p', '9p', '9p', '9p'];

  it('ツモ誤答（未完成手でツモ宣言）は不正解で、正解の最善打牌と待ちを返す', () => {
    const res = evaluateAnswer(hand14t, 'tsumo');
    expect(res.mode).toBe('agari');
    expect(res.isCorrect).toBe(false);
    expect(res.maxUkeire).toBeGreaterThan(0);
    expect(res.bestDiscards.length).toBeGreaterThan(0);
    res.bestDiscards.forEach(({ tile, waits }) => {
      expect(new Set(waits)).toEqual(new Set(analyzeDiscard(hand14t, tile).waits));
      expect(waits.length).toBeGreaterThan(0);
    });
  });

  it('ノーテン誤答（テンパイ可能な手でノーテン宣言）は不正解で、正解の最善打牌と待ちを返す', () => {
    const res = evaluateAnswer(hand14t, 'noten');
    expect(res.mode).toBe('noten');
    expect(res.isCorrect).toBe(false);
    expect(res.maxUkeire).toBeGreaterThan(0);
    expect(res.bestDiscards.length).toBeGreaterThan(0);
    res.bestDiscards.forEach(({ tile, waits }) => {
      expect(new Set(waits)).toEqual(new Set(analyzeDiscard(hand14t, tile).waits));
    });
  });
});
