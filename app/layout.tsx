import './globals.css'
import { Inter, Space_Grotesk } from 'next/font/google'
const inter = Inter({ subsets: ['latin'], variable: '--font-inter' })
const heading = Space_Grotesk({ subsets: ['latin'], variable: '--font-heading' })
export const metadata = {
  title: 'Duka Books — Your business, accounted for',
  description: 'Private sales, stock and bookkeeping for your business.',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en">
      <body className={`${inter.variable} ${heading.variable}`}>{children}</body>
    </html>
  )
}
