import type { NextConfig } from "next";

const s3Endpoint = (process.env.S3_ENDPOINT || "http://minio:9000").replace(
  /\/+$/,
  "",
);
const s3Bucket = process.env.S3_BUCKET || "livon-media";
const isCiBuildCheck = process.env.CI_BUILD_CHECK === "true";
const isVercel = process.env.VERCEL === "1";

type RemotePattern = NonNullable<
  NonNullable<NextConfig["images"]>["remotePatterns"]
>[number];

function parseRemotePattern(rawUrl?: string): RemotePattern | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    const basePath = parsed.pathname.replace(/\/+$/, "");
    return {
      protocol: parsed.protocol.slice(0, -1) as "http" | "https",
      hostname: parsed.hostname,
      port: parsed.port,
      pathname: basePath ? `${basePath}/**` : "/**",
    };
  } catch {
    return null;
  }
}

const mediaRemotePattern = parseRemotePattern(process.env.MEDIA_BASE_PATH);

const nextConfig: NextConfig = {
  ...(isCiBuildCheck || isVercel ? {} : { output: "standalone" }),
  ...(isCiBuildCheck ? { typescript: { ignoreBuildErrors: true } } : {}),
  reactCompiler: true,
  serverExternalPackages: ["@prisma/adapter-pg", "pg", "nodemailer"],
  allowedDevOrigins: ["local-origin.dev", "*.local-origin.dev"],
  devIndicators: false,
  images: {
    remotePatterns: [
      ...(mediaRemotePattern ? [mediaRemotePattern] : []),
      {
        protocol: "https",
        hostname: "kvxnchsezyjwjaizdvbn.supabase.co",
        port: "",
        pathname: "/storage/v1/object/public/livon-media-dev/**",
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com",
        port: "",
        pathname: "/**",
      },
    ],
  },
  async rewrites() {
    // Nginx serves /media in production; this covers `next dev` and the image optimizer's internal fetches.
    return [
      {
        source: "/media/:path*",
        destination: `${s3Endpoint}/${s3Bucket}/:path*`,
      },
    ];
  },
};

export default nextConfig;
