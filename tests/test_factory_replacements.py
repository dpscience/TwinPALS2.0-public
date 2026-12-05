# SPDX-FileCopyrightText: 2026 Danny Petschke <twinpals@proton.me>
# SPDX-License-Identifier: MIT
# Scientific basis: Dominik Boras (2024), https://doi.org/10.25972/OPUS-37663

import json
from copy import deepcopy
from pathlib import Path

import pytest

from backend.material_database import MaterialDatabase


def test_matching_factory_ids_receive_complete_revision_once(tmp_path):
    seed = json.loads((Path(__file__).resolve().parents[1] / 'seed/factory_catalogue.json').read_bytes())
    items = {e['id']: e for e in seed['items']}
    original = items['silicone-coupling']
    keys = ('factory', 'user-edit', 'deleted', 'unrelated')
    previous = [dict(deepcopy(original), id=key, revision=15, name=key) for key in keys]
    old_seed = tmp_path / 'previous.json'
    old_seed.write_text(json.dumps(dict(seed, items=previous, factory_updates=[])), encoding='utf-8')
    path = tmp_path / 'catalogue.tpdb'
    db = MaterialDatabase(path, old_seed)
    edited = db.put(dict(previous[1], name='Local calibration'), 15)
    db.delete('deleted', 15)
    baseline_revision = db.revision
    replacement = items['wacker-ak10000']
    revised = [dict(deepcopy(replacement), id=key, revision=3) for key in keys[:3]]
    new = tmp_path / 'updated.json'
    ledger = [dict(release='test', introduced_ids=[replacement['id']],
                   replace_builtin_ids=list(keys[:3]), additions=[])]
    new.write_text(json.dumps(dict(seed, items=revised + [previous[3], replacement],
                                   factory_updates=ledger)), encoding='utf-8')

    # Interrupt the full replacement after inserting the new ID in the same transaction.
    import sqlite3
    with db.connect() as conn:
        conn.execute("CREATE TRIGGER abort_update BEFORE UPDATE ON materials WHEN OLD.id='factory' "
                     "BEGIN SELECT RAISE(ABORT,'interrupted'); END")
    with pytest.raises(sqlite3.IntegrityError, match='interrupted'):
        MaterialDatabase(path, new)
    assert db.revision == baseline_revision
    assert all(e['id'] != replacement['id'] for e in db.entries())
    with db.connect() as conn:
        conn.execute('DROP TRIGGER abort_update')

    upgraded = MaterialDatabase(path, new)
    saved = {e['id']: e for e in upgraded.entries()}
    assert set(saved) == {'factory', 'user-edit', 'unrelated', replacement['id']}
    assert saved['factory'] == dict(revised[0], revision=16)
    assert saved['user-edit'] == edited
    assert saved['unrelated'] == previous[3]
    assert saved[replacement['id']] == replacement
    assert upgraded.revision == baseline_revision + 1
    assert MaterialDatabase(path, new).revision == upgraded.revision
