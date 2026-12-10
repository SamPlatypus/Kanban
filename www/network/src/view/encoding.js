// Visual encoding: domain → colour + shape, and the shape geometry shared by
// the canvas renderer and the SVG glyphs in the legend and panels.
//
// Colours are steps of a validated categorical palette, dark-surface column.
// A network is an "any two marks can touch" form, and no five hues stay
// pairwise distinct under colour-vision deficiency, so every domain also gets
// its own shape. Shape is the guaranteed channel; colour is the fast one.
// The five sample domains use the five hues with the best all-pairs
// normal-vision separation; slots 6–22 serve the studio's other domains and
// imported data with more domains. Slots 9–22 stay in the same dark-surface
// band (OKLCH L 0.48–0.70, at least 3:1 on the background), and in this order
// neighbouring legend entries stay apart under colour-vision deficiency too.
// Slots 14–22 sit at least ΔE 8 from every other colour, further than the
// closest pair among the first eight; their shapes differ most where colours
// are closest.

export const DOMAIN_COLORS = [
  '#338ced', // blue
  '#0aac23', // green
  '#e24d8b', // magenta
  '#d28e05', // yellow
  '#00a888', // aqua
  '#e76624', // orange (6th domain onward)
  '#9887ef', // violet
  '#eb6263', // red
  '#a840c5', // purple
  '#c985b1', // pink
  '#a06434', // brown
  '#25afd2', // sky
  '#286cab', // slate
  '#ce0463', // crimson
  '#5569df', // indigo
  '#679153', // sage
  '#ae6bbd', // orchid
  '#944a47', // brick
  '#06899d', // teal
  '#785c00', // olive
  '#5a3af7', // ultramarine
  '#7f528a', // plum
];

export const SHAPES = [
  'circle', 'square', 'hexagon', 'triangle', 'diamond', 'pentagon', 'star', 'cross',
  'triangle-down', 'dome', 'pill', 'hourglass', 'x',
  'heart', 'parallelogram', 'crescent', 'bolt', 'sparkle', 'chevron', 'arrow', 'bowl', 'drop',
];

// Scale so every shape has roughly the area of a circle of radius r.
const AREA_SCALE = {
  circle: 1,
  square: 0.886, // half-side
  hexagon: 1.1, // circumradius
  triangle: 1.42, // circumradius (a touch under equal-area; triangles read large)
  diamond: 1.2, // half-diagonal
  pentagon: 1.15,
  star: 1.3,
  cross: 1.0,
  'triangle-down': 1.42,
  dome: 1.38, // radius of the half disc
  pill: 1.32, // half-width; half-height is half of that
  hourglass: 1.0, // half-width of the top and bottom edges
  x: 1.0,
  heart: 1.07,
  parallelogram: 1.09,
  crescent: 1.3,
  bolt: 1.3,
  sparkle: 1.35, // tip radius
  chevron: 1.27,
  arrow: 1.23,
  bowl: 1.38, // as the dome
  drop: 1.21,
};

const arcPoints = (cx, cy, R, a0, a1, n) => Array.from({ length: n + 1 }, (_, k) => {
  const a = a0 + ((a1 - a0) * k) / n;
  return [cx + R * Math.cos(a), cy + R * Math.sin(a)];
});
const DEG = Math.PI / 180;
// Outlines drawn at unit size, each with the point it is centred on: between
// its centroid and the middle of its bounding box, so it looks centred.
const OUTLINES = {
  heart: {
    pts: Array.from({ length: 40 }, (_, k) => {
      const t = (k * 2 * Math.PI) / 40;
      return [Math.sin(t) ** 3, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 16];
    }),
    at: [0, 0.055],
  },
  parallelogram: { pts: [[-0.5, -0.7], [1.2, -0.7], [0.5, 0.7], [-1.2, 0.7]], at: [0, 0] },
  // A disc with a smaller, offset disc taken out; the horns point right.
  crescent: { pts: [...arcPoints(0, 0, 1, 53.13 * DEG, 306.87 * DEG, 20), ...arcPoints(0.42, 0, 0.82, 282.68 * DEG, 77.32 * DEG, 16)], at: [-0.31, 0] },
  bolt: { pts: [[-0.2, -1], [0.62, -1], [0.22, -0.2], [0.72, -0.2], [-0.32, 1.05], [-0.06, 0.18], [-0.6, 0.18]], at: [0.045, -0.1] },
  chevron: { pts: [[-0.55, -1], [0.15, -1], [0.85, 0], [0.15, 1], [-0.55, 1], [0.15, 0]], at: [0.15, 0] },
  arrow: { pts: [[0, -1], [0.9, -0.05], [0.38, -0.05], [0.38, 1], [-0.38, 1], [-0.38, -0.05], [-0.9, -0.05]], at: [0, 0] },
  // A disc with a point on top.
  drop: { pts: [[0, -1], ...arcPoints(0, 0.28, 0.72, -34.2 * DEG, 214.2 * DEG, 20)], at: [0, 0.08] },
};

export function domainColor(i) {
  return DOMAIN_COLORS[i % DOMAIN_COLORS.length];
}

export function domainShape(i) {
  return SHAPES[i % SHAPES.length];
}

function polygon(n, R, rot) {
  const pts = [];
  for (let k = 0; k < n; k++) {
    const a = rot + (k * 2 * Math.PI) / n;
    pts.push([R * Math.cos(a), R * Math.sin(a)]);
  }
  return pts;
}

const cache = new Map();
/** Unit-ish polygon points for a shape at radius r (null for circle). */
export function shapePoints(shape, r) {
  const key = shape + ':' + r;
  let pts = cache.get(key);
  if (pts !== undefined) return pts;
  const s = AREA_SCALE[shape] ?? 1;
  switch (shape) {
    case 'square':
      pts = [[-r * s, -r * s], [r * s, -r * s], [r * s, r * s], [-r * s, r * s]];
      break;
    case 'hexagon':
      pts = polygon(6, r * s, 0);
      break;
    case 'triangle': {
      // Centroid-centred, point up; nudged down so it looks optically centred.
      pts = polygon(3, r * s, -Math.PI / 2).map(([x, y]) => [x, y + r * 0.12]);
      break;
    }
    case 'diamond':
      pts = [[0, -r * s], [r * s, 0], [0, r * s], [-r * s, 0]];
      break;
    case 'pentagon':
      pts = polygon(5, r * s, -Math.PI / 2);
      break;
    case 'star': {
      pts = [];
      for (let k = 0; k < 10; k++) {
        const a = -Math.PI / 2 + (k * Math.PI) / 5;
        const R = k % 2 ? r * s * 0.5 : r * s;
        pts.push([R * Math.cos(a), R * Math.sin(a)]);
      }
      break;
    }
    case 'cross':
    case 'x': {
      const a = r * s, b = r * s * 0.38;
      pts = [[-b, -a], [b, -a], [b, -b], [a, -b], [a, b], [b, b], [b, a], [-b, a], [-b, b], [-a, b], [-a, -b], [-b, -b]];
      // The x is the cross turned by 45°.
      if (shape === 'x') pts = pts.map(([x, y]) => [(x - y) * Math.SQRT1_2, (x + y) * Math.SQRT1_2]);
      break;
    }
    case 'triangle-down':
      // The triangle upside down, nudged up for the same optical centring.
      pts = polygon(3, r * s, Math.PI / 2).map(([x, y]) => [x, y - r * 0.12]);
      break;
    case 'dome':
    case 'bowl': {
      // Half disc, flat side down (the bowl: flat side up); the flat edge sits a little off centre.
      const R = r * s, base = R * 0.45, flip = shape === 'bowl' ? -1 : 1;
      pts = [];
      for (let k = 0; k <= 16; k++) {
        const a = Math.PI + (k * Math.PI) / 16;
        pts.push([R * Math.cos(a), flip * (base + R * Math.sin(a))]);
      }
      break;
    }
    case 'sparkle': {
      // Four-pointed star.
      pts = [];
      for (let k = 0; k < 8; k++) {
        const a = -Math.PI / 2 + (k * Math.PI) / 4;
        const R = k % 2 ? r * s * 0.45 : r * s;
        pts.push([R * Math.cos(a), R * Math.sin(a)]);
      }
      break;
    }
    case 'heart':
    case 'parallelogram':
    case 'crescent':
    case 'bolt':
    case 'chevron':
    case 'arrow':
    case 'drop': {
      const { pts: unit, at: [cx, cy] } = OUTLINES[shape];
      pts = unit.map(([x, y]) => [(x - cx) * r * s, (y - cy) * r * s]);
      break;
    }
    case 'pill': {
      // Horizontal capsule: two half discs joined by straight edges.
      const w = r * s, hh = w / 2, cx = w - hh;
      pts = [];
      for (let k = 0; k <= 8; k++) {
        const a = -Math.PI / 2 + (k * Math.PI) / 8;
        pts.push([cx + hh * Math.cos(a), hh * Math.sin(a)]);
      }
      for (let k = 0; k <= 8; k++) {
        const a = Math.PI / 2 + (k * Math.PI) / 8;
        pts.push([-cx + hh * Math.cos(a), hh * Math.sin(a)]);
      }
      break;
    }
    case 'hourglass': {
      const a = r * s, w = a * 0.3;
      pts = [[-a, -a], [a, -a], [w, 0], [a, a], [-a, a], [-w, 0]];
      break;
    }
    default:
      pts = null;
  }
  if (cache.size > 4096) cache.clear();
  cache.set(key, pts);
  return pts;
}

/** Add a closed subpath for `shape` centred on (x, y) to the current canvas path. */
export function traceShape(ctx, shape, x, y, r) {
  if (shape === 'circle') {
    ctx.moveTo(x + r, y);
    ctx.arc(x, y, r, 0, Math.PI * 2);
    return;
  }
  const pts = shapePoints(shape, r);
  ctx.moveTo(x + pts[0][0], y + pts[0][1]);
  for (let k = 1; k < pts.length; k++) ctx.lineTo(x + pts[k][0], y + pts[k][1]);
  ctx.closePath();
}

/** SVG path data for `shape` centred on (cx, cy). */
export function shapeSvgPath(shape, cx, cy, r) {
  if (shape === 'circle') {
    return `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
  }
  const pts = shapePoints(shape, r);
  return 'M' + pts.map(([x, y]) => `${(cx + x).toFixed(2)},${(cy + y).toFixed(2)}`).join('L') + 'Z';
}

/**
 * Small inline SVG glyph for a domain, optionally in a stage style.
 * Returns an SVGElement (built with DOM APIs, so names never become markup).
 */
export function glyph(domainIndex, { stage = 'done', size = 16, color: colorOverride = null, shape = null } = {}) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('glyph');
  const color = colorOverride ?? domainColor(domainIndex);
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', shapeSvgPath(shape ?? domainShape(domainIndex), 10, 10, 6.2));
  if (stage === 'done') {
    path.setAttribute('fill', color);
  } else if (stage === 'building') {
    path.setAttribute('fill', color);
    path.setAttribute('fill-opacity', '0.3');
    path.setAttribute('stroke', color);
    path.setAttribute('stroke-width', '1.6');
    const halo = document.createElementNS(NS, 'circle');
    halo.setAttribute('cx', '10');
    halo.setAttribute('cy', '10');
    halo.setAttribute('r', '9.2');
    halo.setAttribute('fill', 'none');
    halo.setAttribute('stroke', color);
    halo.setAttribute('stroke-opacity', '0.45');
    halo.setAttribute('stroke-width', '1.2');
    svg.appendChild(halo);
  } else {
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', color);
    path.setAttribute('stroke-width', '1.6');
    path.setAttribute('stroke-dasharray', '2.4 2');
  }
  svg.appendChild(path);
  return svg;
}

/** Node radius from how many apps it links to. */
export function nodeRadius(degree) {
  return 8.5 + 2.5 * Math.sqrt(degree);
}
