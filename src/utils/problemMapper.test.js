import { describe, it, expect } from 'vitest';
import { fromDb, toDb, newProblemBase } from './problemMapper';

// DBの全カラムが揃った行（toDbの出力形式と同じ）
const fullRow = {
  id: 42,
  section: '25',
  image: '',
  tiles: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '1z', '1z', '5z', '5z'],
  answer: '5z',
  dora: '1m',
  kan_dora: ['2p', '6z'],
  drawn_tile: '5z',
  riichi: true,
  explanation: 'ここは[5z]切り。',
  reviewed: true,
  disabled: false,
  melds: [{ type: 'pon', tiles: ['1z', '1z', '1z'], from: '上家' }],
  problem_type: 'default',
  discarded_tile: null,
  naki_choices: [],
  question_image_url: null,
  bakaze: '東',
  kyoku: 2,
  honba: 1,
  jikaze: '南',
  junme: 8,
  note: '3巡目に[1p]が2枚切れ。',
  other_discard: [
    { player: '西', tiles: ['1z', '9m'], riichiIndex: null, melds: [{ type: 'pon', tiles: ['5p', '5p', '5p'], from: '対面' }] },
    { player: '北', tiles: ['5p'], riichiIndex: 0, melds: [] },
  ],
  scores: { 東: 25000, 南: 31200, 西: 18800, 北: 24000, kyotaku: 1000 },
  board_view: true,
};

describe('fromDb（DB行 → アプリ内オブジェクト）', () => {
  const p = fromDb(fullRow);

  it('snake_case のフィールドが camelCase で参照できる', () => {
    expect(p.problemType).toBe('default');
    expect(p.discardedTile).toBeNull();
    expect(p.nakiChoices).toEqual([]);
    expect(p.questionImageUrl).toBeNull();
    // 読み込み時にツモ切りフラグ（後から足した項目）が null ＝「分からない」で補われる
    expect(p.otherDiscards).toEqual(fullRow.other_discard.map(od => ({ ...od, tsumogiri: null })));
  });

  it('other_discard の旧形式（単一オブジェクト）は1要素の配列に正規化される', () => {
    const legacy = { ...fullRow, other_discard: { player: '西', tiles: ['1z'], riichiIndex: null } };
    expect(fromDb(legacy).otherDiscards).toEqual([{ player: '西', tiles: ['1z'], riichiIndex: null, melds: [], tsumogiri: null }]);
  });

  it('other_discard の空配列は null に正規化される', () => {
    expect(fromDb({ ...fullRow, other_discard: [] }).otherDiscards).toBeNull();
  });

  it('drawn_tile は牌コードのまま / 無い・空文字は null になる', () => {
    expect(fromDb(fullRow).drawnTile).toBe('5z');
    expect(fromDb({ ...fullRow, drawn_tile: undefined }).drawnTile).toBeNull();
    expect(fromDb({ ...fullRow, drawn_tile: '' }).drawnTile).toBeNull();
    expect(toDb({ ...fromDb(fullRow), drawnTile: null }).drawn_tile).toBeNull();
  });

  it('kan_dora は配列のまま / 無い・空配列・不正値は null になる', () => {
    expect(fromDb(fullRow).kanDora).toEqual(['2p', '6z']);
    expect(fromDb({ ...fullRow, kan_dora: undefined }).kanDora).toBeNull();
    expect(fromDb({ ...fullRow, kan_dora: [] }).kanDora).toBeNull();
    expect(fromDb({ ...fullRow, kan_dora: 'x' }).kanDora).toBeNull();
    expect(toDb({ ...fromDb(fullRow), kanDora: [] }).kan_dora).toBeNull();
  });

  it('dora の空文字は null に正規化される（未設定判定・引き継ぎのため）', () => {
    expect(fromDb({ ...fullRow, dora: '' }).dora).toBeNull();
    expect(fromDb({ ...fullRow, dora: '5m' }).dora).toBe('5m');
  });

  // 副露の「鳴いた元」(from) は後から追加したフィールド。
  // 旧データには無いため、読み込み時に「上家から鳴いた」ものとして補完する（2026-07-27）
  describe('副露の鳴いた元(from)の補完', () => {
    it('from が無い自分の副露は上家になる', () => {
      const legacy = { ...fullRow, melds: [{ type: 'chi', tiles: ['3m', '4m', '5m'] }] };
      expect(fromDb(legacy).melds).toEqual([{ type: 'chi', tiles: ['3m', '4m', '5m'], from: '上家' }]);
    });

    it('暗槓は鳴いた元を持たない（from: null）', () => {
      const legacy = { ...fullRow, melds: [{ type: 'ankan', tiles: ['5p', '5p', '5p', '5p'] }] };
      expect(fromDb(legacy).melds[0].from).toBeNull();
    });

    it('すでに from があればその値を尊重する', () => {
      const row = { ...fullRow, melds: [{ type: 'pon', tiles: ['1z', '1z', '1z'], from: '下家' }] };
      expect(fromDb(row).melds[0].from).toBe('下家');
    });

    it('他家の副露にも補完される', () => {
      const legacy = {
        ...fullRow,
        other_discard: [{ player: '西', tiles: ['1z'], riichiIndex: null, melds: [{ type: 'pon', tiles: ['2s', '2s', '2s'] }] }],
      };
      expect(fromDb(legacy).otherDiscards[0].melds[0].from).toBe('上家');
    });

    it('melds が無い古い行では空配列になる', () => {
      const legacy = { ...fullRow };
      delete legacy.melds;
      expect(fromDb(legacy).melds).toEqual([]);
    });
  });

  it('honba が無い古い行では null になる（後から追加したカラム）', () => {
    const legacy = { ...fullRow };
    delete legacy.honba;
    expect(fromDb(legacy).honba).toBeNull();
  });

  it('question_image_url / other_discard / scores が無い古い行でも null になる', () => {
    const legacy = { ...fullRow };
    delete legacy.question_image_url;
    delete legacy.other_discard;
    delete legacy.scores;
    const q = fromDb(legacy);
    expect(q.questionImageUrl).toBeNull();
    expect(q.otherDiscards).toBeNull();
    expect(q.scores).toBeNull();
  });
});

describe('toDb（アプリ内オブジェクト → DB行）', () => {
  it('camelCase のフィールドが snake_case カラムに入る', () => {
    const row = toDb({
      id: 1,
      section: '1',
      problemType: 'naki-choice',
      discardedTile: '3p',
      nakiChoices: [{ tile: '3p', correct: true }],
      questionImageUrl: 'https://example.com/x.png',
      otherDiscards: [{ player: '南', tiles: ['1m'], riichiIndex: 0 }],
    });
    expect(row.problem_type).toBe('naki-choice');
    expect(row.discarded_tile).toBe('3p');
    expect(row.naki_choices).toEqual([{ tile: '3p', correct: true }]);
    expect(row.question_image_url).toBe('https://example.com/x.png');
    expect(row.other_discard).toEqual([{ player: '南', tiles: ['1m'], riichiIndex: 0 }]);
  });

  it('未設定フィールドにデフォルト値が入る', () => {
    const row = toDb({ id: 1, section: '1' });
    expect(row).toEqual({
      id: 1,
      section: '1',
      image: '',
      tiles: [],
      answer: '',
      dora: '',
      kan_dora: null,
      drawn_tile: null,
      riichi: null,
      explanation: '',
      reviewed: false,
      disabled: false,
      melds: [],
      problem_type: 'default',
      discarded_tile: null,
      naki_choices: [],
      question_image_url: null,
      bakaze: null,
      kyoku: null,
      honba: null,
      jikaze: null,
      junme: null,
      note: '',
      other_discard: null,
      scores: null,
      board_view: false,
    });
  });
});

describe('fromDb / toDb の対称性（管理画面の保存→再読込で値が保持される）', () => {
  it('toDb(fromDb(row)) が元の行と一致する', () => {
    expect(toDb(fromDb(fullRow))).toEqual(fullRow);
  });

  it('dora 空文字の行も往復できる（"" → null → ""）', () => {
    const row = { ...fullRow, dora: '' };
    expect(toDb(fromDb(row))).toEqual(row);
  });

  it('riichi: false / null がそのまま保持される', () => {
    expect(toDb(fromDb({ ...fullRow, riichi: false })).riichi).toBe(false);
    expect(toDb(fromDb({ ...fullRow, riichi: null })).riichi).toBeNull();
  });

  it('2往復しても値が変わらない（冪等性）', () => {
    const once = toDb(fromDb(fullRow));
    const twice = toDb(fromDb(once));
    expect(twice).toEqual(once);
  });
});

// 新規作成の初期値。公式問題（AdminApp）と自作問題（makeNewUserProblem）が共通で使う。
// ★ problems に列を足したらここが落ちる。newProblemBase にも初期値を足してから、
//   このゴールデンを更新すること（片方だけだと新規作成した問題の初期表示がズレる）
describe('newProblemBase（新規作成の初期値）', () => {
  it('toDb を通すと全列が既定値になる', () => {
    expect(toDb(newProblemBase())).toEqual({
      // 公式問題にしかない列は呼び出し側（AdminApp）が足すので undefined のまま
      id: undefined,
      section: undefined,
      image: '',
      reviewed: false,
      tiles: [],
      answer: '',
      dora: '',
      kan_dora: null,
      drawn_tile: null,
      riichi: null,
      explanation: '',
      disabled: false,
      melds: [],
      problem_type: 'default',
      discarded_tile: null,
      naki_choices: [],
      question_image_url: null,
      bakaze: null,
      kyoku: null,
      honba: null,
      jikaze: null,
      junme: null,
      note: '',
      other_discard: null,
      scores: null,
      board_view: false,
    });
  });

  it('呼び出し側が足すのは公式問題に固有の列だけ', () => {
    const official = { ...newProblemBase(), id: 1, section: '25', image: '', reviewed: false };
    const row = toDb(official);
    expect(row.id).toBe(1);
    expect(row.section).toBe('25');
    // 中身は初期値のまま（土台を共有していることの確認）
    expect(row.tiles).toEqual([]);
    expect(row.problem_type).toBe('default');
  });
});
