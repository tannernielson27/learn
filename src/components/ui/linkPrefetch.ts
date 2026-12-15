/**
 * The `prefetch` a `<Link>` takes when its target is a dynamic route with no `loading.tsx` above
 * it. Next prefetches every link that scrolls into view, but for such a route the prefetch
 * carries the route tree and no page data (node_modules/next/dist/docs/01-app/02-guides/
 * prefetching.md, "Prefetching static vs. dynamic routes"), so the click makes the same server
 * round trip either way. Each of those prefetches still costs a proxy call and a function call, and
 * a quiz page of 100 questions holds 200 such links. Turning it off changes nothing a person sees.
 *
 * Leave the default on a link whose target has a `loading.tsx` boundary (the prefetch then draws
 * the skeleton at once, as on `TeacherNav`) and on a link to a static page, which is prefetched in
 * full. Check the target's segments before using this.
 */
export const NO_EMPTY_PREFETCH = false;
