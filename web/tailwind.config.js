/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      opacity: Object.fromEntries(
        Array.from({ length: 101 }, (_, i) => [String(i), String(Number((i / 100).toFixed(2)))]),
      ),
      fontFamily: {
        sans: ['"PingFang SC"', '"Hiragino Sans GB"', '"Microsoft YaHei UI"', 'system-ui', 'sans-serif'],
        round: ['"STYuanti-SC-Regular"', '"Hiragino Maru Gothic ProN"', '"PingFang SC"', '"Microsoft YaHei UI"', 'system-ui', 'sans-serif'],
        hand: ['"LXGW WenKai"', '"LXGW WenKai Screen"', '"STKaiti"', '"KaiTi"', '"Kaiti SC"', '"PingFang SC"', 'serif'],
        mono: ['"JetBrains Mono"', '"Cascadia Code"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        cream: {
          50: '#FFFDF9',
          100: '#FFF8F0',
          200: '#FDE9D4',
          300: '#F9CFA9',
        },
        peach: {
          50: '#FFF5EE',
          100: '#FFE8D9',
          200: '#FFD3B8',
          300: '#FBB68E',
        },
        caramel: {
          100: '#F6E6D3',
          200: '#EAD0B3',
          300: '#D8B188',
          400: '#C49160',
        },
        honey: {
          400: '#F6A94B',
          500: '#ED8D2B',
          600: '#D67518',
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
