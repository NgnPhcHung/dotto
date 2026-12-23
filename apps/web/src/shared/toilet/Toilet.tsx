import type { JSX } from 'react'

/**
 * The 16 px toilet with a moving lid. Its size and animation are in index.html, shared with the
 * start screen.
 */
export const Toilet = (): JSX.Element => (
  <svg className="toilet" viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
    <path
      fill="#343f5e"
      d="M0 2h6v1h-6zM0 3h1v1h-1zM6 3h1v1h-1zM0 4h6v1h-6zM1 5h2v1h-2zM6 5h1v3h-1zM1 6h1v2h-1zM1 8h14v1h-14zM1 9h1v2h-1zM15 9h1v1h-1zM14 10h1v1h-1zM2 11h1v3h-1zM12 11h2v1h-2zM9 12h2v1h-2zM9 13h1v1h-1zM1 14h1v1h-1zM10 14h1v1h-1zM1 15h11v1h-11z"
    />
    <path
      fill="#f8fafc"
      d="M1 3h5v1h-5zM3 5h2v1h-2zM2 6h3v2h-3zM2 9h13v1h-13zM2 10h11v1h-11zM3 11h7v1h-7zM3 12h5v2h-5zM2 14h7v1h-7z"
    />
    <path fill="#ccd5e6" d="M5 5h1v3h-1zM13 10h1v1h-1zM10 11h2v1h-2zM8 12h1v2h-1zM9 14h1v1h-1z" />
    <g className="toilet__lid">
      <path
        fill="#343f5e"
        d="M39 0h2v1h-2zM38 1h1v7h-1zM41 1h1v7h-1zM27 2h3v1h-3zM26 3h1v1h-1zM30 3h1v1h-1zM25 4h1v1h-1zM29 4h1v1h-1zM7 5h7v1h-7zM24 5h1v1h-1zM28 5h1v1h-1zM6 6h1v2h-1zM15 6h1v2h-1zM23 6h1v1h-1zM27 6h1v1h-1zM22 7h1v1h-1zM26 7h1v1h-1z"
      />
      <path
        fill="#aebbd6"
        d="M39 1h2v7h-2zM27 3h3v1h-3zM26 4h3v1h-3zM25 5h3v1h-3zM7 6h8v2h-8zM24 6h3v1h-3zM23 7h3v1h-3z"
      />
    </g>
  </svg>
)
