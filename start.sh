#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
PORT="${PORT:-3000}"
export PORT
echo "Starting ordering system on port $PORT"
node server.js
