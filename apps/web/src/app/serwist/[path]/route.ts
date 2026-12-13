import { createSerwistRoute } from '@serwist/turbopack';

// Builds and serves the service worker (/serwist/sw.js) with the list of files to precache.
// Only GET and generateStaticParams are used: with Cache Components the files are prerendered at
// build time from the params, and segment options such as `dynamic` are not allowed.
const route = createSerwistRoute({ swSrc: 'src/app/sw.ts', useNativeEsbuild: true });
export const { generateStaticParams, GET } = route;
