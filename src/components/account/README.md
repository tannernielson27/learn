# Account page sections

`/account` (#702) is a settings page of sections: stacked on a phone, with a side navigation of
in-page links from 1024px. Everything below is the contract for adding one.

## Add a section

1. Write `src/components/account/sections/<Name>Section.tsx`: a server component (sync or async)
   taking `AccountSectionProps` from `accountSection.ts`:

   ```tsx
   import type { AccountSectionProps } from "../accountSection";

   export async function DevicesSection({ viewer, demo }: AccountSectionProps) {
     const devices = await readDevices(viewer.supabase); // read what it needs itself
     if (devices.length === 0) return null; // null leaves the whole section out
     return <DeviceList devices={devices} />;
   }
   ```

   It renders its body only. The page draws the `<section id>`, the h2 and the nav link.

2. Add one entry to `ACCOUNT_SECTIONS` in `src/app/account/sections.ts`, where it belongs in the
   order:

   ```ts
   { id: "your-data", title: "Your data", audience: "all", component: YourDataSection },
   ```

   - `id`: the anchor (`/account#your-data`), lowercase and hyphenated.
   - `title`: the h2 and the nav label, sentence case, in the words of `docs/glossary.md`.
   - `audience`: `"all"`, `"teacher"` (instructor or admin) or `"student"`. An account with no
     role yet sees only `"all"`.

3. Add a case to `src/app/account/page.test.tsx`, and the section to the gallery screen
   (`/gallery/account`) if it needs a fixture.

No placeholder or "coming soon" sections: an entry goes in when it has something real in it.

## Sub-blocks

A section with several parts gives each one an `AccountSubBlock` (an h3 and its body), as
Sign-in and security does for Password:

```tsx
<>
  <AccountSubBlock id="password" title="Password">
    ...
  </AccountSubBlock>
  <AccountSubBlock id="devices" title="Devices">
    ...
  </AccountSubBlock>
</>
```

Blocks after the first open under a hairline. Give a block an `id` when another screen links to
it.

## Rules

- `demo` is true for the shared demo account: anything that changes the account says so instead
  of offering a form, and its Server Function refuses the demo account as well.
- Server Functions check the viewer again; the audience only decides what is drawn.
- No emoji; motion is transform and opacity only and respects reduced motion (docs/04).
