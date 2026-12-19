import type { NextConfig } from 'next';

// Remote images are allowed only from this project's public Supabase storage.
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseHost = supabaseUrl ? new URL(supabaseUrl).hostname : null;

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: {
    serverActions: {
      // Supplier applications upload one BRN document of up to 4 MB plus the form fields. The
      // extra room lets a slightly larger file reach the app's own size message; Vercel itself
      // refuses request bodies over 4.5 MB.
      bodySizeLimit: '6mb',
    },
  },
  images: {
    remotePatterns: supabaseHost
      ? [
          {
            protocol: 'https',
            hostname: supabaseHost,
            port: '',
            pathname: '/storage/v1/object/public/**',
          },
        ]
      : [],
  },
};

export default nextConfig;
