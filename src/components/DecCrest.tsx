interface DecCrestProps {
  size?: number;
  className?: string;
}

export function DecCrest({ size = 28, className = '' }: DecCrestProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="32" height="32" rx="8" fill="#0F1F3D" />
      <path
        d="M9 12.5H23V22.5C23 23.0523 22.5523 23.5 22 23.5H10C9.44772 23.5 9 23.0523 9 22.5V12.5Z"
        stroke="#FFFFFF"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path d="M12.5 12.5H19.5" stroke="#FFFFFF" strokeWidth="1.75" strokeLinecap="round" />
      <path
        d="M14.2 7.5H17.8L18.8 11.5H13.2L14.2 7.5Z"
        fill="#FFFFFF"
      />
      <path
        d="M13 18L15.1 20.1L19.4 15.8"
        stroke="#FFFFFF"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
