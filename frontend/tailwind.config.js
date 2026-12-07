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
        'surface-2': c('surface-2'), 'primary-soft': c('primary-soft'), info: c('info'), 'info-fg': c('info-fg'),
      },
      fontFamily: { sans: ['Inter', 'Hind Siliguri', 'system-ui', 'sans-serif'], bn: ['Hind Siliguri', 'Inter', 'system-ui', 'sans-serif'] },
      boxShadow: { soft: '0 1px 2px hsl(215 40% 5% / .08), 0 12px 32px -12px hsl(215 40% 5% / .25)', e1: 'var(--e1)', e2: 'var(--e2)', e3: 'var(--e3)' },
      // new names on purpose: rounded-sm/md/lg are used across the app with Tailwind's own sizes
      borderRadius: { 'ui-sm': 'var(--r-sm)', 'ui-md': 'var(--r-md)', 'ui-lg': 'var(--r-lg)' },
      // the motion language (src/lib/motion.ts holds the same values for framer-motion)
      transitionDuration: { instant: '120ms', quick: '200ms', standard: '320ms', slow: '500ms' },
      transitionTimingFunction: { standard: 'cubic-bezier(0.2, 0, 0, 1)', enter: 'cubic-bezier(0.05, 0.7, 0.1, 1)', exit: 'cubic-bezier(0.3, 0, 0.8, 0.15)' },
      keyframes: { shimmer: { '100%': { transform: 'translateX(100%)' } } },
    },
  },
  plugins: [],
};
