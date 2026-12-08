// Visual encoding: domain → colour + shape, and the shape geometry shared by
// the canvas renderer and the SVG glyphs in the legend and panels.
//
// Colours are steps of a validated categorical palette, dark-surface column.
// A network is an "any two marks can touch" form, and no five hues stay
// pairwise distinct under colour-vision deficiency, so every domain also gets
// its own shape. Shape is the guaranteed channel; colour is the fast one.
// The five sample domains use the five hues with the best all-pairs
// normal-vision separation; slots 6–8 serve imported data with more domains.

export const DOMAIN_COLORS = [
  '#338ced', // blue
  '#0aac23', // green
  '#e24d8b', // magenta
  '#d28e05', // yellow
  '#00a888', // aqua
  '#e76624', // orange (6th domain onward)
  '#9887ef', // violet
  '#eb6263', // red
];

export const SHAPES = ['circle', 'square', 'hexagon', 'triangle', 'diamond', 'pentagon', 'star', 'cross'];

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
    case 'cross': {
      const a = r * s, b = r * s * 0.38;
      pts = [[-b, -a], [b, -a], [b, -b], [a, -b], [a, b], [b, b], [b, a], [-b, a], [-b, b], [-a, b], [-a, -b], [-b, -b]];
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
