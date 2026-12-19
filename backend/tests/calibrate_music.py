"""Fit offline score mappings from annotated songs, never from predictions alone."""
import json
from pathlib import Path
import sys


def examples(result, truth):
    if truth.get("bpm", 0) > 0 and result["bpm"]:
        yield "bpm", result["confidence"]["bpm"], abs(result["bpm"] / truth["bpm"] - 1) <= .04, 1
    if truth.get("key") and result["key"]:
        label = result["key"] + " " + result["mode"]
        yield "key", result["confidence"]["key"], label == truth["key"], 1
    for segment in result["chords"]:
        for ref in truth.get("chords", []):
            overlap = min(segment["end"], ref["end"]) - max(segment["start"], ref["start"])
            if overlap > 0 and segment["label"] != "N":
                yield "chord", segment["confidence"], segment["label"] == ref["label"], overlap


def fit(rows):
    from sklearn.isotonic import IsotonicRegression

    curves = {}
    for field in ("bpm", "key", "chord"):
        points = [(x, int(y), w) for task, x, y, w in rows if task == field]
        if not points:
            continue
        x, y, weights = zip(*points)
        if len(set(y)) < 2 or len(set(x)) < 2:
            raise ValueError(f"{field} requires varied scores and both correct and incorrect examples")
        model = IsotonicRegression(out_of_bounds="clip").fit(x, y, sample_weight=weights)
        curves[field] = {"score": model.X_thresholds_.tolist(), "observed": model.y_thresholds_.tolist()}
    return curves


if __name__ == "__main__":
    manifest = Path(sys.argv[1])
    rows = []
    for line in manifest.read_text().splitlines():
        entry = json.loads(line)
        result = json.loads((manifest.parent / entry["analysis"]).read_text())
        rows.extend(examples(result, entry["truth"]))
    print(json.dumps(fit(rows)))
