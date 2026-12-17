type ChevronProps = {
  direction?: 'right' | 'left' | 'up' | 'down'
  size?: number
  strokeWidth?: number
  /** Cap/join style. `round` = button glyph (default). `sharp` = clean ends, matches Figma icon-only chevrons. */
  cap?: 'round' | 'sharp'
  className?: string
}

const rotation: Record<NonNullable<ChevronProps['direction']>, string> = {
  right: '',
  left: 'rotate-180',
  up: '-rotate-90',
  down: 'rotate-90',
}

export function Chevron({
  direction = 'right',
  size = 12,
  strokeWidth = 1.5,
  cap = 'round',
  className = '',
}: ChevronProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${rotation[direction]} ${className}`}
    >
      <path
        d="M4.5 3L7.5 6L4.5 9"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap={cap === 'round' ? 'round' : 'square'}
        strokeLinejoin={cap === 'round' ? 'round' : 'miter'}
      />
    </svg>
  )
}
