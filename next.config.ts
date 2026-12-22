import type { NextConfig } from "next";

// The API lives in this app (src/app/api), so there is no backend to proxy to.
const nextConfig: NextConfig = {
  devIndicators: false,
  // PGlite (local database) ships WebAssembly and data files that must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
};

export default nextConfig;
