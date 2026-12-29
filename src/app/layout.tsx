import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Aura Run — Track & Share Your Movement',
  description:
    'Track your runs on a live map, claim territory as you go, and share the result.',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Aura Run',
  },
  icons: {
    icon: '/icon.svg',
    apple: '/apple-icon.png', // iPhones don't accept an SVG here
  },
};

export const viewport: Viewport = {
  themeColor: '#060608',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content', // keeps the buttons above the keyboard on Android
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      </head>
      <body className="bg-obsidian font-sans text-white overscroll-none antialiased selection:bg-indigo-500/40 selection:text-white">
        {children}
        {/* Fonts for the share templates and the welcome screens. Last, so the page shows before Google answers */}
        <link
          href="https://fonts.googleapis.com/css2?family=Anton&family=Caveat:wght@600&family=Instrument+Serif:ital@0;1&family=Geist+Mono:wght@400;600&family=Inter:wght@200;600&family=Orbitron:wght@700&family=Space+Mono&display=swap"
          rel="stylesheet"
        />
      </body>
    </html>
  );
}
