/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: { 'tertiary': '#96441e', 'inverse-primary': '#ffb59c', 'on-primary-fixed': '#390c00', 'error': '#ba1a1a', 'on-secondary': '#ffffff', 'on-secondary-fixed': '#072013', 'surface-container-high': '#e9e8e6', 'inverse-surface': '#2f3130', 'on-error-container': '#93000a', 'tertiary-fixed-dim': '#ffb598', 'surface-container-lowest': '#ffffff', 'tertiary-fixed': '#ffdbce', 'surface': '#faf9f7', 'secondary-fixed-dim': '#b1cdb8', 'on-surface': '#1a1c1b', 'on-background': '#1a1c1b', 'primary-container': '#bd5630', 'secondary-container': '#cdead4', 'on-tertiary-fixed-variant': '#7a2f0a', 'on-tertiary-fixed': '#370e00', 'outline-variant': '#ddc0b7', 'on-primary': '#ffffff', 'surface-variant': '#e3e2e0', 'on-error': '#ffffff', 'error-container': '#ffdad6', 'surface-bright': '#faf9f7', 'on-primary-fixed-variant': '#802a05', 'on-tertiary': '#ffffff', 'on-tertiary-container': '#fffbff', 'secondary': '#4b6453', 'on-primary-container': '#fffbff', 'primary-fixed-dim': '#ffb59c', 'surface-container-low': '#f4f3f1', 'outline': '#8a726a', 'primary-fixed': '#ffdbcf', 'on-surface-variant': '#56423c', 'inverse-on-surface': '#f1f1ef', 'surface-dim': '#dadad8', 'primary': '#9d3e1a', 'tertiary-container': '#b55b34', 'background': '#faf9f7', 'surface-container': '#efeeec', 'surface-container-highest': '#e3e2e0', 'on-secondary-container': '#516a59', 'on-secondary-fixed-variant': '#334c3c', 'secondary-fixed': '#cdead4', 'surface-tint': '#a0401c' },
      borderRadius: { 'DEFAULT': '0.125rem', 'lg': '0.25rem', 'xl': '0.5rem', 'full': '0.75rem' },
      spacing: { 'space-xs': '0.25rem', 'gutter': '1rem', 'space-sm': '0.5rem', 'space-md': '1rem', 'space-lg': '1.5rem', 'margin': '1.5rem', 'margin-mobile': '1rem', 'space-xl': '2.25rem', 'gutter-mobile': '0.75rem' },
      fontFamily: {
        'body-lg': ['Newsreader'], 'body-md': ['Newsreader'], 'headline-md': ['Playfair Display'], 'headline-lg': ['Playfair Display'], 'headline-lg-mobile': ['Playfair Display'], 'display-lg': ['Playfair Display'], 'label-lg': ['Plus Jakarta Sans'], 'label-sm': ['Plus Jakarta Sans'], 'body-sm': ['Newsreader'], 'headline-sm': ['Playfair Display'], 'display-lg-mobile': ['Playfair Display'], 'label-md': ['Plus Jakarta Sans']
      },
      fontSize: {
        'body-lg': ['18px', { lineHeight: '28px', fontWeight: '400' }],
        'body-md': ['16px', { lineHeight: '24px', fontWeight: '400' }],
        'headline-md': ['22px', { lineHeight: '30px', fontWeight: '600' }],
        'headline-lg': ['32px', { lineHeight: '40px', letterSpacing: '-0.01em', fontWeight: '600' }],
        'headline-lg-mobile': ['26px', { lineHeight: '34px', letterSpacing: '-0.01em', fontWeight: '600' }],
        'display-lg': ['40px', { lineHeight: '48px', letterSpacing: '-0.02em', fontWeight: '700' }],
        'label-lg': ['14px', { lineHeight: '20px', letterSpacing: '0.01em', fontWeight: '600' }],
        'label-sm': ['11px', { lineHeight: '14px', letterSpacing: '0.04em', fontWeight: '600' }],
        'body-sm': ['14px', { lineHeight: '20px', fontWeight: '400' }],
        'headline-sm': ['18px', { lineHeight: '26px', fontWeight: '600' }],
        'display-lg-mobile': ['30px', { lineHeight: '38px', letterSpacing: '-0.01em', fontWeight: '700' }],
        'label-md': ['12px', { lineHeight: '16px', letterSpacing: '0.03em', fontWeight: '600' }]
      }
    },
  },
  plugins: [],
}
