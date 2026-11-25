import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 18, children, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <rect width="28" height="28" rx="8" fill="#0E8A9E" />
      <path d="M8.5 11.2 14 8l5.5 3.2v5.6L14 20l-5.5-3.2v-5.6Z" stroke="#FFFFFF" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M14 14v6M14 14l5.5-2.8M14 14 8.5 11.2" stroke="#FFFFFF" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

export function IconHome(p: IconProps) {
  return <Svg {...p}><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5" /><path d="M9.5 21v-6h5v6" /></Svg>;
}

export function IconSpark(p: IconProps) {
  return <Svg {...p}><path d="M12 3v4M12 17v4M4.9 6.5l2.8 2.8M16.3 14.7l2.8 2.8M3 12h4M17 12h4M6.5 19.1l2.8-2.8M14.7 7.7l2.8-2.8" /><circle cx="12" cy="12" r="2.5" /></Svg>;
}

export function IconCheckCircle(p: IconProps) {
  return <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="m9 12.2 2 2 4-4.2" /></Svg>;
}

export function IconBox(p: IconProps) {
  return <Svg {...p}><path d="m4 7.5 8-4.5 8 4.5v9L12 21l-8-4.5v-9Z" /><path d="m12 12 8-4.5M12 12v9M12 12 4 7.5" /></Svg>;
}

export function IconDownload(p: IconProps) {
  return <Svg {...p}><path d="M12 3v12" /><path d="m7.5 10.5 4.5 4.5 4.5-4.5" /><path d="M4 17.5v1.5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1.5" /></Svg>;
}

export function IconActivity(p: IconProps) {
  return <Svg {...p}><path d="M3 12h4l2.5-6 4 12 2.5-6H21" /></Svg>;
}

export function IconCamera(p: IconProps) {
  return <Svg {...p}><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h2l1.4-1.8h4.2L15.5 6h2A2.5 2.5 0 0 1 20 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5v-9Z" /><circle cx="12" cy="12.5" r="3.2" /></Svg>;
}

export function IconChevronRight(p: IconProps) {
  return <Svg {...p}><path d="m9 6 6 6-6 6" /></Svg>;
}

export function IconChevronLeft(p: IconProps) {
  return <Svg {...p}><path d="m15 6-6 6 6 6" /></Svg>;
}

export function IconClose(p: IconProps) {
  return <Svg {...p}><path d="m6 6 12 12M18 6 6 18" /></Svg>;
}

export function IconCheck(p: IconProps) {
  return <Svg {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></Svg>;
}

export function IconEdit(p: IconProps) {
  return <Svg {...p}><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></Svg>;
}

export function IconAlert(p: IconProps) {
  return <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 8v4.5M12 16h.01" /></Svg>;
}

export function IconSearch(p: IconProps) {
  return <Svg {...p}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Svg>;
}

export function IconShield(p: IconProps) {
  return <Svg {...p}><path d="M12 3 4.5 6v6c0 4.8 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.7 7.5-9.5V6L12 3Z" /><path d="m9.5 12 1.8 1.8 3.5-3.8" /></Svg>;
}
