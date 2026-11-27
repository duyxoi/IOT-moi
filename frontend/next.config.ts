import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  turbopack: {
    rules: {
      "*.css": {
        // `as: "*.css"` biến file `*.module.css` thành CSS toàn cục và làm `styles.x`
        // luôn undefined; để Next tự xử lý CSS module (các file này không dùng Tailwind).
        condition: { not: { path: /\.module\.css$/ } },
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
