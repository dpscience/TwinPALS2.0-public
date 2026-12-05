export function initCoverage(root, catalogue) {
  const find = selector => root.querySelector(selector);
  const links = refs => refs.filter(ref => ref.url).map(ref => [ref.title, ref.url]);
  const tubes = catalogue.pmts.map(tube => ({
    ...tube,
    family: tube.cathodeModel.replace(/ film$/, ''),
    links: links(tube.refs)
  }));
  const emitters = [];
  for (const id of new Set(catalogue.emissions.map(e => e.id))) {
    const parts = catalogue.emissions.filter(e => e.id === id);
    if (parts.length > 1) {
      const grid = [...new Set(parts.flatMap(e => e.points.map(p => p[0])))].sort((a, b) => a - b);
      const weights = parts.map(e => e.fraction / integrate(e.points, -Infinity, Infinity));
      const points = grid.map(x => [x, parts.reduce((sum, e, i) => sum + (value(e.points, x) ?? 0) * weights[i], 0)]);
      const refs = [...new Map(parts.flatMap(e => links(e.refs)).map(ref => [ref[1], ref])).values()];
      emitters.push({
        name: parts[0].name + ' · total',
        points,
        links: refs,
        mix: parts.map(e => e.label + ' ' + (e.fraction * 100).toFixed(2) + '%').join(', ')
      });
    }
    emitters.push(...parts.map(e => ({
      name: e.label,
      points: e.points,
      links: links(e.refs)
    })));
  }
  const picker = find('[data-tube]'),
    crystals = find('[data-emitter]'),
    slider = find('[data-slider]'),
    showWindow = find('[data-show-window]'),
    plot = find('[data-plot]');
  const allCurves = [...tubes.flatMap(t => [t.qe, t.windowAbsorption]), ...emitters.map(e => e.points)];
  const filmKnots = tubes.flatMap(t => t.filmKnots);
  const axisMin = Math.floor(Math.min(...allCurves.map(c => c[0][0]), ...filmKnots));
  const axisMax = Math.ceil(Math.max(...allCurves.map(c => c.at(-1)[0]), ...filmKnots));
  slider.min = axisMin;
  slider.max = axisMax;
  const sources = {
    motta: ['Motta & Schönert (2005) · Appendix A', 'https://doi.org/10.1016/j.nima.2004.10.009', 'Optical properties of bialkali photocathodes', 1],
    alex: ['Alexander et al. (2017) · Table I', 'https://doi.org/10.1116/1.4976527', 'Enhanced photocathode performance through optimization of film thickness and substrate', 2],
    jarvis: ['NIST JARVIS-DFT · JVASP-22672', 'https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-22672.html', 'CsK₂Sb bulk material record', 3],
    harmer: ['Harmer et al. (2012) · Fig. 2', 'https://doi.org/10.1088/0022-3727/45/5/055102', 'Enhancement of photomultiplier sensitivity with anti-reflective layers', 4],
    hall: ['Hallensleben et al. (2000)', 'https://doi.org/10.1016/S0030-4018(00)00694-5', 'Optical constants for the S20 photocathode, and their application to increasing photomultiplier quantum efficiency', 5],
    murtaza: ['Murtaza et al. (2016) · Fig. 7', 'https://doi.org/10.1007/s12034-016-1300-1', 'Calculated optical constants used for the UV extension', 6]
  };
  const sourceBands = {
    table: ['Catalogue film table', 'var(--muted-foreground)', []],
    gap: ['Outside film table', 'var(--muted-foreground)', []],
    dft: ['DFT extension', 'var(--viz-series-3)', ['jarvis', 'alex']],
    uv: ['Alexander et al.', 'var(--viz-series-4)', ['alex']],
    join: ['Interpolation between sources', 'var(--viz-series-6)', []],
    visible: ['Motta & Schönert', 'var(--viz-series-1)', ['motta']],
    red: ['Harmer et al.', 'var(--viz-series-5)', ['harmer', 'hall']],
    edge: ['Table endpoint', 'var(--muted-foreground)', ['harmer', 'hall']]
  };
  // Band boundaries distinguish the cited data from the interpolation supplied in the seed.
  function filmProfile(tube) {
    const grid = tube.filmKnots;
    if (!grid.length) return {
      bands: [],
      points: []
    };
    const lo = grid[0],
      hi = grid.at(-1);
    if (tube.family === 'KCsSb') return {
      bands: [[lo, 266, 'dft'], [266, 355, 'uv'], [355, 380, 'join'], [380, hi, 'visible']],
      points: grid.filter(x => x >= 266)
    };
    if (tube.family === 'RbCsSb') return {
      bands: [[lo, 380, 'dft'], [380, hi, 'visible']],
      points: grid.filter(x => x >= 380)
    };
    if (tube.family === 'S20') {
      const points = grid.filter(x => x >= 266 && x < hi),
        firstRed = points.find(x => x > 532),
        lastRed = points.at(-1);
      return {
        bands: [[lo, 266, 'dft'], [266, 532, 'uv'], [532, firstRed, 'join'], [firstRed, lastRed, 'red'], [lastRed, hi, 'edge']],
        points
      };
    }
    return {
      bands: [[lo, hi, 'table']],
      points: []
    };
  }
  const nm = v => Number(v.toFixed(1)).toLocaleString('en-US'),
    percent = v => v > 0 && v < .0005 ? '<0.1%' : (100 * v).toFixed(1) + '%';
  let tube = tubes.find(t => t.id === 'hamamatsu-r3377') ?? tubes[0],
    emitter = emitters.find(s => s.name === 'BC-422Q 0.5%') ?? emitters[0],
    cursor = 578;
  let profile,
    extent,
    peak,
    density,
    width = 0,
    cursorGroup = null;
  function value(points, x) {
    if (x < points[0][0] || x > points.at(-1)[0]) return null;
    let lo = 0,
      hi = points.length - 1;
    while (hi - lo > 1) {
      const m = lo + hi >> 1;
      if (points[m][0] <= x) lo = m;else hi = m;
    }
    const [a, u] = points[lo],
      [b, v] = points[hi];
    return u + (x - a) * (v - u) / (b - a);
  }
  // Integral of two piecewise-linear functions on their shared support.
  function integrate(s, lo, hi, q = null) {
    lo = Math.max(lo, s[0][0], q ? q[0][0] : -Infinity);
    hi = Math.min(hi, s.at(-1)[0], q ? q.at(-1)[0] : Infinity);
    if (hi <= lo) return 0;
    const knots = [...new Set([lo, ...s.map(p => p[0]), ...(q ? q.map(p => p[0]) : []), hi].filter(x => x >= lo && x <= hi))].sort((a, b) => a - b);
    let area = 0,
      a = value(s, lo),
      c = q ? value(q, lo) : 1;
    for (let i = 1; i < knots.length; i++) {
      const x = knots[i],
        b = value(s, x),
        d = q ? value(q, x) : 1;
      area += (x - knots[i - 1]) * (2 * a * c + a * d + b * c + 2 * b * d) / 6;
      a = b;
      c = d;
    }
    return area;
  }
  function externalLink(text, url) {
    const a = document.createElement('a');
    a.textContent = text;
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }
  function windowTransmission(x) {
    const length = value(tube.windowAbsorption, x);
    return length === null ? null : Math.exp(-tube.windowThicknessMm / length);
  }
  function makeLinks(node, refs) {
    node.replaceChildren(...refs.map(([text, url]) => externalLink(text, url)));
  }
  function filmRefs(key, family) {
    if (key === 'dft' && family === 'S20') return ['murtaza', 'alex'];
    if (key === 'dft' && family === 'RbCsSb') return ['murtaza', 'motta'];
    return key === 'join' ? ['alex', family === 'S20' ? 'harmer' : 'motta'] : sourceBands[key][2];
  }
  function updatePair() {
    picker.value = tube.name;
    crystals.value = emitter.name;
    density = emitter.points;
    peak = Math.max(...density.map(p => p[1]));
    const area = integrate(density, -Infinity, Infinity),
      q = tube.qe;
    const covered = integrate(density, q[0][0], q.at(-1)[0]);
    const known = covered / area,
      mean = covered > 0 ? integrate(density, -Infinity, Infinity, q) / covered : null;
    profile = filmProfile(tube);
    const bands = profile.bands;
    const shares = bands.map(([a, b, key]) => [key, integrate(density, a, b) / area]);
    const film = Math.min(1, shares.reduce((s, p) => s + p[1], 0));
    shares.push(['gap', Math.max(0, 1 - film)]);
    find('[data-mean-label]').textContent = known > 1 - 1e-10 ? 'Emission-weighted QE' : 'Weighted QE · covered light only';
    find('[data-mean]').textContent = mean === null ? '—' : percent(mean);
    find('[data-coverage]').textContent = percent(known);
    find('[data-film]').textContent = bands.length ? percent(film) : '—';
    find('[data-em-key]').textContent = emitter.name + ' emission (% of peak)';
    find('[data-qe-key]').textContent = tube.name + ' external QE (%)';
    find('[data-window-key]').textContent = tube.window + ' · ' + nm(tube.windowThicknessMm) + ' mm · internal transmission (%)';
    find('[data-film-key]').textContent = bands.length ? tube.family + ' photocathode · sources for n and k' : 'No photocathode film table';
    const legend = find('[data-shares]'),
      used = new Set();
    legend.replaceChildren();
    for (const [i, [key, share]] of shares.entries()) {
      if (!bands.length || key === 'gap' && share <= 1e-10) continue;
      const [label, color] = sourceBands[key];
      const item = document.createElement('li'),
        mark = document.createElement('i'),
        range = document.createElement('small');
      mark.style.setProperty('--source-color', color);
      mark.dataset.key = key;
      mark.setAttribute('aria-hidden', 'true');
      range.textContent = (key === 'gap' ? 'Outside ' + nm(bands[0][0]) + '–' + nm(bands.at(-1)[1]) : nm(bands[i][0]) + '–' + nm(bands[i][1])) + ' nm · ' + percent(share);
      const heading = document.createElement('span');
      heading.textContent = label;
      const ids = filmRefs(key, tube.family);
      if (ids.length) {
        const cites = document.createElement('span');
        cites.className = 'so-cites';
        for (const id of ids) {
          const [author, url, title, number] = sources[id];
          used.add(id);
          const a = externalLink('[' + number + ']', url);
          a.setAttribute('aria-label', 'Reference ' + number + ' · ' + author + ' · ' + title);
          a.title = author + ' · ' + title;
          cites.append(a);
        }
        heading.append(cites);
      }
      item.append(mark, heading, range);
      legend.append(item);
    }
    const bibliography = [...used].map(id => sources[id]).sort((a, b) => a[3] - b[3]);
    find('[data-film-refs]').replaceChildren(...bibliography.map(([author, url, title, number]) => {
      const li = document.createElement('li');
      li.value = number;
      li.append(author + '. ', externalLink(title, url));
      return li;
    }));
    find('[data-method]').textContent = 'Coverage is the fraction of the tabulated emission area inside each wavelength range, including interpolation between source points. Weighted QE averages the external tube QE over the covered emission only and assumes the emission spectrum reaches the PMT window unchanged.' + (emitter.mix ? ' The total combines area-normalized spectra using catalogue photon fractions (' + emitter.mix + ').' : '');
    find('[data-method]').textContent += ' Window transmission gives the fraction surviving bulk absorption in one normal pass through the glass. T = exp(−d/L), where d is the modelled window thickness and L is the absorption length interpolated in wavelength. The external tube QE already includes the window response. Surface reflections are outside this glass-only calculation.';
    const curveRefs = find('[data-curve-refs]');
    makeLinks(curveRefs, [...emitter.links.map(r => ['Emission · ' + r[0], r[1]]), ...tube.links.map(r => ['QE · ' + r[0], r[1]])]);
    for (const [label, refs] of [['Window absorption', tube.windowRefs], ['Window thickness', tube.thicknessRefs]]) {
      for (const ref of refs) {
        const title = label + ' · ' + ref.title;
        const citation = ref.url ? externalLink(title, ref.url) : document.createElement('span');
        citation.textContent = title;
        curveRefs.append(citation);
      }
    }
    draw();
  }
  function sourceAt(f, x) {
    const {
      points: knots,
      bands
    } = profile;
    if (!bands.length) return ['gap', 'No film table is enabled.', []];
    const lo = knots[0],
      hi = knots.at(-1);
    if (x < bands[0][0] || x > bands.at(-1)[1]) return ['gap', 'No film optical constants at this wavelength.', []];
    if (!knots.length) return ['table', 'Inside the tabulated range.', []];
    if (x < lo) return ['dft', 'Bulk DFT model anchored to the ' + nm(lo) + ' nm literature value.', filmRefs('dft', f)];
    if (x > hi) return ['edge', 'The last digitized point is at ' + nm(hi) + ' nm.', ['harmer', 'hall']];
    const key = bands.find(([a, b, type]) => type !== 'dft' && type !== 'join' && x >= a && x <= b)?.[2] ?? 'join';
    const point = knots.includes(x);
    const note = point ? 'Literature point for this cathode family.' : 'Family data interpolated between ' + nm(knots.filter(v => v < x).at(-1)) + ' and ' + nm(knots.find(v => v > x)) + ' nm.';
    const refs = filmRefs(key, f);
    return [key, note, refs];
  }
  function inspect(x) {
    if (!extent) return;
    const [key, note, refs] = sourceAt(tube.family, x),
      s = value(density, x),
      q = value(tube.qe, x);
    const xpos = extent(x);
    cursorGroup.setAttribute('transform', 'translate(' + xpos + ' 0)');
    find('[data-nm]').value = x + ' nm';
    slider.value = x;
    const readings = [s === null ? 'Outside emission table' : 'Emission ' + percent(s / peak) + ' of peak',
      q === null ? 'Outside QE table' : 'External QE ' + percent(q)];
    if (showWindow.checked) {
      const transmission = windowTransmission(x);
      const displayed = transmission >= .9995 && transmission < 1 ? '>99.9%' : percent(transmission);
      readings.push(transmission === null ? 'Outside window table' : 'Window transmission ' + displayed);
    }
    find('[data-info]').textContent = readings.join(' · ') + ' · ' + tube.family + ' film: ' + note;
    makeLinks(find('[data-links]'), refs.map(id => sources[id]));
  }
  function draw() {
    width = plot.getBoundingClientRect().width;
    if (!width) return;
    const left = 36,
      right = width - 14,
      y0 = 130,
      y = v => y0 - 105 * v;
    const x = v => left + (right - left) * (v - axisMin) / (axisMax - axisMin);
    extent = x;
    plot.replaceChildren();
    plot.setAttribute('viewBox', '0 0 ' + width + ' 218');
    plot.setAttribute('aria-label', emitter.name + ' emission, ' + tube.name + ' external QE' + (showWindow.checked ? ' and window transmission' : '') + ', with source coverage for its ' + tube.family + ' photocathode film');
    const node = (name, attrs, parent = plot, text = '') => {
      const n = document.createElementNS('http://www.w3.org/2000/svg', name);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      n.textContent = text;
      parent.append(n);
      return n;
    };
    const line = (a, b, c, d, attrs = {}) => node('line', {
      x1: a,
      y1: b,
      x2: c,
      y2: d,
      ...attrs
    });
    const lbl = (a, b, s, attrs = {}) => node('text', {
      x: a,
      y: b,
      class: 'text-small',
      ...attrs
    }, plot, s);
    const step = width < 480 ? 250 : 100;
    const ticks = [axisMin];
    for (let t = axisMin + step; t <= axisMax - step / 2; t += step) ticks.push(t);
    ticks.push(axisMax);
    for (const t of ticks) {
      line(x(t), 22, x(t), 181, {
        stroke: 'var(--border)'
      });
      lbl(x(t), 196, t, {
        'text-anchor': t === axisMax ? 'end' : t === axisMin ? 'start' : 'middle'
      });
    }
    for (const v of [0, .5, 1]) {
      line(left, y(v), right, y(v), {
        stroke: 'var(--border)'
      });
      lbl(left - 6, y(v) + 4, Math.round(v * 100), {
        'text-anchor': 'end'
      });
    }
    const coords = (points, scale) => points.map(([l, v]) => x(l) + ',' + y(v / scale)).join(' ');
    const e = coords(density, peak),
      q = coords(tube.qe, 1);
    if (showWindow.checked) {
      const lo = tube.windowAbsorption[0][0], hi = tube.windowAbsorption.at(-1)[0];
      const wavelengths = new Set(tube.windowAbsorption.map(([wavelength]) => wavelength));
      for (let wavelength = Math.ceil(lo); wavelength < hi; wavelength++) wavelengths.add(wavelength);
      const points = [...wavelengths].sort((a, b) => a - b).map(w => [w, windowTransmission(w)]);
      node('polyline', { points: coords(points, 1), fill: 'none', stroke: 'var(--viz-series-6)',
        'stroke-width': 2.4, 'stroke-dasharray': '1 4', 'stroke-linecap': 'round', 'data-window-curve': '' });
    }
    node('polygon', {
      points: x(density[0][0]) + ',' + y0 + ' ' + e + ' ' + x(density.at(-1)[0]) + ',' + y0,
      fill: 'var(--viz-series-1)',
      'fill-opacity': .17,
      'pointer-events': 'none'
    });
    node('polyline', {
      points: e,
      fill: 'none',
      stroke: 'var(--viz-series-1)',
      'stroke-width': 2.2,
      'data-tooltip': emitter.name + ' · emission relative to peak'
    });
    node('polyline', {
      points: q,
      fill: 'none',
      stroke: 'var(--viz-series-2)',
      'stroke-width': 2,
      'stroke-dasharray': '6 3',
      'data-tooltip': tube.name + ' · absolute external QE'
    });
    const defs = node('defs', {}),
      pat = node('pattern', {
        id: 'so-dft-hatch',
        width: 6,
        height: 8,
        patternUnits: 'userSpaceOnUse'
      }, defs);
    node('path', {
      d: 'M-2 8 L3 0 M4 8 L9 0',
      stroke: 'var(--viz-series-3)',
      'stroke-width': 1.7,
      fill: 'none'
    }, pat);
    const row = 160,
      f = tube.family,
      bands = profile.bands;
    lbl(left, row - 5, bands.length ? f + ' film · n, k' : 'No film table', {
      'font-weight': 500,
      'data-film-row': f
    });
    if (bands.length) lbl(right, row - 5, bands[0][0] + '–' + bands.at(-1)[1] + ' nm', {
      'text-anchor': 'end'
    });
    for (const [a, b, key] of bands) {
      const color = sourceBands[key][1];
      if (key === 'dft') node('rect', {
        x: x(a),
        y: row,
        width: x(b) - x(a),
        height: 9,
        fill: 'url(#so-dft-hatch)',
        'data-tooltip': 'Bulk DFT model below ' + nm(b) + ' nm'
      });else line(x(a), row + 4, x(b), row + 4, {
        stroke: color,
        'stroke-width': 2.5,
        'stroke-dasharray': '4 3'
      });
    }
    for (const k of profile.points) {
      const [key] = sourceAt(f, k);
      node('circle', {
        cx: x(k),
        cy: row + 4,
        r: 3.1,
        fill: sourceBands[key][1],
        'data-tooltip': f + ' · ' + nm(k) + ' nm · ' + sourceBands[key][0]
      });
    }
    lbl((right + left) / 2, 214, 'Wavelength (nm)', {
      'text-anchor': 'middle'
    });
    cursorGroup = node('g', {
      'pointer-events': 'none'
    });
    node('line', {
      x1: 0,
      y1: 17,
      x2: 0,
      y2: 175,
      stroke: 'var(--foreground)',
      'stroke-dasharray': '2 3',
      'stroke-width': 1
    }, cursorGroup);
    inspect(cursor);
  }
  for (const t of tubes) picker.add(new Option(t.name, t.name));
  for (const s of emitters) crystals.add(new Option(s.name, s.name));
  picker.onchange = () => {
    tube = tubes.find(t => t.name === picker.value);
    updatePair();
  };
  crystals.onchange = () => {
    emitter = emitters.find(s => s.name === crystals.value);
    updatePair();
  };
  slider.oninput = () => {
    cursor = Number(slider.value);
    inspect(cursor);
  };
  showWindow.onchange = draw;
  const pointerNm = ev => Math.round(Math.max(axisMin, Math.min(axisMax, axisMin + (axisMax - axisMin) * (ev.clientX - plot.getBoundingClientRect().left - 36) / (width - 50))));
  plot.onpointermove = ev => {
    if (ev.pointerType === 'mouse' && cursorGroup) inspect(pointerNm(ev));
  };
  plot.onpointerleave = () => inspect(cursor);
  plot.onclick = ev => {
    cursor = pointerNm(ev);
    inspect(cursor);
  };
  new ResizeObserver(entries => {
    if (entries[0].contentRect.width !== width) draw();
  }).observe(plot);
  updatePair();
}
