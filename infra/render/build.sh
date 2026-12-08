#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."

npm ci --prefix frontend --include=dev
npm ci --prefix backend --include=dev
npm run build --prefix frontend
npm run build --prefix backend
