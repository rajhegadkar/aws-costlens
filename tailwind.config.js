import animate from 'tailwindcss-animate';

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eff6ff',
          100: '#dbeafe',
          200: '#bfdbfe',
          300: '#93c5fd',
          400: '#60a5fa',
          500: '#3b82f6',
          600: '#2563eb',
          700: '#1d4ed8',
          800: '#1e40af',
          900: '#1e3a8a',
          950: '#172554',
        },
        slate: {
          150: '#e9eef5',
          750: '#1e293b',
          850: '#151f32',
        },
        aws: {
          squid: '#232f3e',
          orange: '#ff9900',
          dark: '#161e2d',
          accent: '#0073bb',
        }
      }
    },
  },
  // Provides the animate-in / fade-in / zoom-in-95 classes used by menus and dialogs
  plugins: [animate],
}

