import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Tag } from 'lucide-react';
import { BikeModelCard } from '@/components/catalog/BikeModelCard';
import { PartCard } from '@/components/catalog/PartCard';
import { EAGER_CARD_COUNT, HOME_CARD_SIZES } from '@/components/catalog/image-sizes';
import { ServiceCard } from '@/components/catalog/ServiceCard';
import { TrustStrip } from '@/components/catalog/TrustStrip';
import { VehicleFinder } from '@/components/catalog/VehicleFinder';
import { SectionHeading } from '@/components/ui/SectionHeading';
import { listFeaturedBikeModels } from '@/lib/catalog/bikes';
import { getBrands, getCategories, getModels } from '@/lib/catalog/lookups';
import { listFeaturedParts } from '@/lib/catalog/parts';
import { listServices } from '@/lib/catalog/services';
import { maxFinderYear } from '@/lib/params';

/** Home hero background (public/home/hero.webp, 2000 x 750). */
const HOME_HERO_IMAGE = { src: '/home/hero.webp', width: 2000, height: 750 } as const;

export default async function HomePage() {
  const [models, categories, brands, parts, bikes, services] = await Promise.all([
    getModels(),
    getCategories(),
    getBrands(),
    listFeaturedParts(8),
    listFeaturedBikeModels(4),
    listServices(3),
  ]);

  return (
    <>
      <section aria-labelledby="hero-heading" className="relative isolate overflow-hidden bg-navy text-white">
        {/* Decorative workshop photo behind the hero (bg-navy shows while it loads). The navy
            overlay keeps the white text readable: solid on phones, fading to the right on wide screens. */}
        <Image
          src={HOME_HERO_IMAGE.src}
          alt=""
          fill
          preload
          sizes="100vw"
          className="-z-20 object-cover object-[70%_center]"
        />
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-navy/80 lg:bg-transparent lg:bg-linear-to-r lg:from-navy/95 lg:via-navy/70 lg:to-navy/30" />
        <div className="container-page grid gap-8 py-10 sm:py-14 lg:grid-cols-[1fr_1.1fr] lg:items-center lg:py-16">
          <div className="relative isolate">
            <p className="relative w-fit text-sm font-semibold uppercase tracking-wider text-accent">
              {/* A soft shade behind this line only: bright spots of the photo lower its contrast.
                  The block isolates it, so it also stays behind the heading. */}
              <span aria-hidden="true" className="absolute -inset-4 -z-10 rounded-card bg-navy/75 blur-sm lg:hidden" />
              Motorcycles, parts and servicing
            </p>
            <h1 id="hero-heading" className="mt-3 text-3xl font-bold leading-tight tracking-tight sm:text-4xl lg:text-5xl">
              The right part for your bike, in stock and ready to go.
            </h1>
            <p className="mt-4 max-w-lg text-white/80">
              Pick your motorcycle to see the parts that fit it, or browse new motorcycles available at the
              dealership today.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/bikes" className="btn-primary h-11 px-5">
                Browse motorcycles
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
              <Link href="/parts" className="btn h-11 border border-white/30 px-5 text-white hover:border-white">
                Shop all parts
              </Link>
            </div>
          </div>

          {/* Frosted glass like the Supplier network panel on /partners: no colour of its own, the photo shows through blurred. */}
          <div className="rounded-card p-5 text-white shadow-xl ring-1 ring-white/25 backdrop-blur-md sm:p-6">
            <h2 className="text-lg font-bold">Shop by your bike</h2>
            <p className="mb-4 mt-1 text-sm text-white/85">Find parts that are listed as compatible with your motorcycle.</p>
            <VehicleFinder models={models} maxYear={maxFinderYear()} />
          </div>
        </div>
      </section>

      <TrustStrip />

      <div className="container-page space-y-14 py-10 lg:py-14">
        {categories.length > 0 && (
          <section aria-labelledby="categories-heading">
            <SectionHeading id="categories-heading" title="Shop by category" href="/parts" linkLabel="All parts" />
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {categories.map((c) => (
                <li key={c.category_id}>
                  <Link
                    href={`/parts?category=${c.category_id}`}
                    className="card flex h-full items-center gap-2 p-4 text-sm font-semibold transition duration-200 ease-out hover:shadow-md motion-safe:hover:scale-[1.02] hover:border-accent hover:text-accent-strong"
                  >
                    <Tag aria-hidden="true" className="h-4 w-4 shrink-0 text-accent-strong" />
                    {c.category}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {brands.length > 0 && (
          <section aria-labelledby="brands-heading">
            <SectionHeading id="brands-heading" title="Shop by brand" />
            <ul className="flex flex-wrap gap-2">
              {brands.map((b) => (
                <li key={b.brand_id}>
                  <Link
                    href={`/parts?brand=${b.brand_id}`}
                    className="inline-flex rounded-full border border-line bg-card px-4 py-2 text-sm font-semibold transition-colors hover:border-ink"
                  >
                    {b.brand}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="featured-heading">
          <SectionHeading id="featured-heading" title="Featured parts" href="/parts?stock=1" linkLabel="All in-stock parts" />
          {parts.length === 0 ? (
            <p className="text-ink-muted">No parts in stock right now. Please check back soon.</p>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {parts.map((p, index) => (
                <li key={`${p.part_id}-${p.brand_id}`}>
                  <PartCard product={p} imageSizes={HOME_CARD_SIZES} eager={index < EAGER_CARD_COUNT} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="bikes-heading">
          <SectionHeading id="bikes-heading" title="Motorcycles available" href="/bikes" linkLabel="All motorcycles" />
          {bikes.length === 0 ? (
            <p className="text-ink-muted">No motorcycles in stock right now. New stock arrives regularly.</p>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {bikes.map((m, index) => (
                <li key={m.model_id}>
                  <BikeModelCard model={m} imageSizes={HOME_CARD_SIZES} eager={index < EAGER_CARD_COUNT} />
                </li>
              ))}
            </ul>
          )}
        </section>

        {services.length > 0 && (
          <section aria-labelledby="services-heading">
            <SectionHeading id="services-heading" title="Workshop services" href="/services" linkLabel="All services" />
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {services.map((s) => (
                <li key={s.service_id}>
                  <ServiceCard service={s} />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}
