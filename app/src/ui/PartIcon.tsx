import { materialByKey, type PartSpec } from '../parts/catalog';

/** Small drawing of a stock part in its material's colour. */
export function PartIcon({ spec }: { spec: PartSpec }) {
  const m = materialByKey(spec.material);
  const c = m.wood ? '#a8794a' : m.color;
  const dark = `color-mix(in srgb, ${c} 62%, #000)`;
  const light = `color-mix(in srgb, ${c} 70%, #fff)`;
  const [a, b] = spec.dims;
  let body;
  switch (spec.kind) {
    case 0:
    case 4: {
      const disc = b < a * 0.8;
      body = disc ? (
        <g>
          <rect x="6" y="20" width="32" height="10" fill={dark} />
          <ellipse cx="22" cy="30" rx="16" ry="6" fill={dark} />
          <ellipse cx="22" cy="20" rx="16" ry="6" fill={light} />
        </g>
      ) : (
        <g>
          <rect x="8" y="16" width="30" height="12" fill={c} />
          <rect x="8" y="16" width="30" height="4" fill={light} />
          <ellipse cx="38" cy="22" rx={spec.kind === 4 ? 4 : 3.5} ry="6" fill={dark} />
          <ellipse cx="8" cy="22" rx="3.5" ry="6" fill={c} />
        </g>
      );
      break;
    }
    case 1:
      body = (
        <g>
          <rect x="8" y="14" width="28" height="16" fill={c} />
          <rect x="8" y="14" width="28" height="5" fill={light} />
          <ellipse cx="36" cy="22" rx="5" ry="8" fill={dark} />
          <ellipse cx="36" cy="22" rx="3" ry="5.5" fill="#1b1b1b" />
        </g>
      );
      break;
    case 2:
      body = (
        <g>
          <path d="M8 20l14-6 16 6-14 6z" fill={light} />
          <path d="M8 20v10l16 6v-10z" fill={c} />
          <path d="M24 26v10l14-6v-10z" fill={dark} />
        </g>
      );
      break;
    case 3:
      body = (
        <g>
          <circle cx="22" cy="22" r="12" fill={c} />
          <circle cx="18" cy="17" r="4" fill={light} />
        </g>
      );
      break;
  }
  return (
    <svg className="picon" viewBox="0 0 44 44" width="44" height="44" aria-hidden="true">
      <ellipse cx="22" cy="38" rx="15" ry="2.5" fill="rgba(0,0,0,0.18)" />
      {body}
    </svg>
  );
}
