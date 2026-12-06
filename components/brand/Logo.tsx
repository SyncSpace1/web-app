// SyncSpace mark, traced from flutter_app/assets/branding/logo_mark.png (1024×1024 grid):
// a blue calendar and a pink block overlapping in a yellow shared slot.
export const BRAND = { blue: "#7C9CF5", pink: "#FF7A90", yellow: "#FFD166", ink: "#1B1D2A" };

export function Logo({
  size = 40,
  bounce = false,
  tile = false,
  rings = "#FFFFFF",
  className = "",
}: {
  size?: number;
  bounce?: boolean;
  /** Draw on the dark app-icon tile (like app_icon.png). */
  tile?: boolean;
  /** Ring color: white on dark backgrounds, BRAND.ink on light (logo_mark_light.png). */
  rings?: string;
  className?: string;
}) {
  const id = "ss-logo-clip";
  return (
    <svg width={size} height={size} viewBox="0 0 1024 1024" className={`${bounce ? "ss-pop" : ""} ${className}`} role="img" aria-label="SyncSpace">
      <defs>
        <clipPath id={id}>
          <rect x="369" y="307" width="573" height="573" rx="162" />
        </clipPath>
      </defs>
      {tile && <rect width="1024" height="1024" rx="224" fill={BRAND.ink} />}
      <g transform={tile ? "translate(512 512) scale(.78) translate(-512 -492)" : undefined}>
        <rect x="82" y="184" width="573" height="574" rx="162" fill={BRAND.blue} />
        <rect x="369" y="307" width="573" height="573" rx="162" fill={BRAND.pink} />
        <rect x="82" y="184" width="573" height="574" rx="162" fill={BRAND.yellow} clipPath={`url(#${id})`} />
        <rect x="225" y="103" width="72" height="153" rx="36" fill={rings} />
        <rect x="450" y="103" width="72" height="153" rx="36" fill={rings} />
      </g>
    </svg>
  );
}
