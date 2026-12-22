/**
 * Avatar Teal — Teal Tool mascot (same body as Channel Doctor) in its
 * identity role: a coral beret and a spark of style.
 */
export function AvatarTeal({
  size = 112,
  title,
}: {
  size?: number;
  title?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <path d="M47 88 L29 108 L50 100 L70 109 L58 88 Z" fill="#1E9E90" />
      <path d="M60 30 L33 18 L48 47 Z" fill="#1E9E90" />
      <path
        d="M106 21 C 96 9, 68 11, 54 28 C 40 44, 38 70, 47 91 L 58 91 C 57 72, 62 56, 75 46 C 87 37, 101 33, 106 21 Z"
        fill="#2BB5A6"
      />
      <path
        d="M104 27 C 97 36, 84 40, 74 48 C 63 57, 58 72, 58 90 L 53 90 C 52 71, 57 55, 69 45 C 81 35, 96 32, 104 27 Z"
        fill="#FFFFFF"
      />
      <path d="M69 53 L84 73 L81 43 Z" fill="#1E9E90" />
      {/* eye + wink-smile */}
      <circle cx="93" cy="21" r="3.4" fill="#0B1919" />
      <circle cx="94.2" cy="20" r="1.1" fill="#FFFFFF" />
      <path d="M99 30 q-4 4 -10 2" stroke="#0B1919" strokeWidth="1.8" fill="none" strokeLinecap="round" />
      {/* beret */}
      <path d="M70 16 C 72 4, 96 0, 104 10 C 100 14, 84 17, 70 16 Z" fill="#FF6B5B" stroke="#0B1919" strokeWidth="2.2" strokeLinejoin="round" />
      <path d="M86 3 l1 -4" stroke="#0B1919" strokeWidth="2.2" strokeLinecap="round" />
      {/* scarf */}
      <path d="M62 42 C 70 50, 84 48, 90 38" stroke="#FFD85A" strokeWidth="6" fill="none" strokeLinecap="round" />
      <path d="M72 48 l-4 14 l7 -3 z" fill="#FFD85A" stroke="#0B1919" strokeWidth="1.6" strokeLinejoin="round" />
      {/* sparkles */}
      <path d="M22 40 l2 6 l6 2 l-6 2 l-2 6 l-2 -6 l-6 -2 l6 -2 z" fill="#B78CFF" />
      <path d="M100 64 l1.4 4 l4 1.4 l-4 1.4 l-1.4 4 l-1.4 -4 l-4 -1.4 l4 -1.4 z" fill="#FF6B5B" />
      <circle cx="30" cy="70" r="2.4" fill="#2BB5A6" />
    </svg>
  );
}
