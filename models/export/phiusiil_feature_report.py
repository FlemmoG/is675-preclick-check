"""Compare PhiUSIIL's stored URL feature columns with values recomputed from the URL string by
preclick-url-v1 (the extractor the extension uses before a click).

    python models/export/phiusiil_feature_report.py PhiUSIIL_Phishing_URL_Dataset.csv

Prints, per feature, how often the stored value equals the recomputed one, split by the
dataset's ORIGINAL label (UCI encoding: 0 = phishing, 1 = legitimate). Reads the CSV only.
"""
import csv
import sys
from collections import Counter

from preclick_url_features import FEATURES, extract

path = sys.argv[1]
total = Counter()
agree = {f: Counter() for f in FEATURES}
sim100 = Counter()
with open(path, newline="", encoding="utf-8-sig", errors="replace") as fh:
    for row in csv.DictReader(fh):
        lab = row["label"]
        total[lab] += 1
        got = extract(row["URL"])
        for f in FEATURES:
            if abs(float(row[f]) - got[f]) <= 1e-9 + (0.0011 if "Ratio" in f else 0):
                agree[f][lab] += 1
        if float(row["URLSimilarityIndex"]) == 100:
            sim100[lab] += 1

print(f"Rows: {sum(total.values())}  (label 0 = phishing: {total['0']}, label 1 = legitimate: {total['1']})")
print(f"{'feature':30s} {'phishing rows':>14s} {'legitimate rows':>16s}")
for f in FEATURES:
    p = 100 * agree[f]["0"] / max(1, total["0"])
    l = 100 * agree[f]["1"] / max(1, total["1"])
    print(f"{f:30s} {p:13.1f}% {l:15.1f}%")
print(f"\nURLSimilarityIndex == 100: phishing {100*sim100['0']/total['0']:.1f}%, legitimate {100*sim100['1']/total['1']:.1f}%")
