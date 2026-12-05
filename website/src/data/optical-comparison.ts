import factorySeed from '../../../seed/factory_catalogue.json?raw';

type Point = [number, number];
type Curve = { name: string; x_unit: string; y_unit: string; points: Point[] };
type Source = { title: string; url?: string; properties?: string[]; comment?: string };
type Component = { curve: string; fraction: number; rise_time_ns: number; decay_time_ns: number };
type OpticalEntry = {
  id: string;
  name: string;
  category: string;
  curves: Curve[];
  provenance: { references: Source[] };
};
type ScintillatorEntry = OpticalEntry & {
  properties: { components: Component[]; light_yield_per_MeV: number };
};
type TubeEntry = OpticalEntry & {
  properties: {
    window_material: OpticalEntry;
    window_thickness_mm: number;
    datasheet?: { Photocathode?: string };
    cathode_reflections: boolean;
    cathode_film_nm: number;
    qe_reference_plane: string;
    rise_ns: number;
    tts_ns: number;
    tts_convention: string;
    rise_hv_V: number;
    tts_hv_V: number;
    photocathode_shape: string;
    photocathode_diameter_mm: number;
    photocathode_width_mm: number;
    photocathode_height_mm: number;
  };
};

function spectrum(entry: OpticalEntry, name: string, unit: string) {
  const c = entry.curves.find((curve) => curve.name === name);
  if (
    !c ||
    c.x_unit !== 'nm' ||
    c.y_unit !== unit ||
    c.points.length < 2 ||
    c.points.some(([x, y], i) => !Number.isFinite(x + y) || y < 0 || (i > 0 && x <= c.points[i - 1][0]))
  ) {
    throw new Error('Invalid comparison curve: ' + entry.id + '/' + name);
  }
  return c.points;
}

function references(entry: OpticalEntry, property: string) {
  return entry.provenance.references
    .filter((r) => r.properties?.includes(property))
    .map((r) => ({ title: r.title, url: r.url && /^https?:\/\//i.test(r.url) ? r.url : undefined }));
}

function cathodeModel(tube: TubeEntry) {
  if (!tube.properties.cathode_reflections) return 'External QE only';
  // The factory records identify the optical family in the film-thickness reference.
  const families = new Set(tube.provenance.references
    .filter(ref => ref.properties?.includes('cathode_film_nm'))
    .flatMap(ref => ref.comment?.match(/\b(?:KCsSb|RbCsSb|S20)\b/g) ?? []));
  if (families.size !== 1) return 'Unspecified film';
  return [...families][0] + ' film';
}

// The integrand is quadratic between successive knots of the two linear curves.
function weightedQE(emission: Point[], qe: Point[]) {
  const start = emission[0][0],
    end = emission.at(-1)![0];
  if (qe[0][0] > start || qe.at(-1)![0] < end) return null;
  const knots = [
    ...new Set([...emission, ...qe].map((p) => p[0]).filter((x) => x >= start && x <= end)),
  ].sort((a, b) => a - b);
  const interpolate = (curve: Point[]) => {
    let i = 0;
    return (x: number) => {
      while (i < curve.length - 2 && x > curve[i + 1][0]) i++;
      const [x0, y0] = curve[i],
        [x1, y1] = curve[i + 1];
      return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    };
  };
  const s = interpolate(emission),
    q = interpolate(qe);
  let area = 0,
    integral = 0;
  let a = s(start),
    b = q(start);
  for (let i = 1; i < knots.length; i++) {
    const width = knots[i] - knots[i - 1],
      c = s(knots[i]),
      d = q(knots[i]);
    area += (width * (a + c)) / 2;
    integral += (width * (2 * a * b + a * d + b * c + 2 * c * d)) / 6;
    a = c;
    b = d;
  }
  if (!(area > 0)) throw new Error('Emission spectrum has zero area');
  return (100 * integral) / area;
}

// CDF of the Geant4 finite-rise emission law, evaluated from the instant of deposition.
function earlyFraction(t: number, rise: number, decay: number) {
  if (rise === 0) return -Math.expm1(-t / decay);
  const combined = (rise * decay) / (rise + decay);
  return (-decay * Math.expm1(-t / decay) + combined * Math.expm1(-t / combined)) / (decay - combined);
}

export const windowsNs = [0.5, 1, 5];
export function readComparison() {
  // Read only at build time. Embedded originals and the full factory payload stay off the page.
  const raw = JSON.parse(factorySeed) as { items: OpticalEntry[] };
  const crystals = raw.items.filter((e) => e.category === 'scintillator') as ScintillatorEntry[];
  const tubes = raw.items.filter((e) => e.category === 'pmt') as TubeEntry[];
  const first = [
    'hamamatsu-r3377',
    'hamamatsu-r1828',
    'hamamatsu-r2059',
    'hamamatsu-r11265u-200',
    'photonis-xp2020',
    'photonis-xp2020q',
  ];
  const order = (id: string) => (first.includes(id) ? first.indexOf(id) : first.length);
  tubes.sort((a, b) => order(a.id) - order(b.id) || a.name.localeCompare(b.name, 'en'));
  const curves = tubes.map((t) => spectrum(t, 'quantum_efficiency', '1'));
  const pmts = tubes.map((e, i) => {
    const p = e.properties,
      w = p.window_material;
    if (p.qe_reference_plane !== 'external_tube' || !['sigma', 'fwhm'].includes(p.tts_convention))
      throw new Error('Review PMT conventions: ' + e.id);
    const absorption = spectrum(w, 'absorption_length', 'mm');
    if (!(p.window_thickness_mm > 0) || absorption.some(([, length]) => length <= 0))
      throw new Error('Invalid window optical path: ' + e.id);
    return {
      name: e.name,
      short: e.name.replace(/^(Hamamatsu|Photonis) /, ''),
      id: e.id,
      window:
        w.id === 'suprasil311-312'
          ? 'Fused silica'
          : w.id === 'borosilicate-window'
            ? 'Borosilicate'
            : w.name,
      windowName: w.name,
      windowThicknessMm: p.window_thickness_mm,
      windowAbsorption: absorption,
      windowRefs: references(w, 'absorption_length'),
      thicknessRefs: references(e, 'window_thickness_mm'),
      cathodeModel: cathodeModel(e),
      filmKnots: p.cathode_reflections ? filmWavelengths(e) : [],
      cathodeType: p.datasheet?.Photocathode,
      filmNm: p.cathode_reflections ? p.cathode_film_nm : null,
      rise: p.rise_ns,
      riseHV: p.rise_hv_V,
      ttsHV: p.tts_hv_V,
      tts: p.tts_ns * 1000,
      convention: p.tts_convention,
      fwhm: p.tts_ns * 1000 * (p.tts_convention === 'sigma' ? Math.sqrt(8 * Math.LN2) : 1),
      face:
        p.photocathode_shape === 'circle'
          ? 'Ø ' + p.photocathode_diameter_mm + ' mm'
          : p.photocathode_width_mm + ' × ' + p.photocathode_height_mm + ' mm',
      qe: curves[i],
      refs: references(e, 'quantum_efficiency'),
    };
  });
  const emissions = crystals.flatMap((e) =>
    e.properties.components.map((c) => {
      const points = spectrum(e, c.curve, '1/nm');
      const suffix = c.curve.startsWith('emission_') ? ' · ' + c.curve.slice(9) : '';
      return {
        name: e.name,
        label: e.name + suffix,
        fraction: c.fraction,
        id: e.id,
        points,
        refs: references(e, c.curve),
        values: curves.map((q) => weightedQE(points, q)),
      };
    }),
  );
  const light = crystals.map((e) => ({
    name: e.name,
    total: e.properties.light_yield_per_MeV,
    components: e.properties.components.map((c) => ({
      name: c.curve.replace('emission_', '').replace(/^emission$/, 'Scintillation'),
      rise: c.rise_time_ns,
      decay: c.decay_time_ns,
      fraction: c.fraction,
      early: windowsNs.map(
        (t) =>
          e.properties.light_yield_per_MeV *
          c.fraction *
          earlyFraction(t, c.rise_time_ns, c.decay_time_ns),
      ),
    })),
  }));
  const timing: { rise: number; fwhm: number; indices: number[]; label: string }[] = [];
  for (const [i, p] of pmts.entries()) {
    const point = timing.find((g) => g.rise === p.rise && g.fwhm === p.fwhm);
    if (point) point.indices.push(i);
    else timing.push({ rise: p.rise, fwhm: p.fwhm, indices: [i], label: '' });
  }
  for (const g of timing) {
    const names = g.indices.map((i) => pmts[i].short);
    g.label =
      names.length > 2 && names.every((n) => n.startsWith('R11265U-'))
        ? 'R11265U series (' + names.length + ')'
        : names.join(' / ');
  }
  return { emissions, pmts, light, timing };
}
export type Comparison = ReturnType<typeof readComparison>;

// The published source points are the catalogue knots above the bulk-model extension.
function filmWavelengths(entry: TubeEntry) {
  const n = spectrum(entry, 'cathode_n', '1');
  const k = spectrum(entry, 'cathode_k', '1');
  const start = Math.max(n[0][0], k[0][0]);
  const end = Math.min(n.at(-1)![0], k.at(-1)![0]);
  if (start >= end) throw new Error('No overlapping film tables: ' + entry.id);
  return [...new Set([start, ...n.map(p => p[0]).filter(x => x >= Math.max(266, start) && x <= end), end])].sort((a,b) => a-b);
}
