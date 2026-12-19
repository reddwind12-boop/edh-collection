#!/usr/bin/env python3
"""Builds data/prices.json from Scryfall bulk data and (optionally) Mana Pool's public price export.

Usage: python scripts/build_data.py [--scryfall FILE.jsonl.gz] [--manapool FILE.json] [--sets FILE.json]
Without file arguments it downloads everything itself (used by the GitHub Action).
"""
import argparse, gzip, io, json, os, sys, unicodedata, urllib.request, datetime

UA = {"User-Agent": "EDHCollectionTracker/1.0", "Accept": "application/json"}
BAD = {"art_series", "token", "double_faced_token", "emblem", "planar", "scheme", "vanguard"}
TYPES = [("Land", "L"), ("Creature", "C"), ("Planeswalker", "P"), ("Battle", "B"), ("Instant", "I"),
         ("Sorcery", "S"), ("Artifact", "A"), ("Enchantment", "E")]

def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=300) as r:
        return r.read()

def tcode(tl):
    t = (tl or "").split(" // ")[0]
    for k, c in TYPES:
        if k in t:
            return c
    return "?"

def cents(v):
    try:
        return round(float(v) * 100)
    except (TypeError, ValueError):
        return None

def mn(a, b):
    return b if a is None else a if b is None else min(a, b)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--scryfall"); ap.add_argument("--manapool"); ap.add_argument("--sets")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "data", "cards.json"))
    a = ap.parse_args()

    if a.scryfall:
        raw = open(a.scryfall, "rb").read()
    else:
        meta = json.loads(get("https://api.scryfall.com/bulk-data/default-cards"))
        raw = get(meta.get("jsonl_download_uri") or meta["download_uri"])
    sets_raw = open(a.sets, "rb").read() if a.sets else get("https://api.scryfall.com/sets")

    mp = None
    try:
        mp = json.load(open(a.manapool)) if a.manapool else json.loads(get("https://manapool.com/api/v1/prices/singles"))
    except Exception as e:  # Mana Pool is optional: keep Scryfall data if it fails
        print("Mana Pool prices unavailable:", e, file=sys.stderr)
    mpby = {}
    if mp:
        for r in mp.get("data", []):
            ids = r.get("scryfall_ids") or ([r["scryfall_id"]] if r.get("scryfall_id") else [])
            for i in ids:
                mpby[i] = r

    text = gzip.decompress(raw).decode("utf-8") if raw[:2] == b"\x1f\x8b" else raw.decode("utf-8")
    lines = text.splitlines() if text.lstrip().startswith("{") else None
    objs = (json.loads(l) for l in lines if l.strip()) if lines else iter(json.loads(text))

    cards, prints, used_sets = {}, {}, set()
    for c in objs:
        if c.get("layout") in BAD or "paper" not in c.get("games", []):
            continue
        n = c["name"]
        faces = c.get("card_faces") or [{}]
        tl = c.get("type_line") or faces[0].get("type_line")
        p = c.get("prices") or {}
        tu, tf = cents(p.get("usd")), mn(cents(p.get("usd_foil")), cents(p.get("usd_etched")))
        m = mpby.get(c["id"])
        mu = mf = None; mpath = None
        if m:
            mu = m.get("price_cents"); mf = mn(m.get("price_cents_foil"), m.get("price_cents_etched"))
            u = m.get("url") or ""
            mpath = u.replace("https://manapool.com", "") or None
        fl = []
        fe = c.get("frame_effects") or []
        if c.get("border_color") == "borderless": fl.append("borderless")
        if "showcase" in fe: fl.append("showcase")
        if "extendedart" in fe: fl.append("extended art")
        if c.get("full_art") and "borderless" not in fl: fl.append("full art")
        if c.get("finishes") == ["etched"]: fl.append("etched")
        if c.get("finishes") == ["foil"]: fl.append("foil only")
        if c.get("promo"): fl.append("promo")
        if c.get("textless"): fl.append("textless")
        if c.get("lang", "en") != "en": fl.append(c["lang"])
        prints.setdefault(n, []).append([c["set"], c["collector_number"], ", ".join(fl), tu, tf, mu, mf,
                                         c["id"].replace("-", ""), mpath])
        used_sets.add(c["set"])
        best_t = tu if tu is not None else tf
        best_m = mu if mu is not None else mf
        cur = cards.get(n)
        if not cur:
            cards[n] = [tcode(tl), "".join(c.get("color_identity", [])), best_t, best_m]
        else:
            cur[2] = mn(cur[2], best_t); cur[3] = mn(cur[3], best_m)

    for n, ps in prints.items():
        ps.sort(key=lambda q: (q[3] is None and q[5] is None, mn(q[3], q[5]) or 0))
    aliases = {}
    for n in cards:
        if " // " in n:
            aliases.setdefault(n.split(" // ")[0], n)
        s = unicodedata.normalize("NFD", n).encode("ascii", "ignore").decode()
        if s != n and s not in cards:
            aliases[s] = n
    sets = {s["code"]: s["name"] for s in json.loads(sets_raw)["data"] if s["code"] in used_sets}
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    outdir = os.path.dirname(os.path.abspath(a.out))
    os.makedirs(os.path.join(outdir, "p"), exist_ok=True)
    # each card: [type, colour identity, cheapest TCGplayer cents, cheapest Mana Pool cents, image id, Mana Pool path]
    for n, v in cards.items():
        ps = prints[n]
        img = next((q[7] for q in ps if "en" not in q[2] and len(q[2].split(", ")[-1]) != 2), ps[0][7])
        mp_best = min((q for q in ps if q[5] is not None), key=lambda q: q[5], default=None)
        v += [img, mp_best[8] if mp_best else None]
    shards = {}
    for n, ps in prints.items():
        shards.setdefault(shard(n), {})[n] = [q[:8] for q in ps]
    for k, d in shards.items():
        with open(os.path.join(outdir, "p", k + ".json"), "w", encoding="utf-8") as f:
            json.dump(d, f, separators=(",", ":"), ensure_ascii=False)
    out = {"v": 3, "shards": SHARDS, "asOf": {"scryfall": now, "manapool": (mp or {}).get("meta", {}).get("as_of") if mp else None},
           "sets": sets, "aliases": aliases, "cards": cards}
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
    print(f"{len(cards)} cards, {sum(len(v) for v in prints.values())} printings, "
          f"Mana Pool priced {sum(1 for v in prints.values() for q in v if q[5] is not None or q[6] is not None)}, "
          f"cards.json {os.path.getsize(a.out)//1024} KB, {len(shards)} printing files")

SHARDS = 64
def shard(name):
    h = 5381
    for ch in name.encode("utf-16-le").decode("utf-16-le"):
        for unit in ([ord(ch)] if ord(ch) < 0x10000 else [0xD800 + ((ord(ch) - 0x10000) >> 10), 0xDC00 + ((ord(ch) - 0x10000) & 0x3FF)]):
            h = ((h * 33) ^ unit) & 0xFFFFFFFF
    return format(h % SHARDS, "02x")

if __name__ == "__main__":
    main()
