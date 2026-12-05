# SPDX-FileCopyrightText: 2026 Danny Petschke <twinpals@proton.me>
# SPDX-License-Identifier: MIT
# Scientific basis: Dominik Boras (2024), https://doi.org/10.25972/OPUS-37663

import json
import numpy as np
import pytest

from backend import m1_import
from backend.live_analysis import AnalysisStore
from backend.streams import _header, _open_shared_read
from test_streams_v1 import event, record, frame, write, fixture_header


def test_growing_stream_publishes_only_complete_wavelength_checkpoints(tmp_path):
    import time
    header = fixture_header()
    header['wavelength'] = dict(version=1, bin_nm=5, overflow_bin=400,
                                emission=[[1.0] + [0.0]*400]*2)
    path = write(tmp_path/'live.tpstream.part', [event(0)], header=header, done=False)
    first = dict(events=1, series=[[0, 0, 0, 1, [[75, 12]]]])
    second = dict(events=2, series=[[0, 0, 0, 1, [[75, 24]]]])
    with path.open('ab') as stream:
        stream.write(frame(b'WLEN', json.dumps(first).encode()))
        stream.write(record(event(1)))
        last_frame = frame(b'WLEN', json.dumps(second).encode())
        stream.write(last_frame[:-1])
    store = AnalysisStore()
    try:
        store.open_files([path])
        buffer = store.buffers[header['role']]
        deadline = time.monotonic()+5
        while buffer.count < 2 and time.monotonic() < deadline:
            time.sleep(.02)
        assert buffer.count == 2 and buffer.wavelength == first
        with path.open('ab') as stream:
            stream.write(last_frame[-1:])
            stream.write(frame(b'DONE', b'{"events":2,"status":"cancelled"}'))
        for thread in store.threads:
            thread.join(5)
        assert buffer.verified and buffer.status == 'cancelled'
        assert buffer.wavelength == second
    finally:
        store.close()


def test_wavelength_checkpoints_replace_previous_counts_on_both_readers(tmp_path):
    header = fixture_header()
    header['wavelength'] = dict(version=1, bin_nm=5, overflow_bin=400,
                                emission=[[1.0] + [0.0]*400]*2)
    path = write(tmp_path/'spectral.tpstream', [], header=header, done=False)
    with path.open('ab') as stream:
        for i in range(3):
            stream.write(record(event(i)))
            snapshot = dict(events=i+1, series=[[0, 0, 0, 1, [[75, 12*(i+1)]]],
                                                 [0, 1, 0, 1, [[75, 10*(i+1)]]]])
            stream.write(frame(b'WLEN', json.dumps(snapshot).encode()))
        stream.write(frame(b'DONE', b'{"events":3,"status":"completed"}'))
    for fast in [False, True]:
        if fast and not m1_import.binding():
            continue
        store = AnalysisStore()
        try:
            if fast:
                store.register(header, path)
                buffer = store.buffers[header['role']]
                buffer.total_bytes = path.stat().st_size
                with path.open('rb') as f:
                    _, buffer.loaded_bytes = _header(f, buffer.total_bytes)
                assert m1_import.import_completed(store, buffer, 2)
            else:
                store.open_files([path])
                for thread in store.threads:
                    thread.join()
                assert store.buffers[header['role']].verified
            bank = store.wavelength_bank('')
            assert bank['wavelength'][header['role']]['snapshot'] == snapshot
            assert store.wavelength_bank(bank['wavelength_version'])['wavelength'] is None
        finally:
            store.close()


@pytest.mark.parametrize('role,mask', [('na22_annihilation', 6), ('co60_1332', 3)])
def test_native_import_preserves_pulses_and_trajectories_across_windows(tmp_path, monkeypatch, role, mask):
    if not m1_import.binding():
        pytest.skip('Native transport reader unavailable')
    header = fixture_header(role)
    header['physics']['minimum_energy_keV'] = 5
    path = write(tmp_path/'input.tpstream', [], header=header, done=False)
    with path.open('ab') as stream:
        for i in range(48):
            a, b = (8., i % 3, 1. if i % 3 else 0.), (2. if i % 2 else 8., 2, 2.)
            stream.write(record(event(i, a, b, mask, minimum_energy_keV=5)))
            if i % 7 == 0:
                preview = dict(role=role,event_id=i,analog_onsets_ns=[[11.]*a[1], [12.]*b[1]],tracks=[])
                stream.write(frame(b'TRAK',json.dumps(preview).encode()))
        stream.write(frame(b'DONE',json.dumps({'status':'completed','events':48}).encode()))

    # Exercise split frames, optional trajectories and independent worker ranges.
    def small_windows(source, size, start):
        source.seek(0)
        for offset in range(0, size, 4096):
            block = np.frombuffer(source.read(4096), dtype='u1')
            yield offset, block, len(block)
    monkeypatch.setattr(m1_import, 'read_windows', small_windows)
    reference, fast = AnalysisStore(), AnalysisStore()
    try:
        reference.open_files([path])
        for t in reference.threads:t.join()
        fast.register(header, path)
        actual = fast.buffers[role]
        actual.total_bytes = path.stat().st_size
        with _open_shared_read(path) as f:
            _, actual.loaded_bytes = _header(f, actual.total_bytes)
        assert m1_import.import_completed(fast, actual, 3)
        expected = reference.buffers[role]
        assert expected.verified and actual.verified
        assert actual.loaded_bytes == expected.loaded_bytes == path.stat().st_size
        assert actual.previews == expected.previews
        assert actual.outcomes() == expected.outcomes()
        np.testing.assert_array_equal(np.concatenate(actual.chunks), np.concatenate(expected.chunks))
        for a, b in zip(actual.pulses, expected.pulses):
            assert a.axis_bounds == b.axis_bounds
            assert a.events.keys() == b.events.keys()
            for i in a.events:
                for method in ('event', 'event_arrivals', 'event_origins'):
                    np.testing.assert_array_equal(getattr(a,method)(i), getattr(b,method)(i))
        for detector in 'AB':
            assert fast.persistence(dict(detector=detector,bins=20)) == reference.persistence(dict(detector=detector,bins=20))
    finally:
        fast.close()
        reference.close()
