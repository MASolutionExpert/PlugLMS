/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // AntD ships ESM that Next transpiles; keep the list explicit.
  transpilePackages: ['antd', '@ant-design/icons', 'rc-util', 'rc-pagination'],
  eslint: {
    // Lint is run separately; do not block the build on it.
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
