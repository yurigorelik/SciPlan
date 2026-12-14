/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // Uploads pass through the sign-in middleware, which holds back anything
    // over 10 MB by default. A paper to start a plan from can be 20 MB.
    middlewareClientMaxBodySize: "25mb",
  },
};

export default nextConfig;
