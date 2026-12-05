import type { Comparison } from '../data/optical-comparison';

type Point = [number, number];
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  text?: string,
) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}
function recordLink(name: string) {
  const button = el('button', 'View ' + name + ' in catalogue');
  button.type = 'button';
  button.dataset.openCatalogueRecord = name;
  return button;
}
function drawCurves(chart: SVGSVGElement, emission: Point[], qe: Point[], tube: string) {
  chart.replaceChildren();
  const lo = Math.floor(Math.min(emission[0][0], qe[0][0]) / 50) * 50;
  const hi = Math.ceil(Math.max(emission.at(-1)![0], qe.at(-1)![0]) / 50) * 50;
  const x = (nm: number) => 44 + ((nm - lo) / (hi - lo)) * 735;
  const y = (percent: number) => 137 - percent * 1.18;
  for (const value of [0, 25, 50, 75, 100]) {
    chart.append(
      svg('line', { x1: 44, x2: 779, y1: y(value), y2: y(value), class: 'oc-gridline' }),
      svg('text', { x: 35, y: y(value) + 4, 'text-anchor': 'end' }, String(value)),
    );
  }
  for (let nm = Math.ceil(lo / 100) * 100; nm <= hi; nm += 100)
    chart.append(svg('text', { x: x(nm), y: 155, 'text-anchor': 'middle' }, String(nm)));
  chart.append(svg('text', { x: 412, y: 175, 'text-anchor': 'middle' }, 'Wavelength (nm)'));
  const modelBand =
    tube === 'hamamatsu-r1828' ? [150, 278.838] : tube === 'hamamatsu-r3377' ? [150, 161] : null;
  if (modelBand)
    chart.append(
      svg('rect', {
        x: x(modelBand[0]),
        y: 19,
        width: x(modelBand[1]) - x(modelBand[0]),
        height: 118,
        fill: '#c68a43',
        opacity: 0.14,
      }),
    );
  const peak = Math.max(...emission.map((p) => p[1]));
  for (const [points, scale, color] of [
    [emission, 100 / peak, '#126b60'],
    [qe, 100, '#915522'],
  ] as const) {
    chart.append(
      svg('polyline', {
        points: points.map(([nm, v]) => x(nm).toFixed(2) + ',' + y(v * scale).toFixed(2)).join(' '),
        fill: 'none',
        stroke: color,
        'stroke-width': 2.5,
        'vector-effect': 'non-scaling-stroke',
      }),
    );
  }
  return tube === 'hamamatsu-r1828'
    ? 'Shaded UV band: the factory QE uses a modelled taper and zero below 250 nm. From 278.838 to 287.778 nm its shape follows the relative radiant sensitivity.'
    : tube === 'hamamatsu-r3377'
      ? 'Shaded UV band: the factory QE is zero to 160 nm and uses a linear onset from 160 to 161 nm.'
      : '';
}

function initMatch(root: HTMLElement, { pmts, emissions }: Comparison) {
  const table = root.querySelector<HTMLTableElement>('.oc-matrix')!;
  const all = root.querySelector<HTMLInputElement>('[data-all-crystals]')!;
  const prev = root.querySelector<HTMLButtonElement>('[data-prev]')!,
    next = root.querySelector<HTMLButtonElement>('[data-next]')!;
  const examples = new Set(['bc418', 'bc422q-05', 'ej232', 'cebr3', 'lyso', 'baf2']);
  const shortRows = emissions.map((_, i) => i).filter((i) => examples.has(emissions[i].id));
  shortRows.sort(
    (a, b) => [...examples].indexOf(emissions[a].id) - [...examples].indexOf(emissions[b].id),
  );
  // Six initial columns are the same reference tubes as the compact static comparison.
  const pageSize = 6;
  let page = 0,
    row = shortRows[0] ?? 0,
    col = 0;
  function detail() {
    const e = emissions[row],
      p = pmts[col],
      v = e.values[col];
    root.querySelector('[data-pair-title]')!.textContent = e.label + ' × ' + p.short;
    root.querySelector('[data-pair-value]')!.textContent =
      v === null
        ? 'Partial coverage · the QE curve ends inside the emission band.'
        : v.toFixed(1) + '% emission-weighted external QE';
    const note = root.querySelector<HTMLElement>('[data-model-note]')!;
    note.textContent = drawCurves(
      root.querySelector<SVGSVGElement>('.oc-curves')!,
      e.points,
      p.qe,
      p.id,
    );
    note.hidden = !note.textContent;
    root.querySelector('[data-pair-links]')!.replaceChildren(recordLink(e.name), recordLink(p.name));
    const sources = root.querySelector('[data-sources]')!;
    sources.replaceChildren();
    for (const record of [e, p]) {
      const block = el('div');
      block.append(el('strong', record.name));
      for (const ref of record.refs) {
        if (ref.url) {
          const a = el('a', ref.title);
          a.href = ref.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          block.append(a);
        } else block.append(el('span', ref.title));
      }
      if (!record.refs.length) block.append(el('span', 'See references in the factory record.'));
      sources.append(block);
    }
    for (const b of table.querySelectorAll<HTMLButtonElement>('button'))
      b.setAttribute(
        'aria-pressed',
        String(Number(b.dataset.row) === row && Number(b.dataset.col) === col),
      );
  }
  function render() {
    const start = page * pageSize,
      end = Math.min(pmts.length, start + pageSize);
    const rows = all.checked ? emissions.map((_, i) => i) : shortRows;
    if (!rows.includes(row)) row = rows[0];
    if (col < start || col >= end) col = start;
    const head = el('tr');
    head.append(el('th', 'Scintillator'));
    for (let i = start; i < end; i++) {
      const p = pmts[i],
        th = el('th');
      th.scope = 'col';
      th.dataset.col = String(i);
      const window = el('span', p.window);
      window.className = 'oc-window';
      window.dataset.silica = String(p.window === 'Fused silica');
      window.title = p.windowName;
      const cathode = el('span', p.cathodeModel);
      cathode.className = 'oc-cathode';
      cathode.title = ['Photocathode model', p.cathodeType, p.cathodeModel,
        p.filmNm == null ? null : p.filmNm + ' nm'].filter(Boolean).join(' · ');
      th.append(el('span', p.short), window, cathode);
      if (p.cathodeType) th.append(el('small', p.cathodeType));
      head.append(th);
    }
    table.tHead!.replaceChildren(head);
    const body = table.tBodies[0];
    body.replaceChildren();
    for (const r of rows) {
      const tr = el('tr'),
        label = el('th', emissions[r].label);
      label.scope = 'row';
      tr.append(label);
      for (let c = start; c < end; c++) {
        const v = emissions[r].values[c],
          td = el('td'),
          btn = el('button', v === null ? '—' : v.toFixed(1) + '%');
        btn.type = 'button';
        btn.dataset.row = String(r);
        btn.dataset.col = String(c);
        btn.setAttribute(
          'aria-label',
          emissions[r].label +
            ', ' +
            pmts[c].short +
            ', ' +
            (v === null ? 'partial wavelength coverage' : v.toFixed(1) + ' percent'),
        );
        if (v !== null) {
          const shade = Math.min(1, v / 45);
          const rgb = [233, 244, 233].map((v, i) => Math.round(v + shade * ([0, 89, 76][i] - v)));
          btn.style.backgroundColor = 'rgb(' + rgb.join(',') + ')';
          btn.style.color = shade > 0.736 ? 'white' : '#060b08';
        }
        td.append(btn);
        tr.append(td);
      }
      body.append(tr);
    }
    prev.disabled = page === 0;
    next.disabled = end === pmts.length;
    root.querySelector('[data-page-label]')!.textContent =
      'PMTs ' + (start + 1) + '–' + end + ' of ' + pmts.length;
    table.parentElement!.scrollLeft = 0;
    detail();
  }
  function active(target: EventTarget | null) {
    const b = (target as Element | null)?.closest<HTMLButtonElement>('button[data-col]');
    for (const h of table.querySelectorAll<HTMLElement>('thead [data-col]'))
      h.classList.toggle('oc-lit', !!b && h.dataset.col === b.dataset.col);
    for (const tr of table.tBodies[0].rows) tr.classList.toggle('oc-lit', !!b && tr === b.closest('tr'));
    for (const cell of table.querySelectorAll<HTMLButtonElement>('tbody button'))
      cell.classList.toggle('oc-column', !!b && cell.dataset.col === b.dataset.col);
  }
  table.addEventListener('pointerover', (e) => active(e.target));
  table.addEventListener('pointerleave', () => active(null));
  table.addEventListener('focusin', (e) => active(e.target));
  table.addEventListener('focusout', (e) => active(e.relatedTarget));
  table.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button[data-row]');
    if (b) {
      row = Number(b.dataset.row);
      col = Number(b.dataset.col);
      detail();
    }
  });
  prev.addEventListener('click', () => {
    page--;
    render();
  });
  next.addEventListener('click', () => {
    page++;
    render();
  });
  all.addEventListener('change', render);
  render();
}

function initLight(root: HTMLElement, { light }: Comparison) {
  const choices = [...root.querySelectorAll<HTMLButtonElement>('[data-period]')];
  // Related quenched grades share a bar only while the full factory light and timing inputs agree.
  const groups: { label: string; records: typeof light }[] = [];
  for (const record of light) {
    const grade = /^(?:BC-422Q|EJ-232Q) (.+)$/.exec(record.name)?.[1];
    const group =
      grade &&
      groups.find(
        (g) =>
          g.records[0].name.endsWith('Q ' + grade) &&
          g.records[0].total === record.total &&
          JSON.stringify(g.records[0].components) === JSON.stringify(record.components),
      );
    if (group) {
      group.records.push(record);
      group.label = 'BC-422Q / EJ-232Q ' + grade;
    } else groups.push({ label: record.name, records: [record] });
  }
  const holder = root.querySelector<HTMLElement>('[data-light-rows]')!;
  let period = 1,
    selected = Math.max(
      0,
      groups.findIndex((g) => g.label === 'BC-418'),
    );
  function breakdown() {
    const g = groups[selected],
      entry = g.records[0];
    root.querySelector('[data-light-title]')!.textContent = g.label;
    const list = el('ul');
    for (const c of entry.components) {
      const title = c.name.charAt(0).toUpperCase() + c.name.slice(1);
      list.append(
        el(
          'li',
          title +
            ' · ' +
            (100 * c.fraction).toLocaleString('en-US', { maximumFractionDigits: 1 }) +
            '% of total light · rise ' +
            c.rise +
            ' ns · decay ' +
            c.decay +
            ' ns · ' +
            fmt(c.early[period]) +
            ' photons/MeV in ' +
            choices[period].dataset.period +
            ' ns',
        ),
      );
    }
    root.querySelector('[data-light-breakdown]')!.replaceChildren(list);
    root
      .querySelector('[data-light-links]')!
      .replaceChildren(...g.records.map((r) => recordLink(r.name)));
    for (const [i, b] of [...holder.querySelectorAll('button')].entries())
      b.setAttribute('aria-pressed', String(i === selected));
  }
  function render() {
    const early = groups.map((g) =>
      g.records[0].components.reduce((sum, c) => sum + c.early[period], 0),
    );
    const maxEarly = Math.max(...early),
      maxTotal = Math.max(...light.map((r) => r.total));
    root.querySelector('[data-early-heading]')!.textContent =
      'First ' + choices[period].dataset.period + ' ns';
    choices.forEach((c, i) => c.setAttribute('aria-pressed', String(i === period)));
    holder.replaceChildren();
    for (const [i, g] of groups.entries()) {
      const total = g.records[0].total,
        b = el('button');
      b.type = 'button';
      b.append(el('span', g.label));
      for (const [value, max, isTotal] of [
        [early[i], maxEarly, false],
        [total, maxTotal, true],
      ] as const) {
        const cell = el('span'),
          track = el('span'),
          bar = el('span'),
          before = el('span');
        cell.className = 'oc-bar-cell';
        track.className = 'oc-track';
        bar.className = 'oc-bar';
        if (isTotal) {
          bar.classList.add('oc-total');
          before.style.width = (100 * early[i]) / total + '%';
          bar.append(before);
        }
        bar.style.width = (100 * value) / max + '%';
        track.append(bar);
        cell.append(track, el('span', fmt(value)));
        b.append(cell);
      }
      b.addEventListener('click', () => {
        selected = i;
        breakdown();
      });
      holder.append(b);
    }
    breakdown();
  }
  choices.forEach((c, i) =>
    c.addEventListener('click', () => {
      period = i;
      render();
    }),
  );
  render();
}

function initTiming(root: HTMLElement, { pmts, timing }: Comparison) {
  const chart = root.querySelector<SVGSVGElement>('.oc-timing-plot')!;
  const select = root.querySelector<HTMLSelectElement>('[data-tube]')!;
  for (const [i, p] of pmts.entries()) {
    const o = el('option', p.name);
    o.value = String(i);
    select.append(o);
  }
  const left = 65,
    right = 876,
    top = 24,
    bottom = 270;
  const xMax = Math.ceil(Math.max(...timing.map((g) => g.rise)) * 2) / 2 + 0.22;
  const minY = Math.min(...timing.map((g) => g.fwhm)) * 0.84,
    maxY = Math.max(...timing.map((g) => g.fwhm)) * 1.15;
  const x = (n: number) => left + ((right - left) * (n - 0.4)) / (xMax - 0.4);
  const y = (n: number) => bottom - ((bottom - top) * Math.log(n / minY)) / Math.log(maxY / minY);
  for (let t = 0.5; t < xMax; t += 0.5)
    chart.append(
      svg('line', { x1: x(t), x2: x(t), y1: top, y2: bottom, class: 'oc-gridline' }),
      svg('text', { x: x(t), y: bottom + 20, 'text-anchor': 'middle' }, String(t)),
    );
  for (const t of [100, 160, 250, 400, 600, 1000, 1600, 2400, 4000])
    if (t >= minY && t <= maxY)
      chart.append(
        svg('line', { x1: left, x2: right, y1: y(t), y2: y(t), class: 'oc-gridline' }),
        svg('text', { x: left - 8, y: y(t) + 4, 'text-anchor': 'end' }, fmt(t)),
      );
  chart.append(
    svg('text', { x: 470, y: 321, 'text-anchor': 'middle' }, 'Anode rise time (ns)'),
    svg(
      'text',
      { transform: 'translate(15 146) rotate(-90)', 'text-anchor': 'middle' },
      'TTS (ps FWHM, log scale)',
    ),
  );
  let pinned = 0;
  const points = timing.map((g) => ({ x: x(g.rise), y: y(g.fwhm) }));
  const boxes: { x: number; y: number; w: number }[] = [];
  function show(i: number) {
    const p = pmts[i];
    select.value = String(i);
    const isSigma = p.convention === 'sigma';
    const facts = [
      ['Anode rise', p.rise + ' ns at ' + fmt(p.riseHV) + ' V'],
      ['TTS (FWHM)', fmt(p.fwhm) + ' ps at ' + fmt(p.ttsHV) + ' V'],
      ['Catalogue TTS', fmt(p.tts) + ' ps ' + (isSigma ? 'σ (Gaussian conversion)' : 'FWHM')],
      ['Active cathode', p.face],
      ['Entrance window', p.window],
      ['Photocathode model', [p.cathodeModel, p.filmNm == null ? null : p.filmNm + ' nm'].filter(Boolean).join(' · ')],
      ...(p.cathodeType ? [['Photocathode type', p.cathodeType]] : []),
    ];
    root.querySelector('[data-tube-facts]')!.replaceChildren(
      ...facts.map(([label, value]) => {
        const div = el('div');
        div.append(el('dt', label), el('dd', value));
        return div;
      }),
    );
    const group = timing.find((g) => g.indices.includes(i))!;
    root
      .querySelector('[data-tube-links]')!
      .replaceChildren(...group.indices.map((j) => recordLink(pmts[j].name)));
    for (const node of chart.querySelectorAll<SVGGElement>('[data-point]')) {
      const g = timing[Number(node.dataset.point)];
      node.classList.toggle('oc-lit', g.indices.includes(i));
      node.setAttribute('aria-pressed', String(g.indices.includes(pinned)));
    }
  }
  for (const [j, g] of timing.entries()) {
    const { x: px, y: py } = points[j],
      w = g.label.length * 7.2;
    const candidates = [
      [10, -8],
      [-10 - w, -8],
      [10, 17],
      [-10 - w, 17],
      [4, -18],
      [-w / 2, 23],
      [-w / 2, -24],
      [10, 30],
    ];
    const [dx, dy] =
      candidates.find(([a, b]) => {
        const lx = px + a,
          ly = py + b;
        return (
          lx >= left &&
          lx + w <= right &&
          ly >= top - 5 &&
          ly < bottom + 3 &&
          !boxes.some(
            (box) => lx < box.x + box.w + 10 && lx + w + 10 > box.x && Math.abs(ly - box.y) < 19,
          ) &&
          !points.some(
            (point) =>
              point.x >= lx - 6 && point.x <= lx + w + 6 && point.y >= ly - 15 && point.y <= ly + 5,
          )
        );
      }) ?? candidates[0];
    boxes.push({ x: px + dx, y: py + dy, w });
    const node = svg('g', {
      role: 'button',
      tabindex: 0,
      'aria-label': g.label + ', ' + g.rise + ' ns rise, ' + fmt(g.fwhm) + ' ps FWHM',
      'data-point': j,
    });
    node.append(
      svg('title', {}, g.label + ' · ' + g.rise + ' ns · ' + fmt(g.fwhm) + ' ps FWHM'),
      svg('circle', { cx: px, cy: py, r: 13, fill: 'transparent' }),
      svg('circle', { cx: px, cy: py, r: 5.6, class: 'oc-dot' }),
      svg('text', { x: px + dx, y: py + dy, class: 'oc-dot-label' }, g.label),
    );
    const member = () => (g.indices.includes(pinned) ? pinned : g.indices[0]);
    const pin = () => {
      pinned = member();
      show(pinned);
    };
    node.addEventListener('pointerenter', () => show(member()));
    node.addEventListener('pointerleave', () => show(pinned));
    node.addEventListener('focus', () => show(member()));
    node.addEventListener('blur', () => show(pinned));
    node.addEventListener('click', pin);
    node.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        pin();
      }
    });
    chart.append(node);
  }
  select.addEventListener('change', () => {
    pinned = Number(select.value);
    show(pinned);
  });
  show(pinned);
}

export function initComparison(root: HTMLElement, data: Comparison) {
  initMatch(root, data);
  initLight(root, data);
  initTiming(root, data);
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[role=tab]')];
  function activate(i: number) {
    tabs.forEach((tab, j) => {
      tab.setAttribute('aria-selected', String(i === j));
      tab.tabIndex = i === j ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')!)!.hidden = i !== j;
    });
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => activate(i));
    tab.addEventListener('keydown', (e) => {
      const choices: Record<string, number> = {
        ArrowLeft: (i + tabs.length - 1) % tabs.length,
        ArrowRight: (i + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      };
      if (!(e.key in choices)) return;
      e.preventDefault();
      const next = choices[e.key];
      activate(next);
      tabs[next].focus();
    });
  });
  root.hidden = false;
}
