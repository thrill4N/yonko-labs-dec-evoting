import type { PartyCode } from '../types';

interface PartySymbolProps {
  party: PartyCode;
  size?: number;
  className?: string;
}

export function PartySymbol({ party, size = 36, className = '' }: PartySymbolProps) {
  switch (party) {
    case 'red':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 36 36"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <rect width="36" height="36" rx="10" fill="#B3261E" fillOpacity="0.12" />
          <path d="M18 7L28 25H8L18 7Z" fill="#B3261E" />
          <circle cx="18" cy="20" r="3" fill="#FFFFFF" />
        </svg>
      );
    case 'blue':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 36 36"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <rect width="36" height="36" rx="10" fill="#1F5FAD" fillOpacity="0.12" />
          <rect x="8.5" y="8.5" width="19" height="19" rx="4" fill="#1F5FAD" />
          <path
            d="M18 12.5L23.5 18L18 23.5L12.5 18L18 12.5Z"
            fill="#FFFFFF"
          />
        </svg>
      );
    case 'gold':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 36 36"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <rect width="36" height="36" rx="10" fill="#B8860B" fillOpacity="0.14" />
          <circle cx="18" cy="18" r="9.5" fill="#B8860B" />
          <path
            d="M18 11.5L20 15.8L24.7 16.2L21.1 19.3L22.2 23.9L18 21.4L13.8 23.9L14.9 19.3L11.3 16.2L16 15.8L18 11.5Z"
            fill="#FFFFFF"
          />
        </svg>
      );
    case 'green':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 36 36"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <rect width="36" height="36" rx="10" fill="#2E7D4F" fillOpacity="0.12" />
          <path
            d="M18 7C12.5 11.2 9.5 16.3 9.5 20.5C9.5 25 13.2 28.5 18 28.5C22.8 28.5 26.5 25 26.5 20.5C26.5 16.3 23.5 11.2 18 7Z"
            fill="#2E7D4F"
          />
          <path
            d="M18 13V25.5M18 19L22 16M18 22L14 19"
            stroke="#FFFFFF"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}
