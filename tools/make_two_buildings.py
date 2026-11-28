#!/usr/bin/env python3
"""M6 の bundle から、建物が 2 つで両方に 9FL・10FL がある確認用の写しを作る(元は読むだけ)。

読み取り側の前提(reader/site-map.ts・shared/floors.ts):
- 階と info.xml の対応は geometry_hash(無ければ scs_geometry_hash)が同じ FLOOR がちょうど 1 つのときだけ成り立つ。
  足す階にはハッシュを別の値で振り、info.xml も別の建物のフォルダ(building_2)に分ける。
- 地点の階は footprint の高さだけで決まり(範囲が重なれば先の階)、建物を見ない。よって建物 B は高さをずらす。

作る形:
- 建物 A(元の 事務所NS)・建物 B(事務所NS-B。A の階を x + 80 m・z + 7.09 m へ移した写し。階の範囲は隙間なく上へ続く)。
- データセット: 17.10.04・17.17.15・17.22.37・17.25.29 は A、17.26.49・17.28.05・17.31.30・17.45.18 は B(site_transform を移す)。
- A の 17.25.29 は z − 3.5 m(全部 10FL の地点を A の 9FL へ下ろす)。B の 9FL の地点は 17.45.18 が持つ。

使い方: python3 make_two_buildings.py [元.bundle] [写し.bundle]
"""
import copy
import json
import sys
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SOURCE = Path(sys.argv[1]) if len(sys.argv) > 1 else REPO / 'temp/kke-ns-test_2026-06-02.bundle'
TARGET = Path(sys.argv[2]) if len(sys.argv) > 2 else REPO / 'temp/bundle-editor-floor-names/kke-ns-two-buildings.bundle'
DX, DZ = 80.0, 7.09
TO_B = {'2020-11-01_17.26.49', '2020-11-01_17.28.05', '2020-11-01_17.31.30', '2020-11-01_17.45.18'}
DOWN_A = {'2020-11-01_17.25.29': -3.5}
HASH_SHIFT = 1000  # B の FLOOR の geometry_hash・scs_geometry_hash を A と重ならない値にする。


def shift_xy(value):
    """座標の入れ子の配列の x を DX だけ動かす。"""
    if isinstance(value, list) and value and isinstance(value[0], (int, float)):
        return [value[0] + DX, *value[1:]]
    return [shift_xy(v) for v in value] if isinstance(value, list) else value


def building_b(a):
    b = copy.deepcopy(a)
    b['id'] = a['id'] + 100
    b['name'] = a['name'] + '-B'
    b['scs_polygon']['coordinates'] = shift_xy(b['scs_polygon']['coordinates'])
    b['scs_center'] = [b['scs_center'][0] + DX, b['scs_center'][1], b['scs_center'][2] + DZ]
    b['geometry_hash'] = a['geometry_hash'] + HASH_SHIFT
    b['scs_geometry_hash'] = a['scs_geometry_hash'] + HASH_SHIFT
    for f in b['children']:
        f['id'] += 100
        f['scs_polygon']['coordinates'] = shift_xy(f['scs_polygon']['coordinates'])
        f['scs_center'] = [f['scs_center'][0] + DX, f['scs_center'][1], f['scs_center'][2] + DZ]
        f['scs_z_min'] += DZ
        f['scs_z_max'] += DZ
        f['geometry_hash'] += HASH_SHIFT
        f['scs_geometry_hash'] += HASH_SHIFT
    return b


def main():
    if TARGET.resolve() == SOURCE.resolve():
        raise SystemExit('写しの先が元と同じ')
    with zipfile.ZipFile(SOURCE) as src, zipfile.ZipFile(TARGET, 'w', allowZip64=True) as out:
        names = src.namelist()
        serial_dir = next(n.split('/')[0] for n in names if n.endswith('/site_model.json') and 'metadata-backup' not in n)
        model_name = f'{serial_dir}/site_model.json'
        folder_1 = f'{serial_dir}/maps/building_1/'
        folder_2 = f'{serial_dir}/maps/building_2/'
        for info in src.infolist():
            data = src.read(info)
            name = info.filename
            if name == model_name:
                # 元の順と BOM の無い形で書く(読み取りは BOM の有無を問わない)。
                tree = json.loads(data.decode('utf-8-sig'))
                tree.append(building_b(tree[0]))
                data = json.dumps(tree, ensure_ascii=False).encode('utf-8')
            elif name.endswith('/alignment.json') and 'metadata-backup' not in name:
                folder = name.split('/')[0]
                dx, dz = (DX, DZ) if folder in TO_B else (0.0, DOWN_A.get(folder, 0.0))
                if dx != 0.0 or dz != 0.0:
                    a = json.loads(data)
                    a['site_transform']['tx'] += dx
                    a['site_transform']['tz'] += dz
                    data = json.dumps(a).encode('utf-8')
            out.writestr(copy.copy(info), data, compress_type=info.compress_type)  # 元の ZipInfo の位置を書き換えさせない
            # building_1 の info.xml と nvr を building_2 へ写す(info.xml.bak は読まれないので写さない)。
            if name == folder_1 + 'info.xml':
                text = data.decode('utf-8')
                x = text.split('<x>')[1].split('</x>')[0]
                text = text.replace(f'<x>{x}</x>', f'<x>{float(x) + DX}</x>').replace('<id>1</id>', '<id>2</id>')
                tree = json.loads(src.read(model_name).decode('utf-8-sig'))
                for f in tree[0]['children']:
                    text = text.replace(f"<geometry_hash>{f['geometry_hash']}</geometry_hash>", f"<geometry_hash>{f['geometry_hash'] + HASH_SHIFT}</geometry_hash>")
                out.writestr(folder_2 + 'info.xml', text.encode('utf-8'), compress_type=info.compress_type)
            elif name.startswith(folder_1) and name.endswith('.nvr'):
                out.writestr(folder_2 + name[len(folder_1):], data, compress_type=info.compress_type)
    print(TARGET)


if __name__ == '__main__':
    main()
