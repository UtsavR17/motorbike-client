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

/** Soft orange glow on the navy hero (decorative). */
const HERO_GLOW =
  'radial-gradient(circle at 85% 15%, rgba(230, 126, 34, 0.28), transparent 45%), radial-gradient(circle at 0% 100%, rgba(36, 48, 68, 0.95), transparent 60%)';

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
    <div className="relative hidden aspect-[4/3] overflow-hidden rounded-card shadow-xl ring-1 ring-white/10 lg:block">
      {image.src ? (
        <Photo image={image} sizes="(min-width: 1024px) 45vw, 100vw" preload />
      ) : (
        <div aria-hidden="true" className="flex h-full flex-col justify-between bg-linear-to-br from-ink-soft via-ink to-ink p-8">
          <div className="flex items-center gap-3">
            <Handshake className="h-8 w-8 text-accent" />
            <span className="text-sm font-semibold uppercase tracking-wider text-white/80">Supplier network</span>
          </div>
          <div className="grid grid-cols-3 gap-4">
            {PARTNER_PAGE.supply.map(({ key, title }) => {
              const Icon = SUPPLY_ICONS[key];
              return (
                <div key={key} className="rounded-card bg-white/5 p-4 text-center ring-1 ring-white/10">
                  <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-accent text-ink">
                    <Icon className="h-6 w-6" />
                  </span>
                  <p className="mt-3 text-sm font-semibold text-white">{title}</p>
                </div>
              );
            })}
          </div>
          <div className="h-1.5 w-24 rounded-full bg-accent" />
        </div>
      )}
    </div>
  );
}

export default function PartnersPage() {
  const page = PARTNER_PAGE;
  return (
    <>
      <section aria-labelledby="partners-heading" className="relative overflow-hidden bg-ink text-white">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ backgroundImage: HERO_GLOW }} />
        <div className="container-page relative grid gap-10 py-12 sm:py-16 lg:grid-cols-[1.1fr_1fr] lg:items-center lg:py-20">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wider text-accent">{page.eyebrow}</p>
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
                <div className="relative aspect-[16/9] bg-linear-to-br from-ink to-ink-soft">
                  {image.src ? (
                    <Photo image={image} sizes="(min-width: 768px) 33vw, 100vw" />
                  ) : (
                    <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
                      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent text-ink shadow-lg ring-8 ring-white/10">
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
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ink text-base font-bold text-white">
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
