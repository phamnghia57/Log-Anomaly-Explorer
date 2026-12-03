import builtins
import logging

import pytest

from clustering.src.ml_augment import TfidfAugmenter


def test_missing_ml_dependency_reports_fallback(tmp_path, caplog, monkeypatch):
    original_import = builtins.__import__

    def import_without_sklearn(name, *args, **kwargs):
        if name.startswith('sklearn'):
            raise ModuleNotFoundError('sklearn unavailable')
        return original_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, '__import__', import_without_sklearn)
    augmenter = TfidfAugmenter(tmp_path / 'state.json')
    groups = {('web', 'timeout'): [{'message': 'timeout'}]}
    assert augmenter.last_status == 'not_run'
    with caplog.at_level(logging.WARNING):
        assert augmenter.map_groups(groups) == {key: key for key in groups}
    assert augmenter.last_status == 'fallback'
    assert 'using rule groups' in caplog.text


def test_fallback_status_recovers_after_state_repair(tmp_path):
    pytest.importorskip('sklearn')
    state = tmp_path / 'state.json'
    state.write_text('{broken', encoding='utf-8')
    augmenter = TfidfAugmenter(state)
    groups = {('web', 'timeout'): [{'message': 'timeout'}]}
    assert augmenter.map_groups(groups) == {key: key for key in groups}
    assert augmenter.last_status == 'fallback'
    state.unlink()
    augmenter.map_groups(groups)
    assert augmenter.last_status == 'active'
