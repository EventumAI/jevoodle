import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react'
import Link from 'next/link'
import { Chevron } from './Chevron'

type Variant = 'primary' | 'secondary' | 'secondaryOnDark' | 'ghost' | 'coral'
type Size = 'small' | 'medium' | 'large'
type IconPosition = 'right' | 'left' | 'none'

type CommonProps = {
  variant?: Variant
  size?: Size
  iconPosition?: IconPosition
  children?: ReactNode
  className?: string
}

type ButtonAsButton = CommonProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className'> & {
    href?: undefined
  }

type ButtonAsLink = CommonProps &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'children' | 'className' | 'href'> & {
    href: string
  }

type ButtonProps = ButtonAsButton | ButtonAsLink

const SLIDE =
  'transition-[translate,opacity] duration-[400ms] ease-slide motion-reduce:transition-none'

const base =
  'group relative inline-flex items-center justify-center overflow-hidden font-secondary font-bold text-[0.75rem] leading-[1.2] tracking-[-0.02em] uppercase whitespace-nowrap transition-colors duration-300 ease-out disabled:pointer-events-none disabled:opacity-60'

const variantClasses: Record<Variant, string> = {
  primary: 'bg-bg-coral text-white hover:bg-bg-coral-deep',
  secondary: 'border border-border-silver bg-transparent text-text-black hover:text-text-coral hover:border-border-coral',
  // `secondary` for dark surfaces: its text-text-black label is invisible on bg-bg-black.
  secondaryOnDark: 'border border-border-silver bg-transparent text-text-white hover:text-text-coral hover:border-border-coral',
  ghost: 'bg-transparent text-text-coral hover:text-text-coral-deep',
  coral: 'bg-bg-coral text-white hover:bg-bg-coral-deep',
}

const sizeClasses: Record<Size, string> = {
  small: 'h-9 px-4 gap-2',
  medium: 'h-11 px-4 gap-2',
  large: 'h-12 px-4 gap-2',
}

const iconOnlySize: Record<Size, string> = {
  small: 'size-9 p-0',
  medium: 'size-11 p-0',
  large: 'size-12 p-0',
}

export function Button(props: ButtonProps) {
  const {
    variant = 'primary',
    size = 'medium',
    iconPosition = 'right',
    className = '',
    children,
  } = props
  const isGhost = variant === 'ghost'
  const isIconOnly = !children && iconPosition !== 'none'
  const sizing = isIconOnly
    ? iconOnlySize[size]
    : isGhost
      ? 'h-auto p-0 gap-2'
      : sizeClasses[size]
  const cls = `${base} ${variantClasses[variant]} ${sizing} ${className}`

  const useRightSwap = iconPosition === 'right' && !!children && !isIconOnly
  const useLeftSwap = iconPosition === 'left' && !!children && !isIconOnly
  // Incoming arrow rests at content edge: left/right padding for buttons, container edge for ghost.
  const incomingPos = isGhost ? { left: 'left-0', right: 'right-0' } : { left: 'left-4', right: 'right-4' }

  let inner: ReactNode
  if (useRightSwap) {
    inner = (
      <>
        <span
          aria-hidden="true"
          className={`absolute ${incomingPos.left} inset-y-0 flex items-center -translate-x-7 opacity-0 ${SLIDE} group-hover:translate-x-0 group-hover:opacity-100`}
        >
          <Chevron direction="right" />
        </span>
        <span className={`${SLIDE} group-hover:translate-x-5`}>{children}</span>
        <span
          aria-hidden="true"
          className={`flex items-center ${SLIDE} group-hover:translate-x-7 group-hover:opacity-0`}
        >
          <Chevron direction="right" />
        </span>
      </>
    )
  } else if (useLeftSwap) {
    inner = (
      <>
        <span
          aria-hidden="true"
          className={`flex items-center ${SLIDE} group-hover:-translate-x-7 group-hover:opacity-0`}
        >
          <Chevron direction="left" />
        </span>
        <span className={`${SLIDE} group-hover:-translate-x-5`}>{children}</span>
        <span
          aria-hidden="true"
          className={`absolute ${incomingPos.right} inset-y-0 flex items-center translate-x-7 opacity-0 ${SLIDE} group-hover:translate-x-0 group-hover:opacity-100`}
        >
          <Chevron direction="left" />
        </span>
      </>
    )
  } else {
    inner = (
      <span className="inline-flex items-center gap-2">
        {iconPosition === 'left' && <Chevron direction="left" />}
        {children}
        {iconPosition === 'right' && <Chevron direction="right" />}
      </span>
    )
  }

  if ('href' in props && props.href) {
    const { href, variant: _v, size: _s, iconPosition: _ip, className: _c, children: _ch, ...rest } = props
    return (
      <Link href={href} className={cls} {...rest}>
        {inner}
      </Link>
    )
  }

  const { variant: _v, size: _s, iconPosition: _ip, className: _c, children: _ch, ...rest } = props as ButtonAsButton
  return (
    <button className={cls} {...rest}>
      {inner}
    </button>
  )
}
