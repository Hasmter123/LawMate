/** 极简线性图标集：只依赖 currentColor，避免引入图标库拖慢首屏。 */
const PATHS = {
  home: ['M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z'],
  bank: ['M4 6h16', 'M4 12h16', 'M4 18h10'],
  wrong: ['M6 6l12 12', 'M18 6L6 18'],
  review: ['M12 3a9 9 0 1 0 9 9', 'M12 7v5l3 2'],
  knowledge: ['M4 5h7v14H4z', 'M13 5h7v14h-7z'],
  stats: ['M5 20V10', 'M12 20V4', 'M19 20v-7'],
  settings: ['M4 7h9', 'M17 7h3', 'M4 17h3', 'M11 17h9', 'M15 5v4', 'M7 15v4'],
  more: ['M6 12h.01', 'M12 12h.01', 'M18 12h.01'],
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, className = 'h-5 w-5' }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
