#!/usr/bin/env python3
"""Builds data/net.json from the official GTFS timetables of STIB-MIVB, De Lijn and TEC.
Keeps lines with at least 2 stops in (roughly) the Brussels Region, trimmed to a frame around it.
Usage: build.py OUT_DIR [stib.zip delijn.zip tec.zip]   (downloads the files when none are given)"""
import csv, datetime as dt, hashlib, io, json, math, os, re, sys, tempfile, urllib.request, zipfile
from collections import defaultdict

BASES = ['https://opendata-discovery-gtfs-static.api.production.belgianmobility.io/api/gtfs/feed/%s/static',
         'https://api-management-opendata-production.azure-api.net/api/gtfs/feed/%s/static']
OPS = [('STIB', 'stibmivb'), ('De Lijn', 'delijn'), ('TEC', 'tec')]
FRAME = (4.20, 50.72, 4.56, 50.96)
# Rough outline of the Brussels Region, only used to decide which lines count as "in Brussels".
REGION = [(4.244, 50.818), (4.262, 50.880), (4.295, 50.896), (4.345, 50.906), (4.385, 50.913), (4.437, 50.906), (4.436, 50.876),
          (4.482, 50.852), (4.482, 50.800), (4.452, 50.765), (4.385, 50.764), (4.325, 50.772), (4.300, 50.800)]
DAYS = 21
KX, KY = 111320 * math.cos(math.radians(50.85)), 110574

def in_region(x, y):
    r = False
    for (x1, y1), (x2, y2) in zip(REGION, REGION[1:] + REGION[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1: r = not r
    return r

def rows(z, name):
    if name not in z.namelist(): return
    with z.open(name) as f:
        rd = csv.reader(io.TextIOWrapper(f, 'utf-8-sig', newline=''))
        head = [h.strip() for h in next(rd)]
        for r in rd:
            if r: yield dict(zip(head, r))

def secs(s):
    h, m, s = s.strip().split(':'); return int(h) * 3600 + int(m) * 60 + int(s)

def nice(s):
    s = ' '.join(s.split())
    if s.upper() != s or len(s) < 4: return s
    return re.sub(r"[^\W\d_]+", lambda m: m[0].capitalize(), s.lower())

def services(z, days):
    out = defaultdict(set); wd = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
    for r in rows(z, 'calendar.txt'):
        for d in days:
            if r['start_date'] <= d.strftime('%Y%m%d') <= r['end_date'] and r[wd[d.weekday()]] == '1': out[r['service_id']].add(d.strftime('%Y%m%d'))
    ok = {d.strftime('%Y%m%d') for d in days}
    for r in rows(z, 'calendar_dates.txt'):
        if r['date'] in ok: (out[r['service_id']].add if r['exception_type'] == '1' else out[r['service_id']].discard)(r['date'])
    return {k: tuple(sorted(v)) for k, v in out.items() if v}

def simplify(p, tol=4):
    if len(p) < 3: return p
    keep = {0, len(p) - 1}; st = [(0, len(p) - 1)]
    while st:
        a, b = st.pop(); (x1, y1), (x2, y2) = p[a], p[b]; dx, dy = x2 - x1, y2 - y1; L = dx * dx + dy * dy; m, k = tol, 0
        for i in range(a + 1, b):
            t = max(0, min(1, ((p[i][0] - x1) * dx + (p[i][1] - y1) * dy) / L)) if L else 0
            d = math.hypot(p[i][0] - x1 - dx * t, p[i][1] - y1 - dy * t)
            if d > m: m, k = d, i
        if k: keep.add(k); st += [(a, k), (k, b)]
    return [p[i] for i in sorted(keep)]

def project(line, pts):
    """Metres along the line for every stop, always moving forward."""
    cum = [0.0]
    for a, b in zip(line, line[1:]): cum.append(cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    # candidates per stop, then the best forward-only chain (loops and out-and-back streets need this)
    best = None
    for px, py in pts:
        c = []
        for i, (a, b) in enumerate(zip(line, line[1:])):
            dx, dy = b[0] - a[0], b[1] - a[1]; L = dx * dx + dy * dy
            t = max(0, min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / L)) if L else 0
            c.append((cum[i] + t * math.sqrt(L), math.hypot(px - a[0] - dx * t, py - a[1] - dy * t)))
        m = min(e for _, e in c); c = sorted({(round(d, 1), e) for d, e in c if e <= m + 40})
        if best is None: cur = [(e, None, d) for d, e in c]; best = [cur]; continue
        cur, prev, j, low = [], best[-1], 0, None
        for d, e in c:
            while j < len(prev) and prev[j][2] <= d:
                if low is None or prev[j][0] < prev[low][0]: low = j
                j += 1
            if low is not None: cur.append((prev[low][0] + e, low, d))
        if not cur: return None
        best.append(cur)
    k = min(range(len(best[-1])), key=lambda i: best[-1][i][0]); out = []
    for lay in reversed(best): out.append(lay[k][2]); k = lay[k][1]
    return [round(d) for d in reversed(out)], cum[-1]

def add_feed(net, op, path, days):
    z = zipfile.ZipFile(path); svc = services(z, days)
    fr, reg = {}, set()
    for r in rows(z, 'stops.txt'):
        try: x, y = float(r['stop_lon']), float(r['stop_lat'])
        except ValueError: continue
        if FRAME[0] <= x <= FRAME[2] and FRAME[1] <= y <= FRAME[3]:
            fr[r['stop_id']] = (nice(r['stop_name']), x, y)
            if in_region(x, y): reg.add(r['stop_id'])
    trips = {r['trip_id']: r for r in rows(z, 'trips.txt') if r['service_id'] in svc}
    n = defaultdict(int)
    for r in rows(z, 'stop_times.txt'):
        if r['stop_id'] in reg and r['trip_id'] in trips: n[r['trip_id']] += 1
    times = defaultdict(list)
    for r in rows(z, 'stop_times.txt'):
        t = r['trip_id']
        if n.get(t, 0) >= 2 and r['stop_id'] in fr:
            v = r.get('departure_time') or r.get('arrival_time')
            if v and v.strip(): times[t].append((int(r['stop_sequence']), secs(v), r['stop_id'],
                (1 if (r.get('pickup_type') or '0').strip() == '1' else 0) + (2 if (r.get('drop_off_type') or '0').strip() == '1' else 0)))
    routes = {r['route_id']: r for r in rows(z, 'routes.txt')}; want = {trips[t].get('shape_id') for t in times} - {None, ''}
    raw = defaultdict(list)
    for r in rows(z, 'shapes.txt'):
        if r['shape_id'] in want: raw[r['shape_id']].append((int(r['shape_pt_sequence']), float(r['shape_pt_lon']), float(r['shape_pt_lat'])))
    lines = {}
    for k, p in raw.items(): p.sort(); lines[k] = [((x - 4.35) * KX, (y - 50.85) * KY) for _, x, y in p]
    ri, si, kept, straight = {}, {}, 0, 0
    pats, profs = {}, defaultdict(lambda: defaultdict(list))
    for t, st in times.items():
        st.sort(); st = [s for i, s in enumerate(st) if not i or s[2] != st[i - 1][2]]
        if len(st) < 2 or any(b[1] < a[1] for a, b in zip(st, st[1:])): continue
        tr = trips[t]; rt = routes.get(tr['route_id'])
        if not rt: continue
        key = (tr['route_id'], tr.get('shape_id') or '', tuple(s[2] for s in st), tr.get('trip_headsign', ''), tuple(s[3] for s in st))
        if key not in pats:
            pts = [((fr[s][1] - 4.35) * KX, (fr[s][2] - 50.85) * KY) for s in key[2]]; line = lines.get(key[1]); res = None
            if line and len(line) > 1:
                line = simplify(line); res = project(line, pts)
            if res:
                d, _ = res; a, b = d[0], d[-1]; cut, c = [], 0      # keep only the part between the first and last kept stop
                for i, q in enumerate(line):
                    if i:
                        p = line[i - 1]; L = math.hypot(q[0] - p[0], q[1] - p[1])
                        for lim in (a, b):
                            if c < lim < c + L: cut.append((lim, (p[0] + (q[0] - p[0]) * (lim - c) / L, p[1] + (q[1] - p[1]) * (lim - c) / L)))
                        c += L
                    if a <= c <= b: cut.append((c, q))
                cut.sort(key=lambda v: v[0]); line = [q for _, q in cut]; d = [v - a for v in d]
                if len(line) < 2: res = None
            if not res:                                              # no usable route drawing: straight lines between stops
                straight += 1; line = pts; d = [0]
                for p, q in zip(pts, pts[1:]): d.append(d[-1] + round(math.hypot(q[0] - p[0], q[1] - p[1])))
            if tr['route_id'] not in ri:
                ty = int(rt['route_type']); ty = 0 if ty == 0 or 900 <= ty < 1000 else 1 if ty == 1 or 400 <= ty < 500 else 3
                ri[tr['route_id']] = len(net['routes']); col = (rt.get('route_color') or '').strip().lower()
                net['routes'].append([rt['route_short_name'].strip() or rt['route_long_name'], ty, col if re.fullmatch('[0-9a-f]{6}', col) else '', nice(rt.get('route_long_name', '')), op])
            for s in key[2]:
                if s not in si: si[s] = len(net['stops']); net['stops'].append([fr[s][0], round(fr[s][1], 5), round(fr[s][2], 5), s if op == 'STIB' else 0])
            fl = [];
            px = py = 0
            for x, y in line: x, y = round(x), round(y); fl += [x - px, y - py]; px, py = x, y
            if fl not in net['shapes'][-60:]: net['shapes'].append(fl); sh = len(net['shapes']) - 1
            else: sh = len(net['shapes']) - 60 + net['shapes'][-60:].index(fl) if len(net['shapes']) > 60 else net['shapes'].index(fl)
            pats[key] = len(net['pats']); net['pats'].append([ri[tr['route_id']], sh, nice(tr.get('trip_headsign', '')) or fr[key[2][-1]][0], [si[s] for s in key[2]], d] + ([list(key[4])] if any(key[4]) else []))   # 1 = no boarding, 2 = no getting off
        ds = svc[tr['service_id']]
        if ds not in net['_svc']: net['_svc'][ds] = len(net['_svc'])
        profs[(pats[key], tuple(s[1] - st[0][1] for s in st))][net['_svc'][ds]].append(st[0][1]); kept += 1
    for (p, off), by in profs.items():
        g = []
        for s, a in sorted(by.items()): a.sort(); g.append([s, [a[0]] + [b - c for c, b in zip(a, a[1:])]])
        net['profs'].append([p, [off[0]] + [b - c for c, b in zip(off, off[1:])], g])
    last = max((d for t in times for d in svc[trips[t]['service_id']]), default='')
    print(f'{op}: {len(ri)} lines, {len(si)} stops, {kept} trips, {straight} without route drawing, until {last}')
    return {'op': op, 'lines': len(ri), 'stops': len(si), 'until': last}

def fetch(feed):
    err = None
    for b in BASES:
        try:
            q = urllib.request.Request(b % feed, headers={'User-Agent': 'ca-roule/1 (github.com/Hugzer100000000/Globe-de-voyage)'})
            with urllib.request.urlopen(q, timeout=600) as r, tempfile.NamedTemporaryFile(delete=False, suffix='.zip') as f:
                while c := r.read(1 << 20): f.write(c)
            zipfile.ZipFile(f.name).namelist(); return f.name
        except Exception as e: err = e; print('failed', b % feed, e)
    raise SystemExit(f'cannot download {feed}: {err}')

def main():
    out, files = sys.argv[1], sys.argv[2:]
    today = dt.date.fromisoformat(os.environ['TODAY']) if 'TODAY' in os.environ else dt.date.today()
    days = [today + dt.timedelta(i) for i in range(-1, DAYS)]
    net = {'v': 1, 'routes': [], 'stops': [], 'shapes': [], 'pats': [], 'profs': [], '_svc': {}}
    info = [add_feed(net, op, files[i] if files else fetch(feed), days) for i, (op, feed) in enumerate(OPS)]
    if not files:   # refuse to replace good data with a broken download
        for i, m in zip(info, (50, 20, 1)):
            if i['lines'] < m: raise SystemExit(f"{i['op']}: only {i['lines']} lines, keeping the old data")
    cal = defaultdict(list)
    for ds, i in net.pop('_svc').items():
        for d in ds: cal[d].append(i)
    net['cal'] = dict(sorted(cal.items())); net['info'] = info
    s = json.dumps(net, ensure_ascii=False, separators=(',', ':')); h = hashlib.sha256(s.encode()).hexdigest()[:12]
    os.makedirs(out, exist_ok=True); open(f'{out}/net.json', 'w', encoding='utf-8').write(s)
    json.dump({'hash': h, 'built': today.isoformat(), 'info': info}, open(f'{out}/meta.json', 'w'))
    print(f'{len(s) / 1e6:.1f} MB, {len(net["pats"])} patterns, {len(net["profs"])} time profiles')

if __name__ == '__main__': main()
