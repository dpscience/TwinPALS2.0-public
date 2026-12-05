# SPDX-FileCopyrightText: 2026 Danny Petschke <twinpals@proton.me>
# SPDX-License-Identifier: MIT
# Scientific basis: Dominik Boras (2024), https://doi.org/10.25972/OPUS-37663

import math
from .streams import StreamError, _json


def validate_definition(value):
    if (not isinstance(value, dict) or value.get('version') != 1
            or value.get('bin_nm') != 5 or value.get('overflow_bin') != 400):
        raise StreamError('Invalid wavelength grid')
    curves = value.get('emission')
    if not isinstance(curves, list) or len(curves) != 2:
        raise StreamError('Missing crystal emission reference')
    for curve in curves:
        if (not isinstance(curve, list) or len(curve) != 401
                or any(type(n) not in (int, float) or not 0 <= n <= 1.000001 for n in curve)
                or not math.isclose(sum(curve), 1, abs_tol=0.000002)):
            raise StreamError('Invalid crystal emission reference')


def read_snapshot(payload, header, rows):
    data = _json(payload)
    if (header.get('wavelength', {}).get('version') != 1
            or type(data.get('events')) is not int or data['events'] != rows
            or not isinstance(data.get('series'), list) or len(data['series']) > 100):
        raise StreamError('Invalid wavelength snapshot')
    seen = set()
    for entry in data['series']:
        if not isinstance(entry, list) or len(entry) != 5:
            raise StreamError('Invalid wavelength series')
        detector, stage, region, mechanism, bins = entry
        key = tuple(entry[:4])
        if (any(type(v) is not int for v in key) or detector not in (0, 1)
                or stage not in range(5) or region not in range(5) or mechanism not in (1, 2)
                or key in seen or not isinstance(bins, list) or len(bins) > 401):
            raise StreamError('Invalid wavelength series key')
        seen.add(key)
        previous = -1
        for point in bins:
            if (not isinstance(point, list) or len(point) != 2 or any(type(v) is not int for v in point)
                    or not previous < point[0] <= 400 or not 0 < point[1] <= 2**53-1):
                raise StreamError('Invalid wavelength bin')
            previous = point[0]
    return data
