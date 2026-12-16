"""Train the tempo octave classifier. Inputs contain numeric features only."""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

root = Path("dev/datasets")
features = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "octaves.json"
artists = {r["id"]: r.get("artist") for r in json.loads((root / "gtzan/index.json").read_text(encoding="utf8"))}
rows = []
for key, x in sorted(json.loads(features.read_text(encoding="utf8")).items()):
    edm = key.endswith("LOFI")
    label = (root / "giantsteps-tempo/repo/annotations_v2/tempo" / (key + ".bpm") if edm else
             root / "gtzan/gtzan_tempo_beat/tempo" / ("gtzan_" + key.replace(".", "_") + ".bpm"))
    if not label.exists():
        continue
    bpm = float(label.read_text().strip())
    if bpm <= 0:
        continue
    group = (artists.get(key) or key).lower()
    test = int(hashlib.sha256(group.encode()).hexdigest()[:8], 16) % 4 == 0
    rows.append((x, bpm, test, edm))

x, bpm, test, edm = map(np.asarray, zip(*rows))
tempo = x[:, 0]
base = tempo * x[:, 1]
eligible = (tempo > 58) & (tempo < 112) & (x[:, 2] > .6)
single = abs(tempo / bpm - 1) <= .04
double = abs(2 * tempo / bpm - 1) <= .04
train = eligible & (single | double) & ~test
model = make_pipeline(StandardScaler(), LogisticRegression(C=.3))
model.fit(x[train], double[train])
weights = (model[1].coef_[0] / model[0].scale_)
bias = model[1].intercept_[0] - weights @ model[0].mean_
weights, bias = weights.round(7), round(float(bias), 7)
print("fit", train.sum(), "weights", weights.tolist(), "bias", bias)
score = x @ weights + bias
pred = np.where(eligible & (score > np.log(3)), tempo * 2,
                np.where(eligible & (score < -np.log(3)), tempo, base))
for name, mask in [("GiantSteps", edm), ("GTZAN", ~edm), ("fast", bpm >= 155), ("all", test)]:
    evaluate = test & mask
    print(name, evaluate.sum(), "old", (evaluate & (abs(base / bpm - 1) <= .04)).sum(),
          "new", (evaluate & (abs(pred / bpm - 1) <= .04)).sum())
