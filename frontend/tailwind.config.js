/** @type {import('tailwindcss').Config} */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        background: token('bg'),
        foreground: token('ink'),
        card: token('surface'),
        surface: token('surface'),
        line: token('line'),
        ring: token('accent-600'),
        muted: {
          DEFAULT: token('muted'),
          foreground: token('muted-fg')
        },
        primary: {
          50: token('primary-50'),
          100: token('primary-100'),
          500: token('primary-500'),
          600: token('primary-600'),
          700: token('primary-700'),
          900: token('primary-900')
        },
        accent: {
          50: token('accent-50'),
          100: token('accent-100'),
          500: token('accent-500'),
          600: token('accent-600'),
          700: token('accent-700')
        },
        success: token('success'),
        'success-soft': token('success-soft'),
        warning: token('warning'),
        'warning-soft': token('warning-soft'),
        danger: token('danger'),
        'danger-soft': token('danger-soft')
      },
      borderColor: {
        DEFAULT: token('line')
      },
      outlineColor: {
        DEFAULT: token('accent-600')
      },
      fontFamily: {
        display: ['Newsreader', 'Georgia', 'Times New Roman', 'serif'],
        sans: ['"Public Sans"', 'system-ui', 'Segoe UI', 'sans-serif']
      },
      borderRadius: {
        DEFAULT: '2px',
        md: '3px',
        lg: '4px',
        xl: '5px'
      },
      boxShadow: {
        dossier: '0 1px 0 rgba(20, 28, 38, 0.04), 0 18px 40px -32px rgba(20, 28, 38, 0.45)',
        lift: '0 2px 0 rgba(20, 28, 38, 0.04), 0 22px 48px -30px rgba(20, 28, 38, 0.55)'
      },
      letterSpacing: {
        tightest: '-0.03em'
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' }
        }
      },
      animation: {
        'fade-in': 'fade-in 0.16s ease-out'
      }
    }
  },
  plugins: []
};
