import type { SVGProps } from "react";

export function MetaLoopIcon({
  className,
  strokeWidth = 1.9,
  ...props
}: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path d="M 12 11.6 C 13.4 14.4 14.9 17.2 17.1 17.2 C 19.6 17.2 21.2 15.1 21.2 12.6 C 21.2 9.4 19.3 6.5 16.7 6.5 C 14.7 6.5 13.3 8.8 12 11.6 C 10.6 14.4 9.1 17.2 6.9 17.2 C 4.4 17.2 2.8 15.1 2.8 12.6 C 2.8 9.4 4.7 6.5 7.3 6.5 C 9.3 6.5 10.7 8.8 12 11.6 Z" />
    </svg>
  );
}
