import { defineRouting } from 'next-intl/routing';

/** English (default, no URL prefix) and Swahili (/sw/...). */
export const routing = defineRouting({
  locales: ['en', 'sw'],
  defaultLocale: 'en',
  localePrefix: 'as-needed',
});

export type Locale = (typeof routing.locales)[number];
