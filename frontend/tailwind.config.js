/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          900: "#0f343a",
          800: "#14434a",
          700: "#155e63",
          600: "#0d7c82",
          500: "#14969c",
          100: "#e3f1f2",
          50: "#f4f8f8",
        },
      },
    },
  },
  plugins: [],
};
