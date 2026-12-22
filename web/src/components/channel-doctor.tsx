/**
 * Channel Doctor — Teal Tool shark (same body as TealMark) in its
 * diagnostic role: head mirror and stethoscope.
 */
export function ChannelDoctor({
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
      {/* eye + smile */}
      <circle cx="93" cy="21" r="3.4" fill="#0B1919" />
      <circle cx="94.2" cy="20" r="1.1" fill="#FFFFFF" />
      <path d="M99 30 q-4 3 -9 2" stroke="#0B1919" strokeWidth="1.8" fill="none" strokeLinecap="round" />
      {/* head mirror */}
      <path d="M66 22 C 74 12, 90 8, 103 14" stroke="#0B1919" strokeWidth="2.6" fill="none" strokeLinecap="round" />
      <circle cx="77" cy="13" r="8" fill="#FFFFFF" stroke="#0B1919" strokeWidth="2.4" />
      <circle cx="77" cy="13" r="4" fill="#E6F7F5" />
      <circle cx="75.5" cy="11.5" r="1.4" fill="#FFFFFF" />
      {/* stethoscope around the neck, chest-piece hanging */}
      <path d="M63 40 C 60 50, 66 58, 76 56 C 84 54, 88 46, 86 38" stroke="#0B1919" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <path d="M72 57 C 72 66, 76 72, 84 76" stroke="#0B1919" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <circle cx="88" cy="78" r="6" fill="#FFD85A" stroke="#0B1919" strokeWidth="2.4" />
      <circle cx="88" cy="78" r="2" fill="#0B1919" />
    </svg>
  );
}
