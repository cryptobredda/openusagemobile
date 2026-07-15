import { Platform } from 'react-native';

export const colors = {
  ink: '#090B0A',
  surface: '#101311',
  raised: '#171B18',
  line: '#2A302B',
  softLine: '#202521',
  paper: '#F3F0E6',
  muted: '#9AA39B',
  dim: '#667068',
  signal: '#B7F56A',
  signalDeep: '#7DB83D',
  amber: '#F4B860',
  danger: '#FF7A68',
  cyan: '#66D9C3',
  violet: '#A99BEF',
  white: '#FFFFFF',
} as const;

export const fonts = {
  display: 'Newsreader_600SemiBold',
  body: 'Figtree_400Regular',
  bodyMedium: 'Figtree_500Medium',
  bodySemibold: 'Figtree_600SemiBold',
  mono: 'IBMPlexMono_500Medium',
} as const;

export const shadows = Platform.select({
  web: { boxShadow: '0 22px 70px rgba(0,0,0,0.28)' },
  default: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 18 },
    shadowOpacity: 0.24,
    shadowRadius: 26,
    elevation: 9,
  },
});

export const providerColors: Record<string, string> = {
  claude: '#E6A56A',
  codex: '#B7F56A',
  openrouter: '#A99BEF',
  zai: '#66D9C3',
  cursor: '#F3F0E6',
  copilot: '#85A7FF',
  antigravity: '#D690FF',
  devin: '#F4B860',
  grok: '#D1D6D2',
  opencode: '#FF7A68',
};
