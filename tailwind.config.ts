import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        ground: '#0f0f0f',
        page: '#141414',
        wash: '#191919',
        elevated: '#1f1f1f',
        accent: '#49b0ff',
        link: 'rgba(62, 184, 237, 0.85)',
        good: '#00ec7e',
        purple: '#956cde',
        warn: '#f58e3a',
        bad: '#f53b3a'
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace']
      }
    }
  },
  plugins: []
};

export default config;
