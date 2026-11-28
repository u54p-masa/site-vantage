// 初めの 5 つのグループの定義(機能設計 §15.3.2、詳細設計 §16.3.1)。日英の名前を持ち、削除できない(無効にはできる)。
// 値は仮置きで、固定の試験データ(機能設計 §15.15)で決め直す。
import { type GroupDef, type PlaceRule } from '../../shared/plate-group.ts';

const rule = (r: Partial<PlaceRule> & Pick<PlaceRule, 'facing' | 'toleranceDeg'>): PlaceRule => ({
  floorHeight: null,
  ceilingMax: null,
  cylinder: 'any',
  radius: null,
  wall: 'any',
  size: null,
  ...r,
});

const base = { rev: 1, builtin: true, enabled: true } as const;

export const DEFAULT_GROUPS: readonly GroupDef[] = [
  {
    ...base,
    id: 'equipment-nameplate',
    name: { ja: '機器の型番と製品名', en: 'Equipment model and product' },
    color: 0,
    detect: {
      prompt: 'Nameplates or labels attached to equipment that show the model number, product name, maker or serial number.',
      samWord: 'nameplate',
    },
    // 面の向きは問わない、壁でない、床から 0〜4 m、大きさ 2〜60 cm。
    place: [rule({ facing: 'any', toleranceDeg: 90, floorHeight: [0, 4], wall: 'off', size: [2, 60] })],
    items: [
      { key: 'maker', name: 'メーカー', column: 'maker' },
      { key: 'product', name: '製品名', column: 'product' },
      { key: 'model', name: '型番', column: 'model' },
      { key: 'serial', name: '製造番号', column: null },
      { key: 'rating', name: '定格', column: null },
    ],
    hint: { text: '型番は英数字とハイフン。製造番号と取り違えない。', script: 'mixed', vertical: false },
    direction: 'none',
  },
  {
    ...base,
    id: 'room-sign',
    name: { ja: '部屋名・場所名', en: 'Room and place names' },
    color: 1,
    detect: { prompt: 'Signs on walls or doors that show a room name, place name or room number.', samWord: 'room sign' },
    // 縦(±20°)、壁の上、床から 0.8〜2.8 m、大きさ 5〜120 cm。
    place: [rule({ facing: 'vertical', toleranceDeg: 20, floorHeight: [0.8, 2.8], wall: 'on', size: [5, 120] })],
    items: [
      { key: 'location', name: '場所名', column: 'location' },
      { key: 'number', name: '番号', column: null },
    ],
    hint: { text: '部屋名と部屋番号。縦書きの札がありうる。', script: 'mixed', vertical: true },
    direction: 'none',
  },
  {
    ...base,
    id: 'floor-sign',
    name: { ja: '床の案内', en: 'Floor signs' },
    color: 2,
    detect: { prompt: 'Guidance signs, markings or arrows stuck or painted on the floor.', samWord: 'floor marking' },
    // 上向き(±15°)、床から 0.05 m 以内(床の層の高さの揺れで下にも出るので ±0.05 m)。
    place: [rule({ facing: 'up', toleranceDeg: 15, floorHeight: [-0.05, 0.05] })],
    items: [{ key: 'guidance', name: '案内の文', column: 'guidance' }],
    hint: { text: '案内の文と矢印。', script: 'mixed', vertical: false },
    direction: 'arrow',
  },
  {
    ...base,
    id: 'ceiling-sign',
    name: { ja: '天井の案内', en: 'Ceiling signs' },
    color: 3,
    detect: { prompt: 'Guidance signs attached to or hanging from the ceiling.', samWord: 'hanging sign' },
    // 下向き(±15°)、または縦(±20°)で、どちらも天井から 1.0 m 以内(詳細設計 §16.3.1 の規則 2 つの列)。
    place: [
      rule({ facing: 'down', toleranceDeg: 15, ceilingMax: 1.0 }),
      rule({ facing: 'vertical', toleranceDeg: 20, ceilingMax: 1.0 }),
    ],
    items: [{ key: 'guidance', name: '案内の文', column: 'guidance' }],
    hint: { text: '案内の文と矢印。', script: 'mixed', vertical: false },
    direction: 'arrow',
  },
  {
    ...base,
    id: 'pipe-marker',
    name: { ja: '配管の記号と流れ', en: 'Pipe markers and flow' },
    color: 4,
    detect: { prompt: 'Identification labels on pipes and arrows that show the flow direction.', samWord: 'pipe label' },
    // 円筒の上が要る(半径 1〜40 cm)。
    place: [rule({ facing: 'any', toleranceDeg: 90, cylinder: 'required', radius: [1, 40] })],
    items: [
      { key: 'symbol', name: '記号', column: 'symbol' },
      { key: 'content', name: '内容物の名前', column: 'guidance' },
    ],
    hint: { text: '配管の記号と内容物の名前、流れの矢印。', script: 'mixed', vertical: false },
    direction: 'flow',
  },
];

/** 初めのグループの定義(初めの ID でなければ null)。 */
export function defaultGroup(id: string): GroupDef | null {
  return DEFAULT_GROUPS.find((g) => g.id === id) ?? null;
}
