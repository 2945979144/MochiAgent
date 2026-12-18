/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"PingFang SC"', '"Hiragino Sans GB"', '"Microsoft YaHei UI"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"Cascadia Code"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        cream: {
          50: '#FFFBF7',
          100: '#FFF4E8',
          200: '#FDE6D0',
          300: '#F9CFA9',
        },
        cocoa: {
          600: '#7B5443',
          700: '#5D3C2E',
          800: '#3E261C',
          900: '#271710',
        },
      },
    },
  },
  plugins: [],
};
