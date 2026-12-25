import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowRight,
  BadgeCheck,
  Bike,
  ClipboardCheck,
  FileText,
  Handshake,
  HardHat,
  LogIn,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import {
  isExternalUrl,
  PARTNER_IMAGES,
  PARTNER_LINKS,
  PARTNER_PAGE,
  PARTNERS_BANNER,
  type PartnerImage,
  type SupplyKey,
} from '@/config/partners';

// Supplier partnership landing page (Task 57). Public for guests, customers and suppliers.
// It introduces the partnership and sends visitors to the existing supplier application or
// the existing Supplier Portal; it adds no form, category or workflow of its own.

export const metadata: Metadata = {
  title: PARTNER_PAGE.title,
  description: PARTNER_PAGE.description,
};

const SUPPLY_ICONS: Record<SupplyKey, LucideIcon> = { motorcycles: Bike, parts: Wrench, accessories: HardHat };
const STEP_ICONS: LucideIcon[] = [FileText, ClipboardCheck, BadgeCheck];

/** The Supplier Portal is another app: same tab, as everywhere else on the site, without a referrer. */
function PortalLink({ className, children }: { className: string; children: ReactNode }) {
  const href = PARTNER_LINKS.portal;
  return (
    <a href={href} className={className} rel={isExternalUrl(href) ? 'noopener noreferrer' : undefined}>
      {children}
    </a>
  );
}

function Photo({ image, sizes, preload = false }: { image: PartnerImage; sizes: string; preload?: boolean }) {
  if (!image.src) return null;
  return <Image src={image.src} alt={image.alt} fill sizes={sizes} preload={preload} className="object-cover" />;
}

function HeroVisual() {
  const image = PARTNER_IMAGES.hero;
  return (
    <div className={`relative hidden overflow-hidden rounded-card shadow-xl ring-1 ring-white/25 lg:block ${image.src ? 'aspect-[4/3]' : ''}`}>
      {image.src ? (
        <Photo image={image} sizes="(min-width: 1024px) 45vw, 100vw" preload />
      ) : (
        // Frosted glass with no colour of its own: the blur sits on a separate layer so the
        // tiles above it can blur (and lightly frost) the photo again.
        <div aria-hidden="true" className="relative flex flex-col gap-6 p-7">
          <div className="absolute inset-0 backdrop-blur-md dark:bg-navy/70" />
          <div className="relative flex w-fit items-center gap-3 rounded-control bg-navy/75 px-3 py-2 dark:bg-transparent dark:p-0">
            <Handshake className="h-8 w-8 text-accent drop-shadow" />
            <span className="text-sm font-semibold uppercase tracking-wider text-white text-shadow-md">Supplier network</span>
          </div>
          <div className="relative grid grid-cols-3 gap-4">
            {PARTNER_PAGE.supply.map(({ key, title, label }) => (
              <div
                key={key}
                className="flex min-h-32 flex-col justify-center rounded-card bg-navy/70 px-3 py-6 text-center ring-1 ring-white/25 backdrop-blur-xl dark:bg-navy/60"
              >
                <p className="text-base font-semibold text-white text-shadow-md">{title}</p>
                <p className="mt-1 text-sm text-white/90 text-shadow-md">{label}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function PartnersPage() {
  const page = PARTNER_PAGE;
  return (
    <>
      {/* The photo fills the hero; a light fade and a shade behind the text keep the white text readable.
          bg-navy only shows until the photo has loaded. */}
      <section aria-labelledby="partners-heading" className="relative isolate overflow-hidden bg-navy text-white">
        <Image
          src={PARTNERS_BANNER.src}
          alt=""
          fill
          preload
          sizes="100vw"
          className="-z-20 object-cover"
        />
        {/* Light dark fade behind the text only: across the whole hero on phones (the text is full width),
            on the left from lg so the right of the photo stays clear.
            Dark mode has a stronger fade, for a text contrast of at least 4.5 to 1. */}
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-navy/45 lg:bg-transparent lg:bg-linear-to-r lg:from-navy/70 lg:via-navy/35 lg:via-35% lg:to-transparent lg:to-55% dark:bg-navy/75 dark:lg:bg-transparent dark:lg:from-navy/85 dark:lg:via-navy/75 dark:lg:via-55% dark:lg:to-navy/40 dark:lg:to-80%"
        />
        <div className="container-page relative grid gap-10 py-12 sm:py-16 lg:grid-cols-[1.1fr_1fr] lg:items-center lg:py-20">
          <div className="relative isolate text-shadow-lg sm:w-fit">
            {/* Light mode: a soft shade behind the text only, for a text contrast of at least 4.5 to 1. */}
            <div aria-hidden="true" className="absolute -inset-6 -z-10 rounded-card bg-navy/90 blur-lg dark:hidden" />
            <p className="text-sm font-semibold uppercase tracking-wider text-accent-hover dark:text-white/90">{page.eyebrow}</p>
            <h1
              id="partners-heading"
              className="mt-3 text-3xl font-bold leading-tight tracking-tight sm:text-4xl lg:text-5xl"
            >
              {page.heading}
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-white/80 sm:text-lg">{page.intro}</p>
            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Link href={PARTNER_LINKS.apply} className="btn-primary h-11 w-full px-5 sm:w-auto">
                {page.applyLabel}
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
              <PortalLink className="btn h-11 w-full border border-white/40 px-5 text-white hover:border-white hover:bg-white/10 sm:w-auto">
                {page.portalLabel}
                <LogIn aria-hidden="true" className="h-4 w-4" />
              </PortalLink>
            </div>
            <p className="mt-4 text-sm text-white/75">{page.hint}</p>
          </div>
          <HeroVisual />
        </div>
      </section>

      <section aria-labelledby="supply-heading" className="container-page py-12 lg:py-16">
        <h2 id="supply-heading" className="text-2xl font-bold tracking-tight sm:text-3xl">
          {page.supplyHeading}
        </h2>
        <ul className="mt-6 grid gap-6 md:grid-cols-3">
          {page.supply.map(({ key, title, text }) => {
            const Icon = SUPPLY_ICONS[key];
            const image = PARTNER_IMAGES[key];
            return (
              <li
                key={key}
                className="card flex h-full flex-col overflow-hidden shadow-sm motion-safe:transition motion-safe:duration-200 motion-safe:hover:-translate-y-1 motion-safe:hover:border-accent motion-safe:hover:shadow-lg"
              >
                <div className="relative aspect-[16/9] bg-linear-to-br from-navy to-navy-soft">
                  {image.src ? (
                    <Photo image={image} sizes="(min-width: 768px) 33vw, 100vw" />
                  ) : (
                    <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
                      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent text-on-accent shadow-lg ring-8 ring-white/10">
                        <Icon className="h-8 w-8" />
                      </span>
                    </span>
                  )}
                </div>
                <div className="flex flex-1 flex-col p-5">
                  <h3 className="text-lg font-semibold">{title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-muted">{text}</p>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="steps-heading" className="border-y border-line bg-card">
        <div className="container-page py-12 lg:py-16">
          <h2 id="steps-heading" className="text-2xl font-bold tracking-tight sm:text-3xl">
            {page.stepsHeading}
          </h2>
          <ol className="mt-8 grid gap-8 md:grid-cols-3 md:gap-6">
            {page.steps.map(({ title, text }, i) => {
              const Icon = STEP_ICONS[i];
              return (
                <li key={title} className="flex gap-4 md:flex-col md:gap-4">
                  <div className="flex shrink-0 flex-col items-center gap-2 md:w-full md:flex-row md:gap-3">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-strong text-base font-bold text-white">
                      {i + 1}
                    </span>
                    <Icon aria-hidden="true" className="h-6 w-6 shrink-0 text-accent-strong" />
                    {i < page.steps.length - 1 && <span aria-hidden="true" className="hidden h-px flex-1 bg-line md:block" />}
                  </div>
                  <div>
                    <h3 className="font-semibold">{title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-ink-muted">{text}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </section>
    </>
  );
}
