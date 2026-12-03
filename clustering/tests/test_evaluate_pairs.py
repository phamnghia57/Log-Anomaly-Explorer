import pytest
from clustering.evaluation.evaluate_pairs import evaluate


def test_pair_metrics_and_service_boundaries():
    pairs = [
        dict(id='same', service='web', left='user 1', right='user 2', same=True),
        dict(id='merge', service='web', left='status 404', right='status 500', same=False),
        dict(id='split', service='web', left='database timeout', right='timeout database', same=True),
        dict(id='service', service='web', right_service='api', left='timeout', right='timeout', same=False),
    ]
    result = evaluate(pairs)
    assert (result['true_same'], result['true_different'], result['false_merge'], result['false_split']) == (1, 1, 1, 1)
    assert result['false_merge_rate'] == result['false_split_rate'] == 0.5


def test_labels_must_be_boolean():
    with pytest.raises(ValueError):
        evaluate([dict(id='invalid', same='false')])


def test_ml_fallback_fails_evaluation(monkeypatch):
    from clustering.evaluation import evaluate_pairs
    class Failed:
        def __init__(self, *args, **kwargs): self.last_status = 'fallback'
        def map_groups(self, groups): return {key: key for key in groups}
    monkeypatch.setattr(evaluate_pairs, 'TfidfAugmenter', Failed)
    with pytest.raises(RuntimeError, match='ML fallback'):
        evaluate([dict(id='x', service='web', left='a', right='b', same=False)], use_ml=True)
