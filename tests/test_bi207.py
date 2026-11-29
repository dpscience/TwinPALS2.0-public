# SPDX-FileCopyrightText: 2026 Danny Petschke <twinpals@proton.me>
# SPDX-License-Identifier: MIT
# Scientific basis: Dominik Boras (2024), https://doi.org/10.25972/OPUS-37663

"""Bi-207 parent clocks, transport identities and measured-pair regressions."""
from collections import Counter
from contextlib import closing
from copy import deepcopy
import json
from pathlib import Path
import struct
import time
import zlib
from types import SimpleNamespace

import numpy as np
import pytest

from backend import bi207
from backend.live_analysis import checked_events
from backend.m1_engine import RunManager
from backend.m1_store import ApplicationStore
from backend.m2_engine import PulseManager
from backend.m2_physics import AnalogLibrary, PULSE_DTYPE, SourceBatches, classify, input_info, pulse_truth
from backend.m2_stream import FRAME, Reader
from backend.m3_engine import LifetimeManager
from backend.m3_models import SpectrumDisplay
from backend.m3_signal import provenance
from backend.m3_subtypes import migrate_overlays
from backend.streams import PREFIX, StreamError, _Snapshot, inspect_stream

ROOT = Path(__file__).resolve().parents[1]
requires_geant4 = pytest.mark.skipif(not (ROOT / '.runtime/bin/twinpals-worker.exe').is_file(),
                                     reason='Geant4 worker is unavailable')


# Each row is a separate emitted particle. The same row may reach both detectors.
GAMMA = [
    dict(parent=0, ordinal=4, kind=1, line=1064, energy=1063.656, level=1633, offset=1.1e9),
    dict(parent=0, ordinal=5, kind=1, line=570, energy=569.698, level=1633, offset=1.1e9+.17),
]
ASSOCIATED = [
    dict(parent=0, ordinal=0, kind=3, line=0, energy=72.8, level=1633, offset=0),
    dict(parent=0, ordinal=1, kind=4, line=0, energy=10.3, level=1633, offset=0),
    dict(parent=1, ordinal=0, kind=5, line=0, energy=140, level=570, offset=0),
    dict(parent=0, ordinal=6, kind=2, line=570, energy=481.7, level=2340, offset=.17),
    dict(parent=2, ordinal=0, kind=6, line=1770, energy=200, level=2340, offset=0),
    dict(parent=2, ordinal=1, kind=7, line=1770, energy=548, level=2340, offset=0),
]

@pytest.mark.parametrize('hits,daq,category,subtype', [
    ([(0,0,0,0), (1,0,0,1)], 'true_A_start', 'correlated', 'bi207_coinc_g1064_g570'),
    ([(0,0,0,1), (1,0,0,0)], 'true_B_start', 'correlated', 'bi207_coinc_g570_g1064'),
    ([(0,0,0,1), (1,0,0,1)], 'same_primary_1', 'same_primary', 'bi207_shared_g570_g570'),
    ([(0,1,0,0), (1,1,0,0)], 'same_primary_2', 'same_primary', 'bi207_shared_x_x'),
    ([(0,0,0,0), (1,1,0,0)], 'true_B_start', 'correlated', 'bi207_coinc_g1064_x'),
    ([(0,1,2,4), (1,1,2,5)], 'true_A_start', 'correlated', 'bi207_coinc_pe_pp'),
    ([(0,1,0,3), (1,1,1,2)], 'accidental', 'accidental', 'bi207_random_ce570_beta'),
    ([(0,1,0,0), (0,1,0,1), (1,0,0,0)], 'mixed_same_decay', 'pileup_same_decay', 'bi207_pile_au.x_g1064'),
    ([(0,1,0,0), (0,1,1,2), (1,0,0,0)], 'pileup', 'pileup_multiple_decays', 'bi207_multi_beta.x_g1064'),
    ([(0,0,0,0)], 'single', 'unresolved', None),
])
def test_measured_classes_use_parent_and_emission_identity(hits, daq, category, subtype):
    rows = np.zeros(len(hits), dtype=PULSE_DTYPE)
    for field, values in zip(('channel', 'role', 'decay', 'record'), zip(*hits)):
        rows[field] = values
    label, flags = classify(rows)
    pulses = pulse_truth(rows, 0)
    meta = dict(pulses=pulses, timeline={'pulses':deepcopy(pulses)}, flags=flags)
    meta['class'] = label
    libraries = [SimpleNamespace(emissions=GAMMA), SimpleNamespace(emissions=ASSOCIATED)]
    bi207.annotate_sweep(meta, libraries)
    assert meta['class'] == daq
    assert meta['pulses'] == meta['timeline']['pulses']
    truth = provenance(meta, [dict(valid=True, support=[0, 1])]*2, 'bi207')
    assert (truth['category'], truth['subtype']) == (category, subtype)
    if subtype:
        assert migrate_overlays([subtype, subtype]) == [subtype]


@pytest.mark.parametrize('shuffle', [False, True])
def test_source_clock_tracks_parents_across_batches_and_quiet_decays(shuffle):
    channels = [dict(cable_delay_ns=2, attenuation_dB=0), dict(cable_delay_ns=5, attenuation_dB=0)]
    libraries = []
    for parents, offsets in (([0,0,2,3], [40,.4,12,35]), ([0,2,2], [0,3,7])):
        lib = AnalogLibrary('', len(parents), [])
        lib.emissions = np.empty(len(parents),dtype=[('parent','i4'),('offset','f8')])
        lib.emissions['parent'] = parents
        lib.emissions['offset'] = offsets
        lib.values[:,0] = 1
        lib.values[:,2] = 1
        libraries.append(lib)
    info = dict(counts=[len(lib) for lib in libraries], max_decays=4, isotope='bi207')
    def simulate(activity):
        profile = dict(activity_Bq=activity, shuffle=shuffle, channels=channels)
        source = SourceBatches({'profile':profile}, info, libraries, np.random.default_rng(73),
                               lambda: None, batch_size=2)
        pulses = np.concatenate(list(source))
        assert source.generated == source.capacity == 4
        assert len(pulses) == 2*sum(info['counts'])
        for decay in set(pulses['decay']):
            items = pulses[pulses['decay']==decay]
            assert len(set(items['source_time'])) == 1
            transported = [libraries[p['role']].emissions[p['record']] for p in items]
            assert len({row['parent'] for row in transported}) == 1
            for p, row in zip(items, transported):
                assert p['origin'] == pytest.approx(p['source_time']+row['offset']+channels[p['channel']]['cable_delay_ns'])
        assert len(set(pulses['decay'])) == 3
        return np.sort(pulses['source_time']), source.clock
    times, clock = simulate(37000)
    fast_times, fast_clock = simulate(74000)
    np.testing.assert_allclose(fast_times*2, times)
    assert fast_clock*2 == pytest.approx(clock)


def run_transport(manager, store, directory, parents, seed, *, zero=False, distance=30.):
    role_paths = [directory / (role + '.tpstream') for role in bi207.ROLES]
    directory.mkdir()
    p = deepcopy(store.profile)
    p.update(source='bi207', bi207_zero_lifetime=zero)
    for ch in p['detectors']:
        ch['distance_mm'] = distance
    p['run'].update(events=parents, threads=4, auto_seed=False, seed=seed,
                    output_paths=list(map(str, role_paths)), trajectory_sample_limit=1, optical_tracks_per_detector=2)
    manager.create(store, p, True)
    manager.thread.join(300)
    status = manager.current()
    assert status['status'] == 'completed', status['message']
    return role_paths


@requires_geant4
def test_zero_lifetime_changes_only_570_clock(tmp_path):
    store = ApplicationStore(tmp_path/'data', ROOT/'seed/factory_catalogue.json')
    manager = RunManager(ROOT)
    try:
        parents = 200
        paths = [run_transport(manager, store, tmp_path/str(zero), parents, 143782, zero=zero)
                 for zero in (False, True)]
        sampled = []
        long_isomer = False
        for physical, zero in zip(*paths):
            with physical.open('rb') as fa, zero.open('rb') as fb:
                a, b = _Snapshot(physical, fa), _Snapshot(zero, fb)
                assert a.header['profile']['bi207_zero_lifetime'] is False
                assert b.header['profile']['bi207_zero_lifetime'] is True
                for (p, ds), (q, ds0) in zip(a.events(), b.events(), strict=True):
                    assert p[:14] == q[:14]
                    assert ds == ds0
                    assert all(x.tobytes() == y.tobytes() for x,y in zip(a.analog, b.analog))
                    if p[10] == 570:
                        assert p[14] >= q[14]
                        if p[9] == 1:
                            sampled.append(p[14]-q[14])
                    else:
                        assert p[14] == q[14]
                    if p[10] == 1064 and q[14] > 1e8:
                        long_isomer = True
        assert long_isomer and len(sampled) > parents//2
        assert np.mean(sampled) == pytest.approx(.1305 / np.log(2), rel=.35)
    finally:
        manager.shutdown()
        store.close()


def assert_damaged_wave_rejected(original, directory):
    with closing(Reader(original)) as reader:
        offset, valid, wave = next(reader.records())
    contents = original.read_bytes()
    _, size, _ = FRAME.unpack_from(contents, offset)
    changes = [('wave', {'particle_kind':'neutron'}),
               ('timeline', {'transport_parent':-1}),
               ('wave', {'primary_energy_keV':1.}),
               ('timeline', {'initial_level_keV':570, 'transition_keV':1770, 'primary_energy_keV':1770.228})]
    for scope, fields in changes:
        altered = deepcopy(valid)
        pulses = altered['pulses'] if scope == 'wave' else altered['timeline']['pulses']
        gamma = next(p for p in pulses if p['particle_kind'] == 'gamma')
        gamma.update(fields)
        encoded = json.dumps(altered).encode()
        payload = struct.pack('<I', len(encoded)) + encoded + wave.astype('<f4').tobytes()
        replacement = FRAME.pack(b'WAVE', len(payload), zlib.crc32(payload)) + payload
        bad = directory / f'damaged-{scope}-{next(iter(fields))}.tppulses'
        bad.write_bytes(contents[:offset] + replacement + contents[offset+FRAME.size+size:])
        with closing(Reader(bad)) as reader:
            with pytest.raises(StreamError, match='Bi-207 particle or parent'):
                reader.record(offset)
            with pytest.raises(StreamError, match='Bi-207 particle or parent'):
                next(reader.records())


def assert_damaged_gamma_rejected(path, directory):
    contents = path.read_bytes()
    with path.open('rb') as source:
        snap = _Snapshot(path, source)
        offset = snap.start
        while True:
            tag, size, _ = FRAME.unpack_from(contents, offset)
            if tag == b'EVNT':
                break
            offset += FRAME.size+size
        header = snap.header
    start = offset+FRAME.size
    data = contents[start:start+size]
    # Keep the waveform, all detector data, layout and CRC valid.
    for name, fields in [('energy', {11:1.}), ('level', {10:1770., 11:1770.228, 12:570.})]:
        prefix = list(PREFIX.unpack_from(data))
        for index, value in fields.items():
            prefix[index] = value
        modified = PREFIX.pack(*prefix) + data[PREFIX.size:]
        bad = directory / f'damaged-{name}.tpstream'
        bad.write_bytes(contents[:offset] + FRAME.pack(tag, len(modified), zlib.crc32(modified))
                        + modified + contents[start+size:])
        with bad.open('rb') as f, pytest.raises(StreamError, match='Bi-207'):
            next(_Snapshot(bad, f).events())
        with pytest.raises(StreamError, match='Bi-207'):
            checked_events(modified, header['role'], int(prefix[0]), header=header)


@requires_geant4
def test_cancel_active_transport_and_open_fresh_bi207_run(tmp_path):
    store = ApplicationStore(tmp_path/'data', ROOT/'seed/factory_catalogue.json')
    manager = RunManager(ROOT)
    try:
        partial_paths = [tmp_path / (role+'.tpstream') for role in bi207.ROLES]
        profile = deepcopy(store.profile)
        profile.update(source='bi207')
        profile['run'].update(events=6000, threads=2, auto_seed=False, seed=59113,
                              output_paths=list(map(str, partial_paths)), trajectory_sample_limit=1)
        active = manager.create(store, profile)
        deadline = time.monotonic()+60
        while manager.active() and manager.current()['completed'] == 0 and time.monotonic()<deadline:
            time.sleep(.05)
        assert 0 < manager.current()['completed'] < active['total']
        manager.stop(active['id'])
        manager.thread.join(30)
        stopped = manager.current()
        assert stopped['status'] == 'cancelled', stopped['message']
        assert manager.process is None and not manager.active()
        assert [s['status'] for s in stopped['streams']] == ['cancelled', 'cancelled']
        parts = [Path(str(p)+'.part') for p in partial_paths]
        assert all(p.is_file() for p in parts) and all(not p.exists() for p in partial_paths)
        sizes = [p.stat().st_size for p in parts]
        assert all(inspect_stream(p)['completion']['status'] != 'completed' for p in parts)
        with pytest.raises(ValueError, match='completed'):
            input_info(parts)
        complete = run_transport(manager, store, tmp_path/'next', 30, 5414)
        selected = input_info(complete)
        assert selected['isotope'] == 'bi207' and selected['max_decays'] == 30
        assert selected['streams'][0]['header']['run_id'] != active['id']
        assert all(inspect_stream(p)['completion']['status'] == 'completed' for p in complete)
        assert [p.stat().st_size for p in parts] == sizes
        assert_damaged_gamma_rejected(complete[0], tmp_path)
    finally:
        manager.shutdown()
        store.close()


@requires_geant4
def test_transport_acquisition_reimport_and_lifetime_analysis(tmp_path):
    store = ApplicationStore(tmp_path/'data', ROOT/'seed/factory_catalogue.json')
    m1, m2, m3 = RunManager(ROOT), PulseManager(), LifetimeManager()
    try:
        parents = 2200
        paths = run_transport(m1, store, tmp_path/'transport', parents, 73125, distance=3.5)
        info = input_info(list(reversed(paths)))
        assert info['max_decays'] == parents
        assert info['counts'][0] != info['counts'][1]
        output = tmp_path/'bi207.tppulses'
        acq = deepcopy(store.module2)
        acq.update(input_paths=list(map(str,paths)), output_path=str(output), maximum=True,
                   activity_Bq=555000, threads=3, auto_seed=False, seed=732)
        for ch in acq['channels']:
            ch['threshold_mV'] = 7
        m2.create(store, acq, True)
        m2.thread.join(180)
        simulated = m2.current()
        assert simulated['status'] == 'completed', simulated['message']
        assert simulated['processed_decays'] == parents
        classes = Counter()
        with closing(Reader(output)) as reader:
            assert reader.header['isotope'] == 'bi207'
            assert reader.header['resolved']['source_capacity'] == parents
            assert reader.header['profile']['activity_Bq'] == 555000
            for _, meta, waveforms in reader.records():
                assert np.isfinite(waveforms).all()
                classes[meta['class']] += 1
                for pulse in (*meta['pulses'], *meta['timeline']['pulses']):
                    assert pulse['particle_kind'] in bi207.PARTICLES.values()
                    assert 0 <= pulse['transport_parent'] < parents
                    assert pulse['emission_offset_ns'] >= 0 and pulse['primary_energy_keV'] > 0
                    assert pulse['emission_index'] >= 0
            assert reader.completion['summary']['generated_decays'] == parents
        assert_damaged_wave_rejected(output, tmp_path)
        pairs = sum(classes.values())
        assert pairs == simulated['waveforms'] and pairs > 0
        m2.import_streams(store, [str(output)], workers=2)
        m2.thread.join(120)
        imported = m2.current()
        assert imported['status'] == 'completed', imported['message']
        assert imported['processed_decays'] == parents
        assert imported['waveforms'] == pairs and imported['counts'] == simulated['counts']
        analysis = deepcopy(store.module3)
        for ch in analysis['channels']:
            ch['start']['phs'] = dict(low=70, high=495)
            ch['stop']['phs'] = dict(low=5, high=70)
        analysis.update(input_paths=[str(output)], workers=2)
        m3.start(store, analysis)
        session = m3.session
        session.thread.join(180)
        assert session.status == 'completed', session.error
        assert session.seen == pairs and 0 < session.accepted <= pairs
        assert session.comparison.count >= session.accepted
        names = [s for s in session.comparison.sub_names if s is not None]
        assert names and all(s.startswith('bi207_') for s in names)
        assert migrate_overlays(names) == names
        display = SpectrumDisplay(individual=True, subtype_overlays=names)
        spectra = session.spectra({d: display for d in ('AB', 'BA', 'SS', 'merged')})
        assert 'annihilation_pair' not in spectra['categories']
        views = spectra['comparisons']
        for stage in (0, 1):
            totals = {}
            for direction, view in views.items():
                data = view['stages'][stage]
                totals[direction] = sum(data['classes'].values())
                assert sum(data['subclasses'].values()) + data['classes']['unresolved'] == totals[direction]
                assert all(phs['counts'] == totals[direction] for phs in data['phs'])
                assert sum(n for layer in data['lifetime']['layers'].values() for _, n in layer) == data['lifetime']['counts']
            assert totals['AB'] + totals['BA'] == totals['merged']
            if stage == 1:
                assert totals['merged'] + totals['SS'] == session.accepted
    finally:
        m3.shutdown()
        m2.shutdown()
        m1.shutdown()
        store.close()
