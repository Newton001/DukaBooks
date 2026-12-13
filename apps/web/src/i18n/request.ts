import { hasLocale } from 'next-intl';
import { getRequestConfig } from 'next-intl/server';
import { notFound } from 'next/navigation';
import * as rootParams from 'next/root-params';
import { routing } from './routing';

export default getRequestConfig(async ({ locale: override }) => {
  // Server Actions and Route Handlers cannot read root params: they pass the locale in.
  const value = override ?? (await rootParams.locale());
  if (!hasLocale(routing.locales, value)) notFound();
  return {
    locale: value,
    // The books screens' text is kept in its own file, under the "b" namespace.
    messages: {
      ...(await import(`../../messages/${value}.json`)).default,
      b: (await import(`../../messages/${value}.books.json`)).default,
    },
    timeZone: 'Africa/Nairobi',
  };
});
