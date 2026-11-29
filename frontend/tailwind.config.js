const c = (v) => `hsl(var(--${v}) / <alpha-value>)`;
/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: c('bg'), fg: c('fg'), card: c('card'), muted: c('muted'), 'muted-fg': c('muted-fg'), border: c('border'), 'field-border': c('field-border'),
        primary: c('primary'), 'primary-fg': c('primary-fg'), accent: c('accent'), 'accent-fg': c('accent-fg'),
        danger: c('danger'), 'danger-fg': c('danger-fg'), success: c('success'), 'success-fg': c('success-fg'), warn: c('warn'), rating: c('rating'),
      },
      fontFamily: { sans: ['Inter', 'Hind Siliguri', 'system-ui', 'sans-serif'], bn: ['Hind Siliguri', 'Inter', 'system-ui', 'sans-serif'] },
      boxShadow: { soft: '0 1px 2px hsl(215 40% 5% / .08), 0 12px 32px -12px hsl(215 40% 5% / .25)' },
      keyframes: { shimmer: { '100%': { transform: 'translateX(100%)' } } },
    },
  },
  plugins: [],
};
