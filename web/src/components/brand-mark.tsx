/**
 * Teal Tool mark: a teal tile with a play triangle and two script lines,
 * drawn as a vector so it stays crisp from favicon to Home hero.
 */
export function TealMark({ size = 32, title }: { size?: number; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <rect x="6" y="6" width="108" height="108" rx="28" fill="#0F9B8E" />
      <path d="M44 34 L84 58 L44 82 Z" fill="#FFFFFF" />
      <rect x="30" y="92" width="60" height="7" rx="3.5" fill="#BFF0EA" />
      <rect x="30" y="20" width="36" height="6" rx="3" fill="#BFF0EA" />
    </svg>
  );
}

/** Square app-icon tile. */
export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <span aria-hidden="true" className="brand-mark" style={{ width: size, height: size }}>
      <TealMark size={size} />
    </span>
  );
}

/** Mark + wordmark lockup for Home. */
export function BrandLockup({ size = 56 }: { size?: number }) {
  return (
    <span className="brand-lockup" style={{ ["--mark" as string]: `${size}px` }}>
      <TealMark size={size} />
      <span className="brand-word">
        <b>Teal</b> Tool
      </span>
    </span>
  );
}
