/** @type {import('next').NextConfig} */
const nextConfig = {
  // Fully static export: every route is an HTML file, all data comes from FastAPI.
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  // Only used by `next dev`: the static export talks to FastAPI on the same origin.
  async rewrites() {
    const target = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000";
    return [{ source: "/api/:path*", destination: `${target}/api/:path*` }];
  },
  // Keep the FastAPI backend out of the bundler's watcher.
  webpack: (config) => {
    config.watchOptions = { ...config.watchOptions, ignored: ["**/backend/**"] };
    return config;
  },
};

export default nextConfig;
