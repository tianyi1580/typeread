export default {
    content: ["./index.html", "./src/**/*.{ts,tsx}"],
    theme: {
        extend: {
            fontFamily: {
                sans: ['"Inter Variable"', '"Inter"', "system-ui", "-apple-system", "sans-serif"],
                mono: ['"JetBrains Mono Variable"', '"JetBrains Mono"', "ui-monospace", "monospace"],
                fira: ['"Fira Code Variable"', '"Fira Code"', "ui-monospace", "monospace"],
                geist: ['"Geist Mono Variable"', '"Geist Mono"', "ui-monospace", "monospace"],
                atkinson: ['"Atkinson Hyperlegible"', "system-ui", "sans-serif"],
                lexend: ['"Lexend Variable"', '"Lexend"', "system-ui", "sans-serif"],
            },
            colors: {
                canvas: "#09090b",
                surface: "#121216",
            },
        },
    },
    plugins: [],
};
