/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // better-sqlite3 is a native module — it must stay external to the bundler
  // or webpack will try to parse the .node binary and fail.
  serverExternalPackages: ["better-sqlite3"],
};

export default nextConfig;
