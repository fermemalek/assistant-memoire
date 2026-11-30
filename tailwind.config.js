/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        sun: {
          bg: '#F7F7F5',
          navy: '#0F2537',
          anthracite: '#2D3436',
          green: '#2E7D32',
          greenSoft: '#DDF3E4',
          surface: '#FFFFFF',
          pill: '#EAEAE6',
          muted: '#636E72',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        serif: ['Georgia', 'Cambria', 'Times New Roman', 'serif'],
      },
      boxShadow: {
        card: '0 4px 16px -2px rgba(15, 37, 55, 0.08), 0 1px 3px rgba(15, 37, 55, 0.05)',
        mic: '0 10px 28px -4px rgba(15, 37, 55, 0.35)',
      },
    },
  },
  plugins: [],
};
