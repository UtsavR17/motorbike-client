import Link from 'next/link';
import { CalendarCheck, UserRound } from 'lucide-react';
import { CartBadge } from '@/components/cart/CartBadge';
import { SHOP_NAME } from '@/config/shop';
import { displayName, getCurrentUser, getCustomerOrNull } from '@/lib/auth/session';
import { AccountMenu } from './AccountMenu';
import { HeaderSearch } from './HeaderSearch';
import { MobileMenu } from './MobileMenu';
import { NavLinks } from './NavLinks';
import { SignInLink } from './SignInLink';
import { ThemeToggle } from './ThemeToggle';

export function Logo() {
  return (
    <Link href="/" className="shrink-0 whitespace-nowrap rounded-control text-lg font-bold tracking-tight text-white">
      {SHOP_NAME}
    </Link>
  );
}

/** First name (or email local part) of the signed-in user, or null for guests. */
async function headerAccountName(): Promise<string | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  try {
    return displayName(user, await getCustomerOrNull());
  } catch {
    // A profile lookup problem must not break every page; fall back to the email.
    return displayName(user, null);
  }
}

export async function SiteHeader() {
  const accountName = await headerAccountName();
  const linkClass =
    'hidden h-10 items-center gap-2 whitespace-nowrap rounded-control px-3 text-sm font-medium text-white/90 hover:bg-white/10 hover:text-white lg:inline-flex';
  return (
    <header className="print-hide sticky top-0 z-40 bg-navy text-white shadow-sm">
      <div className="container-page relative flex h-16 items-center gap-4">
        <Logo />

        <div className="mx-auto hidden w-full min-w-0 max-w-xl lg:block">
          <HeaderSearch id="header-search" />
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1 lg:ml-0">
          <Link
            href="/book"
            className="hidden h-10 items-center gap-2 whitespace-nowrap rounded-control bg-accent px-3 text-sm font-semibold text-on-accent hover:bg-accent-deep hover:text-white sm:inline-flex"
          >
            <CalendarCheck aria-hidden="true" className="h-4 w-4" />
            Book a service
          </Link>
          {accountName ? (
            <div className="hidden lg:block">
              <AccountMenu name={accountName} />
            </div>
          ) : (
            <>
              <SignInLink className={linkClass}>
                <UserRound aria-hidden="true" className="h-5 w-5" />
                Sign in
              </SignInLink>
              <Link href="/register" className={linkClass}>
                Register
              </Link>
            </>
          )}
          <ThemeToggle />
          <CartBadge />
          <MobileMenu accountName={accountName} />
        </div>
      </div>

      <nav aria-label="Main" className="hidden border-t border-white/10 bg-navy-soft lg:block">
        <div className="container-page">
          <NavLinks />
        </div>
      </nav>
    </header>
  );
}
