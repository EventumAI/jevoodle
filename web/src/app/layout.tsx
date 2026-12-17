import './globals.css'
import localFont from 'next/font/local'
const geist = localFont({ src: './(jevoodle)/preview/draw/s/[id]/opengraph-image/fonts/Geist-Regular.ttf', variable: '--font-primary-family' })
const mono = localFont({ src: './(jevoodle)/preview/draw/s/[id]/opengraph-image/fonts/JetBrainsMono-Regular.ttf', variable: '--font-secondary-family' })
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={`${geist.variable} ${mono.variable}`}><body>{children}</body></html>
}
