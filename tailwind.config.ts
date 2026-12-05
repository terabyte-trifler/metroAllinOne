import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        acid: "#fffb00",
        metro: {
          pink: "#D81B60",
          purple: "#6A1B9A",
          aqua: "#00838F",
          auto: "#F59E0B",
        },
        line: {
          purple: "#7b2d8e",
          aqua: "#00a3b4",
          pink: "#e4007c",
        },
        mode: {
          walk: "#6b7280",
          bus: "#e11d48",
          auto: "#d4a106",
        },
      },
      fontFamily: {
        sans: [
          '"PP Neue Montreal"',
          '"Helvetica Neue"',
          "Helvetica",
          "Arial",
          "sans-serif",
        ],
      },
      letterSpacing: {
        brand: "0.025em",
      },
      borderRadius: {
        squircle: "20px",
      },
    },
  },
  plugins: [],
};

export default config;
