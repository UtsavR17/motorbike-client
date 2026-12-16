'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { signInHref } from '@/lib/auth/redirect';

interface SignInLinkProps {
  className?: string;
  onClick?: () => void;
  children: ReactNode;
}

function CurrentPageSignInLink({ className, onClick, children }: SignInLinkProps) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const href = signInHref(search ? `${pathname}?${search}` : pathname);
  return (
    <Link href={href} onClick={onClick} className={className}>
      {children}
    </Link>
  );
}

/** "Sign in" link that brings the customer back to the page they are on after signing in. */
export function SignInLink(props: SignInLinkProps) {
  return (
    <Suspense
      fallback={
        <Link href="/login" onClick={props.onClick} className={props.className}>
          {props.children}
        </Link>
      }
    >
      <CurrentPageSignInLink {...props} />
    </Suspense>
  );
}
