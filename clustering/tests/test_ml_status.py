import logging

from clustering.src.ml_augment import TfidfAugmenter


def test_fallback_status_and_recovery(tmp_path, caplog):
    state = tmp_path / 'state.json'
    state.write_text('{broken', encoding='utf-8')
    augmenter = TfidfAugmenter(state)
    groups = {('web', 'timeout'): [{'message': 'timeout'}]}
    assert augmenter.last_status == 'not_run'
    with caplog.at_level(logging.WARNING):
        assert augmenter.map_groups(groups) == {key: key for key in groups}
    assert augmenter.last_status == 'fallback'
    assert 'using rule groups' in caplog.text
    state.unlink()
    augmenter.map_groups(groups)
    assert augmenter.last_status == 'active'
