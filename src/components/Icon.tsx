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
  practice: ['M4 7h9', 'M4 12h9', 'M4 17h5', 'M15.5 15l2 2 3.5-4'],
  check: ['M5 12.5l4.5 4.5L19 7'],
  cross: ['M6.5 6.5l11 11', 'M17.5 6.5l-11 11'],
  search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'M16.2 16.2L21 21'],
  arrowLeft: ['M19 12H5', 'M11 18l-6-6 6-6'],
  arrowRight: ['M5 12h14', 'M13 6l6 6-6 6'],
  chevronLeft: ['M14.5 5l-7 7 7 7'],
  chevronRight: ['M9.5 5l7 7-7 7'],
  plus: ['M12 5v14', 'M5 12h14'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  book: ['M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5z', 'M13 4h5.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H13z'],
  scale: ['M12 4v16', 'M6 8h12', 'M6 8l-2.5 6h5z', 'M18 8l-2.5 6h5z', 'M8 20h8'],
  landmark: ['M3 20h18', 'M5 20V10', 'M19 20V10', 'M9 20v-6h6v6', 'M12 3l8 5H4z'],
  brain: ['M9 4a3 3 0 0 0-3 3 3 3 0 0 0-1 5.8V16a3 3 0 0 0 4.5 2.6', 'M15 4a3 3 0 0 1 3 3 3 3 0 0 1 1 5.8V16a3 3 0 0 1-4.5 2.6', 'M12 4v16'],
  play: ['M8 5.5v13l11-6.5z'],
  flag: ['M6 21V4', 'M6 5h11l-2 3.5L17 12H6'],
  download: ['M12 4v10', 'M8 10.5l4 4 4-4', 'M5 19h14'],
  shield: ['M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z', 'M9 12l2 2 4-4'],
  layers: ['M12 4l8 4-8 4-8-4z', 'M4 12l8 4 8-4', 'M4 16l8 4 8-4'],
  upload: ['M12 20V10', 'M8 13.5l4-4 4 4', 'M5 5h14'],
  user: ['M12 5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z', 'M5 20c0-3.3 3.1-6 7-6s7 2.7 7 6'],
  sparkles: ['M12 4l1.6 4.4L18 10l-4.4 1.6L12 16l-1.6-4.4L6 10l4.4-1.6z', 'M18.5 16.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z'],
  edit: ['M5 19h3l9.5-9.5a2 2 0 0 0-3-3L5 16z', 'M14.5 5.5l3 3'],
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
