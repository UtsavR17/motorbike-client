import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import { Suspense, type ReactNode } from 'react';
import { CartDrawerProvider, PageShell } from '@/components/cart/CartDrawer';
import { CartProvider } from '@/components/cart/CartProvider';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { ThemeScript } from '@/components/layout/ThemeScript';
import { NavigationTracker } from '@/components/navigation/NavigationTracker';
import { ToastProvider } from '@/components/ui/Toast';
import { SHOP_NAME, SHOP_TAGLINE } from '@/config/shop';
import { getCurrentUser } from '@/lib/auth/session';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: { template: `%s | ${SHOP_NAME}`, default: `${SHOP_NAME}: ${SHOP_TAGLINE}` },
  description:
    'Browse new motorcycles, genuine spare parts with live stock levels, and workshop services.',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Whose cart this device shows (DEC-10). getCurrentUser is cached per request (the header uses it too).
  const user = await getCurrentUser();
  return (
    // suppressHydrationWarning: the theme script and browser extensions set attributes before React loads (dev-only warning, not an app bug).
    // data-scroll-behavior="smooth": Next.js 16 switches smooth scrolling off during route
    // changes only with this attribute, so a new page starts at the top at once (globals.css).
    <html lang="en" className={inter.variable} data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body className="flex min-h-screen flex-col font-sans" suppressHydrationWarning>
        <CartProvider ownerId={user?.id ?? null}>
          <ToastProvider>
            {/* The cart drawer opens from the header icon; the page behind is inert while it is open. */}
            <CartDrawerProvider>
              <PageShell>
                <a
                  href="#main"
                  className="print-hide sr-only z-50 rounded-control bg-accent px-4 py-2 font-semibold text-on-accent focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
                >
                  Skip to content
                </a>
                <SiteHeader />
                <main id="main" className="flex-1">
                  {children}
                </main>
                <SiteFooter />
              </PageShell>
              {/* Remembers the previous page so "Add to cart" can return to the catalogue. */}
              <Suspense fallback={null}>
                <NavigationTracker />
              </Suspense>
            </CartDrawerProvider>
          </ToastProvider>
        </CartProvider>
      </body>
    </html>
  );
}
