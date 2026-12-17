import type { Metadata } from 'next'
import { gameMetadata } from '@/components/jevoodle/metadata'
import { PUBLIC_BASE } from '@/components/jevoodle/sharing'
export const metadata: Metadata = {
  ...gameMetadata(),
  metadataBase: new URL(PUBLIC_BASE),
  manifest: '/jevoodle/manifest.webmanifest',
  icons: {
    icon: '/jevoodle/icon.png',
    apple: '/jevoodle/apple-icon.png',
    shortcut: '/jevoodle/icon.png',
  },
}
export default function JevoodleLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <>
      <a href="#main-content" className="sr-only focus:not-sr-only">
        Skip to main content
      </a>
      <main
        id="main-content"
        data-jevoodle-host
        tabIndex={-1}
        className="outline-none"
      >
        {children}
      </main>
    </>
  )
}
