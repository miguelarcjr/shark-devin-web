import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: [
    'shark-sdk',
    '@ast-grep/napi',
    'vscode-languageserver-protocol',
    'vscode-jsonrpc',
    'typescript',
    'typescript-language-server'
  ]
};

export default nextConfig;
