"""Evaluate labeled message pairs independently; no production ML state is modified."""
import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from clustering.src.clustering import group_similar_errors
from clustering.src.ml_augment import TfidfAugmenter


def evaluate(pairs, *, use_ml=False, threshold=0.9, margin=0.05):
    counts = {"true_same": 0, "true_different": 0, "false_merge": 0, "false_split": 0}
    details = []
    with TemporaryDirectory() as tmp:
        for index, pair in enumerate(pairs):
            if not isinstance(pair.get("same"), bool):
                raise ValueError(f"pair {index}: same must be a boolean")
            logs = [{"level": "ERROR", "service": pair["service"], "message": pair["left"]},
                    {"level": "ERROR", "service": pair.get("right_service", pair["service"]), "message": pair["right"]}]
            groups = group_similar_errors(logs)
            if use_ml:
                augmenter = TfidfAugmenter(Path(tmp) / f'{index}.json', threshold=threshold, margin=margin)
                mapping = augmenter.map_groups(groups)
                if augmenter.last_status != "active":
                    raise RuntimeError(f"ML fallback while evaluating pair {pair['id']}")
                predicted_same = len(set(mapping.values())) == 1
            else:
                predicted_same = len(groups) == 1
            expected_same = pair["same"]
            outcome = ("true_same" if expected_same else "false_merge") if predicted_same else (
                "false_split" if expected_same else "true_different")
            counts[outcome] += 1
            details.append({"id": pair["id"], "expected_same": expected_same,
                            "predicted_same": predicted_same, "outcome": outcome})
    same = counts["true_same"] + counts["false_split"]
    different = counts["true_different"] + counts["false_merge"]
    return {"mode": "ml" if use_ml else "rule", "pairs": len(pairs), **counts,
            "false_merge_rate": counts["false_merge"] / different if different else None,
            "false_split_rate": counts["false_split"] / same if same else None,
            "details": details}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pairs', type=Path, default=Path(__file__).with_name('cluster_pairs.json'))
    parser.add_argument('--ml', action='store_true')
    parser.add_argument('--threshold', type=float, default=0.9)
    parser.add_argument('--margin', type=float, default=0.05)
    args = parser.parse_args()
    pairs = json.loads(args.pairs.read_text(encoding='utf-8-sig'))
    print(json.dumps(evaluate(pairs, use_ml=args.ml, threshold=args.threshold, margin=args.margin), indent=2))


if __name__ == '__main__':
    main()
