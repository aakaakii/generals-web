interface IconProps {
  name: string;
  size?: number;
}

export function Icon({ name, size = 20 }: IconProps) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };

  switch (name) {
    case 'grid':
      return (
        <svg {...common}>
          <rect x="4" y="4" width="6" height="6" rx="1.5" />
          <rect x="14" y="4" width="6" height="6" rx="1.5" />
          <rect x="4" y="14" width="6" height="6" rx="1.5" />
          <rect x="14" y="14" width="6" height="6" rx="1.5" />
        </svg>
      );
    case 'users':
      return (
        <svg {...common}>
          <circle cx="9" cy="8" r="3" />
          <path d="M3.5 19c.6-3.1 2.5-4.8 5.5-4.8s4.9 1.7 5.5 4.8" />
          <path d="M16 6.5a2.6 2.6 0 0 1 0 5.1" />
          <path d="M17.5 14.8c1.8.6 2.9 2 3.2 4.2" />
        </svg>
      );
    case 'play':
      return (
        <svg {...common}>
          <path d="M8 5.5 18 12 8 18.5Z" />
        </svg>
      );
    case 'chat':
      return (
        <svg {...common}>
          <path d="M5 6.5h14v9.8H10l-4.5 3v-3H5Z" />
          <path d="M8.5 10h7" />
          <path d="M8.5 13h4.5" />
        </svg>
      );
    case 'trophy':
      return (
        <svg {...common}>
          <path d="M8 4h8v4.5a4 4 0 0 1-8 0Z" />
          <path d="M8 6H5v1.8a3 3 0 0 0 3 3" />
          <path d="M16 6h3v1.8a3 3 0 0 1-3 3" />
          <path d="M12 12.5V17" />
          <path d="M8.5 20h7" />
          <path d="M10 17h4l.8 3H9.2Z" />
        </svg>
      );
    case 'spark':
      return (
        <svg {...common}>
          <path d="m12 3 1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5Z" />
          <path d="m18.5 15 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8Z" />
        </svg>
      );
    case 'settings':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.4 2.7a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.5a7 7 0 0 0 0 2.4l-2 1.5 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.4-2.7a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.5c.1-.4.2-.8.2-1.2Z" />
        </svg>
      );
    case 'plus':
      return (
        <svg {...common}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
    case 'refresh':
      return (
        <svg {...common}>
          <path d="M19 8a7 7 0 1 0 1 5" />
          <path d="M19 4v4h-4" />
        </svg>
      );
    case 'copy':
      return (
        <svg {...common}>
          <rect x="8" y="8" width="11" height="11" rx="2" />
          <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
        </svg>
      );
    case 'crown':
      return (
        <svg {...common}>
          <path d="m4 8 4 3 4-5 4 5 4-3-1.5 10h-13Z" />
        </svg>
      );
    case 'signal':
      return (
        <svg {...common}>
          <path d="M5 17a10 10 0 0 1 14 0" />
          <path d="M8 14a5.5 5.5 0 0 1 8 0" />
          <circle cx="12" cy="18" r="1" />
        </svg>
      );
    case 'arrow':
      return (
        <svg {...common}>
          <path d="m9 6 6 6-6 6" />
        </svg>
      );
    case 'back':
      return (
        <svg {...common}>
          <path d="M19 12H5" />
          <path d="m11 6-6 6 6 6" />
        </svg>
      );
    case 'map':
      return (
        <svg {...common}>
          <path d="M9 4 3 6.5v13L9 17l6 2.5 6-2.5v-13L15 6.5 9 4Z" />
          <path d="M9 4v13M15 6.5v13" />
        </svg>
      );
    case 'pencil':
      return (
        <svg {...common}>
          <path d="m4 20 4.2-.9L19.5 7.8a2.1 2.1 0 0 0-3-3L5.2 16.1 4 20Z" />
          <path d="m14.8 6.5 3 3" />
        </svg>
      );
    case 'trash':
      return (
        <svg {...common}>
          <path d="M4.5 7h15" />
          <path d="M9.5 7V4.8h5V7" />
          <path d="M6.5 7 7.4 20h9.2L17.5 7" />
          <path d="M10 11v5.5M14 11v5.5" />
        </svg>
      );
    case 'check':
      return (
        <svg {...common}>
          <path d="m5 12.5 4.2 4.2L19 6.5" />
        </svg>
      );
    case 'lock':
      return (
        <svg {...common}>
          <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
          <path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5" />
        </svg>
      );
    case 'bolt':
      return (
        <svg {...common}>
          <path d="M13 3 5 13.5h5.5L10 21l8-10.5h-5.5L13 3Z" />
        </svg>
      );
    case 'move':
      return (
        <svg {...common}>
          <path d="M12 3v18M3 12h18" />
          <path d="m9 6 3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" />
        </svg>
      );
    case 'help':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M9.4 9.2a2.8 2.8 0 0 1 5.4 1.1c0 1.8-2.8 2.1-2.8 4" />
          <circle cx="12" cy="17.3" r="0.8" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'download':
      return (
        <svg {...common}>
          <path d="M12 4v11" />
          <path d="m8 11 4 4 4-4" />
          <path d="M5 19h14" />
        </svg>
      );
    case 'upload':
      return (
        <svg {...common}>
          <path d="M12 16V5" />
          <path d="m8 9 4-4 4 4" />
          <path d="M5 19h14" />
        </svg>
      );
    case 'undo':
      return (
        <svg {...common}>
          <path d="m9 7-5 5 5 5" />
          <path d="M4 12h9a5 5 0 0 1 5 5v1" />
        </svg>
      );
    case 'redo':
      return (
        <svg {...common}>
          <path d="m15 7 5 5-5 5" />
          <path d="M20 12h-9a5 5 0 0 0-5 5v1" />
        </svg>
      );
    case 'bucket':
      return (
        <svg {...common}>
          <path d="m5 11 6.5-6.5a1.8 1.8 0 0 1 2.6 0l5.4 5.4a1.8 1.8 0 0 1 0 2.6L14 18.1a1.8 1.8 0 0 1-2.6 0L5 11.7Z" />
          <path d="m9 7 8 8" />
          <path d="M19.5 16.5c0 1 .8 1.8 1.8 1.8" />
        </svg>
      );
    case 'search':
      return (
        <svg {...common}>
          <circle cx="10.5" cy="10.5" r="6" />
          <path d="m15 15 4.5 4.5" />
        </svg>
      );
    case 'more':
      return (
        <svg {...common}>
          <circle cx="5.5" cy="12" r="1" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
          <circle cx="18.5" cy="12" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'eye':
      return (
        <svg {...common}>
          <path d="M3.5 12s3.1-6 8.5-6 8.5 6 8.5 6-3.1 6-8.5 6-8.5-6-8.5-6Z" />
          <circle cx="12" cy="12" r="2.7" />
        </svg>
      );
    case 'library':
      return (
        <svg {...common}>
          <path d="M4.5 5.5h4v14h-4Z" />
          <path d="M10 4h4v15.5h-4Z" />
          <path d="m15.8 5.2 3.7.9-3.2 13.2-3.7-.9Z" />
        </svg>
      );    case 'close':
      return (
        <svg {...common}>
          <path d="m6 6 12 12M18 6 6 18" />
        </svg>
      );
    default:
      return null;
  }
}
