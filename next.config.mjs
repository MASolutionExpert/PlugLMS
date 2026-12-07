/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The production image runs the standalone server (node server.js), which
  // contains only the files the app really needs at runtime.
  output: 'standalone',
  // AntD ships ESM that Next transpiles; keep the list explicit.
  transpilePackages: ['antd', '@ant-design/icons', 'rc-util', 'rc-pagination'],
  experimental: {
    // The generated Prisma client lives in node_modules/.prisma and is loaded
    // through a relative path, so the file tracer does not always follow it.
    // It is included explicitly so the standalone server can reach the database.
    outputFileTracingIncludes: {
      '/**': ['./node_modules/.prisma/client/**/*'],
    },
  },
  eslint: {
    // Lint is run separately; do not block the build on it.
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
