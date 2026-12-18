// Supplier partnership landing page (/partners, Task 57): links, copy and image slots in one
// place. Pure, so it is unit tested. The page only points to what already exists: the
// supplier application (its public start page, also linked from the footer) and the
// Supplier Portal login (SUPPLIER_PORTAL_URL). It creates no categories, forms or workflow.

import { SHOP_NAME, SUPPLIER_PORTAL_URL } from './shop';

export const PARTNERS_PATH = '/partners';

/** Public start of the existing supplier application (sign in, then /account/supplier-application). */
export const SUPPLIER_APPLICATION_PATH = '/become-a-supplier';

export const PARTNER_LINKS = {
  apply: SUPPLIER_APPLICATION_PATH,
  portal: SUPPLIER_PORTAL_URL,
} as const;

/**
 * The footer's Partnership column: the landing page (orange, primary) and the supplier
 * application. Both are internal links. "Become a supplier" appears only here.
 */
export const PARTNERSHIP_FOOTER_LINKS = [
  { href: PARTNERS_PATH, label: `Partner with ${SHOP_NAME}`, primary: true },
  { href: SUPPLIER_APPLICATION_PATH, label: 'Become a supplier', primary: false },
] as const;

/** An absolute http(s) URL: another site or app, such as the Supplier Portal. */
export function isExternalUrl(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

export type SupplyKey = 'motorcycles' | 'parts' | 'accessories';

export const PARTNER_PAGE = {
  title: 'Partner with us',
  description: `Join the ${SHOP_NAME} supplier network to supply motorcycles, spare parts and accessories. Apply online, or enter the Supplier Portal once approved.`,
  eyebrow: 'Supplier partnership',
  heading: `Partner with ${SHOP_NAME}.`,
  intro: `Join our supplier network and work with ${SHOP_NAME} to supply motorcycles, spare parts and accessories.`,
  applyLabel: 'Join as a Supplier',
  portalLabel: 'Enter Supplier Portal',
  hint: 'New here? Apply first. Already approved? Enter the portal.',
  supplyHeading: 'What can you supply?',
  supply: [
    {
      key: 'motorcycles',
      title: 'Motorcycles',
      text: `Supply motorcycles and expand your business partnership with ${SHOP_NAME}.`,
    },
    {
      key: 'parts',
      title: 'Spare Parts',
      text: 'Provide quality motorcycle parts and components for our customers.',
    },
    {
      key: 'accessories',
      title: 'Accessories',
      text: 'Offer motorcycle accessories and related products.',
    },
  ] as const satisfies readonly { key: SupplyKey; title: string; text: string }[],
  stepsHeading: 'How it works',
  steps: [
    {
      title: 'Apply to Become a Supplier',
      text: `Submit your supplier application through the ${SHOP_NAME} application process.`,
    },
    {
      title: 'Application Review',
      text: `The ${SHOP_NAME} team reviews your application and decides whether it can be approved.`,
    },
    {
      title: 'Access the Supplier Portal',
      text: 'Once approved, you get access to the Supplier Portal to manage your supplier activities.',
    },
  ],
} as const;

export interface PartnerImage {
  /** Path under public/, for example '/partners/hero.webp'. Null shows the built-in graphic. */
  src: string | null;
  alt: string;
  width: number;
  height: number;
}

/**
 * Photo slots. To add a photo, put the file in public/partners/ and set its src here; the
 * layout keeps the same size (hero 4:3, cards 16:9), so nothing else changes.
 */
export const PARTNER_IMAGES: Record<'hero' | SupplyKey, PartnerImage> = {
  hero: { src: null, alt: `Motorcycles in the ${SHOP_NAME} showroom`, width: 1200, height: 900 },
  motorcycles: { src: null, alt: 'New motorcycles ready for delivery', width: 800, height: 450 },
  parts: { src: null, alt: 'Motorcycle spare parts on a workshop bench', width: 800, height: 450 },
  accessories: { src: null, alt: 'Motorcycle helmets and riding accessories', width: 800, height: 450 },
};
