'use client';

/** The PlugLMS mark: a stack of course hand-outs in a rounded tile. Inline SVG, no external asset. */
export default function BrandMark({
  size = 36,
  tone = 'brand',
}: {
  size?: number;
  tone?: 'brand' | 'white';
}) {
  const tile = tone === 'brand' ? 'var(--brand)' : '#FFFFFF';
  const art = tone === 'brand' ? '#FFFFFF' : 'var(--brand)';
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <rect width="36" height="36" rx="9" fill={tile} />
      <rect x="10" y="9" width="16" height="13" rx="2" fill={art} opacity="0.35" />
      <rect x="10" y="11.5" width="16" height="13" rx="2" fill={art} opacity="0.65" />
      <rect x="10" y="14" width="16" height="13" rx="2" fill={art} />
      <path d="M14 20.5h8" stroke={tile} strokeWidth="2" strokeLinecap="round" />
      <path d="M14 23.5h5" stroke={tile} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
