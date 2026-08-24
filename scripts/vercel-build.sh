#!/usr/bin/env bash
# Vercel build for openGym: build the Vite PWA, pointing exercise media at the
# jsdelivr CDN so no media server is needed. Kept in a script because the CDN
# URLs push the inline buildCommand over Vercel's 256-char limit.
set -euo pipefail

CDN="https://cdn.jsdelivr.net/gh/hasaneyldrm/exercises-dataset@7455efae41b330c265e7cd4b78dfa848e7ce5ebd"
export VITE_IMG_BASE="$CDN/images/"
export VITE_GIF_BASE="$CDN/videos/"

cd frontend
npm install
npm run build
