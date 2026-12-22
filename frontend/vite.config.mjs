import tailwind from "@tailwindcss/vite";
const target = process.env.POLYGEN_API || "http://127.0.0.1:8000";
export default {
  plugins: [
    tailwind(),
    {
      name: "polygen-icon",
      configureServer(server) {
        server.middlewares.use("/favicon.ico", (_, res) => {
          res.writeHead(302, { Location: "/favicon.svg" });
          res.end();
        });
      },
    },
  ],
  server: {
    strictPort: true,
    proxy: { "/api": { target, changeOrigin: true } },
  },
};
