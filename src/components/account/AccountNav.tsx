export interface AccountNavProps {
  sections: readonly { id: string; title: string }[];
  className?: string;
}

// A 44px row per link (WCAG 2.5.8), ink rather than blue so the list reads as an index.
const LINK =
  "tap-target flex items-center rounded-sm py-2 text-sm text-ink-1 underline-offset-4 hover:text-accent-ink hover:underline";

/**
 * The account page's side navigation (#702): in-page links to each section, from the same list
 * the sections are drawn from. Shown from 1024px, where it stands sticky beside them; on a phone
 * the sections simply stack. Static markup, no script.
 */
export function AccountNav({ sections, className = "" }: AccountNavProps) {
  return (
    <nav
      aria-labelledby="account-nav-label"
      className={`border-t border-rule-strong pt-4 lg:sticky lg:top-8 lg:self-start ${className}`.trim()}
    >
      <p id="account-nav-label" className="eyebrow">
        Settings
      </p>
      <ul className="mt-2 divide-y divide-line">
        {sections.map((section) => (
          <li key={section.id}>
            <a href={`#${section.id}`} className={LINK}>
              {section.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
